import type { Race } from "@/types/series";

// An F1 field is ~20 drivers and a finished race almost always classifies 18+.
// Well below that for a completed race means the bulk paginated results fetch
// dropped rows (a page failed), not that the race was actually short.
const MIN_PLAUSIBLE_RESULTS = 15;

export function raceResultsLookIncomplete(race: Race, haveCount: number): boolean {
  if (race.status === "cancelled" || race.status === "upcoming") return false;
  return haveCount < MIN_PLAUSIBLE_RESULTS;
}

// A partial fetch must never overwrite a race's stored results with fewer, and a
// race that has stored results took place, so it is never cancelled.
export function keepFullerResults(incoming: Race, existing: Race | undefined): Race {
  if (!existing) return incoming;
  const existingCount = existing.results?.length ?? 0;
  const incomingCount = incoming.results?.length ?? 0;
  const raced = incoming.status === "cancelled" && existingCount > 0;
  if (existingCount <= incomingCount && !raced) return incoming;
  return {
    ...incoming,
    ...(raced ? { status: "completed" as const } : {}),
    results: existingCount > incomingCount ? existing.results : incoming.results,
  };
}
