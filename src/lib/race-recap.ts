import { createHash } from "crypto";
import { summarizeRace } from "@/lib/gemini";
import type { Race, RaceControlEvent, RaceDetail, RaceResult } from "@/types/series";

const surname = (name: string) => name.trim().split(/\s+/).pop()!;

function outcome(r: RaceResult, winnerLaps: number | undefined): string {
  if (r.position === 1) return `won in ${r.time}`;
  if (r.status === "Finished") return r.gap ? `finished ${r.gap} behind the winner` : "finished";
  if (r.status === "Lapped") {
    // Jolpica's gap for a lapped car is not the gap to the winner.
    const down = winnerLaps && r.laps ? winnerLaps - r.laps : 0;
    return down > 0 ? `finished ${down} ${down === 1 ? "lap" : "laps"} down` : "finished at least one lap down";
  }
  if (r.status === "Retired") return r.laps ? `retired after ${r.laps} ${r.laps === 1 ? "lap" : "laps"}` : "retired on the first lap";
  return r.status.toLowerCase();
}

interface Interruption {
  type: "safety car" | "virtual safety car" | "red flag";
  lap?: number;
  fromLap?: number;
  toLap?: number;
  endedBy?: "red flag";
}

// Raw messages like "SAFETY CAR IN THIS LAP" get misread by the model, so it only sees what they mean.
function interruptions(events: RaceControlEvent[]): Interruption[] {
  const list: Interruption[] = [];
  let open: Interruption | null = null;
  const close = (lap: number | undefined, endedBy?: "red flag") => {
    if (open && endedBy) open.endedBy = endedBy;
    else if (open && open.fromLap === lap) {
      open.lap = lap;
      delete open.fromLap;
    } else if (open) open.toLap = lap;
    open = null;
  };
  for (const { lap, message } of events) {
    const deployed = /^(VIRTUAL SAFETY CAR|VSC|SAFETY CAR) DEPLOYED/i.exec(message)?.[1];
    if (deployed) {
      close(lap);
      open = { type: /^safety/i.test(deployed) ? "safety car" : "virtual safety car", fromLap: lap };
      list.push(open);
    } else if (/^(SAFETY CAR IN THIS LAP|(VIRTUAL SAFETY CAR|VSC) ENDING)/i.test(message)) {
      close(lap);
    } else if (/^RED FLAG/i.test(message)) {
      close(lap, "red flag");
      list.push({ type: "red flag", lap });
    }
  }
  return list;
}

function penalties(events: RaceControlEvent[], byNumber: Map<number | undefined, string>) {
  return events.flatMap(({ lap, message }) => {
    const m = /^(?:FIA STEWARDS: )?((?:\d+ SECOND )?[A-Z -]*PENALTY) FOR CAR (\d+) \((\w+)\)(?: - (.+?))?(?: \(\d+:\d+:\d+\))?$/i.exec(message.trim());
    if (!m || /served/i.test(m[1])) return [];
    return [{ lap, driver: byNumber.get(Number(m[2])) ?? m[3], penalty: m[1].toLowerCase(), reason: m[4]?.toLowerCase() }];
  });
}

/** Everything the summary may be built from. Null until the race has a full classification. */
export function recapFacts(race: Race, detail: RaceDetail) {
  const results = race.results ?? [];
  if (results.length < 15) return null;

  const byNumber = new Map(results.map((r) => [r.driverNumber, surname(r.driverName)]));
  const firstOnGrid = results.find((r) => r.gridPosition === 1);
  const fastest = detail.qualifyingResults?.find((q) => q.position === 1);
  // A grid penalty gives first place on the grid to someone who did not take pole.
  const pole = fastest && firstOnGrid?.driverId === fastest.driverId ? surname(fastest.driverName) : undefined;

  return {
    race: race.name,
    circuit: race.circuitName,
    laps: results[0].laps,
    pole,
    classification: results.map((r) => ({
      position: r.position,
      driver: r.driverName,
      team: r.team,
      grid: r === firstOnGrid && !pole ? "1, but not on pole position" : r.gridPosition,
      outcome: outcome(r, results[0].laps),
    })),
    fastestLap: results.filter((r) => r.fastestLap).map((r) => ({ driver: surname(r.driverName), time: r.fastestLapTime }))[0],
    tyres: detail.tireStints
      .filter((s) => s.compound !== "UNKNOWN" && results.some((r) => r.position <= 5 && r.driverNumber === s.driverNumber))
      .map((s) => ({ driver: byNumber.get(s.driverNumber), compound: s.compound, fromLap: s.lapStart, toLap: s.lapEnd })),
    interruptions: interruptions(detail.raceControl),
    penalties: penalties(detail.raceControl, byNumber),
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
  if (!facts.pole && /\bpole\b/i.test(summary.tr + summary.en)) return null;
  return { ...summary, sourceHash: hashOf(facts) };
}
