// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@/db", () => import("@/test/fake-db"));
vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn }));

import { db, resetDb } from "@/test/fake-db";
import { makeRace, seedRace } from "@/test/fixtures";
import { cachedStandings } from "@/db/schema";
import { getCachedDrivers, setCachedDrivers } from "./cache";
import { getLatestRacedSeason, getScheduleSeason, getStandingsSeason, parseSeason, seasonsUpTo } from "./season";

const finished = makeRace({ date: "2026-12-06T13:00:00Z", status: "completed", results: [{ position: 1 } as never] });
const upcoming = makeRace({ date: "2027-03-14T15:00:00Z" });

const seedStandings = (season: number, data: unknown[]) =>
  db.insert(cachedStandings).values({ seriesSlug: "f1", season, type: "driver", data: data as never });

const seasons = async () => ({
  schedule: await getScheduleSeason("f1"),
  standings: await getStandingsSeason("f1"),
  raced: await getLatestRacedSeason("f1"),
});

beforeEach(async () => {
  resetDb();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-01T00:05:00Z"));
  await seedRace("f1", finished, 2026);
  await seedStandings(2026, [{ position: 1 }]);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("season shown after New Year", () => {
  it("stays on last year while the new season has no data", async () => {
    expect(await seasons()).toEqual({ schedule: 2026, standings: 2026, raced: 2026 });
  });

  it("shows the new calendar next to last year's standings until the first race", async () => {
    await seedRace("f1", upcoming, 2027);
    await seedStandings(2027, []);

    expect(await seasons()).toEqual({ schedule: 2027, standings: 2026, raced: 2026 });
  });

  it("moves on completely once the first race has standings", async () => {
    vi.setSystemTime(new Date("2027-03-15T12:00:00Z"));
    await seedRace("f1", upcoming, 2027);
    await seedStandings(2027, [{ position: 1 }]);

    expect(await seasons()).toEqual({ schedule: 2027, standings: 2027, raced: 2027 });
  });

  it("falls back to the calendar year when nothing is stored", async () => {
    resetDb();

    expect(await getScheduleSeason("f1")).toBe(2027);
  });
});

describe("parseSeason", () => {
  it.each([
    ["2026", 2026],
    ["2027", 2027],
    ["2028", null],
    ["2020", null],
    ["2026.5", null],
    ["abc", null],
    ["", null],
    [undefined, null],
  ])("%s -> %s", (raw, expected) => {
    expect(parseSeason(raw)).toBe(expected);
  });
});

describe("setCachedDrivers", () => {
  const driver = (id: string) => ({ id, firstName: "A", lastName: id, nationality: "" });
  const stored = async () => (await getCachedDrivers("f1")).drivers.map((d) => d.id);

  it("drops departed F1 drivers only when a full grid arrives", async () => {
    await setCachedDrivers("f1", [driver("left")]);
    await setCachedDrivers("f1", [driver("d0")]);
    expect(await stored()).toContain("left");

    await setCachedDrivers("f1", Array.from({ length: 22 }, (_, i) => driver(`d${i}`)));
    expect(await stored()).toHaveLength(22);
    expect(await stored()).not.toContain("left");
  });
});

it("lists the backfilled F1 seasons newest first and only the shown season elsewhere", () => {
  expect(seasonsUpTo("f1", 2026)).toEqual([2026, 2025, 2024, 2023, 2022, 2021]);
  expect(seasonsUpTo("wec", 2026)).toEqual([2026]);
});
