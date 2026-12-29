import { properName } from "@/lib/driver-name";
import type { PracticeDriverResult, RaceDetail } from "@/types/series";

export type DriverIdentity = { driverId: string; driverName: string };

// Practice drivers are a projection of race.results (mapped by car number).
// When race.results get corrected, re-derive these; only rewrite an id that
// has a canonical match, never blank one out.
export function reconcilePracticeDrivers(
  results: PracticeDriverResult[],
  byNumber: Map<number, DriverIdentity>
): PracticeDriverResult[] {
  let changed = false;
  const out = results.map((r) => {
    const canonical = r.driverNumber != null ? byNumber.get(r.driverNumber) : undefined;
    const driverId = canonical?.driverId ?? r.driverId;
    const driverName = canonical?.driverName ?? properName(r.driverName);
    if (driverId === r.driverId && driverName === r.driverName) return r;
    changed = true;
    return { ...r, driverId, driverName };
  });
  return changed ? out : results;
}

// [field, fetched-flag] pairs. An empty array is only trusted when the flag is
// set; otherwise it means the OpenF1 fetch failed and the stored value wins.
const GUARDED_FIELDS: ReadonlyArray<
  readonly [keyof RaceDetail, keyof RaceDetail]
> = [
  ["practice1Results", "practice1Fetched"],
  ["practice2Results", "practice2Fetched"],
  ["practice3Results", "practice3Fetched"],
  ["tireStints", "stintsFetched"],
  ["raceControl", "raceControlFetched"],
];

// These have no fetched flag, so an empty list may be a failed request.
const UNFLAGGED_FIELDS: ReadonlyArray<keyof RaceDetail> = [
  "pitStops",
  "driverStandingsAfter",
  "teamStandingsAfter",
  "qualifyingResults",
  "sprintResults",
];

function len(v: unknown): number {
  return Array.isArray(v) ? v.length : 0;
}

export function mergeFetchedRaceDetail(
  stored: RaceDetail | null,
  fresh: RaceDetail
): RaceDetail {
  const merged: RaceDetail = { ...fresh };
  if (!stored) return merged;

  for (const key of Object.keys(stored) as (keyof RaceDetail)[]) {
    if (merged[key] === undefined) (merged[key] as unknown) = stored[key];
  }
  for (const field of UNFLAGGED_FIELDS) {
    if (len(fresh[field]) === 0 && len(stored[field]) > 0) (merged[field] as unknown) = stored[field];
  }

  for (const [field, flag] of GUARDED_FIELDS) {
    if (fresh[flag] === true) {
      (merged[flag] as boolean) = true;
      continue;
    }
    if (len(fresh[field]) === 0 && len(stored[field]) > 0) {
      (merged[field] as unknown) = stored[field];
    }
    if (stored[flag] === true) {
      (merged[flag] as boolean) = true;
    }
  }

  return merged;
}
