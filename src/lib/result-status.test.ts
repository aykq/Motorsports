import { describe, expect, it } from "vitest";
import { outLabel } from "./result-status";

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
