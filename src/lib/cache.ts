import { cache } from "react";
import { unstable_cache } from "next/cache";
import { db } from "@/db";
import { cachedRaces, cachedStandings, cachedDrivers, cachedRaceDetails, cachedNews, cachedCircuits } from "@/db/schema";
import { eq, and, inArray, sql, type SQLWrapper } from "drizzle-orm";
import type { Race, RaceWithYear, Standing, Driver, StandingType, RaceDetail, ScrapedCircuitData } from "@/types/series";
import { getF1DriverImage } from "@/lib/adapters/f1/driver-images";
import { keepFullerResults } from "@/lib/adapters/f1/results-completeness";
import { raceDurationHours } from "@/lib/race-duration";

function resolveDriverImage(slug: string, driver: Driver): string | undefined {
  if (slug === "f1") return getF1DriverImage(driver.id) ?? driver.image;
  return driver.image;
}

const TTL_MS = 30 * 60 * 1000;
const DEFAULT_LIVE_WINDOW_MS = 3 * 60 * 60 * 1000;

// Sprint seansı live pencereleri (seri bazlı) — süre + buffer
const SPRINT_LIVE_WINDOW_MS: Record<string, number> = {
  f1:     90 * 60 * 1000,  // F1 Sprint ~30 dk
  motogp: 90 * 60 * 1000,  // MotoGP Sprint ~20 dk
  moto2:  90 * 60 * 1000,
  moto3:  90 * 60 * 1000,
  gt3:     2 * 60 * 60 * 1000, // GT3 Sprint yarışı ~1 saat
};
const DEFAULT_SPRINT_LIVE_WINDOW_MS = 2 * 60 * 60 * 1000;

export function isFresh(fetchedAt: Date): boolean {
  return Date.now() - fetchedAt.getTime() < TTL_MS;
}

// "24 Hours of Le Mans" → 26h, "8 Hours of Bahrain" → 10h, "Qatar 1812 km" → 12h,
// "Endurance Cup" → 5h, diğerleri → 3h
function raceLiveWindowMs(raceName: string): number {
  const hours = raceDurationHours(raceName);
  if (hours !== null) return (hours + 2) * 60 * 60 * 1000;
  if (/endurance/i.test(raceName) || /le mans/i.test(raceName)) {
    return 5 * 60 * 60 * 1000;
  }
  return DEFAULT_LIVE_WINDOW_MS;
}

// Only series whose stored "completed" comes from the source; F1/GT adapters derive it from the clock.
const SOURCE_STATUS_SERIES = new Set(["motogp", "moto2", "moto3", "wec"]);

export function recomputeRaceStatus(race: Race, seriesSlug?: string): Race {
  if (race.status === "cancelled") return race;
  // Sonuçlar geldiyse kesin "completed" — saat penceresini geçersiz kıl
  if (race.results && race.results.length > 0) {
    return { ...race, status: "completed" };
  }

  const now = Date.now();

  // Sprint seansı aktifse "live" — ana yarıştan bağımsız kontrol
  const sprintSession = race.sessions.find((s) => s.type === "sprint");
  if (sprintSession) {
    const sprintTime = new Date(sprintSession.date).getTime();
    const sprintWindow = seriesSlug
      ? (SPRINT_LIVE_WINDOW_MS[seriesSlug] ?? DEFAULT_SPRINT_LIVE_WINDOW_MS)
      : DEFAULT_SPRINT_LIVE_WINDOW_MS;
    if (sprintTime <= now && sprintTime > now - sprintWindow) {
      return { ...race, status: "live" };
    }
  }

  const raceSession = race.sessions.find((s) => s.type === "race");
  const raceDate = new Date(raceSession?.date ?? race.date).getTime();
  const liveWindowMs = raceLiveWindowMs(race.name);
  let status: Race["status"];
  if (raceDate > now) status = "upcoming";
  else if (race.status === "completed" && seriesSlug && SOURCE_STATUS_SERIES.has(seriesSlug)) status = "completed";
  else if (raceDate > now - liveWindowMs) status = "live";
  else status = "completed";
  return { ...race, status };
}

// ─── Schedule ─────────────────────────────────────────────────────────────────

