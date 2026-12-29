// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const { summarizeRace } = vi.hoisted(() => ({ summarizeRace: vi.fn() }));
vi.mock("@/lib/gemini", () => ({ summarizeRace }));

import { emptyDetail, makeRace } from "@/test/fixtures";
import { needsRecap, recapFacts, writeRecap } from "./race-recap";
import type { RaceResult } from "@/types/series";

const results = (count: number, winner = "Lando Norris") =>
  Array.from({ length: count }, (_, i) => ({
    position: i + 1, driverId: `d${i}`, driverNumber: i + 1, driverName: i ? `Driver No${i}` : winner, team: "T", status: "Finished", points: 0,
  })) as unknown as RaceResult[];

const race = makeRace({ status: "completed", results: results(20) });
const text = { tr: "Norris kazandı.", en: "Norris won." };

beforeEach(() => summarizeRace.mockReset().mockResolvedValue(text));

describe("race recap", () => {
  it("waits for a full classification", async () => {
    const early = makeRace({ results: results(14) });

    expect(recapFacts(early, emptyDetail())).toBeNull();
    expect(needsRecap(early, emptyDetail())).toBe(false);
    expect(await writeRecap(early, emptyDetail())).toBeNull();
    expect(summarizeRace).not.toHaveBeenCalled();
  });

  it("passes on only known tyres of the front runners and notable race control messages", () => {
    const facts = recapFacts(race, emptyDetail({
      tireStints: [
        { driverNumber: 1, compound: "SOFT", lapStart: 1, lapEnd: 20 },
        { driverNumber: 2, compound: "UNKNOWN", lapStart: 1, lapEnd: 20 },
        { driverNumber: 9, compound: "HARD", lapStart: 1, lapEnd: 20 },
      ] as never,
      raceControl: ["SAFETY CAR DEPLOYED", "CAR 4 INCIDENT NOTED - CAUSING A COLLISION", "DRS ENABLED"].map((message) => ({ message, lap: 3 })) as never,
    }))!;

    expect(facts.tyres).toEqual([{ driver: "Norris", compound: "SOFT", fromLap: 1, toLap: 20 }]);
    expect(facts.raceControl).toEqual([{ lap: 3, message: "SAFETY CAR DEPLOYED" }]);
  });

  it("is written once and again only after the result changes", async () => {
    const recap = (await writeRecap(race, emptyDetail()))!;
    const corrected = { ...race, results: results(20, "Oscar Piastri") };

    expect(recap).toMatchObject(text);
    expect(needsRecap(race, emptyDetail())).toBe(true);
    expect(needsRecap(race, emptyDetail({ recap }))).toBe(false);
    expect(needsRecap(corrected, emptyDetail({ recap }))).toBe(true);
  });

  it.each([
    ["the model fails", null],
    ["one language leaves out the winner", { ...text, en: "Piastri won." }],
  ])("is dropped when %s", async (_label, answer) => {
    summarizeRace.mockResolvedValue(answer);

    expect(await writeRecap(race, emptyDetail())).toBeNull();
  });
});
