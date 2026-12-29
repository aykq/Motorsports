// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const m = vi.hoisted(() => ({
  fetch: vi.fn(),
  adapter: null as unknown,
  syncRaceDetails: vi.fn(async () => ({ synced: 0, errors: [] as string[] })),
  scrapeF1CircuitData: vi.fn(),
  scrapeCircuitHistory: vi.fn(),
  scrapeWikipediaCircuitSpecs: vi.fn(),
  summarize: vi.fn(),
}));

vi.mock("@/db", () => import("@/test/fake-db"));
vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/error-log", () => ({ logError: vi.fn() }));
vi.mock("@/lib/race-detail", () => ({ syncRaceDetails: m.syncRaceDetails }));
vi.mock("@/lib/adapters", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/adapters")>();
  return { ...actual, getAdapter: (slug: string) => m.adapter ?? actual.getAdapter(slug) };
});
vi.mock("@/lib/adapters/f1/circuit-scraper", () => ({
  f1RaceUrlSlugs: () => ({ monza: "italy" }),
  scrapeF1CircuitData: m.scrapeF1CircuitData,
}));
vi.mock("@/lib/adapters/f1/circuit-history-scraper", () => ({
  WIKIPEDIA_CIRCUIT_TITLES: {},
  scrapeCircuitHistory: m.scrapeCircuitHistory,
  scrapeWikipediaCircuitSpecs: m.scrapeWikipediaCircuitSpecs,
}));
vi.mock("@/lib/gemini", () => ({ summarizeCircuitHistory: m.summarize, translateRaceControlMessages: vi.fn() }));

import { db, resetDb, tableRows } from "@/test/fake-db";
import { HOUR, MINUTE, NOW, at, makeRace, seedRace, storedRace } from "@/test/fixtures";
import { cachedCircuits, cachedDrivers, cachedRaces, cachedStandings } from "@/db/schema";
import { syncScheduleOnly, syncSeries, syncCircuitData } from "./sync";
import type { Race, RaceResult, Standing } from "@/types/series";

const DAY = 24 * HOUR;

const results = (count: number) => Array.from({ length: count }, (_, i) => ({ position: i + 1, driverId: `d${i}` }) as RaceResult);
const standing = { position: 1, points: 100, wins: 3 } as Standing;
const driver = { id: "d1", firstName: "A", lastName: "B", nationality: "" };

const finished = (round: number, extra: Partial<Race> = {}) =>
  makeRace({ round, date: at(-10 * DAY), status: "completed", results: results(20), ...extra });

function fakeAdapter(overrides: Record<string, unknown> = {}) {
  m.adapter = {
    fetchSchedule: async () => [finished(1), makeRace({ round: 2 })],
    fetchStandings: async () => [standing],
    fetchDrivers: async () => [driver],
    ...overrides,
  };
}

const down = async () => {
  throw new Error("upstream down");
};

const standingsData = () => tableRows(cachedStandings).map((r) => r.data);