// Must stay React cache() (per-request only), not unstable_cache: its SWR
// revalidate serves a stale entry to the first visitor after a quiet gap, which
// stuck the "next race" widget on a finished race. Page is already dynamic.
export const getCachedSchedule = cache(
  async (
    slug: string,
    season: number
  ): Promise<{ races: Race[]; fresh: boolean }> => {
    const rows = await db.query.cachedRaces.findMany({
      where: and(eq(cachedRaces.seriesSlug, slug), eq(cachedRaces.season, season)),
      orderBy: (t, { asc }) => [asc(t.round)],
    });
    if (!rows.length) return { races: [], fresh: false };
    const fresh = isFresh(rows[rows.length - 1].fetchedAt);
    return { races: rows.map((r) => recomputeRaceStatus(r.data as Race, r.seriesSlug)), fresh };
  }
);

// Backfill edilen geçmiş sezonları mevcut yılla birlikte döner. Sync/cron her
// zaman sadece mevcut yılı çeker — bu fonksiyon sadece OKUMA amaçlı, geçmiş
// veriyi asla tetiklemez.
export const FIRST_HISTORY_SEASON = 2021;

export async function getCachedScheduleMultiYear(slug: string): Promise<RaceWithYear[]> {
  const currentYear = new Date().getFullYear();
  const years = Array.from({ length: currentYear - FIRST_HISTORY_SEASON + 1 }, (_, i) => currentYear - i);
  const results = await Promise.all(years.map((y) => getCachedSchedule(slug, y)));
  return results.flatMap((r, i) => r.races.map((race) => ({ ...race, raceYear: years[i] })));
}

function keepKnownSessionTimes(incoming: Race, existing: Race | undefined): Race {
  if (!incoming.sessionTimesEstimated || !existing || existing.sessionTimesEstimated) return incoming;
  if (existing.date.slice(0, 10) !== incoming.date.slice(0, 10)) return incoming;
  return { ...incoming, date: existing.date, sessions: existing.sessions, sessionTimesEstimated: undefined };
}

/** Moves stored races, with their session details, to the round numbers the source now uses. */
export async function renumberRounds(slug: string, season: number, moves: Map<number, number>): Promise<void> {
  if (!moves.size) return;
  const from = [...moves.keys()];
  await db.transaction(async (tx) => {
    const raceRows = and(eq(cachedRaces.seriesSlug, slug), eq(cachedRaces.season, season), inArray(cachedRaces.round, from));
    const detailRows = and(eq(cachedRaceDetails.seriesSlug, slug), eq(cachedRaceDetails.season, season), inArray(cachedRaceDetails.round, from));
    const races = await tx.query.cachedRaces.findMany({ where: raceRows });
    const details = await tx.query.cachedRaceDetails.findMany({ where: detailRows });

    // Every old row goes first: the new numbers overlap the old ones, and (series, season, round) is unique.
    await tx.delete(cachedRaces).where(raceRows);
    await tx.delete(cachedRaceDetails).where(detailRows);

    if (races.length) {
      await tx.insert(cachedRaces).values(
        races.map((r) => ({ ...r, round: moves.get(r.round)!, data: { ...(r.data as object), round: moves.get(r.round)! } }))
      );
    }
    if (details.length) await tx.insert(cachedRaceDetails).values(details.map((d) => ({ ...d, round: moves.get(d.round)! })));
  });
}

export async function setCachedSchedule(
  slug: string,
  season: number,
  races: Race[]
): Promise<void> {
  if (!races.length) return;

  // A partial results fetch must not overwrite a completed race that already has
  // more results stored.
  const existingRows = await db.query.cachedRaces.findMany({
    where: and(
      eq(cachedRaces.seriesSlug, slug),
      eq(cachedRaces.season, season),
      inArray(cachedRaces.round, races.map((r) => r.round))
    ),
  });
  const existingByRound = new Map(existingRows.map((row) => [row.round, row.data as Race]));
  const guarded = races.map((r) => {
    const existing = existingByRound.get(r.round);
    return keepKnownSessionTimes(keepFullerResults(r, existing), existing);
  });

  await db
    .insert(cachedRaces)
    .values(
      guarded.map((r) => ({
        seriesSlug: slug,
        season,
        round: r.round,
        data: r as unknown as Record<string, unknown>,
      }))
    )
    .onConflictDoUpdate({
      target: [cachedRaces.seriesSlug, cachedRaces.season, cachedRaces.round],
      set: {
        data: sql`excluded.data`,
        fetchedAt: sql`now()`,
      },
    });
}

// ─── Standings ────────────────────────────────────────────────────────────────

