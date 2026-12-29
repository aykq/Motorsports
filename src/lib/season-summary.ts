import type { Race, RaceResult } from "@/types/series";

export interface SeasonLeader {
  names: string[];
  count: number;
}

export interface SeasonSummary {
  races: number;
  winners: number;
  wins: SeasonLeader | null;
  podiums: SeasonLeader | null;
  fastestLaps: SeasonLeader | null;
}

function leader(results: RaceResult[]): SeasonLeader | null {
  const tally = new Map<string, { name: string; count: number }>();
  for (const r of results) {
    const entry = tally.get(r.driverId) ?? { name: r.driverName, count: 0 };
    tally.set(r.driverId, { ...entry, count: entry.count + 1 });
  }
  const count = Math.max(0, ...[...tally.values()].map((e) => e.count));
  return count ? { names: [...tally.values()].filter((e) => e.count === count).map((e) => e.name), count } : null;
}

export function summarizeSeason(races: Race[]): SeasonSummary | null {
  const held = races.filter((r) => r.status !== "cancelled");
  if (!held.length || held.some((r) => r.status !== "completed" || !r.results?.length)) return null;

  const results = held.flatMap((r) => r.results!);
  const wins = results.filter((r) => r.position === 1);
  return {
    races: held.length,
    winners: new Set(wins.map((r) => r.driverId)).size,
    wins: leader(wins),
    podiums: leader(results.filter((r) => r.position <= 3)),
    fastestLaps: leader(results.filter((r) => r.fastestLap)),
  };
}