beforeEach(async () => {
  resetDb();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  m.adapter = null;
  m.syncRaceDetails.mockClear();
  vi.stubGlobal("fetch", m.fetch.mockReset().mockRejectedValue(new Error("network down")));
  await seedRace("motogp", finished(1));
  await seedRace("motogp", makeRace({ round: 2 }));
  await db.insert(cachedStandings).values({ seriesSlug: "motogp", season: 2026, type: "driver", data: [standing] as never });
  await db.insert(cachedDrivers).values({ seriesSlug: "motogp", driverId: "d1", data: driver });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("syncSeries with partly failing sources", () => {
  it.each([
    ["fetchSchedule", "schedule"],
    ["fetchDrivers", "drivers"],
  ])("keeps stored data and reports the error when %s fails", async (method, label) => {
    fakeAdapter({ [method]: down });

    const result = await syncSeries("motogp", 2026);

    expect(result.errors).toEqual([expect.stringMatching(`^${label}:`)]);
    expect(storedRace("motogp", 1)?.results).toHaveLength(20);
    expect(standingsData()[0]).toEqual([standing]);
    expect(tableRows(cachedDrivers)).toHaveLength(1);
  });

  it.each([
    ["driver", "team"],
    ["team", "driver"],
  ])("keeps stored %s standings when only that request fails", async (broken, healthy) => {
    await db.insert(cachedStandings).values({ seriesSlug: "motogp", season: 2026, type: "team", data: [standing] as never });
    const newer = [{ ...standing, points: 125 }];
    fakeAdapter({
      fetchStandings: async (_season: number, type: string) => {
        if (type === broken) throw new Error("down");
        return newer;
      },
    });

    await syncSeries("motogp", 2026);

    const byType = Object.fromEntries(tableRows(cachedStandings).map((r) => [r.type, r.data]));
    expect(byType).toEqual({ [broken]: [standing], [healthy]: newer });
  });

  it("passes race detail failures on to the caller", async () => {
    fakeAdapter();
    m.syncRaceDetails.mockResolvedValueOnce({ synced: 0, errors: ["round 1: boom"] });

    expect((await syncSeries("motogp", 2026)).errors).toEqual(["round 1: boom"]);
  });

  it("saves the schedule even when everything else is down", async () => {
    fakeAdapter({ fetchSchedule: async () => [makeRace({ round: 3 })], fetchStandings: down, fetchDrivers: down });

    const result = await syncSeries("motogp", 2026);

    expect(storedRace("motogp", 3)).toBeDefined();
    expect(result.errors).toHaveLength(3);
  });

  it("does not overwrite a finished race's results with a shorter list", async () => {
    fakeAdapter({ fetchSchedule: async () => [finished(1, { results: results(3) }), makeRace({ round: 2 })] });

    await syncSeries("motogp", 2026);

    expect(storedRace("motogp", 1)?.results).toHaveLength(20);
  });

  it("applies a corrected classification of the same size", async () => {
    const corrected = [...results(20)].reverse();
    fakeAdapter({ fetchSchedule: async () => [finished(1, { results: corrected }), makeRace({ round: 2 })] });

    await syncSeries("motogp", 2026);

    expect(storedRace("motogp", 1)?.results?.[0].driverId).toBe("d19");
  });

  it("marks a round that left the calendar as cancelled and restores it when it returns", async () => {
    fakeAdapter({ fetchSchedule: async () => [finished(1)] });
    await syncScheduleOnly("motogp", 2026);
    vi.setSystemTime(NOW + 30 * MINUTE);
    await syncScheduleOnly("motogp", 2026);
    expect(storedRace("motogp", 2)?.status).toBe("cancelled");
    expect(storedRace("motogp", 2)?.missingSince).toBeUndefined();

    fakeAdapter();
    await syncScheduleOnly("motogp", 2026);
    expect(storedRace("motogp", 2)?.status).toBe("upcoming");
  });

  it("does not cancel a round on one partial calendar or on quick repeats of it", async () => {
    fakeAdapter({ fetchSchedule: async () => [finished(1)] });
    for (const minutes of [0, 1, 10, 24]) {
      vi.setSystemTime(NOW + minutes * MINUTE);
      await syncScheduleOnly("motogp", 2026);
      expect(storedRace("motogp", 2)).toMatchObject({ status: "upcoming", missingSince: NOW });
    }
  });

  it("does not cancel an upcoming season when only its first rounds are published", async () => {
    for (const round of [1, 2, 3, 4, 5]) await seedRace("motogp", makeRace({ round, date: at((100 + round) * 24 * HOUR) }), 2027);
    fakeAdapter({ fetchSchedule: async () => [makeRace({ round: 1, date: at(101 * 24 * HOUR) })] });

    await syncScheduleOnly("motogp", 2027);
    vi.setSystemTime(NOW + 30 * MINUTE);
    await syncScheduleOnly("motogp", 2027);

    const statuses = tableRows(cachedRaces).filter((r) => r.season === 2027).map((r) => (r.data as { status: string }).status);
    expect(statuses).toEqual(Array(5).fill("upcoming"));
  });

  it("starts counting again when the round came back in between", async () => {
    fakeAdapter({ fetchSchedule: async () => [finished(1)] });
    await syncScheduleOnly("motogp", 2026);

    fakeAdapter();
    vi.setSystemTime(NOW + 20 * MINUTE);
    await syncScheduleOnly("motogp", 2026);
    expect(storedRace("motogp", 2)?.missingSince).toBeUndefined();

    fakeAdapter({ fetchSchedule: async () => [finished(1)] });
    vi.setSystemTime(NOW + 40 * MINUTE);
    await syncSeries("motogp", 2026);
    expect(storedRace("motogp", 2)).toMatchObject({ status: "upcoming", missingSince: NOW + 40 * MINUTE });
  });

  it("keeps the stored schedule when the refresh throws", async () => {
    fakeAdapter({ fetchSchedule: down });

    await expect(syncScheduleOnly("motogp", 2026)).rejects.toThrow("upstream down");
    expect(tableRows(cachedRaces)).toHaveLength(2);
    expect(storedRace("motogp", 2)?.status).toBe("upcoming");
  });

  it("accepts a season that has no calendar yet", async () => {
    fakeAdapter({ fetchSchedule: async () => [] });

    await expect(syncScheduleOnly("motogp", 2027)).resolves.toBeUndefined();
  });

  it("keeps stored drivers when the source returns none", async () => {
    fakeAdapter({ fetchDrivers: async () => [] });

    await syncSeries("motogp", 2026);

    expect(tableRows(cachedDrivers)).toHaveLength(1);
  });
});

describe("upstream returning nothing", () => {
  it("does not cancel the MotoGP calendar when the MotoGP API is down", async () => {
    await syncScheduleOnly("motogp", 2026);

    expect(storedRace("motogp", 2)?.status).not.toBe("cancelled");
  });

  it("does not erase MotoGP standings when the MotoGP API is down", async () => {
    await syncSeries("motogp", 2026);

    expect(standingsData()[0]).toEqual([standing]);
  });

  it("does not erase standings when a source returns an empty list", async () => {
    fakeAdapter({ fetchStandings: async () => [] });

    await syncSeries("motogp", 2026);

    expect(standingsData()[0]).toEqual([standing]);
  });

  it("does not cancel a finished F1 race when Jolpica returns an empty result list", async () => {
    await seedRace("f1", finished(1));
    m.fetch.mockImplementation(async (url: string) => {
      if (url.includes("/2026.json")) {
        return Response.json({
          MRData: { RaceTable: { Races: [{
            season: "2026", round: "1", raceName: "Example Grand Prix", date: "2026-04-30", time: "12:00:00Z",
            Circuit: { circuitId: "x", circuitName: "X", Location: { lat: "0", long: "0", locality: "X", country: "X" } },
          }] } },
        });
      }
      if (url.includes("results.json")) return Response.json({ MRData: { total: "0", RaceTable: { Races: [] } } });
      return Response.json({ MRData: { StandingsTable: { StandingsLists: [] } } });
    });

    await syncScheduleOnly("f1", 2026);

    expect(storedRace("f1", 1)?.status).toBe("completed");
  });
});

describe("telling an outage from a season without data", () => {
  it("reports a dead MotoGP API as a failed sync", async () => {
    const result = await syncSeries("motogp", 2026);

    expect(result.failed).toBe(true);
    expect(result.errors.map((e) => e.split(":")[0])).toEqual(["schedule", "driver standings"]);
    expect(await syncScheduleOnly("motogp", 2026)).toBeTypeOf("string");
  });

  it("is a partial failure when one source still delivers", async () => {
    fakeAdapter({ fetchSchedule: async () => [], fetchStandings: down });

    const result = await syncSeries("motogp", 2026);

    expect(result.errors).toHaveLength(3);
    expect(result.failed).toBe(false);
  });

  it("accepts a new season that is still empty and fills it later", async () => {
    fakeAdapter({ fetchSchedule: async () => [], fetchStandings: async () => [], fetchDrivers: async () => [] });
    expect(await syncSeries("motogp", 2027)).toMatchObject({ errors: [], failed: false });
    const rows = () => tableRows(cachedStandings).filter((r) => r.season === 2027);
    expect(rows().map((r) => r.data)).toEqual([[], []]);

    fakeAdapter();
    await syncSeries("motogp", 2027);
    expect(rows().map((r) => r.data)).toEqual([[standing], [standing]]);
  });

  it("keeps a finished race that left the calendar and cancels only the missing one", async () => {
    await seedRace("motogp", makeRace({ round: 3 }));
    fakeAdapter({ fetchSchedule: async () => [makeRace({ round: 3 })] });

    await syncScheduleOnly("motogp", 2026);
    vi.setSystemTime(NOW + 30 * MINUTE);
    await syncScheduleOnly("motogp", 2026);

    expect([1, 2, 3].map((r) => storedRace("motogp", r)?.status)).toEqual(["completed", "cancelled", "upcoming"]);
    expect(storedRace("motogp", 1)?.results).toHaveLength(20);
  });
});

describe("MotoGP session times", () => {
  const event = (day: string, sessions: unknown) =>
    m.fetch.mockImplementation(async (url: string) => {
      if (url.endsWith("/results/seasons")) return Response.json([{ id: "s", year: 2026 }]);
      if (url.includes("/results/categories")) return Response.json([{ id: "c", name: "MotoGP" }]);
      if (url.includes("/results/events")) {
        return Response.json([{ id: "e", name: "GP", date_start: day, date_end: day, circuit: { id: "x", name: "X" }, country: { iso: "X", name: "X" } }]);
      }
      return sessions === "down" ? new Response("", { status: 500 }) : Response.json(sessions);
    });
  const at14 = (day: string) => [{ id: "1", type: "RAC", date: `${day}T14:30:00+02:00` }, { id: "2", type: "SPR", date: `${day}T10:00:00+02:00` }];

  it("keeps the stored times when the session request fails", async () => {
    event("2026-06-07", at14("2026-06-07"));
    await syncScheduleOnly("motogp", 2026);
    const known = storedRace("motogp", 1);

    event("2026-06-07", "down");
    await syncScheduleOnly("motogp", 2026);

    expect(storedRace("motogp", 1)?.sessions).toEqual(known?.sessions);
    expect(storedRace("motogp", 1)?.date).toBe("2026-06-07T14:30:00+02:00");
  });

  it("moves to the new day when the event was postponed", async () => {
    event("2026-06-07", at14("2026-06-07"));
    await syncScheduleOnly("motogp", 2026);

    event("2026-06-14", "down");
    await syncScheduleOnly("motogp", 2026);

    expect(storedRace("motogp", 1)?.date).toBe("2026-06-14T12:00:00Z");
  });

  it("replaces placeholder times with the real ones", async () => {
    event("2026-06-07", []);
    await syncScheduleOnly("motogp", 2026);

    event("2026-06-07", at14("2026-06-07"));
    await syncScheduleOnly("motogp", 2026);

    expect(storedRace("motogp", 1)?.date).toBe("2026-06-07T14:30:00+02:00");
    expect(storedRace("motogp", 1)?.sessionTimesEstimated).toBeUndefined();
  });
});

describe("syncCircuitData", () => {
  const circuit = {
    lengthKm: 5.793, officialLaps: 53, raceDistanceKm: 306.72, firstGrandPrix: 1950,
    fastestLap: null, trackImageUrl: "/monza.png", corners: 11,
    history: { tr: "tr", en: "en", sourceHash: "h1", links: [], updatedAt: "2026-01-01T00:00:00Z" },
  };
  const stored = () => tableRows<{ data: typeof circuit }>(cachedCircuits)[0]?.data;

  beforeEach(async () => {
    await db.insert(cachedCircuits).values({ seriesSlug: "f1", circuitId: "monza", data: circuit });
    m.scrapeF1CircuitData.mockReset().mockResolvedValue(null);
    m.scrapeCircuitHistory.mockReset().mockResolvedValue(null);
    m.summarize.mockReset().mockResolvedValue(null);
  });

  it("keeps stored circuit data when the scrapes return nothing", async () => {
    const result = await syncCircuitData(2026);

    expect(stored()).toEqual(circuit);
    expect(result.synced).toBe(0);
    expect(result.errors).toHaveLength(1);
  });

  it("keeps stored data and reports an error when a scrape throws", async () => {
    m.scrapeF1CircuitData.mockRejectedValue(new Error("blocked"));

    const result = await syncCircuitData(2026);

    expect(result.errors).toHaveLength(1);
    expect(stored()).toEqual(circuit);
  });

  it("keeps the old history text when the new one cannot be summarised", async () => {
    m.scrapeCircuitHistory.mockResolvedValue({ circuitName: "Monza", rawText: "new", sourceHash: "h2", links: [] });

    const result = await syncCircuitData(2026);

    expect(stored().history.en).toBe("en");
    expect(result.errors).toHaveLength(1);
  });
});