// unstable_cache: standings only change via full sync (6h) and post-race sync
// (30min), nothing reads them at cron-internal sub-minute cadence, so a longer
// window than schedule's is safe here.
export const getCachedStandings = unstable_cache(
  async (
    slug: string,
    season: number,
    type: StandingType
  ): Promise<{ standings: Standing[]; fresh: boolean }> => {
    const row = await db.query.cachedStandings.findFirst({
      where: and(
        eq(cachedStandings.seriesSlug, slug),
        eq(cachedStandings.season, season),
        eq(cachedStandings.type, type)
      ),
    });
    if (!row) return { standings: [], fresh: false };
    return {
      standings: row.data as Standing[],
      fresh: isFresh(row.fetchedAt),
    };
  },
  ["standings"],
  { revalidate: 300, tags: ["standings"] }
);

/** Returns false when an empty list arrived for stored standings, which are then kept. */
export async function setCachedStandings(
  slug: string,
  season: number,
  type: StandingType,
  standings: Standing[]
): Promise<boolean> {
  const [row] = await db
    .insert(cachedStandings)
    .values({
      seriesSlug: slug,
      season,
      type,
      data: standings as unknown as Record<string, unknown>[],
    })
    .onConflictDoUpdate({
      target: [cachedStandings.seriesSlug, cachedStandings.season, cachedStandings.type],
      set: {
        ...(standings.length ? { data: sql`excluded.data` } : {}),
        fetchedAt: sql`now()`,
      },
    })
    .returning({ data: cachedStandings.data });
  return standings.length > 0 || !(row?.data as Standing[] | undefined)?.length;
}

// ─── Drivers ──────────────────────────────────────────────────────────────────

export const getCachedDrivers = cache(async (
  slug: string
): Promise<{ drivers: Driver[]; fresh: boolean }> => {
  const rows = await db.query.cachedDrivers.findMany({
    where: eq(cachedDrivers.seriesSlug, slug),
  });
  if (!rows.length) return { drivers: [], fresh: false };
  const fresh = isFresh(rows[rows.length - 1].fetchedAt);
  const drivers = rows
    .map((r) => {
      const d = r.data as Driver;
      return { ...d, image: resolveDriverImage(r.seriesSlug, d) };
    })
    .sort((a, b) => (a.standingsPosition ?? 999) - (b.standingsPosition ?? 999));
  return { drivers, fresh };
});

// Below a full grid the list is partial, and nobody may be dropped because of it.
const F1_FULL_GRID = 20;

export async function setCachedDrivers(
  slug: string,
  drivers: Driver[]
): Promise<void> {
  if (!drivers.length) return;
  if (slug === "f1" && drivers.length >= F1_FULL_GRID) {
    const listed = new Set(drivers.map((d) => d.id));
    const stored = await db.query.cachedDrivers.findMany({ where: eq(cachedDrivers.seriesSlug, slug) });
    const departed = stored.filter((r) => !listed.has(r.driverId)).map((r) => r.id);
    if (departed.length) await db.delete(cachedDrivers).where(inArray(cachedDrivers.id, departed));
  }
  await db
    .insert(cachedDrivers)
    .values(
      drivers.map((d) => ({
        seriesSlug: slug,
        driverId: d.id,
        data: d as unknown as Record<string, unknown>,
      }))
    )
    .onConflictDoUpdate({
      target: [cachedDrivers.seriesSlug, cachedDrivers.driverId],
      set: {
        data: sql`excluded.data`,
        fetchedAt: sql`now()`,
      },
    });
}

// ─── Circuits (scraped specs/görsel — bkz. circuit-scraper.ts) ────────────────

export const getCachedCircuitData = cache(async (
  slug: string,
  circuitId: string
): Promise<ScrapedCircuitData | null> => {
  const row = await db.query.cachedCircuits.findFirst({
    where: and(eq(cachedCircuits.seriesSlug, slug), eq(cachedCircuits.circuitId, circuitId)),
  });
  return row ? (row.data as ScrapedCircuitData) : null;
});

export async function setCachedCircuitData(
  slug: string,
  circuitId: string,
  data: ScrapedCircuitData
): Promise<void> {
  await db
    .insert(cachedCircuits)
    .values({
      seriesSlug: slug,
      circuitId,
      data: data as unknown as Record<string, unknown>,
    })
    .onConflictDoUpdate({
      target: [cachedCircuits.seriesSlug, cachedCircuits.circuitId],
      set: {
        data: sql`excluded.data`,
        fetchedAt: sql`now()`,
      },
    });
}

// ─── Race (single round) ──────────────────────────────────────────────────────

