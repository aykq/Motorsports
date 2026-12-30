import { describe, expect, it } from "vitest";
import { pointsProgress } from "./points-progress";
import { makeRace } from "@/test/fixtures";
import type { Standing } from "@/types/series";

const standing = (id: string, points: number, teamId = "mercedes"): Standing => ({
  position: 1, points, wins: 0, driver: { id, firstName: "A", lastName: id, code: id.toUpperCase(), nationality: "", teamId },
});
const races = [1, 2, 3].map((round) => makeRace({ round, status: "completed" }));
const current = [standing("ant", 60), standing("rus", 40), standing("tsu", 1, "red_bull")];

describe("pointsProgress", () => {
  it("follows each driver through the season, starting where they first appear", () => {
    const progress = pointsProgress(
      races,
      new Map([[1, [standing("ant", 25), standing("rus", 18)]], [2, [standing("ant", 50), standing("rus", 30)]], [3, current]]),
      current,
      "#fff"
    )!;
    expect(progress.rounds.map((r) => r.round)).toEqual([1, 2, 3]);
    expect(progress.lines.map((l) => [l.id, l.teamIndex, l.points])).toEqual([
      ["ant", 0, [25, 50, 60]],
      ["rus", 1, [18, 30, 40]],
      ["tsu", 0, [null, null, 1]],
    ]);
  });

  it("draws nothing for a season with only a few stored races", () => {
    expect(pointsProgress(races, new Map([[3, current]]), current, "#fff")).toBeNull();
    expect(pointsProgress(races, new Map([[1, current], [3, current]]), current, "#fff")).toBeNull();
  });
});
