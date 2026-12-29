import { describe, it, expect } from "vitest";
import { favoriteResult } from "./favorite-result";

const race = (status: string) => [{ position: 4, driverId: "leclerc", driverName: "Charles Leclerc", team: "Ferrari", status, points: 12 }];

describe("favoriteResult", () => {
  it.each([
    ["Finished", "Leclerc 4. bitirdi"],
    ["Lapped", "Leclerc 4. bitirdi"],
    ["+1 Lap", "Leclerc 4. bitirdi"],
    ["Retired", "Leclerc yarışı tamamlayamadı"],
    ["Collision", "Leclerc yarışı tamamlayamadı"],
    ["Did not start", "Leclerc yarışa çıkamadı"],
    ["Disqualified", "Leclerc diskalifiye edildi"],
  ])("race status %s", (status, summary) => {
    expect(favoriteResult(race(status), "leclerc", "race")).toEqual({ summary, points: 12 });
  });

  it.each([
    ["Finished", "Leclerc finished P4"],
    ["Retired", "Leclerc did not finish"],
    ["Did not start", "Leclerc did not start"],
    ["Disqualified", "Leclerc was disqualified"],
  ])("race status %s in English", (status, summary) => {
    expect(favoriteResult(race(status), "leclerc", "race", "en")?.summary).toBe(summary);
  });

  it("gives the place for practice and qualifying", () => {
    const rows = [{ position: 3, driverId: "leclerc", driverName: "Charles Leclerc", team: "Ferrari", q1: "1:20.000" }];

    expect(favoriteResult(rows, "leclerc", "qualifying")).toEqual({ summary: "Leclerc 3. sırada", points: 0 });
    expect(favoriteResult(rows, "leclerc", "qualifying", "en")?.summary).toBe("Leclerc P3");
  });

  it("has nothing to say about a driver who took no part", () => {
    expect(favoriteResult(race("Finished"), "ocon", "race")).toBeNull();
  });
});
