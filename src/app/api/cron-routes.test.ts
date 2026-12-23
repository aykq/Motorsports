// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const m = vi.hoisted(() => ({
  fetch: vi.fn(),
  send: vi.fn(),
  logError: vi.fn(),
  syncActive: vi.fn(),
  syncSchedule: vi.fn(),
  syncCircuit: vi.fn(),
  syncDetails: vi.fn(),
}));

vi.mock("@/db", () => import("@/test/fake-db"));
vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn }));
vi.mock("web-push", () => ({ default: { setVapidDetails: vi.fn(), sendNotification: m.send } }));
vi.mock("@/lib/error-log", () => ({ logError: m.logError }));
vi.mock("@/lib/race-detail", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/race-detail")>();
  m.syncActive.mockImplementation(actual.syncActiveSessionData);
  m.syncDetails.mockImplementation(actual.syncRaceDetails);
  return { ...actual, syncActiveSessionData: m.syncActive, syncRaceDetails: m.syncDetails };
});
vi.mock("@/lib/sync", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/sync")>();
  m.syncSchedule.mockImplementation(actual.syncScheduleOnly);
  m.syncCircuit.mockImplementation(actual.syncCircuitData);
  return { ...actual, syncScheduleOnly: m.syncSchedule, syncCircuitData: m.syncCircuit };
});

import { failTable, resetDb, tableRows, db } from "@/test/fake-db";
import { HOUR, NOW, at, makeRace, seedRace, showNonF1, subscribe } from "@/test/fixtures";
import { cachedRaces, errorLog, sentNotifications } from "@/db/schema";
import { POST as sync } from "./sync/[series]/route";
import { POST as circuitData } from "./cron/circuit-data/route";
import { POST as news } from "./cron/news/route";
import { POST as notify } from "./cron/notify/route";
import { POST as raceDetails } from "./cron/race-details/route";
import { POST as sessionSync } from "./cron/session-sync/route";
import { POST as statusRefresh } from "./cron/status-refresh/route";
import { POST as send } from "./notifications/send/route";

const SECRET = "test-cron-secret";

