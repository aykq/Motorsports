// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const m = vi.hoisted(() => ({
  send: vi.fn(),
  logError: vi.fn(),
}));

vi.mock("@/db", () => import("@/test/fake-db"));
vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn }));
vi.mock("web-push", () => ({ default: { setVapidDetails: vi.fn(), sendNotification: m.send } }));
vi.mock("@/lib/error-log", () => ({ logError: m.logError }));

import { db, failTable, healTable, resetDb, tableRows } from "@/test/fake-db";
import { HOUR, MINUTE, NOW, at, makeRace, seedDetail, seedRace, showNonF1, subscribe, emptyDetail } from "@/test/fixtures";
import { cachedRaces, notificationLog, pushSubscriptions, sentNotifications, users } from "@/db/schema";
import { getCancelledRaceOverrides } from "@/lib/adapters/f1/cancelled-races";
import { notifySessions } from "./notify-sessions";
import type { Race, RaceSession } from "@/types/series";

const finishers = Array.from({ length: 20 }, (_, i) => ({ position: i + 1 })) as never;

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

  it("names the real minutes left and expires at the session start", async () => {
    await seedRace("f1", raceWith("race", 19 * MINUTE));

    await notifySessions();

    expect(payloads()[0]).toMatchObject({ title: expect.stringContaining("19 dakika sonra"), tag: "f1-2026-1-race" });
    expect(payloads()[0]).not.toHaveProperty("ttl");
    expect(m.send.mock.calls[0][2]).toMatchObject({ TTL: 19 * 60 });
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

  it("waits until the F1 race results are stored and links to the race page", async () => {
    await seedRace("f1", raceWith("race", -2 * HOUR, { round: 7 }));

    expect(await results()).toEqual([]);

    resetRaces();
    await seedRace("f1", raceWith("race", -2 * HOUR, { round: 7, results: finishers }));
    expect(await results()).toEqual(["[f1 R7 race] results"]);
    expect(payloads().at(-1)?.url).toBe("/f1/races/7?year=2026");
  });

  it("waits for the F1 session-sync completeness flag", async () => {
    await seedRace("f1", raceWith("qualifying", -2 * HOUR));
    await seedDetail(1, emptyDetail({ qualifyingComplete: true }));

    expect(await results()).toEqual(["[f1 R1 qualifying] results"]);
  });

  it.each(["qualifyingReady", "sprintReady"] as const)("announces F1 results on %s hours before the official source", async (flag) => {
    const type = flag === "sprintReady" ? "sprint" : "qualifying";
    await seedRace("f1", raceWith(type, -5 * HOUR));
    await seedDetail(1, emptyDetail({ [flag]: true }));

    expect(await results()).toEqual([`[f1 R1 ${type}] results`]);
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

  it("never announces results before the session starts, even if results are stored", async () => {
    await seedRace("f1", raceWith("race", 30 * MINUTE, { results: finishers }));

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

describe("results wording per subscriber", () => {
  const results = [
    { position: 1, driverId: "norris", driverName: "Lando Norris", status: "Finished", points: 25 },
    { position: 2, driverId: "max_verstappen", driverName: "Max Verstappen", status: "Finished", points: 18 },
    ...Array.from({ length: 18 }, (_, i) => ({ position: i + 3, driverId: `d${i}`, driverName: `D ${i}`, status: "Finished", points: 0 })),
  ] as never;

  const viewer = (favoriteDriver: string | null, hideResults = false, language = "tr") =>
    db.insert(users).values({ id: "u1", email: "a@test.local", favoriteDriver, hideResults, language, status: "approved", role: "user" });

  beforeEach(() => seedRace("f1", raceWith("race", -2 * HOUR, { results })));

  it.each([
    ["max_verstappen", "Race: Verstappen finished P2", "+18 points"],
    [null, "Race results are in", "Example Grand Prix"],
  ])("writes in English for an English user with favourite %s", async (favorite, title, body) => {
    await viewer(favorite, false, "en");

    await notifySessions();

    expect(payloads()[0].title).toContain(title);
    expect(payloads()[0].body).toContain(body);
  });

  it("announces the start in English too", async () => {
    resetRaces();
    await seedRace("f1", raceWith("qualifying", 15 * MINUTE));
    await viewer(null, false, "en");

    await notifySessions();

    expect(payloads()[0].title).toContain("Qualifying starts in 15 minutes");
  });

  it("names the favourite driver's finish and points", async () => {
    await viewer("max_verstappen");

    await notifySessions();

    expect(payloads()[0].title).toContain("Verstappen 2. bitirdi");
    expect(payloads()[0].body).toContain("+18 puan");
    expect(payloads()[0]).not.toHaveProperty("personal");
  });

  it.each([
    ["results are hidden", "max_verstappen", true],
    ["there is no favourite", null, false],
    ["the favourite did not take part", "someone_else", false],
  ])("keeps the general message when %s", async (_label, favorite, hide) => {
    await viewer(favorite, hide);

    await notifySessions();

    expect(payloads()[0].title).toContain("Sonuçları Açıklandı");
    expect(JSON.stringify(payloads()[0])).not.toMatch(/Verstappen|Norris/);
  });

  it("still sends the general message when the preferences cannot be read", async () => {
    await viewer("max_verstappen");
    failTable(users);

    await notifySessions();

    expect(payloads()[0].title).toContain("Sonuçları Açıklandı");
    healTable(users);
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

  it("retries a notification whose send failed", async () => {
    await subscribe("a", ["f1"]);
    await seedRace("f1", raceWith("race", 60 * MINUTE));
    failTable(pushSubscriptions);
    await notifySessions();
    healTable(pushSubscriptions);

    vi.setSystemTime(NOW + 5 * MINUTE);
    await notifySessions();

    expect(m.send).toHaveBeenCalledTimes(1);
  });

  it("retries when the push service rejected every subscriber", async () => {
    await subscribe("a", ["f1"]);
    await seedRace("f1", raceWith("race", 60 * MINUTE));
    m.send.mockRejectedValueOnce(Object.assign(new Error("unavailable"), { statusCode: 503 }));
    await notifySessions();

    vi.setSystemTime(NOW + 5 * MINUTE);
    await notifySessions();

    expect(m.send).toHaveBeenCalledTimes(2);
  });
});

describe("retries after a partly failed delivery", () => {
  const endpoints = () => m.send.mock.calls.map((c) => (c[0] as { endpoint: string }).endpoint);
  const run = (minutes: number) => {
    vi.setSystemTime(NOW + minutes * MINUTE);
    return notifySessions();
  };
  const failFor = (broken: string, statusCode?: number) =>
    m.send.mockImplementation(async ({ endpoint }: { endpoint: string }) => {
      if (endpoint === broken) throw Object.assign(new Error("push failed"), { statusCode });
    });

  beforeEach(async () => {
    resetDb();
    await subscribe("ok", ["f1", "motogp"]);
    await subscribe("busy", ["f1", "motogp"]);
    await seedRace("f1", raceWith("race", 60 * MINUTE));
  });

  it.each([503, 429, undefined])("repeats only the subscriber that failed with %s, and only until it succeeds", async (status) => {
    failFor("busy", status);
    const first = await run(0);
    expect(first.sent).toHaveLength(1);
    expect(first.errors).toHaveLength(1);

    m.send.mockReset().mockResolvedValue({});
    await run(4);
    await run(5);

    expect(endpoints()).toEqual(["busy"]);
  });

  it("repeats once when two retry runs overlap", async () => {
    failFor("busy", 503);
    await run(0);
    m.send.mockReset().mockResolvedValue({});

    vi.setSystemTime(NOW + 5 * MINUTE);
    const runs = await Promise.all([notifySessions(), notifySessions()]);

    expect(endpoints()).toEqual(["busy"]);
    expect(runs.flatMap((r) => r.sent)).toHaveLength(1);
  });

  it("keeps the retry when it fails again and drops it after the window", async () => {
    failFor("busy", 503);
    await run(0);
    await run(4);
    m.send.mockReset().mockResolvedValue({});

    await run(6);
    expect(endpoints()).toEqual([]);
  });

  it("keeps the retry when the subscribers cannot be read", async () => {
    failFor("busy", 503);
    await run(0);
    failTable(pushSubscriptions);
    await run(3);
    healTable(pushSubscriptions);
    m.send.mockReset().mockResolvedValue({});

    await run(5);

    expect(endpoints()).toEqual(["busy"]);
  });

  it.each([400, 403, 410])("does not repeat a send refused with %s", async (status) => {
    failFor("busy", status);
    await run(0);
    m.send.mockReset().mockResolvedValue({});

    await run(5);

    expect(m.send).not.toHaveBeenCalled();
  });

  it("does not repeat the delivery when expired subscriptions cannot be removed", async () => {
    failFor("busy", 410);
    const remove = vi.spyOn(db, "delete").mockImplementation(() => {
      throw new Error("db down");
    });
    await run(0);
    remove.mockRestore();
    m.send.mockReset().mockResolvedValue({});

    await run(5);

    expect(endpoints()).not.toContain("ok");
  });

  it("retries results without sending them to someone who subscribed later", async () => {
    tableRows(cachedRaces).length = 0;
    await showNonF1(true);
    await seedRace("motogp", raceWith("race", -4 * HOUR));
    failFor("busy", 503);
    await run(0);
    await run(5);
    expect(tableRows(notificationLog)).toHaveLength(1);
    await subscribe("late", ["motogp"]);
    m.send.mockReset().mockResolvedValue({});

    await run(20 * 60);

    expect(endpoints()).toEqual(["busy"]);
  });
});

describe("notifications recorded before the session time was part of the key", () => {
  const legacy = (notifType: string, sentAt: number) =>
    db.insert(sentNotifications).values({ seriesSlug: "motogp", season: 2026, round: 1, sessionType: "race", notifType, sentAt: new Date(sentAt) });

  beforeEach(() => showNonF1(true));

  it.each([
    ["pre_1h", 60 * MINUTE, NOW - 5 * MINUTE],
    ["results", -20 * HOUR, NOW - 16 * HOUR],
  ])("does not send %s again", async (type, offset, sentAt) => {
    await legacy(type, sentAt);
    await seedRace("motogp", raceWith("race", offset));

    await notifySessions();

    expect(m.send).not.toHaveBeenCalled();
  });

  it("announces a session that was postponed after the recorded send", async () => {
    await legacy("pre_1h", NOW - 24 * HOUR);
    await seedRace("motogp", raceWith("race", 60 * MINUTE));

    await notifySessions();

    expect(m.send).toHaveBeenCalledTimes(1);
  });
});

describe("cancelled, postponed and long races", () => {
  it("sends no results again when the start time is corrected afterwards", async () => {
    await showNonF1(true);
    await seedRace("motogp", raceWith("race", -4 * HOUR));
    await notifySessions();

    resetRaces();
    await seedRace("motogp", raceWith("race", -5 * HOUR));
    vi.setSystemTime(NOW + 5 * MINUTE);
    await notifySessions();

    expect(m.send).toHaveBeenCalledTimes(1);
  });

  it("sends nothing for a cancelled race", async () => {
    const [cancelled] = getCancelledRaceOverrides(2026);
    vi.setSystemTime(new Date(cancelled.date).getTime() - HOUR);
    await seedRace("f1", cancelled);

    await notifySessions();

    expect(m.send).not.toHaveBeenCalled();
  });

  it("announces a rescheduled session again for its new time", async () => {
    await seedRace("f1", raceWith("race", 60 * MINUTE));
    await notifySessions();

    resetRaces();
    await seedRace("f1", raceWith("race", 25 * HOUR));
    vi.setSystemTime(NOW + 24 * HOUR);
    await notifySessions();

    expect(m.send).toHaveBeenCalledTimes(2);
  });

  it("does not announce Qatar 1812 km results while the race is still running", async () => {
    await showNonF1(true);
    await seedRace("wec", raceWith("race", -4 * HOUR, { name: "Qatar 1812 km" }));

    const { sent } = await notifySessions();

    expect(sent).toEqual([]);
  });
});

function resetRaces() {
  tableRows(cachedRaces).length = 0;
}
