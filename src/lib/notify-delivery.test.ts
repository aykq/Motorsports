// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const m = vi.hoisted(() => ({
  send: vi.fn(),
  isMScomF1RaceFinished: vi.fn(),
  logError: vi.fn(),
}));

vi.mock("@/db", () => import("@/test/fake-db"));
vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn }));
vi.mock("web-push", () => ({ default: { setVapidDetails: vi.fn(), sendNotification: m.send } }));
vi.mock("@/lib/adapters/f1/motorsport-com-scraper", () => ({ isMScomF1RaceFinished: m.isMScomF1RaceFinished }));
vi.mock("@/lib/error-log", () => ({ logError: m.logError }));

import { failTable, healTable, resetDb, tableRows } from "@/test/fake-db";
import { HOUR, MINUTE, NOW, at, makeRace, seedDetail, seedRace, showNonF1, subscribe, emptyDetail } from "@/test/fixtures";
import { cachedRaces, pushSubscriptions } from "@/db/schema";
import { getCancelledRaceOverrides } from "@/lib/adapters/f1/cancelled-races";
import { notifySessions } from "./notify-sessions";
import type { Race, RaceSession } from "@/types/series";

const payloads = () => m.send.mock.calls.map((c) => JSON.parse(c[1] as string) as { title: string; body: string; url: string });

function raceWith(type: RaceSession["type"], offsetMs: number, overrides: Partial<Race> = {}): Race {
  const date = at(offsetMs);
  return makeRace({ date: type === "race" ? date : at(offsetMs + 48 * HOUR), sessions: [{ type, date }], ...overrides });
}

