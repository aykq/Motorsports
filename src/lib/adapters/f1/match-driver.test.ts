import { describe, it, expect } from "vitest";
import { matchDriver } from "./match-driver";
import type { Driver } from "@/types/series";

const driver = (id: string, lastName: string, number: number): Driver => ({ id, firstName: "X", lastName, number, nationality: "" });

const lastSeason = [
  driver("norris", "Norris", 1),
  driver("antonelli", "Antonelli", 12),
  driver("hulkenberg", "Hülkenberg", 27),
  driver("ryo_hirakawa", "Hirakawa", 50),
];

describe("matchDriver", () => {
  it("follows the driver when the numbers change over the winter", () => {
    expect(matchDriver(lastSeason, "A. Antonelli", 1)?.id).toBe("antonelli");
    expect(matchDriver(lastSeason, "L. Norris", 4)?.id).toBe("norris");
  });

  it("does not give a newcomer the identity of whoever had the number before", () => {
    expect(matchDriver(lastSeason, "N. Rookie", 50)).toBeUndefined();
  });

  it("ignores accents and accepts full names", () => {
    expect(matchDriver(lastSeason, "N. Hulkenberg", 27)?.id).toBe("hulkenberg");
    expect(matchDriver(lastSeason, "Nico Hülkenberg", undefined)?.id).toBe("hulkenberg");
  });

  it("uses the number only to separate two drivers with the same last name", () => {
    const brothers = [driver("a", "Schumacher", 5), driver("b", "Schumacher", 6)];

    expect(matchDriver(brothers, "R. Schumacher", 6)?.id).toBe("b");
    expect(matchDriver(brothers, "R. Schumacher", 7)).toBeUndefined();
  });
});
