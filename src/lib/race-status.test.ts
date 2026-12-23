// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const m = vi.hoisted(() => ({ fetch: vi.fn() }));

vi.mock("@/db", () => import("@/test/fake-db"));
vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/error-log", () => ({ logError: vi.fn() }));

import { HOUR, MINUTE, NOW, at, makeRace } from "@/test/fixtures";
import { recomputeRaceStatus } from "./cache";
import { isActiveRaceWeekend } from "./race-detail";
import { jolpicaFetchSchedule } from "./adapters/f1/jolpica";
import { motogpAdapter } from "./adapters/motogp";
import { wecAdapter } from "./adapters/wec";
import type { RaceResult } from "@/types/series";

const DAY = 24 * HOUR;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  vi.stubGlobal("fetch", m.fetch.mockReset().mockRejectedValue(new Error("network down")));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("recomputeRaceStatus", () => {
  const status = (startedAgo: number, name = "Example Grand Prix") =>
    recomputeRaceStatus(makeRace({ name, date: at(-startedAgo) }), "f1").status;

  it.each([
    [-1, "upcoming"],
    [0, "live"],
    [3 * HOUR - 1, "live"],
    [3 * HOUR, "completed"],
  ])("a race that started %i ms ago is %s", (ago, expected) => {
    expect(status(ago)).toBe(expected);
  });

  it.each([
    ["24 Hours of Le Mans", 26],
    ["8 Hours of Bahrain", 10],
    ["Endurance Cup", 5],
    ["Lone Star Le Mans", 5],
  ])("keeps %s live for %i hours", (name, hours) => {
    expect(status(hours * HOUR - 1, name)).toBe("live");
    expect(status(hours * HOUR, name)).toBe("completed");
  });

  it.each([
    ["f1", 90],
    ["motogp", 90],
    ["gt3", 120],
    ["wec", 120],
  ])("shows a %s weekend as live for %i minutes of its sprint", (series, minutes) => {
    const sprint = (ago: number) =>
      recomputeRaceStatus(
        makeRace({ date: at(DAY), sessions: [{ type: "sprint", date: at(-ago) }, { type: "race", date: at(DAY) }] }),
        series
      ).status;

    expect(sprint(0)).toBe("live");
    expect(sprint(minutes * MINUTE - 1)).toBe("live");
    expect(sprint(minutes * MINUTE)).toBe("upcoming");
    expect(sprint(-1)).toBe("upcoming");
  });

  it("uses the race session time, not the event end date", () => {
    const race = makeRace({ date: at(5 * DAY), sessions: [{ type: "race", date: at(-4 * HOUR) }] });

    expect(recomputeRaceStatus(race).status).toBe("completed");
  });

  it("reads offsets and day boundaries as instants", () => {
    vi.setSystemTime(Date.parse("2026-12-31T23:30:00Z"));

    expect(recomputeRaceStatus(makeRace({ date: "2027-01-01T02:00:00+03:00" })).status).toBe("live");
    expect(recomputeRaceStatus(makeRace({ date: "2026-12-31T23:00:00-05:00" })).status).toBe("upcoming");
  });

  it("never revives a cancelled race", () => {
    const race = makeRace({ date: at(-DAY), status: "cancelled", results: [{ position: 1 } as RaceResult] });

    expect(recomputeRaceStatus(race).status).toBe("cancelled");
  });

  it("treats a race with results as completed", () => {
    expect(recomputeRaceStatus(makeRace({ date: at(-HOUR), results: [{ position: 1 } as RaceResult] })).status).toBe("completed");
  });

  it("trusts the source when it reports a race finished early", () => {
    const race = makeRace({ date: at(-HOUR), status: "completed" });

    expect(recomputeRaceStatus(race, "motogp").status).toBe("completed");
  });

  it("does not trust a clock-derived or premature completed status", () => {
    expect(recomputeRaceStatus(makeRace({ date: at(-HOUR), status: "completed" }), "f1").status).toBe("live");
    expect(recomputeRaceStatus(makeRace({ date: at(HOUR), status: "completed" }), "motogp").status).toBe("upcoming");
  });

  it.each([
    ["Qatar 1812 km", 12],
    ["1000 km of Example", 8],
  ])("derives the length of %s from its distance", (name, hours) => {
    expect(status(hours * HOUR - 1, name)).toBe("live");
    expect(status(hours * HOUR, name)).toBe("completed");
  });

  it("keeps Qatar 1812 km live after three hours", () => {
    expect(status(4 * HOUR, "Qatar 1812 km")).toBe("live");
  });
});

