// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const m = vi.hoisted(() => {
  const source = () => vi.fn();
  return {
    summarizeRace: vi.fn(),
    jolpica: {
      jolpicaFetchSchedule: source(),
      jolpicaFetchResults: source(),
      jolpicaFetchRaceResults: source(),
      jolpicaFetchDrivers: source(),
      jolpicaFetchDriverStandings: source(),
      jolpicaFetchTeamStandings: source(),
      jolpicaFetchCircuits: source(),
      jolpicaFetchPitStops: source(),
      jolpicaFetchRoundDriverStandings: source(),
      jolpicaFetchRoundTeamStandings: source(),
      jolpicaFetchQualifyingResults: source(),
      jolpicaFetchSprintResults: source(),
    },
    openf1: {
      findOpenF1AllSessionKeys: source(),
      fetchOpenF1Stints: source(),
      fetchOpenF1RaceControl: source(),
      fetchOpenF1PracticeResults: source(),
      fetchOpenF1QualifyingResults: source(),
      fetchOpenF1SprintResults: source(),
      fetchOpenF1RaceResults: source(),
      fetchLatestOpenF1Drivers: source(),
      fetchOpenF1Meetings: source(),
      fetchOpenF1Sessions: source(),
      OpenF1NoDataError: class extends Error {},
    },
    mscom: {
      scrapeF1RaceResults: source(),
      scrapeF1RaceStints: source(),
      scrapeF1PracticeResults: source(),
      scrapeF1QualifyingResults: source(),
      scrapeF1SprintResults: source(),
    },
  };
});

vi.mock("@/db", () => import("@/test/fake-db"));
vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/adapters/f1/jolpica", () => m.jolpica);
vi.mock("@/lib/adapters/f1/openf1", () => m.openf1);
vi.mock("@/lib/adapters/f1/motorsport-com-scraper", () => m.mscom);
vi.mock("@/lib/weather", () => ({ fetchRaceWeather: vi.fn(async () => []) }));
vi.mock("@/lib/gemini", () => ({ translateRaceControlMessages: vi.fn(async () => []), summarizeRace: m.summarizeRace }));
vi.mock("@/lib/error-log", () => ({ logError: vi.fn() }));

import { resetDb } from "@/test/fake-db";
import { HOUR, NOW, at, emptyDetail, makeRace, seedDetail, storedDetail, seedRace, storedRace } from "@/test/fixtures";
import { syncActiveSessionData, syncRaceDetails } from "./race-detail";
import { f1Adapter } from "./adapters/f1";
import type { Race, RaceResult } from "@/types/series";