beforeEach(async () => {
  resetDb();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  m.send.mockReset().mockResolvedValue({});
  m.isMScomF1RaceFinished.mockReset().mockResolvedValue(false);
  await subscribe("https://push.example/a", ["f1", "motogp", "wec", "gt3"], {
    motogp: ["practice1", "qualifying", "sprint", "race"],
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("pre-session notification windows", () => {
  it.each([
    [66, []],
    [65, ["pre_1h"]],
    [55, ["pre_1h"]],
    [54, []],
    [21, []],
    [20, ["pre_15m"]],
    [10, ["pre_15m"]],
    [9, []],
    [7, []],
    [6, ["start"]],
    [-4, ["start"]],
    [-5, []],
  ])("a session starting in %i minutes produces %j", async (minutes, expected) => {
    await seedRace("f1", raceWith("qualifying", minutes * MINUTE));

    const { sent } = await notifySessions();

    expect(sent.map((s) => s.split(" ").at(-1)).filter((s) => s !== "results")).toEqual(expected);
  });

  it("sends each notification once across repeated cron runs", async () => {
    await seedRace("f1", raceWith("race", 60 * MINUTE));

    await notifySessions();
    vi.setSystemTime(NOW + 5 * MINUTE);
    await notifySessions();

    expect(m.send).toHaveBeenCalledTimes(1);
  });

  it("sends once when two cron runs overlap", async () => {
    await seedRace("f1", raceWith("race", 60 * MINUTE));

    await Promise.all([notifySessions(), notifySessions()]);

    expect(m.send).toHaveBeenCalledTimes(1);
  });

  it("sends the three stages of one session separately", async () => {
    await seedRace("f1", raceWith("race", 60 * MINUTE));

    for (const minutes of [0, 45, 60]) {
      vi.setSystemTime(NOW + minutes * MINUTE);
      await notifySessions();
    }

    expect(payloads().map((p) => p.url)).toEqual(["/f1", "/f1", "/f1"]);
    expect(new Set(payloads().map((p) => p.title)).size).toBe(3);
  });

  it("skips non-F1 series while they are hidden and includes them once enabled", async () => {
    await seedRace("motogp", raceWith("race", 60 * MINUTE));

    await notifySessions();
    expect(m.send).not.toHaveBeenCalled();

    await showNonF1(true);
    await notifySessions();
    expect(m.send).toHaveBeenCalledTimes(1);
  });
});

describe("results notifications", () => {
  beforeEach(async () => {
    await showNonF1(true);
  });

  const results = async () => (await notifySessions()).sent.filter((s) => s.endsWith("results"));

  it("waits for the F1 race to be reported finished and links to the race page", async () => {
    await seedRace("f1", raceWith("race", -2 * HOUR, { round: 7 }));

    expect(await results()).toEqual([]);

    m.isMScomF1RaceFinished.mockResolvedValue(true);
    expect(await results()).toEqual(["[f1 R7 race] results"]);
    expect(payloads().at(-1)?.url).toBe("/f1/races/7");
  });

  it("waits for the F1 session-sync completeness flag", async () => {
    await seedRace("f1", raceWith("qualifying", -2 * HOUR));
    await seedDetail(1, emptyDetail({ qualifyingComplete: true }));

    expect(await results()).toEqual(["[f1 R1 qualifying] results"]);
  });

  it("sends results once when two cron runs overlap", async () => {
    await seedRace("motogp", raceWith("race", -4 * HOUR));

    await Promise.all([notifySessions(), notifySessions()]);

    expect(m.send).toHaveBeenCalledTimes(1);
  });

  it("announces the results of each session in a weekend", async () => {
    await seedRace("motogp", raceWith("race", -4 * HOUR, { sessions: [{ type: "qualifying", date: at(-5 * HOUR) }, { type: "race", date: at(-4 * HOUR) }] }));

    await notifySessions();

    expect(await results()).toEqual([]);
    expect(m.send).toHaveBeenCalledTimes(2);
  });

  it("never announces results before the session starts, even if the scraper says finished", async () => {
    m.isMScomF1RaceFinished.mockResolvedValue(true);
    await seedRace("f1", raceWith("race", 30 * MINUTE));

    expect(await results()).toEqual([]);
  });

  it.each([
    ["qualifying", 59, false],
    ["qualifying", 61, true],
    ["sprint", 74, false],
    ["sprint", 76, true],
  ] as const)("MotoGP %s results %i minutes after the start: %s", async (type, minutes, announced) => {
    await seedRace("motogp", raceWith(type, -minutes * MINUTE));

    expect((await results()).length).toBe(announced ? 1 : 0);
  });

  it.each([
    [3 * HOUR - MINUTE, false],
    [3 * HOUR + MINUTE, true],
    [32 * HOUR - MINUTE, true],
    [32 * HOUR + MINUTE, false],
  ])("MotoGP race results %i ms after the start: %s", async (elapsed, announced) => {
    await seedRace("motogp", raceWith("race", -elapsed));

    expect((await results()).length).toBe(announced ? 1 : 0);
  });

  it("uses the duration in the name for endurance races", async () => {
    await seedRace("gt3", raceWith("race", -4 * HOUR, { name: "Spa 24 Hours" }));
    await seedRace("wec", raceWith("race", -4 * HOUR, { name: "6 Hours of Imola" }));

    expect(await results()).toEqual([]);

    vi.setSystemTime(NOW + 4 * HOUR + MINUTE);
    expect(await results()).toEqual(["[wec R1 race] results"]);
  });
});

describe("subscriber filtering and delivery", () => {
  const endpoints = () => m.send.mock.calls.map((c) => (c[0] as { endpoint: string }).endpoint);

  beforeEach(() => resetDb());

  it("respects the series and session preferences", async () => {
    await subscribe("defaults", ["f1"]);
    await subscribe("practice-only", ["f1"], { f1: ["practice1"] });
    await subscribe("other-series", ["motogp"]);
    await seedRace("f1", raceWith("race", 60 * MINUTE));

    await notifySessions();

    expect(endpoints()).toEqual(["defaults"]);
  });

  it("sends practice notifications only to those who asked for them", async () => {
    await subscribe("defaults", ["f1"]);
    await subscribe("practice-only", ["f1"], { f1: ["practice1"] });
    await seedRace("f1", raceWith("practice1", 60 * MINUTE));

    await notifySessions();

    expect(endpoints()).toEqual(["practice-only"]);
  });

  it("removes expired subscriptions and keeps ones that failed temporarily", async () => {
    await subscribe("gone", ["f1"]);
    await subscribe("missing", ["f1"]);
    await subscribe("busy", ["f1"]);
    await subscribe("ok", ["f1"]);
    m.send.mockImplementation(async ({ endpoint }: { endpoint: string }) => {
      const status = { gone: 410, missing: 404, busy: 500 }[endpoint];
      if (status) throw Object.assign(new Error("push failed"), { statusCode: status });
    });
    await seedRace("f1", raceWith("race", 60 * MINUTE));

    await notifySessions();

    expect(tableRows(pushSubscriptions).map((r) => r.endpoint)).toEqual(["busy", "ok"]);
  });

  it("reports a failed send and still sends the other sessions", async () => {
    await subscribe("a", ["f1"]);
    await seedRace("f1", raceWith("race", 60 * MINUTE, { round: 1 }));
    await seedRace("f1", raceWith("race", 15 * MINUTE, { round: 2 }));
    failTable(pushSubscriptions);

    const failed = await notifySessions();

    expect(failed.errors).toHaveLength(2);
    expect(failed.sent).toEqual([]);
    healTable(pushSubscriptions);
  });

  it.fails("retries a notification whose send failed", async () => {
    await subscribe("a", ["f1"]);
    await seedRace("f1", raceWith("race", 60 * MINUTE));
    failTable(pushSubscriptions);
    await notifySessions();
    healTable(pushSubscriptions);

    vi.setSystemTime(NOW + 5 * MINUTE);
    await notifySessions();

    expect(m.send).toHaveBeenCalledTimes(1);
  });

  it.fails("retries when the push service rejected every subscriber", async () => {
    await subscribe("a", ["f1"]);
    await seedRace("f1", raceWith("race", 60 * MINUTE));
    m.send.mockRejectedValueOnce(Object.assign(new Error("unavailable"), { statusCode: 503 }));
    await notifySessions();

    vi.setSystemTime(NOW + 5 * MINUTE);
    await notifySessions();

    expect(m.send).toHaveBeenCalledTimes(2);
  });
});

describe("cancelled, postponed and long races", () => {
  it.fails("sends nothing for a cancelled race", async () => {
    const [cancelled] = getCancelledRaceOverrides(2026);
    vi.setSystemTime(new Date(cancelled.date).getTime() - HOUR);
    await seedRace("f1", cancelled);

    await notifySessions();

    expect(m.send).not.toHaveBeenCalled();
  });

  it.fails("announces a rescheduled session again for its new time", async () => {
    await seedRace("f1", raceWith("race", 60 * MINUTE));
    await notifySessions();

    resetRaces();
    await seedRace("f1", raceWith("race", 25 * HOUR));
    vi.setSystemTime(NOW + 24 * HOUR);
    await notifySessions();

    expect(m.send).toHaveBeenCalledTimes(2);
  });

  it.fails("does not announce Qatar 1812 km results while the race is still running", async () => {
    await showNonF1(true);
    await seedRace("wec", raceWith("race", -4 * HOUR, { name: "Qatar 1812 km" }));

    const { sent } = await notifySessions();

    expect(sent).toEqual([]);
  });
});

function resetRaces() {
  tableRows(cachedRaces).length = 0;
}