export async function getCachedRaceByRound(
  slug: string,
  season: number,
  round: number
): Promise<Race | null> {
  const row = await db.query.cachedRaces.findFirst({
    where: and(
      eq(cachedRaces.seriesSlug, slug),
      eq(cachedRaces.season, season),
      eq(cachedRaces.round, round)
    ),
  });
  return row ? recomputeRaceStatus(row.data as Race, row.seriesSlug) : null;
}

// ─── Race Detail ──────────────────────────────────────────────────────────────

/** Throws when the read fails: a caller that took that for "nothing stored" would overwrite the weekend. */
export async function getRaceDetailRaw(
  slug: string,
  season: number,
  round: number,
): Promise<RaceDetail | null> {
  const row = await db.query.cachedRaceDetails.findFirst({
    where: and(
      eq(cachedRaceDetails.seriesSlug, slug),
      eq(cachedRaceDetails.season, season),
      eq(cachedRaceDetails.round, round)
    ),
  });
  return row ? (row.data as RaceDetail) : null;
}

export async function getStandingsByRound(slug: string, season: number): Promise<Map<number, Standing[]>> {
  const rows = await db
    .select({ round: cachedRaceDetails.round, standings: sql<Standing[] | null>`${cachedRaceDetails.data}->'driverStandingsAfter'` })
    .from(cachedRaceDetails)
    .where(and(eq(cachedRaceDetails.seriesSlug, slug), eq(cachedRaceDetails.season, season)));
  return new Map(rows.map((r) => [r.round, r.standings ?? []]));
}

export async function setCachedRaceDetail(
  slug: string,
  season: number,
  round: number,
  detail: RaceDetail
): Promise<void> {
  try {
    await db
      .insert(cachedRaceDetails)
      .values({
        seriesSlug: slug,
        season,
        round,
        data: detail as unknown as Record<string, unknown>,
      })
      .onConflictDoUpdate({
        target: [cachedRaceDetails.seriesSlug, cachedRaceDetails.season, cachedRaceDetails.round],
        set: {
          data: sql`excluded.data`,
          fetchedAt: sql`now()`,
        },
      });
  } catch {
    // non-fatal — page still works without caching
  }
}

// ─── News ─────────────────────────────────────────────────────────────────────

export type NewsItem = typeof cachedNews.$inferSelect;
export type NewsListItem = Omit<NewsItem, "content">;

// No unstable_cache here: the list is a single indexed query and the page is
// already dynamic (auth cookies). Cross-request caching only bought staleness —
// revalidateTag() marks the entry stale without a synchronous refill, so the
// first reader after each 2-hourly scrape got served the stale list. React
// cache() still dedups repeat calls within one request (e.g. the detail page
// reads by id in both generateMetadata and the component).
export const getCachedNews = cache(async (slug: string, limit = 10): Promise<NewsListItem[]> => {
  try {
    return await db.query.cachedNews.findMany({
      columns: { content: false },
      where: eq(cachedNews.seriesSlug, slug),
      orderBy: (t, { desc }) => [desc(t.publishedAt)],
      limit,
    });
  } catch {
    return [];
  }
});

export const getAllCachedNews = cache(async (limit = 30): Promise<NewsListItem[]> => {
  try {
    return await db.query.cachedNews.findMany({
      columns: { content: false },
      orderBy: (t, { desc }) => [desc(t.publishedAt)],
      limit,
    });
  } catch {
    return [];
  }
});

// Turkish and accented letters match with or without their marks, in either case.
const folded = (text: SQLWrapper | string) =>
  sql`lower(translate(${text}, 'İIıÇçĞğÖöŞşÜüÂâÎîÛûÁáÉéÍíÓóÚúÄäËëÑñ', 'iiiccggoossuuaaiiuuaaeeiioouuaaeenn'))`;

export async function searchNews(query: string, seriesSlug?: string, limit = 50): Promise<NewsListItem[]> {
  const words = query.trim().split(/\s+/).filter(Boolean).slice(0, 6);
  if (!words.length) return [];
  return db.query.cachedNews.findMany({
    columns: { content: false },
    where: (t) =>
      and(
        seriesSlug ? eq(t.seriesSlug, seriesSlug) : undefined,
        ...words.map((word) => sql`strpos(${folded(sql`${t.title} || ' ' || coalesce(${t.summary}, '')`)}, ${folded(sql`${word}::text`)}) > 0`)
      ),
    orderBy: (t, { desc }) => [desc(t.publishedAt)],
    limit,
  });
}

export const getCachedNewsById = cache(async (id: string): Promise<NewsItem | null> => {
  try {
    return (await db.query.cachedNews.findFirst({ where: eq(cachedNews.id, id) })) ?? null;
  } catch {
    return null;
  }
});
