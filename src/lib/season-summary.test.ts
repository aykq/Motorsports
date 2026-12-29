import { describe, it, expect } from "vitest";
import { summarizeSeason } from "./season-summary";
import type { Race, RaceResult } from "@/types/series";

const race = (order: string[], fastest?: string, status: Race["status"] = "completed") =>
  ({ status, results: order.map((id, i) => ({ position: i + 1, driverId: id, driverName: id.toUpperCase(), fastestLap: id === fastest }) as RaceResult) }) as Race;

describe("summarizeSeason", () => {
  it("counts wins, podiums and fastest laps, naming everyone who shares the lead", () => {
    const summary = summarizeSeason([race(["a", "b", "c", "d"], "d"), race(["b", "a", "c", "d"], "d"), race([], undefined, "cancelled")]);

    expect(summary).toEqual({
      races: 2,
      winners: 2,
      wins: { names: ["A", "B"], count: 1 },
      podiums: { names: ["A", "B", "C"], count: 2 },
      fastestLaps: { names: ["D"], count: 2 },
    });
  });

  it("has nothing to say before the season is over", () => {
    expect(summarizeSeason([])).toBeNull();
    expect(summarizeSeason([race(["a"]), race([], undefined, "upcoming")])).toBeNull();
    expect(summarizeSeason([race(["a"]), race([])])).toBeNull();
  });
});
