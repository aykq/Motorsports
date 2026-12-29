import { cache } from "react";
import { FIRST_HISTORY_SEASON, getCachedSchedule, getCachedStandings } from "@/lib/cache";

/** The season every sync writes to. Pages must use the display seasons below instead. */
export function calendarSeason(): number {
  return new Date().getFullYear();
}

export const getScheduleSeason = cache(async (slug: string): Promise<number> => {
  const current = calendarSeason();
  if ((await getCachedSchedule(slug, current)).races.length) return current;
  return (await getCachedSchedule(slug, current - 1)).races.length ? current - 1 : current;
});

/** Can lag the schedule season: a new year has a calendar weeks before it has standings. */
export const getStandingsSeason = cache(async (slug: string): Promise<number> => {
  const current = calendarSeason();
  if ((await getCachedStandings(slug, current, "driver")).standings.length) return current;
  return (await getCachedStandings(slug, current - 1, "driver")).standings.length ? current - 1 : current;
});

/** Newest season that already has a finished race, for repairing stored race details. */
export async function getLatestRacedSeason(slug: string): Promise<number> {
  const current = calendarSeason();
  const raced = (await getCachedSchedule(slug, current)).races.some((r) => r.status === "completed" || r.status === "live");
  return raced ? current : current - 1;
}

/** Newest first. Only F1 has backfilled history. */
export function seasonsUpTo(slug: string, latest: number): number[] {
  return slug === "f1" ? Array.from({ length: latest - FIRST_HISTORY_SEASON + 1 }, (_, i) => latest - i) : [latest];
}

export function parseSeason(raw: string | undefined): number | null {
  const season = Number(raw);
  return Number.isInteger(season) && season >= FIRST_HISTORY_SEASON && season <= calendarSeason() ? season : null;
}
