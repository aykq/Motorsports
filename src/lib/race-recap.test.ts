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

  it("passes on only known tyres of the front runners", () => {
    const facts = recapFacts(race, emptyDetail({
      tireStints: [
        { driverNumber: 1, compound: "SOFT", lapStart: 1, lapEnd: 20 },
        { driverNumber: 2, compound: "UNKNOWN", lapStart: 1, lapEnd: 20 },
        { driverNumber: 9, compound: "HARD", lapStart: 1, lapEnd: 20 },
      ] as never,
    }))!;

    expect(facts.tyres).toEqual([{ driver: "Norris", compound: "SOFT", fromLap: 1, toLap: 20 }]);
  });

  const control = (...events: [number, string][]) =>
    recapFacts(race, emptyDetail({ raceControl: events.map(([lap, message]) => ({ lap, message, category: "Other" })) }))!;

  it("writes the safety car and red flag sentences itself", () => {
    expect(control(
      [10, "SAFETY CAR DEPLOYED"], [12, "LAPPED CARS MAY NOW OVERTAKE THE SAFETY CAR: 77"], [13, "SAFETY CAR IN THIS LAP"],
      [20, "VSC DEPLOYED"], [21, "VSC ENDING"],
      [30, "VSC DEPLOYED"], [32, "SAFETY CAR DEPLOYED"], [33, "RED FLAG - RACE SUSPENDED"], [34, "SAFETY CAR LIGHTS ON"],
    ).interruptions).toEqual({
      tr: "Güvenlik aracı 10-13 ve 32-33. turlarda pistteydi. Sanal güvenlik aracı 20-21 ve 30-32. turlarda devredeydi. Yarış 33. turda kırmızı bayrakla durduruldu.",
      en: "The safety car was on track on laps 10-13 and 32-33. The virtual safety car was active on laps 20-21 and 30-32. The race was stopped with a red flag on lap 33.",
    });
    expect(control([22, "VSC DEPLOYED"], [22, "VSC ENDING"], [39, "VSC DEPLOYED"], [39, "VSC ENDING"]).interruptions).toEqual({
      tr: "Sanal güvenlik aracı 22 ve 39. turlarda devredeydi.",
      en: "The virtual safety car was active on laps 22 and 39.",
    });
    expect(control([5, "TRACK CLEAR"]).interruptions).toBeUndefined();
  });

  it("puts those sentences where the model left the mark, or at the end", async () => {
    const detail = emptyDetail({ raceControl: [{ lap: 4, message: "RED FLAG - RACE SUSPENDED", category: "Flag" }] });
    summarizeRace.mockResolvedValue({ tr: "Norris kazandı. [INTERRUPTIONS]. Hamilton ikinci oldu.", en: "Norris won." });

    expect(await writeRecap(race, detail)).toMatchObject({
      tr: "Norris kazandı. Yarış 4. turda kırmızı bayrakla durduruldu. Hamilton ikinci oldu.",
      en: "Norris won. The race was stopped with a red flag on lap 4.",
    });
    expect(summarizeRace).toHaveBeenCalledWith(expect.objectContaining({ interruptions: "[INTERRUPTIONS]" }));
  });

  it("lists penalties by driver, and no warnings, investigations or served penalties", () => {
    expect(control(
      [5, "BLACK AND WHITE FLAG FOR CAR 2 (AAA) - MOVING UNDER BRAKING"],
      [6, "FIA STEWARDS: TURN 2 INCIDENT INVOLVING CARS 1 (NOR) AND 2 (AAA) UNDER INVESTIGATION - CAUSING A COLLISION"],
      [7, "FIA STEWARDS: 10 SECOND TIME PENALTY FOR CAR 1 (NOR) - CAUSING A COLLISION (16:25:37)"],
      [8, "FIA STEWARDS: DRIVE THROUGH PENALTY FOR CAR 99 (GIO) - FALSE START - OUT OF POSITION (15:03:08)"],
      [9, "FIA STEWARDS: 5 SECOND TIME PENALTY FOR CAR 1 (NOR) (15:23:42)"],
      [9, "FIA STEWARDS: STOP-AND-GO PENALTY FOR CAR 1 (NOR) - TRACK LIMITS (5TH OFFENCE)"],
      [10, "FIA STEWARDS: PENALTY SERVED - 10 SECOND TIME PENALTY FOR CAR 1 (NOR) - CAUSING A COLLISION"],
      [11, "FIA STEWARDS: PENALTY SERVED - STOP-AND-GO PENALTY FOR CAR 1 (NOR) - TRACK LIMITS (5TH OFFENCE)"],
    ).penalties).toEqual([
      { lap: 7, driver: "Norris", penalty: "10 second time penalty", reason: "causing a collision" },
      { lap: 8, driver: "GIO", penalty: "drive through penalty", reason: "false start - out of position" },
      { lap: 9, driver: "Norris", penalty: "5 second time penalty", reason: undefined },
      { lap: 9, driver: "Norris", penalty: "stop-and-go penalty", reason: "track limits (5th offence)" },
    ]);
  });

  it("names the pole sitter only when that driver also started first", () => {
    const grid = (first: string) => makeRace({ results: results(20).map((r) => ({ ...r, gridPosition: r.driverId === first ? 1 : 5 })) });
    const detail = emptyDetail({ qualifyingResults: [{ position: 1, driverId: "d0", driverName: "Lando Norris" }] as never });

    expect(recapFacts(grid("d0"), detail)?.pole).toBe("Norris");
    expect(recapFacts(grid("d1"), detail)?.pole).toBeUndefined();
    expect(recapFacts(grid("d1"), detail)?.classification[1].grid).toBe("1, but not on pole position");
  });

  it("says how each driver's race ended", () => {
    const ends = [
      { status: "Finished", laps: 53, time: "1:28:03.403" }, { status: "Finished", laps: 53, gap: "+13.722" }, { status: "Lapped", laps: 52, gap: "+2.171" },
      { status: "Lapped", laps: 51 }, { status: "Retired", laps: 20 }, { status: "Retired", laps: 0 }, { status: "Did not start", laps: 0 },
    ];
    const facts = recapFacts(makeRace({ results: results(20).map((r, i) => ({ ...r, ...ends[i] })) }), emptyDetail())!;

    expect(facts.classification.slice(0, ends.length).map((c) => c.outcome)).toEqual([
      "won in 1:28:03.403", "finished +13.722 behind the winner", "finished 1 lap down",
      "finished 2 laps down", "retired after 20 laps", "retired on the first lap", "did not start",
    ]);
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
    ["it writes about a safety car on its own", { ...text, en: "Norris won after a safety car." }],
    ["it mentions a pole position the data does not have", { ...text, tr: "Norris pole pozisyonundan kazandı." }],
  ])("is dropped when %s", async (_label, answer) => {
    summarizeRace.mockResolvedValue(answer);

    expect(await writeRecap(race, emptyDetail())).toBeNull();
  });
});
