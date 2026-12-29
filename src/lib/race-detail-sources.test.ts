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
import { refetchRaceDetail, syncActiveSessionData, syncPendingRaceControl, syncRaceDetails } from "./race-detail";
import { f1Adapter } from "./adapters/f1";
import { POST as sessionSync } from "@/app/api/cron/session-sync/route";
import type { Race, RaceDetail, RaceResult } from "@/types/series";

const DAY = 24 * HOUR;

const rows = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ position: i + 1, driverId: `d${i}`, driverName: `D ${i}`, team: "T", time: `1:2${i % 10}.000`, q1: "1:20.000", laps: 50, status: "Finished" }) as unknown as RaceResult);

function completedRace(extra: Partial<Race> = {}): Race {
  const date = at(-2 * HOUR);
  return makeRace({
    date,
    status: "completed",
    sessions: [
      { type: "practice1", date: at(-2 * DAY) },
      { type: "sprint", date: at(-DAY) },
      { type: "qualifying", date: at(-DAY) },
      { type: "race", date },
    ],
    ...extra,
  });
}

const weekendDetail = (): RaceDetail =>
  emptyDetail({
    pitStops: [{ driverId: "d0", driverName: "D 0", lap: 20, stop: 1, duration: "2.3" }],
    tireStints: [{ driverNumber: 1 } as never],
    driverStandingsAfter: [{ position: 1, points: 25, wins: 1 }],
    teamStandingsAfter: [{ position: 1, points: 25, wins: 1 }],
    qualifyingResults: rows(20) as never,
    sprintResults: rows(20),
    practice1Results: rows(20) as never,
    qualifyingComplete: true,
    sprintComplete: true,
    practice1Complete: true,
    practice1Fetched: true,
    stintsFetched: true,
  });