import { db as fdb, tableRows } from "@/test/fake-db";
import { cachedRaces } from "@/db/schema";
import { syncScheduleOnly } from "./sync";
import { translateRaceControlMessages } from "@/lib/gemini";
import type { Standing } from "@/types/series";
const DAY = 24 * HOUR;
const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ position: i + 1, driverId: `d${i}`, driverName: `D N${i}`, driverNumber: i + 2, team: "T", q1: "1:20.0", q2: "1:19.0", q3: i < 10 ? "1:18.0" : undefined, laps: 50, points: 0, status: "Finished" }) as unknown as RaceResult);
beforeEach(() => { vi.useFakeTimers({ now: NOW, shouldAdvanceTime: true, advanceTimeDelta: 500 }); resetDb();
  for (const g of [m.jolpica, m.openf1, m.mscom]) for (const [k, f] of Object.entries(g)) if (k !== "OpenF1NoDataError") (f as ReturnType<typeof vi.fn>).mockReset().mockResolvedValue([]);
  m.openf1.findOpenF1AllSessionKeys.mockResolvedValue(new Map()); m.summarizeRace.mockReset(); vi.mocked(translateRaceControlMessages).mockReset().mockResolvedValue([]); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("stored race data", () => {
  it("one failed DB read must not wipe stored session results", async () => {
    const race = makeRace({ date: at(DAY), sessions: [{ type: "practice1", date: at(-20 * HOUR) }, { type: "sprintQuali", date: at(-15 * HOUR) }, { type: "qualifying", date: at(-2 * HOUR) }, { type: "race", date: at(DAY) }] });
    await seedRace("f1", race);
    await seedDetail(1, emptyDetail({ practice1Results: rows(22) as never, sprintQualiResults: rows(22) as never, practice1Complete: true, sprintQualiComplete: true }));
    m.jolpica.jolpicaFetchQualifyingResults.mockResolvedValue(rows(22));
    vi.spyOn(fdb.query.cachedRaceDetails, "findFirst").mockRejectedValueOnce(new Error("timeout exceeded when trying to connect"));
    await syncActiveSessionData("f1", 2026, race).catch(() => {});
    expect(storedDetail(1)!.practice1Results).toHaveLength(22);
    expect(storedDetail(1)!.sprintQualiResults).toHaveLength(22);
  });
  it("a mid-season cancellation marks the cancelled race, not the finale", async () => {
    const names = ["Alpha", "Beta", "Gamma", "Delta"];
    const mk = (n: string, round: number, d: number) => makeRace({ round, name: n, circuitId: n, date: at(d * DAY), ...(d < 0 ? { status: "completed" as const, results: rows(20) } : {}) });
    for (const [i, n] of names.entries()) await seedRace("f1", mk(n, i + 1, i * 14 - 10));
    const after = [mk("Alpha", 1, -10), mk("Gamma", 2, 18), mk("Delta", 3, 32)];
    vi.spyOn(f1Adapter, "fetchSchedule").mockImplementation(async () => structuredClone(after));
    await syncScheduleOnly("f1", 2026); vi.setSystemTime(NOW + HOUR); await syncScheduleOnly("f1", 2026);
    const cancelled = tableRows<{ data: Race }>(cachedRaces).filter((r) => r.data.status === "cancelled").map((r) => r.data.name);
    expect(cancelled).toEqual(["Beta"]);
    expect([1, 2, 3].map((r) => storedRace("f1", r)?.name)).toEqual(["Alpha", "Gamma", "Delta"]);
    expect(storedRace("f1", 4)).toBeUndefined();

    const all = names.map((n, i) => mk(n, i + 1, i * 14 - 10));
    vi.mocked(f1Adapter.fetchSchedule).mockImplementation(async () => structuredClone(all));
    await syncScheduleOnly("f1", 2026);
    expect([1, 2, 3, 4].map((r) => `${storedRace("f1", r)?.name} ${storedRace("f1", r)?.status}`)).toEqual(["Alpha completed", "Beta upcoming", "Gamma upcoming", "Delta upcoming"]);
    expect(tableRows(cachedRaces)).toHaveLength(4);
  });
  it("results and session details follow a race whose round number changes", async () => {
    const mk = (n: string, round: number, d: number, count: number) => makeRace({ round, name: n, circuitId: n, date: at(d * DAY), status: "completed", results: rows(count) });
    await seedRace("f1", makeRace({ round: 1, name: "Off", circuitId: "Off", date: at(-40 * DAY), status: "cancelled" }));
    await seedRace("f1", mk("Beta", 2, -20, 22)); await seedRace("f1", mk("Gamma", 3, -10, 21));
    await seedDetail(2, emptyDetail({ recap: { tr: "beta", en: "beta", sourceHash: "x" } } as never)); await seedDetail(3, emptyDetail({ recap: { tr: "gamma", en: "gamma", sourceHash: "x" } } as never));
    vi.spyOn(f1Adapter, "fetchSchedule").mockImplementation(async () => [mk("Beta", 1, -20, 0), mk("Gamma", 2, -10, 0)]);
    await syncScheduleOnly("f1", 2026);
    expect([1, 2].map((r) => [storedRace("f1", r)?.name, storedRace("f1", r)?.results?.length, storedDetail(r)?.recap?.tr])).toEqual([["Beta", 22, "beta"], ["Gamma", 21, "gamma"]]);
    expect(tableRows<{ round: number; data: Race }>(cachedRaces).find((r) => r.data.name === "Off")).toMatchObject({ round: 950, data: { status: "cancelled", round: 950 } });
    expect(storedDetail(3)).toBeUndefined();
  });
  it("sprint translations must not stay on the race's events", async () => {
    const race = makeRace({ date: at(-2 * HOUR), status: "completed", results: rows(20), sessions: [{ type: "race", date: at(-2 * HOUR) }] });
    await seedRace("f1", race);
    await seedDetail(1, emptyDetail({ raceControl: [{ category: "O", message: "SPRINT A" }, { category: "O", message: "SPRINT B" }], raceControlTr: ["SPRINT A tr", "SPRINT B tr"], sprintComplete: true }));
    m.openf1.findOpenF1AllSessionKeys.mockResolvedValue(new Map([["race", 9]]));
    m.openf1.fetchOpenF1RaceControl.mockResolvedValue([{ category: "O", message: "RACE X" }]);
    m.mscom.scrapeF1RaceStints.mockResolvedValue([{ driverNumber: 2, compound: "SOFT", lapStart: 1, lapEnd: 5, tyreAgeAtStart: 0 }]);
    vi.mocked(translateRaceControlMessages).mockImplementation(async (x) => x.map((s) => s + " tr"));
    await syncActiveSessionData("f1", 2026, race); await syncRaceDetails("f1", 2026, [race]);
    expect(storedDetail(1)!.raceControl.map((e) => e.message)).toEqual(["RACE X"]);
    expect(storedDetail(1)!.raceControlTr).toEqual(["RACE X tr"]);
  });
  it("standings that only include the sprint are not final", async () => {
    const st = (p: number) => [{ position: 1, points: p, wins: 0 }] as Standing[];
    const mk = (round: number, d: number) => makeRace({ round, date: at(d * DAY), status: "completed", results: rows(20).map((r, i) => ({ ...r, points: i ? 0 : 101 })), sessions: [{ type: "sprint", date: at((d - 1) * DAY) }, { type: "race", date: at(d * DAY) }] });
    const done = { raceControlFetched: true, stintsFetched: true, sprintComplete: true };
    await seedDetail(1, emptyDetail({ ...done, driverStandingsAfter: st(1000) })); await seedDetail(2, emptyDetail(done));
    m.jolpica.jolpicaFetchRoundDriverStandings.mockResolvedValue(st(1036));
    await syncRaceDetails("f1", 2026, [mk(1, -14), mk(2, -1)]);
    m.jolpica.jolpicaFetchRoundDriverStandings.mockResolvedValue(st(1137));
    await syncRaceDetails("f1", 2026, [mk(1, -14), mk(2, -1)]);
    expect(storedDetail(2)!.driverStandingsAfter[0].points).toBe(1137);
  });
  describe("a result that changed after the standings were stored", () => {
    const st = (points: Record<string, number>) => Object.entries(points).map(([id, p], i) => ({ position: i + 1, points: p, wins: 0, driver: { id } })) as Standing[];
    const res = (points: Record<string, number>) => Object.entries(points).map(([driverId, p], i) => ({ position: i + 1, driverId, driverName: driverId, points: p })) as RaceResult[];
    const done = { raceControlFetched: true, stintsFetched: true, sprintComplete: true };
    const race = (round: number, results: RaceResult[], sprint = false) =>
      makeRace({ round, name: `R${round}`, date: at((round - 5) * DAY), status: "completed", results, sessions: [...(sprint ? [{ type: "sprint" as const, date: at((round - 6) * DAY) }] : []), { type: "race", date: at((round - 5) * DAY) }] });
    // Round 1: a and b swapped places days later. Rounds 1 and 2 still hold the standings from before that.
    const races = [race(1, res({ b: 25, a: 18 })), race(2, res({ a: 25, b: 18 }), true)];
    const right: Record<number, Standing[]> = { 1: st({ b: 25, a: 18 }), 2: st({ b: 51, a: 50 }) };
    const sprintResults = res({ b: 8, a: 7 });

    it("replaces the standings of that race and of the ones after it, once", async () => {
      await seedDetail(1, emptyDetail({ ...done, driverStandingsAfter: st({ a: 25, b: 18 }) }));
      await seedDetail(2, emptyDetail({ ...done, sprintResults, driverStandingsAfter: st({ a: 57, b: 44 }) }));
      m.jolpica.jolpicaFetchRoundDriverStandings.mockImplementation(async (_season: number, round: number) => right[round]);
      m.jolpica.jolpicaFetchRoundTeamStandings.mockResolvedValue([{ position: 1, points: 43, wins: 1 }]);
      await syncRaceDetails("f1", 2026, races);
      expect([1, 2].map((r) => storedDetail(r)!.driverStandingsAfter)).toEqual([right[1], right[2]]);
      expect(storedDetail(1)!.teamStandingsAfter).toHaveLength(1);
      await syncRaceDetails("f1", 2026, races);
      expect(m.jolpica.jolpicaFetchRoundDriverStandings).toHaveBeenCalledTimes(2);
    });
    it("keeps the stored standings when the source is no closer to the results", async () => {
      await seedDetail(1, emptyDetail({ ...done, driverStandingsAfter: right[1] }));
      await seedDetail(2, emptyDetail({ ...done, sprintResults, driverStandingsAfter: st({ b: 51, a: 49 }) }));
      m.jolpica.jolpicaFetchRoundDriverStandings.mockResolvedValue(st({ a: 57, b: 43 }));
      await syncRaceDetails("f1", 2026, races);
      expect(storedDetail(2)!.driverStandingsAfter).toEqual(st({ b: 51, a: 49 }));
    });
    it("does not judge a race whose sprint result or previous standings are missing", async () => {
      await seedDetail(1, emptyDetail({ ...done, driverStandingsAfter: right[1] }));
      await seedDetail(2, emptyDetail({ ...done, driverStandingsAfter: right[2] }));
      await syncRaceDetails("f1", 2026, races);
      expect(m.jolpica.jolpicaFetchRoundDriverStandings).not.toHaveBeenCalled();
    });
  });
  it("three races whose recap keeps failing must not block the rest", async () => {
    const mk = (round: number) => makeRace({ round, name: `R${round}`, date: at(-(10 - round) * DAY), status: "completed", results: rows(20) });
    const races = [1, 2, 3, 4].map(mk);
    for (const r of races) await seedDetail(r.round, emptyDetail({ raceControlFetched: true, stintsFetched: true }));
    const text = "N0 won. ".repeat(20);
    m.summarizeRace.mockImplementation(async (f: { race: string }) => (f.race === "R4" ? { tr: text, en: text } : null));
    for (let i = 0; i < 5; i++) { await syncRaceDetails("f1", 2026, races); vi.setSystemTime(Date.now() + 6 * HOUR); }
    expect(storedDetail(4)!.recap).toBeTruthy();
  });
});
