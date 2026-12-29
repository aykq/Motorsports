import type { Driver, RaceResult } from "@/types/series";
import { matchDriver } from "./match-driver";

// motorsport.com uses its own driver slugs (`george-russell`); the rest of the
// app keys on Jolpica ids (`russell`). Map scraped results onto the season roster
// so both sources agree.
export function normalizeScrapedResults(
  results: RaceResult[],
  roster: Driver[]
): RaceResult[] {
  return results.map((r) => {
    const d = matchDriver(roster, r.driverName, r.driverNumber);
    if (!d) return r;
    return {
      ...r,
      driverId: d.id,
      driverName: `${d.firstName} ${d.lastName}`.trim(),
      driverCode: d.code ?? r.driverCode,
      team: d.team ?? r.team,
      teamId: d.teamId ?? r.teamId,
    };
  });
}