describe("isActiveRaceWeekend", () => {
  const active = (firstSession: number, race: number) =>
    isActiveRaceWeekend(makeRace({ date: at(race), sessions: [{ type: "practice1", date: at(firstSession) }, { type: "race", date: at(race) }] }));

  it.each([
    [2 * DAY, 4 * DAY, true],
    [2 * DAY + 1, 4 * DAY, false],
    [-2 * DAY, -4 * HOUR + 1, true],
    [-2 * DAY, -4 * HOUR, false],
  ])("first session at %i, race at %i: %s", (first, race, expected) => {
    expect(active(first, race)).toBe(expected);
  });

  it("is false without sessions", () => {
    expect(isActiveRaceWeekend(makeRace({ sessions: [] }))).toBe(false);
  });
});

const circuit = { circuitId: "x", circuitName: "X", Location: { lat: "0", long: "0", locality: "X", country: "X" } };

function jolpica(race: Record<string, unknown>, resultRounds: number[] | "down") {
  m.fetch.mockImplementation(async (url: string) => {
    if (!url.includes("results.json")) {
      return Response.json({ MRData: { RaceTable: { Races: [{ season: "2025", round: "1", raceName: "R", Circuit: circuit, ...race }] } } });
    }
    if (resultRounds === "down") return new Response("", { status: 500 });
    const Races = resultRounds.map((round) => ({ round: String(round), Results: [{ position: "1", points: "25", status: "Finished", Driver: { driverId: "a", givenName: "A", familyName: "B" }, Constructor: { constructorId: "c", name: "C" } }] }));
    return Response.json({ MRData: { total: String(Races.length), RaceTable: { Races } } });
  });
}

describe("F1 status from Jolpica", () => {
  const start = async (startedAgo: number, rounds: number[] | "down") => {
    const [date, time] = at(-startedAgo).split("T");
    jolpica({ date, time }, rounds);
    return (await jolpicaFetchSchedule(2025))[0].status;
  };

  it.each([
    [-MINUTE, [], "upcoming"],
    [0, [], "live"],
    [2 * HOUR - MINUTE, [], "live"],
    [2 * HOUR, [], "completed"],
    [DAY - MINUTE, [], "completed"],
    [DAY, [], "cancelled"],
    [DAY, [1], "completed"],
    [30 * DAY, "down" as const, "completed"],
  ])("%i ms after the start with result rounds %j: %s", async (ago, rounds, expected) => {
    expect(await start(ago, rounds)).toBe(expected);
  });

  it("builds UTC instants for every session, with midnight for a missing time", async () => {
    jolpica({ date: "2025-03-02", FirstPractice: { date: "2025-02-28", time: "23:30:00Z" } }, []);

    const [race] = await jolpicaFetchSchedule(2025);

    expect(race.sessions).toEqual([
      { type: "practice1", date: "2025-02-28T23:30:00+00:00" },
      { type: "race", date: "2025-03-02T00:00:00+00:00" },
    ]);
  });

  it("does not cancel several finished races because the result list is empty", async () => {
    const race = (round: string, date: string) => ({ season: "2025", round, raceName: "R", Circuit: circuit, date, time: "12:00:00Z" });
    m.fetch.mockImplementation(async (url: string) =>
      Response.json({ MRData: { total: "0", RaceTable: { Races: url.includes("results.json") ? [] : [race("1", "2025-03-02"), race("2", "2025-03-09")] } } })
    );

    expect((await jolpicaFetchSchedule(2025)).map((r) => r.status)).toEqual(["completed", "completed"]);
  });

  it("lists the manually cancelled 2026 races apart from the API rounds", async () => {
    jolpica({ date: "2026-03-08", time: "04:00:00Z" }, [1]);

    const races = await jolpicaFetchSchedule(2026);

    expect(races.slice(1).map((r) => [r.round, r.status])).toEqual([[900, "cancelled"], [901, "cancelled"]]);
  });
});

