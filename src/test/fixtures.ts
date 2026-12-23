import { db, tableRows } from "./fake-db";
import { appSettings, cachedRaces, cachedRaceDetails, pushSubscriptions } from "@/db/schema";
import type { Race, RaceDetail } from "@/types/series";

export const HOUR = 60 * 60 * 1000;
export const MINUTE = 60 * 1000;
export const NOW = Date.parse("2026-05-10T12:00:00Z");

export const at = (offsetMs: number) => new Date(NOW + offsetMs).toISOString();

export function makeRace(overrides: Partial<Race> = {}): Race {
  const date = overrides.date ?? at(48 * HOUR);
  return {
    round: 1,
    name: "Example Grand Prix",
    circuitId: "example",
    circuitName: "Example Circuit",
    location: "Exampleville",
    country: "Exampleland",
    date,
    sessions: [{ type: "race", date }],
    status: "upcoming",
    ...overrides,
  };
}

export async function seedRace(slug: string, race: Race, season = 2026): Promise<void> {
  await db.insert(cachedRaces).values({ seriesSlug: slug, season, round: race.round, data: race as unknown as Record<string, unknown> });
}

export function storedRace(slug: string, round: number): Race | undefined {
  return tableRows<{ seriesSlug: string; round: number; data: Race }>(cachedRaces).find(
    (r) => r.seriesSlug === slug && r.round === round
  )?.data;
}

export function emptyDetail(overrides: Partial<RaceDetail> = {}): RaceDetail {
  return {
    pitStops: [],
    tireStints: [],
    raceControl: [],
    raceControlTr: [],
    driverStandingsAfter: [],
    teamStandingsAfter: [],
    weather: [],
    qualifyingResults: [],
    sprintResults: [],
    practice1Results: [],
    practice2Results: [],
    practice3Results: [],
    ...overrides,
  };
}

export async function seedDetail(round: number, detail: RaceDetail): Promise<void> {
  await db.insert(cachedRaceDetails).values({ seriesSlug: "f1", season: 2026, round, data: detail as unknown as Record<string, unknown> });
}

export function storedDetail(round: number): RaceDetail | undefined {
  return tableRows<{ round: number; data: RaceDetail }>(cachedRaceDetails).find((r) => r.round === round)?.data;
}

export async function showNonF1(value: boolean): Promise<void> {
  await db.insert(appSettings).values({ id: "singleton", showNonF1Series: value });
}

export async function subscribe(
  endpoint: string,
  seriesEnabled: string[],
  sessionPreferences: Record<string, string[]> = {}
): Promise<void> {
  await db.insert(pushSubscriptions).values({ userId: "u1", endpoint, keys: { p256dh: "p", auth: "a" }, seriesEnabled, sessionPreferences });
}
