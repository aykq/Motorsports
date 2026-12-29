import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@/lib/error-log", () => ({ logError: vi.fn() }));

import { __clearOpenF1SessionCache, type OpenF1Meeting, type OpenF1Session } from "./openf1";
import { buildOpenF1Schedule, fetchOpenF1Schedule } from "./openf1-schedule";
import { f1RaceUrlSlugs } from "./circuit-scraper";

const meeting = (meeting_key: number, circuit_key: number, meeting_name: string, extra: Partial<OpenF1Meeting> = {}): OpenF1Meeting => ({
  meeting_key,
  meeting_name,
  circuit_key,
  circuit_short_name: "Short Name",
  country_name: "Country",
  location: "Town",
  is_cancelled: false,
  ...extra,
});

const session = (meeting_key: number, session_name: string, date_start: string): OpenF1Session => ({
  session_key: Math.random(),
  session_name,
  session_type: session_name,
  date_start,
  year: 2027,
  circuit_short_name: "Short Name",
  country_name: "Country",
  location: "Town",
  meeting_key,
});

const meetings = [
  meeting(1309, 63, "Pre-Season Testing"),
  meeting(1326, 59, "Turkish Grand Prix"),
  meeting(1310, 63, "Bahrain Grand Prix"),
];
const sessions = [
  session(1309, "Day 1", "2027-02-24T04:00:00+00:00"),
  session(1326, "Race", "2027-10-03T12:00:00+00:00"),
  session(1310, "Race", "2027-03-14T15:00:00+00:00"),
  session(1310, "Practice 1", "2027-03-12T11:30:00+00:00"),
  session(1310, "Sprint Qualifying", "2027-03-12T15:30:00+00:00"),
  session(1310, "Sprint", "2027-03-13T11:00:00+00:00"),
  session(1310, "Qualifying", "2027-03-13T15:00:00+00:00"),
];

describe("buildOpenF1Schedule", () => {
  it("numbers the races by date and leaves testing out", () => {
    const races = buildOpenF1Schedule(meetings, sessions);

    expect(races.map((r) => [r.round, r.name, r.circuitId])).toEqual([
      [1, "Bahrain Grand Prix", "bahrain"],
      [2, "Turkish Grand Prix", "istanbul"],
    ]);
    expect(races[0].sessions.map((s) => s.type)).toEqual(["practice1", "sprintQuali", "sprint", "qualifying", "race"]);
    expect(races[0]).toMatchObject({ date: "2027-03-14T15:00:00+00:00", status: "upcoming", circuitLat: 26.0325 });
  });

  it("skips a cancelled meeting", () => {
    const cancelled = meetings.map((m) => (m.meeting_key === 1310 ? { ...m, is_cancelled: true } : m));

    expect(buildOpenF1Schedule(cancelled, sessions).map((r) => r.name)).toEqual(["Turkish Grand Prix"]);
  });

  it("still lists a race at a circuit it does not know", () => {
    const [race] = buildOpenF1Schedule([meeting(1, 999, "New Grand Prix")], [session(1, "Race", "2027-05-01T12:00:00+00:00")]);

    expect(race).toMatchObject({ circuitId: "short_name", circuitName: "Short Name", location: "Town" });
  });
});

describe("fetchOpenF1Schedule", () => {
  beforeEach(() => {
    __clearOpenF1SessionCache();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(url.includes("/meetings") ? meetings : sessions)));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("provides the calendar before the season", async () => {
    vi.setSystemTime(new Date("2027-01-01T00:05:00Z"));

    expect(await fetchOpenF1Schedule(2027)).toHaveLength(2);
  });

  it("provides nothing once the season has started", async () => {
    vi.setSystemTime(new Date("2027-03-12T12:00:00Z"));

    expect(await fetchOpenF1Schedule(2027)).toEqual([]);
  });
});

it("follows formula1.com slugs that move to another circuit between seasons", () => {
  expect(f1RaceUrlSlugs(2026)).toMatchObject({ sepang: "bahrain" });
  expect(f1RaceUrlSlugs(2026).bahrain).toBeUndefined();
  expect(f1RaceUrlSlugs(2027)).toMatchObject({ bahrain: "bahrain", istanbul: "turkey", portimao: "portugal" });
  expect(f1RaceUrlSlugs(2027).sepang).toBeUndefined();
});