describe("MotoGP schedule mapping", () => {
  function motogp(status: string, sessions: unknown) {
    m.fetch.mockImplementation(async (url: string) => {
      if (url.endsWith("/results/seasons")) return Response.json([{ id: "s", year: 2026 }]);
      if (url.includes("/results/categories")) return Response.json([{ id: "c", name: "MotoGP™" }]);
      if (url.includes("/results/events")) {
        return Response.json([{ id: "e", name: "GRAND PRIX OF X", date_start: "2026-05-08", date_end: "2026-05-10", status, circuit: { id: "x", name: "X" }, country: { iso: "X", name: "X" } }]);
      }
      return sessions === "down" ? new Response("", { status: 500 }) : Response.json(sessions);
    });
  }

  it.each([
    ["FINISHED", "completed"],
    ["CURRENT", "live"],
    ["NOT-STARTED", "upcoming"],
  ])("maps %s to %s", async (source, expected) => {
    motogp(source, []);

    expect((await motogpAdapter.fetchSchedule(2026))[0].status).toBe(expected);
  });

  it("takes Q2 and the practice session, and sorts by instant", async () => {
    motogp("CURRENT", [
      { id: "1", type: "RAC", date: "2026-05-10T14:00:00+02:00" },
      { id: "3", type: "Q", number: 1, date: "2026-05-09T10:50:00+02:00" },
      { id: "2", type: "Q", number: 2, date: "2026-05-09T11:15:00+02:00" },
      { id: "4", type: "FP", number: 1, date: "2026-05-08T10:45:00+02:00" },
      { id: "5", type: "PR", number: null, date: "2026-05-08T15:00:00+02:00" },
      { id: "6", type: "SPR", date: "2026-05-09T15:00:00+02:00" },
    ]);

    const [race] = await motogpAdapter.fetchSchedule(2026);

    expect(race.date).toBe("2026-05-10T14:00:00+02:00");
    expect(race.sessions.map((s) => `${s.type} ${s.date.slice(8, 16)}`)).toEqual([
      "practice1 08T10:45",
      "practice2 08T15:00",
      "qualifying 09T11:15",
      "sprint 09T15:00",
      "race 10T14:00",
    ]);
  });

  it("prefers Q2 even when Q1 is listed after it", async () => {
    motogp("CURRENT", [
      { id: "2", type: "Q", number: 2, date: "2026-05-09T11:15:00+02:00" },
      { id: "3", type: "Q", number: 1, date: "2026-05-09T10:50:00+02:00" },
    ]);

    const [race] = await motogpAdapter.fetchSchedule(2026);

    expect(race.sessions.find((s) => s.type === "qualifying")?.date).toBe("2026-05-09T11:15:00+02:00");
  });

  it("falls back to the event dates when session times are unavailable", async () => {
    motogp("NOT-STARTED", "down");

    const [race] = await motogpAdapter.fetchSchedule(2026);

    expect(race.date).toBe("2026-05-10T12:00:00Z");
    expect(race.sessions[0].date).toBe("2026-05-08T09:00:00Z");
  });
});

describe("WEC schedule", () => {
  it("does not report Qatar 1812 km as completed while it is running", async () => {
    vi.setSystemTime(Date.parse("2026-10-24T22:00:00Z"));

    expect((await wecAdapter.fetchSchedule(2026))[6].status).toBe("live");
  });

  const event = (extra: Record<string, unknown>) =>
    m.fetch.mockResolvedValue(Response.json({ events: [{ idEvent: "1", strEvent: "6 Hours of X", intRound: "1", ...extra }] }));

  it("serves the built-in calendar when TheSportsDB is down", async () => {
    const races = await wecAdapter.fetchSchedule(2026);

    expect(races).toHaveLength(8);
    expect(races.map((r) => r.status).slice(0, 3)).toEqual(["completed", "completed", "upcoming"]);
  });

  it("lets TheSportsDB status override the calendar entry on the same day", async () => {
    event({ dateEvent: "2026-05-09", strStatus: "LIVE" });

    expect((await wecAdapter.fetchSchedule(2026))[1].status).toBe("live");
  });

  it.each([
    [{ strTimestamp: "2027-04-18T11:00:00", dateEvent: "2027-04-18" }, "2027-04-18T11:00:00Z"],
    [{ strTimestamp: "2027-04-18T00:00:00", dateEvent: "2027-04-18", strTime: "13:00:00" }, "2027-04-18T13:00:00Z"],
    [{ dateEvent: "2027-04-18", strTime: "00:00:00" }, "2027-04-18T12:00:00Z"],
  ])("builds the start instant from %j", async (fields, expected) => {
    event(fields);

    expect((await wecAdapter.fetchSchedule(2027))[0].date).toBe(expected);
  });

  it.each([
    ["FT", "completed"],
    ["LIVE", "live"],
    ["Not Started", "upcoming"],
  ])("maps status %s to %s", async (strStatus, expected) => {
    event({ dateEvent: "2027-04-18", strStatus });

    expect((await wecAdapter.fetchSchedule(2027))[0].status).toBe(expected);
  });
});