beforeEach(() => {
  resetDb();
  vi.useFakeTimers({ toFake: ["Date", "setTimeout"] });
  vi.setSystemTime(NOW);
  for (const fn of Object.values({ ...m.jolpica, ...m.openf1, ...m.mscom })) {
    if (vi.isMockFunction(fn)) fn.mockReset().mockResolvedValue([]);
  }
  m.openf1.findOpenF1AllSessionKeys.mockResolvedValue(new Map([["race", 9], ["practice1", 1]]));
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function settle<T>(work: Promise<T>): Promise<T> {
  await vi.advanceTimersByTimeAsync(10_000);
  return work;
}

function everySourceDown() {
  for (const fn of Object.values({ ...m.jolpica, ...m.openf1, ...m.mscom })) {
    if (vi.isMockFunction(fn)) fn.mockRejectedValue(new Error("down"));
  }
}

describe("syncRaceDetails", () => {
  it("fills in a finished race and marks what was fetched", async () => {
    m.jolpica.jolpicaFetchQualifyingResults.mockResolvedValue(rows(20));
    m.openf1.fetchOpenF1RaceControl.mockResolvedValue([{ message: "RED FLAG" }]);

    const result = await settle(syncRaceDetails("f1", 2026, [completedRace()]));

    expect(result).toEqual({ synced: 1, errors: [] });
    expect(storedDetail(1)).toMatchObject({ raceControlFetched: true, raceControl: [{ message: "RED FLAG" }] });
    expect(storedDetail(1)?.qualifyingResults).toHaveLength(20);
  });

  const settled = () => ({ ...weekendDetail(), raceControlFetched: true });

  it("refills qualifying that was stored without times, without refetching the rest", async () => {
    const blank = rows(20).map((r) => ({ ...r, q1: "", q2: "", q3: "" }));
    await seedDetail(1, { ...settled(), qualifyingResults: blank as never, qualifyingComplete: undefined });
    m.jolpica.jolpicaFetchQualifyingResults.mockResolvedValue(rows(20).map((r) => ({ ...r, q3: "1:19.000" })));

    const result = await settle(syncRaceDetails("f1", 2026, [completedRace()]));

    expect(result).toEqual({ synced: 1, errors: [] });
    expect(storedDetail(1)?.qualifyingResults?.[0].q3).toBe("1:19.000");
    expect(storedDetail(1)?.qualifyingComplete).toBe(true);
    expect(m.openf1.fetchOpenF1RaceControl).not.toHaveBeenCalled();
  });

  it("refills championship standings that were not out yet when the race was stored", async () => {
    await seedDetail(1, { ...settled(), driverStandingsAfter: [], teamStandingsAfter: [] });
    m.jolpica.jolpicaFetchRoundDriverStandings.mockResolvedValue([{ position: 1, points: 50, wins: 2 }]);

    await settle(syncRaceDetails("f1", 2026, [completedRace()]));

    expect(storedDetail(1)?.driverStandingsAfter).toEqual([{ position: 1, points: 50, wins: 2 }]);
  });

  it("replaces standings that still showed the round before, round after round", async () => {
    const standing = (points: number) => [{ position: 1, points, wins: 1 }];
    for (const round of [1, 2, 3]) await seedDetail(round, { ...settled(), driverStandingsAfter: standing(round === 1 ? 25 : 25 * (round - 1)) });
    m.jolpica.jolpicaFetchRoundDriverStandings.mockImplementation(async (_season: number, round: number) => standing(25 * round));

    await settle(syncRaceDetails("f1", 2026, [3, 1, 2].map((round) => completedRace({ round }))));

    expect([1, 2, 3].map((round) => storedDetail(round)?.driverStandingsAfter[0].points)).toEqual([25, 50, 75]);
    expect(m.jolpica.jolpicaFetchRoundDriverStandings).toHaveBeenCalledTimes(2);
  });

  it("asks for at most three recaps in one run, also when none succeeds", async () => {
    const races = [1, 2, 3, 4].map((round) => completedRace({ round, results: rows(20) }));
    for (const { round } of races) await seedDetail(round, settled());

    await settle(syncRaceDetails("f1", 2026, races));
    expect(m.summarizeRace).toHaveBeenCalledTimes(3);

    m.summarizeRace.mockResolvedValue({ tr: "0 kazandı", en: "0 won" });
    await settle(syncRaceDetails("f1", 2026, races));
    await settle(syncRaceDetails("f1", 2026, races));
    expect(m.summarizeRace).toHaveBeenCalledTimes(7);
    expect(storedDetail(4)?.recap?.en).toBe("0 won");
  });

  it("asks no source about a race that is already complete", async () => {
    await seedDetail(1, settled());

    expect(await settle(syncRaceDetails("f1", 2026, [completedRace()]))).toEqual({ synced: 0, errors: [] });
    for (const fn of Object.values({ ...m.jolpica, ...m.openf1, ...m.mscom })) {
      if (vi.isMockFunction(fn)) expect(fn).not.toHaveBeenCalled();
    }
  });

  it("covers a live race and leaves upcoming and cancelled ones alone", async () => {
    const races = (["upcoming", "cancelled", "live"] as const).map((status, i) => completedRace({ round: i + 1, status }));

    await settle(syncRaceDetails("f1", 2026, races));

    expect([1, 2, 3].map((round) => storedDetail(round) !== undefined)).toEqual([false, false, true]);
  });

  it("keeps practice, stints and completion flags when a refetch fails", async () => {
    await seedDetail(1, weekendDetail());
    everySourceDown();

    await settle(syncRaceDetails("f1", 2026, [completedRace()]));

    expect(storedDetail(1)).toMatchObject({ practice1Complete: true, stintsFetched: true });
    expect(storedDetail(1)?.practice1Results).toHaveLength(20);
    expect(storedDetail(1)?.tireStints).toHaveLength(1);
  });

  it.each(["qualifyingResults", "sprintResults", "pitStops", "driverStandingsAfter", "teamStandingsAfter"] as const)(
    "keeps stored %s when a refetch gets nothing",
    async (field) => {
      await seedDetail(1, weekendDetail());

      await settle(syncRaceDetails("f1", 2026, [completedRace()]));

      expect(storedDetail(1)?.[field]).not.toHaveLength(0);
    }
  );

  it("keeps the stored race control translation when a later refetch gets nothing", async () => {
    await seedDetail(1, { ...weekendDetail(), raceControl: [{ message: "RED FLAG" } as never], raceControlTr: ["KIRMIZI"] });
    vi.setSystemTime(NOW + 3 * DAY);

    await settle(syncRaceDetails("f1", 2026, [completedRace()]));

    expect(storedDetail(1)?.raceControlTr).toEqual(["KIRMIZI"]);
  });

  it("keeps the sprint completion flag when a refetch gets nothing", async () => {
    await seedDetail(1, weekendDetail());

    await settle(syncRaceDetails("f1", 2026, [completedRace()]));

    expect(storedDetail(1)?.sprintComplete).toBe(true);
  });
});

describe("refetchRaceDetail", () => {
  it("replaces what the sources deliver and keeps the rest", async () => {
    await seedRace("f1", completedRace({ results: rows(20) }));
    await seedDetail(1, weekendDetail());
    m.jolpica.jolpicaFetchQualifyingResults.mockResolvedValue(rows(22));

    expect(await settle(refetchRaceDetail(2026, 1))).toBe(true);
    expect(storedDetail(1)?.qualifyingResults).toHaveLength(22);
    expect(storedDetail(1)?.practice1Results).toHaveLength(20);
  });

  it("refuses a race that has not finished", async () => {
    await seedRace("f1", makeRace());

    expect(await settle(refetchRaceDetail(2026, 1))).toBe(false);
    expect(storedDetail(1)).toBeUndefined();
  });
});

describe("syncPendingRaceControl", () => {
  const run = (race = completedRace()) => settle(syncPendingRaceControl("f1", 2026, [race]));

  beforeEach(() => {
    m.openf1.fetchOpenF1RaceControl.mockResolvedValue([{ message: "CHEQUERED" }]);
  });

  it("fills missing race control shortly after the finish", async () => {
    await run();

    expect(storedDetail(1)?.raceControl).toEqual([{ message: "CHEQUERED" }]);
  });

  it.each([
    ["6 hours old", completedRace({ date: at(-6 * HOUR) })],
    ["not completed", completedRace({ status: "live" })],
  ])("skips a race that is %s", async (_label, race) => {
    await run(race);

    expect(m.openf1.fetchOpenF1RaceControl).not.toHaveBeenCalled();
  });

  it("does not refetch once race control was fetched", async () => {
    await seedDetail(1, emptyDetail({ raceControlFetched: true }));

    await run();

    expect(m.openf1.fetchOpenF1RaceControl).not.toHaveBeenCalled();
  });

  it("writes nothing when the race control request fails", async () => {
    await seedDetail(1, weekendDetail());
    m.openf1.fetchOpenF1RaceControl.mockRejectedValue(new Error("down"));

    await run();

    expect(storedDetail(1)).toEqual(weekendDetail());
  });

  it.each(["qualifyingResults", "sprintResults", "practice1Results", "tireStints", "pitStops"] as const)(
    "does not erase stored %s when only race control succeeds",
    async (field) => {
      await seedDetail(1, weekendDetail());
      m.openf1.fetchOpenF1Stints.mockRejectedValue(new Error("down"));
      m.openf1.fetchOpenF1PracticeResults.mockRejectedValue(new Error("down"));

      await run();

      expect(storedDetail(1)?.[field]).not.toHaveLength(0);
    }
  );

  it("does not erase completion flags when only race control succeeds", async () => {
    await seedDetail(1, weekendDetail());

    await run();

    expect(storedDetail(1)).toMatchObject({ qualifyingComplete: true, sprintComplete: true });
  });
});

describe("syncActiveSessionData", () => {
  const practice = completedRace({ status: "upcoming", date: at(2 * DAY), sessions: [{ type: "practice1", date: at(-HOUR) }] });

  it("keeps the other weekend data while updating one session", async () => {
    await seedDetail(1, { ...weekendDetail(), practice1Complete: false });
    m.mscom.scrapeF1PracticeResults.mockResolvedValue(rows(20));

    await settle(syncActiveSessionData("f1", 2026, practice));

    expect(storedDetail(1)?.practice1Complete).toBe(true);
    expect(storedDetail(1)?.qualifyingResults).toHaveLength(20);
  });

  it("keeps stored sprint rows when no sprint source has data", async () => {
    await seedDetail(1, emptyDetail({ sprintResults: rows(10) }));
    const sprint = completedRace({ status: "upcoming", date: at(2 * DAY), sessions: [{ type: "sprint", date: at(-HOUR) }] });

    await settle(syncActiveSessionData("f1", 2026, sprint));

    expect(storedDetail(1)?.sprintResults).toHaveLength(10);
  });

  it("keeps stored practice rows when both sources answer with an empty list", async () => {
    await seedDetail(1, emptyDetail({ practice1Results: rows(10) as never }));

    await settle(syncActiveSessionData("f1", 2026, practice));

    expect(storedDetail(1)?.practice1Results).toHaveLength(10);
  });

  it("keeps stored practice rows when both sources fail", async () => {
    await seedDetail(1, emptyDetail({ practice1Results: rows(10) as never }));
    m.openf1.fetchOpenF1PracticeResults.mockRejectedValue(new m.openf1.OpenF1NoDataError("no data"));

    await settle(syncActiveSessionData("f1", 2026, practice));

    expect(storedDetail(1)?.practice1Results).toHaveLength(10);
  });
});

describe("syncActiveSessionData race session", () => {
  const raceDay = (finishers: number) =>
    completedRace({ date: at(-HOUR), sessions: [{ type: "race", date: at(-HOUR) }], results: rows(finishers) });

  const sync = (race: Race) => settle(syncActiveSessionData("f1", 2026, race));

  it.each([
    [18, true],
    [17, undefined],
  ])("with %i classified drivers the race data is complete: %s", async (finishers, complete) => {
    await sync(raceDay(finishers));

    expect(storedDetail(1)?.raceDataComplete).toBe(complete);
  });

  it("stores the finished race from motorsport.com while Jolpica has nothing", async () => {
    const race = completedRace({ date: at(-90 * 60_000), sessions: [{ type: "race", date: at(-90 * 60_000) }] });
    await seedRace("f1", race);
    m.mscom.scrapeF1RaceResults.mockResolvedValue(rows(20));

    await sync(race);

    expect(storedRace("f1", 1)?.results).toHaveLength(20);
  });

  it("takes the finished race from OpenF1 when motorsport.com fails, or keeps the live data when that fails too", async () => {
    const race = completedRace({ date: at(-2 * HOUR), sessions: [{ type: "race", date: at(-2 * HOUR) }] });
    await seedRace("f1", race);
    m.mscom.scrapeF1RaceResults.mockRejectedValue(new Error("503"));
    m.openf1.fetchOpenF1RaceResults.mockRejectedValueOnce(new Error("500")).mockResolvedValue(rows(20));
    m.openf1.fetchOpenF1RaceControl.mockResolvedValue([{ message: "SAFETY CAR" }]);

    await sync(race);
    expect(storedDetail(1)?.raceControl).toHaveLength(1);
    expect(storedRace("f1", 1)?.results).toBeUndefined();

    await sync(race);
    expect(storedRace("f1", 1)?.results).toHaveLength(20);
  });

  it("does not store standings that Jolpica has not updated since the round before", async () => {
    const standing = (points: number) => [{ position: 1, points, wins: 1 }];
    await seedDetail(1, emptyDetail({ driverStandingsAfter: standing(25) }));
    m.jolpica.jolpicaFetchRoundDriverStandings.mockResolvedValue(standing(25));
    m.jolpica.jolpicaFetchRoundTeamStandings.mockResolvedValue(standing(25));

    await sync({ ...raceDay(20), round: 2 });

    expect(storedDetail(2)).toMatchObject({ raceDataComplete: true, driverStandingsAfter: [], teamStandingsAfter: [] });
  });

  it("does not look for race results in the first hour", async () => {
    await sync(completedRace({ date: at(-59 * 60_000), sessions: [{ type: "race", date: at(-59 * 60_000) }] }));

    expect(m.mscom.scrapeF1RaceResults).not.toHaveBeenCalled();
  });

  it("marks qualifying ready from motorsport.com but leaves completion to Jolpica", async () => {
    m.mscom.scrapeF1QualifyingResults.mockResolvedValue(rows(20).map((r) => ({ ...r, q3: "1:19.000" })));

    await settle(syncActiveSessionData("f1", 2026, completedRace({ status: "upcoming", date: at(DAY), sessions: [{ type: "qualifying", date: at(-HOUR) }] })));

    expect(storedDetail(1)?.qualifyingReady).toBe(true);
    expect(storedDetail(1)?.qualifyingComplete).toBeUndefined();
  });

  it("announces sprint qualifying from OpenF1 although fewer than nine drivers set a final time", async () => {
    m.mscom.scrapeF1QualifyingResults.mockRejectedValue(new Error("503"));
    m.openf1.findOpenF1AllSessionKeys.mockResolvedValue(new Map([["sprintQuali", 5]]));
    m.openf1.fetchOpenF1QualifyingResults.mockResolvedValue(rows(20).map((r, i) => ({ ...r, q3: i < 8 ? "1:19.000" : undefined })));

    await settle(syncActiveSessionData("f1", 2026, completedRace({ status: "upcoming", date: at(DAY), sessions: [{ type: "sprintQuali", date: at(-HOUR) }] })));

    expect(storedDetail(1)).toMatchObject({ sprintQualiReady: true });
    expect(storedDetail(1)?.sprintQualiComplete).toBeUndefined();
  });

  it("does not take a table published while the cars still run as the result", async () => {
    m.mscom.scrapeF1PracticeResults.mockResolvedValue(rows(20));
    m.mscom.scrapeF1QualifyingResults.mockResolvedValue(rows(20).map((r) => ({ ...r, q3: "1:19.000" })));
    const date = at(-20 * 60_000);

    await settle(syncActiveSessionData("f1", 2026, completedRace({ status: "upcoming", date: at(DAY), sessions: [{ type: "practice1", date }, { type: "sprintQuali", date }] })));

    expect(storedDetail(1)?.practice1Results).toHaveLength(20);
    expect(storedDetail(1)?.practice1Complete).toBeUndefined();
    expect(storedDetail(1)?.sprintQualiComplete).toBeUndefined();
    expect(storedDetail(1)?.sprintQualiReady).toBeUndefined();
  });

  it("stores live stints and race control", async () => {
    m.openf1.fetchOpenF1Stints.mockResolvedValue([{ driverNumber: 1 }]);
    m.openf1.fetchOpenF1RaceControl.mockResolvedValue([{ message: "SAFETY CAR" }]);

    await sync(raceDay(0));

    expect(storedDetail(1)).toMatchObject({ tireStints: [{ driverNumber: 1 }], raceControl: [{ message: "SAFETY CAR" }] });
  });

  it.each([
    ["fetchOpenF1Stints", "raceControl", "tireStints"],
    ["fetchOpenF1RaceControl", "tireStints", "raceControl"],
  ] as const)("keeps the other live result when %s fails", async (broken, updated, kept) => {
    await seedDetail(1, emptyDetail({ tireStints: [{ driverNumber: 7 } as never], raceControl: [{ message: "OLD" } as never] }));
    m.openf1.fetchOpenF1Stints.mockResolvedValue([{ driverNumber: 1 }]);
    m.openf1.fetchOpenF1RaceControl.mockResolvedValue([{ message: "NEW" }]);
    m.openf1[broken].mockRejectedValue(new Error("down"));

    await sync(raceDay(0));

    expect(storedDetail(1)?.[updated]).toEqual([expect.not.objectContaining({ message: "OLD", driverNumber: 7 })]);
    expect(storedDetail(1)?.[kept]).toEqual([expect.objectContaining(kept === "tireStints" ? { driverNumber: 7 } : { message: "OLD" })]);
  });

  it("does not mark the race data complete when every detail source failed", async () => {
    m.openf1.fetchOpenF1Stints.mockRejectedValue(new Error("down"));
    m.openf1.fetchOpenF1RaceControl.mockRejectedValue(new Error("down"));

    await sync(raceDay(20));

    expect(storedDetail(1)?.raceDataComplete).not.toBe(true);
  });

  it("keeps stored pit stops when the final race fetch gets nothing", async () => {
    await seedDetail(1, weekendDetail());

    await sync(raceDay(20));

    expect(storedDetail(1)?.pitStops).not.toHaveLength(0);
  });
});

describe("session-sync race control catch-up", () => {
  const run = async (status: Race["status"]) => {
    vi.stubEnv("CRON_SECRET", "s");
    await seedRace("f1", completedRace({ date: at(-5 * HOUR), status, sessions: [{ type: "race", date: at(-5 * HOUR) }] }));
    m.openf1.fetchOpenF1RaceControl.mockResolvedValue([{ message: "CHEQUERED" }]);
    await settle(sessionSync(new Request("http://localhost", { method: "POST", headers: { "x-cron-secret": "s" } })));
    vi.unstubAllEnvs();
    return storedDetail(1)?.raceControl ?? [];
  };

  it("fetches race control for a race stored as completed", async () => {
    expect(await run("completed")).toHaveLength(1);
  });

  it("fetches race control for a finished race still stored as upcoming", async () => {
    expect(await run("upcoming")).toHaveLength(1);
  });
});

describe("F1 drivers before the season's first race", () => {
  const driver = (i: number) => ({ id: `d${i}`, firstName: "D", lastName: String(i), nationality: "X" });

  beforeEach(() => {
    m.jolpica.jolpicaFetchDrivers.mockImplementation(async (season: number) => (season === 2026 ? Array.from({ length: 24 }, (_, i) => driver(i)) : []));
  });

  it("lists only the drivers of last season's final race", async () => {
    m.jolpica.jolpicaFetchResults.mockResolvedValue(new Map([[23, rows(22)], [1, rows(24)]]));

    expect((await settle(f1Adapter.fetchDrivers(2027))).map((d) => d.id)).toEqual(rows(22).map((r) => r.driverId));
  });

  it.each([
    ["are unavailable", () => m.jolpica.jolpicaFetchResults.mockRejectedValue(new Error("down"))],
    ["are partial", () => m.jolpica.jolpicaFetchResults.mockResolvedValue(new Map([[23, rows(5)]]))],
  ])("keeps everyone when last season's results %s", async (_label, arrange) => {
    arrange();

    expect(await settle(f1Adapter.fetchDrivers(2027))).toHaveLength(24);
  });
});

describe("F1 race results from two sources", () => {
  it("ignores a race table published in the first hour", async () => {
    const date = at(-20 * 60_000);
    expect((await schedule(completedRace({ date, status: "live", sessions: [{ type: "race", date }] }))).results).toBeUndefined();
  });

  const schedule = async (race: Race, jolpica: RaceResult[] = []) => {
    m.jolpica.jolpicaFetchSchedule.mockResolvedValue([race]);
    m.jolpica.jolpicaFetchResults.mockResolvedValue(new Map(jolpica.length ? [[race.round, jolpica]] : []));
    return (await settle(f1Adapter.fetchSchedule(2026)))[0];
  };

  beforeEach(() => {
    m.mscom.scrapeF1RaceResults.mockResolvedValue(rows(20));
  });

  it("uses motorsport.com until Jolpica publishes", async () => {
    expect((await schedule(completedRace())).results).toHaveLength(20);
  });

  it("prefers Jolpica once it has results", async () => {
    const official = rows(20).map((r) => ({ ...r, driverId: `official-${r.driverId}` }));

    expect((await schedule(completedRace(), official)).results?.[0].driverId).toBe("official-d0");
  });

  it.each([
    ["cancelled", completedRace({ status: "cancelled" })],
    ["not started", completedRace({ date: at(HOUR), status: "upcoming" })],
    ["older than 48 hours", completedRace({ date: at(-48 * HOUR) })],
  ])("does not scrape results for a race that is %s", async (_label, race) => {
    expect((await schedule(race)).results).toBeUndefined();
  });

  it("keeps the race when the scraper fails", async () => {
    m.mscom.scrapeF1RaceResults.mockRejectedValue(new Error("blocked"));

    const race = await schedule(completedRace());

    expect(race.round).toBe(1);
    expect(race.results).toBeUndefined();
  });
});
