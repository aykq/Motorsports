import { createHash } from "crypto";
import { summarizeRace } from "@/lib/gemini";
import type { Race, RaceDetail } from "@/types/series";

const NOTABLE_EVENT = /safety car|red flag|penalty|retire|stopped|collision|disqualif|black and white|formation lap|aborted/i;
const ROUTINE_EVENT = /no further|will be investigated|noted|blue flag/i;

const surname = (name: string) => name.trim().split(/\s+/).pop()!;

/** Everything the summary may be built from. Null until the race has a full classification. */
export function recapFacts(race: Race, detail: RaceDetail) {
  const results = race.results ?? [];
  if (results.length < 15) return null;

  const byNumber = new Map(results.map((r) => [r.driverNumber, surname(r.driverName)]));
  const pole = detail.qualifyingResults?.find((q) => q.position === 1);

  return {
    race: race.name,
    circuit: race.circuitName,
    laps: results[0].laps,
    pole: pole && surname(pole.driverName),
    classification: results.map((r) => ({
      position: r.position,
      driver: r.driverName,
      team: r.team,
      grid: r.gridPosition,
      result: r.position === 1 ? r.time : r.gap ?? r.status,
      status: r.status,
    })),
    fastestLap: results.filter((r) => r.fastestLap).map((r) => ({ driver: surname(r.driverName), time: r.fastestLapTime }))[0],
    tyres: detail.tireStints
      .filter((s) => s.compound !== "UNKNOWN" && results.some((r) => r.position <= 5 && r.driverNumber === s.driverNumber))
      .map((s) => ({ driver: byNumber.get(s.driverNumber), compound: s.compound, fromLap: s.lapStart, toLap: s.lapEnd })),
    raceControl: detail.raceControl
      .filter((e) => NOTABLE_EVENT.test(e.message) && !ROUTINE_EVENT.test(e.message))
      .slice(0, 40)
      .map((e) => ({ lap: e.lap, message: e.message })),
  };
}

const hashOf = (facts: object) => createHash("sha256").update(JSON.stringify(facts)).digest("hex").slice(0, 16);

export function needsRecap(race: Race, detail: RaceDetail): boolean {
  const facts = recapFacts(race, detail);
  return !!facts && detail.recap?.sourceHash !== hashOf(facts);
}

export async function writeRecap(race: Race, detail: RaceDetail): Promise<RaceDetail["recap"] | null> {
  const facts = recapFacts(race, detail);
  if (!facts) return null;

  const summary = await summarizeRace(facts);
  const winner = surname(facts.classification[0].driver);
  if (!summary?.tr.includes(winner) || !summary.en.includes(winner)) return null;
  return { ...summary, sourceHash: hashOf(facts) };
}