function post(secret: string | null, body?: unknown): Request {
  return new Request("http://localhost/api", {
    method: "POST",
    headers: secret === null ? {} : { "x-cron-secret": secret },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const syncF1 = (req: Request, series = "f1") => sync(req as never, { params: Promise.resolve({ series }) });

const routes: Array<[string, number, (secret: string | null) => Promise<Response>]> = [
  ["sync", 401, (s) => syncF1(post(s))],
  ["circuit-data", 403, (s) => circuitData(post(s))],
  ["news", 403, (s) => news(post(s))],
  ["notify", 403, (s) => notify(post(s))],
  ["race-details", 403, (s) => raceDetails(post(s))],
  ["session-sync", 403, (s) => sessionSync(post(s))],
  ["status-refresh", 403, (s) => statusRefresh(post(s))],
  ["notifications/send", 403, (s) => send(post(s, { seriesSlug: "f1", title: "t", body: "b" }))],
];

const activeRace = () =>
  makeRace({ date: at(HOUR), sessions: [{ type: "practice1", date: at(-HOUR) }, { type: "race", date: at(HOUR) }] });

beforeEach(() => {
  resetDb();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  vi.stubEnv("CRON_SECRET", SECRET);
  vi.stubGlobal("fetch", m.fetch.mockReset().mockRejectedValue(new Error("network down")));
  m.send.mockReset().mockResolvedValue({});
  m.logError.mockReset();
  m.syncActive.mockClear();
  m.syncSchedule.mockClear();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe.each(routes)("%s secret check", (_name, status, call) => {
  beforeEach(async () => {
    await showNonF1(true);
    await subscribe("a", ["f1"]);
    await seedRace("f1", activeRace());
    await seedRace("motogp", activeRace());
    await db.insert(errorLog).values({ source: "old", severity: "warning", message: "m", createdAt: new Date(0) });
  });

  it.each([
    ["missing", null],
    ["empty", ""],
    ["wrong", "nope"],
    ["same length but wrong", "x".repeat(SECRET.length)],
  ])("rejects a %s secret without doing any work", async (_label, secret) => {
    const response = await call(secret);

    expect(response.status).toBe(status);
    expect(m.fetch).not.toHaveBeenCalled();
    expect(m.send).not.toHaveBeenCalled();
    expect(tableRows(sentNotifications)).toEqual([]);
    expect(tableRows(errorLog)).toHaveLength(1);
    expect(tableRows(cachedRaces)).toHaveLength(2);
  });

  it("rejects everything when CRON_SECRET is not configured", async () => {
    vi.stubEnv("CRON_SECRET", "");

    expect((await call("")).status).toBe(status);
    expect((await call("anything")).status).toBe(status);
    expect(m.fetch).not.toHaveBeenCalled();
    expect(m.send).not.toHaveBeenCalled();
  });
});

describe("/api/sync/[series]", () => {
  it("answers 500 and records the error for an unknown series", async () => {
    await showNonF1(true);

    const response = await syncF1(post(SECRET), "indycar");

    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ ok: false });
    expect(m.logError).toHaveBeenCalledWith(expect.objectContaining({ source: "api/sync", severity: "error" }));
  });

  it("does not scrape a hidden non-F1 series", async () => {
    const response = await syncF1(post(SECRET), "motogp");

    expect(response.status).toBe(200);
    expect(m.fetch).not.toHaveBeenCalled();
  });

  it("lists every failed source when the upstream is down", async () => {
    const { result } = await (await syncF1(post(SECRET))).json();

    expect(result.errors.map((e: string) => e.split(":")[0])).toEqual(["schedule", "driver standings", "team standings", "drivers"]);
  });

  it.fails("does not answer with a success status when every source failed", async () => {
    const response = await syncF1(post(SECRET));

    expect(response.ok).toBe(false);
  });

  it.fails("records an error when every source failed", async () => {
    await syncF1(post(SECRET));

    expect(m.logError).toHaveBeenCalled();
  });
});

describe("/api/cron/news", () => {
  it("fetches only F1 while other series are hidden", async () => {
    const { results } = await (await news(post(SECRET))).json();

    expect(Object.keys(results)).toEqual(["f1"]);
  });

  it.fails("does not report a series as ok when its article list could not be fetched", async () => {
    const { results } = await (await news(post(SECRET))).json();

    expect(results.f1).not.toBe("ok");
  });

  it.fails("does not answer with a success status when every series failed", async () => {
    const response = await news(post(SECRET));

    expect(response.ok).toBe(false);
  });
});

describe("/api/cron/notify", () => {
  it("answers 500 when the database is unavailable", async () => {
    failTable(cachedRaces);

    const response = await notify(post(SECRET));

    expect(response.status).toBe(500);
    expect(m.logError).toHaveBeenCalledWith(expect.objectContaining({ source: "cron/notify", severity: "error" }));
  });
});

describe("/api/cron/race-details", () => {
  it("answers 500 when the schedule cannot be read", async () => {
    failTable(cachedRaces);

    expect((await raceDetails(post(SECRET))).status).toBe(500);
  });

  it.fails("does not answer with a success status when every race failed", async () => {
    await seedRace("f1", makeRace({ date: at(-24 * HOUR) }));
    m.syncDetails.mockResolvedValueOnce({ synced: 0, errors: ["round 1: boom"] });

    const response = await raceDetails(post(SECRET));

    expect(response.ok).toBe(false);
  });

  it("has nothing to do before the first race", async () => {
    await seedRace("f1", makeRace());

    expect(await (await raceDetails(post(SECRET))).json()).toEqual({ ok: true, synced: 0 });
    expect(m.fetch).not.toHaveBeenCalled();
  });
});

describe("/api/cron/circuit-data", () => {
  const DAY = 24 * HOUR;
  const logs = () => tableRows(errorLog).map((r) => r.source);

  beforeEach(async () => {
    await db.insert(errorLog).values({ source: "old", severity: "warning", message: "m", createdAt: new Date(NOW - 30 * DAY - 1) });
    await db.insert(errorLog).values({ source: "recent", severity: "warning", message: "m", createdAt: new Date(NOW - 29 * DAY) });
  });

  it("returns the sync summary and drops error logs older than 30 days", async () => {
    m.syncCircuit.mockResolvedValueOnce({ synced: 2, skipped: 1, errors: [] });

    const response = await circuitData(post(SECRET));

    expect(await response.json()).toEqual({ ok: true, synced: 2, skipped: 1, errors: [] });
    expect(logs()).toEqual(["recent"]);
  });

  it("answers 500 and still cleans up when the sync throws", async () => {
    m.syncCircuit.mockRejectedValueOnce(new Error("boom"));

    const response = await circuitData(post(SECRET));

    expect(response.status).toBe(500);
    expect(logs()).toEqual(["recent"]);
    expect(m.logError).toHaveBeenCalledWith(expect.objectContaining({ source: "cron/circuit-data", severity: "error" }));
  });

  it.fails("does not answer with a success status when every circuit failed", async () => {
    m.syncCircuit.mockResolvedValueOnce({ synced: 0, skipped: 0, errors: ["monza: blocked"] });

    const response = await circuitData(post(SECRET));

    expect(response.ok).toBe(false);
  });
});

describe("/api/cron/session-sync", () => {
  it("syncs only races inside the weekend window", async () => {
    await seedRace("f1", activeRace());
    await seedRace("f1", makeRace({ round: 2, date: at(10 * 24 * HOUR) }));
    m.syncActive.mockResolvedValueOnce(true);

    const body = await (await sessionSync(post(SECRET))).json();

    expect(body).toMatchObject({ ok: true, active: 1 });
    expect(m.syncActive).toHaveBeenCalledTimes(1);
  });

  it("leaves hidden non-F1 series alone", async () => {
    await seedRace("motogp", activeRace());

    const body = await (await sessionSync(post(SECRET))).json();

    expect(body).toMatchObject({ active: 0 });
    expect(m.syncActive).not.toHaveBeenCalled();
  });

  it("carries on with the other races after one fails and reports the failure", async () => {
    await seedRace("f1", activeRace());
    await seedRace("f1", { ...activeRace(), round: 2 });
    m.syncActive.mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce(true);

    const body = await (await sessionSync(post(SECRET))).json();

    expect(m.syncActive).toHaveBeenCalledTimes(2);
    expect(body.errors).toEqual(["f1 R1: boom"]);
    expect(m.logError).toHaveBeenCalledWith(expect.objectContaining({ source: "cron/session-sync" }));
  });

  it.fails("does not answer with a success status when the race list cannot be read", async () => {
    failTable(cachedRaces);

    const response = await sessionSync(post(SECRET));

    expect(response.ok).toBe(false);
  });
});

describe("/api/cron/status-refresh", () => {
  beforeEach(async () => {
    await showNonF1(true);
    await seedRace("motogp", activeRace());
    await seedRace("wec", activeRace());
  });

  it("refreshes only status-driven series with an active weekend", async () => {
    await seedRace("gt3", activeRace());
    await seedRace("moto2", makeRace({ date: at(10 * 24 * HOUR) }));
    m.syncSchedule.mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined);

    const body = await (await statusRefresh(post(SECRET))).json();

    expect(body.refreshed).toEqual(["motogp", "wec"]);
  });

  it("carries on with the other series after one fails and reports the failure", async () => {
    m.syncSchedule.mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce(undefined);

    const body = await (await statusRefresh(post(SECRET))).json();

    expect(m.syncSchedule).toHaveBeenCalledTimes(2);
    expect(body.errors).toEqual(["motogp: boom"]);
    expect(m.logError).toHaveBeenCalledWith(expect.objectContaining({ source: "cron/status-refresh" }));
  });

  it.fails("does not answer with a success status when every series failed", async () => {
    m.syncSchedule.mockRejectedValueOnce(new Error("boom")).mockRejectedValueOnce(new Error("boom"));

    const response = await statusRefresh(post(SECRET));

    expect(response.ok).toBe(false);
  });

  it.fails("does not answer with a success status when the race list cannot be read", async () => {
    failTable(cachedRaces);

    const response = await statusRefresh(post(SECRET));

    expect(response.ok).toBe(false);
  });
});

describe("/api/notifications/send", () => {
  it("delivers to the series subscribers", async () => {
    await subscribe("a", ["f1"], { f1: [] });

    const response = await send(post(SECRET, { seriesSlug: "f1", title: "t", body: "b", url: "/f1" }));

    expect(await response.json()).toEqual({ sent: 1, failed: 0 });
  });

  it.each(["https://evil.example", "//evil.example"])("refuses the off-site link %s", async (url) => {
    await subscribe("a", ["f1"]);

    const response = await send(post(SECRET, { seriesSlug: "f1", title: "t", body: "b", url }));

    expect(response.status).toBe(400);
    expect(m.send).not.toHaveBeenCalled();
  });
});
