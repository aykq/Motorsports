import { describe, it, expect } from "vitest";
import { latestSpoilerKey, POINTS_SESSIONS, RESULT_SESSIONS, sessionSpoilerKey } from "./spoilers";
import type { Race } from "@/types/series";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = Date.parse("2027-03-14T18:00:00Z");
const at = (offset: number) => new Date(NOW + offset).toISOString();

const weekend = (round: number, raceOffset: number, status: Race["status"] = "completed") =>
  ({
    round,
    status,
    sessions: [
      { type: "practice1", date: at(raceOffset - 2 * DAY) },
      { type: "sprint", date: at(raceOffset - DAY - 4 * HOUR) },
      { type: "qualifying", date: at(raceOffset - DAY) },
      { type: "race", date: at(raceOffset) },
    ],
  }) as Race;

describe("sessionSpoilerKey", () => {
  it.each([
    ["just started", -HOUR, "race", "f1-2027-1-race"],
    ["six days old", -6 * DAY, "race", "f1-2027-1-race"],
    ["eight days old", -8 * DAY, "race", null],
    ["not started", HOUR, "race", null],
    ["practice", -HOUR, "practice1", null],
    ["missing session", -HOUR, "sprintQuali", null],
  ] as const)("%s", (_label, offset, type, expected) => {
    expect(sessionSpoilerKey(weekend(1, offset), 2027, type, NOW)).toBe(expected);
  });

  it("has nothing to hide for a cancelled race", () => {
    expect(sessionSpoilerKey(weekend(1, -HOUR, "cancelled"), 2027, "race", NOW)).toBeNull();
  });
});

describe("latestSpoilerKey", () => {
  it("follows the weekend: sprint points first, then the race", () => {
    expect(latestSpoilerKey([weekend(1, 2 * HOUR)], 2027, POINTS_SESSIONS, NOW)).toBe("f1-2027-1-sprint");
    expect(latestSpoilerKey([weekend(1, 2 * HOUR)], 2027, RESULT_SESSIONS, NOW)).toBe("f1-2027-1-qualifying");
    expect(latestSpoilerKey([weekend(1, -2 * HOUR)], 2027, POINTS_SESSIONS, NOW)).toBe("f1-2027-1-race");
  });

  it("uses the newest of two recent weekends and nothing in the off-season", () => {
    expect(latestSpoilerKey([weekend(2, -HOUR), weekend(1, -6 * DAY)], 2027, POINTS_SESSIONS, NOW)).toBe("f1-2027-2-race");
    expect(latestSpoilerKey([weekend(1, -30 * DAY)], 2027, RESULT_SESSIONS, NOW)).toBeNull();
  });
});
