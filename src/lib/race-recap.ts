import { createHash } from "crypto";
import { summarizeRace } from "@/lib/gemini";
import { lapsDown } from "@/lib/result-status";
import type { Race, RaceControlEvent, RaceDetail, RaceResult } from "@/types/series";

// The model places this mark; the finished safety car and red flag sentences replace it.
const INTERRUPTIONS_MARK = "[INTERRUPTIONS]";

const surname = (name: string) => name.trim().split(/\s+/).pop()!;

function outcome(r: RaceResult, winnerLaps: number | undefined): string {
  if (r.position === 1) return `won in ${r.time}`;
  if (r.status === "Finished") return r.gap ? `finished ${r.gap} behind the winner` : "finished";
  if (r.status === "Lapped") {
    const down = lapsDown(r, winnerLaps);
    return down ? `finished ${down} ${down === 1 ? "lap" : "laps"} down` : "finished at least one lap down";
  }
  if (r.status === "Retired") return r.laps ? `retired after ${r.laps} ${r.laps === 1 ? "lap" : "laps"}` : "retired on the first lap";
  return r.status.toLowerCase();
}

type InterruptionType = "safety car" | "virtual safety car" | "red flag";

function interruptions(events: RaceControlEvent[], raceLaps: number | undefined) {
  const periods: Array<{ type: InterruptionType; from: number; to: number }> = [];
  let open: (typeof periods)[number] | null = null;
  const close = (lap: number) => {
    if (open) open.to = lap;
    open = null;
  };
  for (const { lap, message } of events) {
    if (lap === undefined) continue;
    const deployed = /^(VIRTUAL SAFETY CAR|VSC|SAFETY CAR) DEPLOYED/i.exec(message)?.[1];
    if (deployed) {
      close(lap);
      open = { type: /^safety/i.test(deployed) ? "safety car" : "virtual safety car", from: lap, to: raceLaps ?? lap };
      periods.push(open);
    } else if (/^(SAFETY CAR IN THIS LAP|(VIRTUAL SAFETY CAR|VSC) ENDING)/i.test(message)) {
      close(lap);
    } else if (/^RED FLAG/i.test(message)) {
      close(lap);
      periods.push({ type: "red flag", from: lap, to: lap });
    }
  }
  return periods;
}

const INTERRUPTION_TEXT: Record<InterruptionType, { tr: (when: string) => string; en: (when: string) => string }> = {
  "safety car": { tr: (when) => `Güvenlik aracı ${when} pistteydi.`, en: (when) => `The safety car was on track on ${when}.` },
  "virtual safety car": { tr: (when) => `Sanal güvenlik aracı ${when} devredeydi.`, en: (when) => `The virtual safety car was active on ${when}.` },
  "red flag": { tr: (when) => `Yarış ${when} kırmızı bayrakla durduruldu.`, en: (when) => `The race was stopped with a red flag on ${when}.` },
};

/** Written here and not by the model, which misread these messages and joined separate laps into one range. */
function interruptionText(events: RaceControlEvent[], raceLaps: number | undefined): { tr: string; en: string } | undefined {
  const periods = interruptions(events, raceLaps);
  if (!periods.length) return undefined;
  const sentences = [...new Set(periods.map((p) => p.type))].map((type) => {
    const laps = [...new Set(periods.filter((p) => p.type === type).map((p) => (p.from === p.to ? `${p.from}` : `${p.from}-${p.to}`)))];
    const list = (and: string) => (laps.length > 1 ? `${laps.slice(0, -1).join(", ")} ${and} ${laps.at(-1)}` : laps[0]);
    const single = laps.length === 1 && !laps[0].includes("-");
    return {
      tr: INTERRUPTION_TEXT[type].tr(`${list("ve")}. ${single ? "turda" : "turlarda"}`),
      en: INTERRUPTION_TEXT[type].en(`${single ? "lap" : "laps"} ${list("and")}`),
    };
  });
  return { tr: sentences.map((s) => s.tr).join(" "), en: sentences.map((s) => s.en).join(" ") };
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
    interruptions: interruptionText(detail.raceControl, results[0].laps),
    penalties: penalties(detail.raceControl, byNumber),
  };
}

const hashOf = (facts: object) => createHash("sha256").update(JSON.stringify(facts)).digest("hex").slice(0, 16);

export function needsRecap(race: Race, detail: RaceDetail): boolean {
  const facts = recapFacts(race, detail);
  return !!facts && detail.recap?.sourceHash !== hashOf(facts);
}

function withInterruptions(text: string, sentence = ""): string {
  const [before, ...after] = text.split(INTERRUPTIONS_MARK);
  return [before, sentence, ...after].map((part) => part.replace(/^\s*\.?\s+|\s+$/g, "")).filter((part) => part && part !== ".").join(" ");
}

export async function writeRecap(race: Race, detail: RaceDetail): Promise<RaceDetail["recap"] | null> {
  const facts = recapFacts(race, detail);
  if (!facts) return null;

  const summary = await summarizeRace({ ...facts, interruptions: facts.interruptions && INTERRUPTIONS_MARK });
  const winner = surname(facts.classification[0].driver);
  if (!summary?.tr.includes(winner) || !summary.en.includes(winner)) return null;
  const written = summary.tr + summary.en;
  if (!facts.pole && /\bpole\b/i.test(written)) return null;
  const aboutPenalty = facts.penalties.some((p) => /safety car|vsc|red flag/i.test(p.reason ?? ""));
  if (!aboutPenalty && /güvenlik aracı|safety car|kırmızı bayrak|red flag/i.test(written)) return null;
  return {
    tr: withInterruptions(summary.tr, facts.interruptions?.tr),
    en: withInterruptions(summary.en, facts.interruptions?.en),
    sourceHash: hashOf(facts),
  };
}
