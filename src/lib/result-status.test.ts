import { describe, expect, it } from "vitest";
import { lapsDown, outLabel } from "./result-status";

describe("outLabel", () => {
  it.each([
    ["Finished", undefined, null],
    ["Lapped", "+27.573", null],
    ["+1 Lap", undefined, null],
    ["", undefined, null],
    ["Retired", undefined, "DNF"],
    ["Collision damage", undefined, "DNF"],
    ["Did not start", undefined, "DNS"],
    ["Withdrew", undefined, "DNS"],
    ["Disqualified", undefined, "DSQ"],
  ])("%j with gap %j is %j", (status, gap, label) => {
    expect(outLabel(status, gap)).toBe(label);
  });
});

describe("lapsDown", () => {
  it.each([
    [{ status: "Lapped", gap: "+2.171", laps: 61 }, 62, 1],
    [{ status: "Lapped", laps: 59 }, 62, 3],
    [{ status: "+2 Laps", laps: 60 }, 62, 2],
    [{ status: "Finished", gap: "+1 Lap" }, undefined, 1],
    [{ status: "Lapped", gap: "+27.573" }, undefined, null],
    [{ status: "Finished", gap: "+7.335", laps: 62 }, 62, null],
    [{ status: "Retired", laps: 30 }, 62, null],
  ])("%j with %j winner laps is %j", (result, winnerLaps, laps) => {
    expect(lapsDown(result, winnerLaps)).toBe(laps);
  });
});
