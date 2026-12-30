import fs from "node:fs/promises";
import path from "node:path";
import { getAdapter } from "@/lib/adapters";
import {
  getCachedSchedule,
  renumberRounds,
  setCachedSchedule,
  setCachedStandings,
  setCachedDrivers,
  setCachedCircuitData,
  getCachedCircuitData,
} from "@/lib/cache";
import { syncRaceDetails } from "@/lib/race-detail";
import { f1RaceUrlSlugs, scrapeF1CircuitData } from "@/lib/adapters/f1/circuit-scraper";
import {
  WIKIPEDIA_CIRCUIT_TITLES,
  scrapeCircuitHistory,
  scrapeWikipediaCircuitSpecs,
} from "@/lib/adapters/f1/circuit-history-scraper";
import { summarizeCircuitHistory } from "@/lib/gemini";
import type { Race, Driver, ScrapedCircuitData } from "@/types/series";

const MOTO_SERIES = new Set(["motogp", "moto2", "moto3"]);

async function downloadDriverImages(drivers: Driver[], slug: string): Promise<Driver[]> {
  if (!MOTO_SERIES.has(slug)) return drivers;

  const dir = path.join(process.cwd(), "public", "motogp", "drivers");
  await fs.mkdir(dir, { recursive: true });

  return Promise.all(
    drivers.map(async (driver) => {
      if (!driver.image?.startsWith("http")) return driver;

      try {
        const ext = driver.image.match(/\.(png|jpe?g|webp)(?:[?#]|$)/i)?.[1]?.toLowerCase() ?? "jpg";
        const filename = `${driver.id}.${ext}`;
        const filePath = path.join(dir, filename);

        // Already downloaded — return local path immediately
        try {
          await fs.access(filePath);
          return { ...driver, image: `/motogp/drivers/${filename}` };
        } catch {}

        const res = await fetch(driver.image, {
          headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
            "Accept": "image/avif,image/webp,image/png,image/*,*/*;q=0.8",
            "Referer": "https://www.motogp.com/",
          },
          signal: AbortSignal.timeout(15000),
        });

        if (!res.ok) return driver;

        await fs.writeFile(filePath, Buffer.from(await res.arrayBuffer()));
        return { ...driver, image: `/motogp/drivers/${filename}` };
      } catch {
        return driver;
      }
    })
  );
}

export interface SyncResult {
  slug: string;
  season: number;
  racesCount: number;
  driversCount: number;
  raceDetailsSynced: number;
  errors: string[];
  failed: boolean; // there were errors and no source delivered any data
}

// Sources sometimes return a partial calendar, so a round has to stay missing before it counts as cancelled.
const CANCEL_AFTER_MISSING_MS = 25 * 60 * 1000;

// Rounds from here on are not real round numbers; pages hide them. 900+ belongs to CANCELLED_RACE_OVERRIDES.
const DROPPED_ROUND_BASE = 950;

// Jolpica renumbers the season when a race is dropped, so an F1 race is recognised by its circuit.
function racesByKey(slug: string, races: Race[]): Map<string, Race> {
  if (slug !== "f1") return new Map(races.map((r) => [String(r.round), r]));
  const visits = new Map<string, number>();
  return new Map(
    [...races]
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
      .map((r) => {
        const visit = (visits.get(r.circuitId) ?? 0) + 1;
        visits.set(r.circuitId, visit);
        return [`${r.circuitId}#${visit}`, r];
      })
  );
}

async function mergeRemovedAsCancelled(
  slug: string,
  season: number,
  incomingRaces: Race[]
): Promise<{ races: Race[]; sourceEmpty: boolean }> {
  const { races: existing } = await getCachedSchedule(slug, season);
  if (!existing.length || !incomingRaces.length) {
    return { races: incomingRaces, sourceEmpty: existing.length > 0 };
  }

  const now = Date.now();
  const notStarted = (r: Race) => new Date(r.date).getTime() > now;
  // A new season is published round by round; a half-entered calendar must not cancel the rest.
  if (existing.length - incomingRaces.length > 2 && [...existing, ...incomingRaces].every((r) => r.status === "cancelled" || notStarted(r))) {
    return { races: [], sourceEmpty: false };
  }

  const existingByKey = racesByKey(slug, existing);
  const incomingByKey = racesByKey(slug, incomingRaces);
  const unmatched = [...incomingByKey].filter(([key]) => !existingByKey.has(key)).map(([, race]) => race);
  const taken = new Set(incomingRaces.map((r) => r.round));
  const sameRound = (race: Race) =>
    unmatched.find((r) => r.round === race.round && (r.name === race.name || r.date.slice(0, 10) === race.date.slice(0, 10)));
  const moves = new Map<number, number>();
  const removedRaces: Race[] = [];

  for (const [key, race] of existingByKey) {
    const match = incomingByKey.get(key) ?? sameRound(race);
    let round = match?.round ?? race.round;
    if (!match) {
      for (let free = DROPPED_ROUND_BASE; taken.has(round); free++) round = free;
      taken.add(round);
      if (race.status !== "cancelled") removedRaces.push({ ...race, round });
    }
    if (round !== race.round) moves.set(race.round, round);
  }
  await renumberRounds(slug, season, moves);

  const kept = removedRaces.map(({ missingSince = now, ...race }): Race =>
    now - missingSince >= CANCEL_AFTER_MISSING_MS
      ? { ...race, status: "cancelled" }
      : { ...race, missingSince }
  );

  return {
    races: [...incomingRaces, ...kept],
    sourceEmpty: false,
  };
}

const EMPTY_SOURCE = "source returned no data, kept the stored data";

/** Resolves to a message when the source had nothing and the stored calendar was kept. */
export async function syncScheduleOnly(slug: string, season: number): Promise<string | undefined> {
  const adapter = getAdapter(slug);
  if (!adapter) return;
  const { races, sourceEmpty } = await mergeRemovedAsCancelled(slug, season, await adapter.fetchSchedule(season));
  await setCachedSchedule(slug, season, races);
  return sourceEmpty ? EMPTY_SOURCE : undefined;
}

// ── Admin panelindeki kategori-bazlı sync butonları için: her biri tek bir veri
// türünü, sadece verilen sezon için tazeler. Geçmiş sezonlar buraya asla otomatik
// bağlanmaz — sadece elle çalıştırılan bir kerelik backfill script'leriyle girer.

export async function syncDriverStandingsOnly(slug: string, season: number): Promise<number> {
  const adapter = getAdapter(slug);
  if (!adapter) return 0;
  const standings = await adapter.fetchStandings(season, "driver");
  await setCachedStandings(slug, season, "driver", standings);
  return standings.length;
}

export async function syncTeamStandingsOnly(slug: string, season: number): Promise<number> {
  const adapter = getAdapter(slug);
  if (!adapter) return 0;
  const standings = await adapter.fetchStandings(season, "team");
  await setCachedStandings(slug, season, "team", standings);
  return standings.length;
}

export async function syncDriversOnly(slug: string, season: number): Promise<number> {
  const adapter = getAdapter(slug);
  if (!adapter) return 0;
  const drivers = await downloadDriverImages(await adapter.fetchDrivers(season), slug);
  await setCachedDrivers(slug, drivers);
  return drivers.length;
}

export async function syncSeries(slug: string, season: number): Promise<SyncResult> {
  const adapter = getAdapter(slug);
  if (!adapter) throw new Error(`Unknown series: ${slug}`);

  const errors: string[] = [];
  let racesCount = 0;
  let driversCount = 0;
  let raceDetailsSynced = 0;
  let delivered = 0;

  const [scheduleResult, driverResult, teamResult, driversResult] =
    await Promise.allSettled([
      adapter.fetchSchedule(season),
      adapter.fetchStandings(season, "driver"),
      adapter.fetchStandings(season, "team"),
      adapter.fetchDrivers(season),
    ]);

  if (scheduleResult.status === "fulfilled") {
    // API'den kalkan round'ları iptal olarak koru
    const { races: racesWithCancelled, sourceEmpty } = await mergeRemovedAsCancelled(
      slug,
      season,
      scheduleResult.value
    );
    if (sourceEmpty) errors.push(`schedule: ${EMPTY_SOURCE}`);
    if (scheduleResult.value.length) delivered++;
    await setCachedSchedule(slug, season, racesWithCancelled);
    racesCount = racesWithCancelled.length;

    const detailSync = await syncRaceDetails(slug, season, racesWithCancelled);
    raceDetailsSynced = detailSync.synced;
    errors.push(...detailSync.errors);
  } else {
    errors.push(`schedule: ${scheduleResult.reason}`);
  }

  if (driverResult.status === "fulfilled") {
    const stored = await setCachedStandings(slug, season, "driver", driverResult.value);
    if (!stored) errors.push(`driver standings: ${EMPTY_SOURCE}`);
    if (driverResult.value.length) delivered++;
  } else {
    errors.push(`driver standings: ${driverResult.reason}`);
  }

  if (teamResult.status === "fulfilled") {
    const stored = await setCachedStandings(slug, season, "team", teamResult.value);
    if (!stored) errors.push(`team standings: ${EMPTY_SOURCE}`);
    if (teamResult.value.length) delivered++;
  } else {
    errors.push(`team standings: ${teamResult.reason}`);
  }

  if (driversResult.status === "fulfilled") {
    const drivers = await downloadDriverImages(driversResult.value, slug);
    await setCachedDrivers(slug, drivers);
    driversCount = drivers.length;
    if (drivers.length) delivered++;
  } else {
    errors.push(`drivers: ${driversResult.reason}`);
  }

  return { slug, season, racesCount, driversCount, raceDetailsSynced, errors, failed: errors.length > 0 && delivered === 0 };
}

const CIRCUIT_SCRAPE_DELAY_MS = 500;
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface CircuitSyncResult {
  synced: number;
  skipped: number;
  errors: string[];
}

/**
 * f1.com'un pist sayfalarını (Circuit Length/Laps/Race Distance/Fastest Lap/görsel)
 * tek tek scrape edip cached_circuit tablosuna yazar. Sadece F1 için — diğer
 * serilerde bu veri kaynağı yok. Ayrı, düşük sıklıkta bir cron job'dan tetiklenmesi
 * amaçlanıyor (bkz. docs/cron-setup.md), 6 saatlik tam sync'e dahil değil —
 * 23 sayfayı taramak zaman alıyor ve f1.com'u sık taramak istemiyoruz.
 */
export async function syncCircuitData(season: number): Promise<CircuitSyncResult> {
  const urlSlugs = f1RaceUrlSlugs(season);
  const circuitIds = Array.from(
    new Set([...Object.keys(urlSlugs), ...Object.keys(WIKIPEDIA_CIRCUIT_TITLES)])
  );
  const errors: string[] = [];
  let synced = 0;
  let skipped = 0;

  for (const circuitId of circuitIds) {
    try {
      const existing = await getCachedCircuitData("f1", circuitId);
      const hasLiveSpecsSource = Boolean(urlSlugs[circuitId]);

      const specsData = hasLiveSpecsSource
        ? await scrapeF1CircuitData(circuitId, season)
        : null;

      // No f1.com page for this circuit (dropped from the calendar, or never had one) —
      // fall back to Wikipedia's infobox for length/corners/lap record. Off-calendar circuits
      // are frozen in time (their Wikipedia data won't meaningfully change), so once we've
      // captured it once we stop re-fetching on every sync — only the current-calendar
      // circuits (which DO get fresh f1.com data each time) are worth re-checking.
      const needsWikiSpecsBackfill = !hasLiveSpecsSource && existing?.lengthKm == null;
      const wikiSpecs =
        needsWikiSpecsBackfill && WIKIPEDIA_CIRCUIT_TITLES[circuitId]
          ? await scrapeWikipediaCircuitSpecs(WIKIPEDIA_CIRCUIT_TITLES[circuitId])
          : null;

      let fetched = specsData !== null || wikiSpecs !== null;
      let history = existing?.history ?? null;
      const needsHistoryCheck = hasLiveSpecsSource || existing?.history == null;
      if (needsHistoryCheck) {
        try {
          const historyScrape = await scrapeCircuitHistory(circuitId);
          if (historyScrape) {
            fetched = true;
            if (historyScrape.sourceHash !== history?.sourceHash) {
              const summary = await summarizeCircuitHistory(historyScrape.circuitName, historyScrape.rawText);
              if (summary) {
                history = {
                  tr: summary.tr,
                  en: summary.en,
                  sourceHash: historyScrape.sourceHash,
                  links: historyScrape.links,
                  updatedAt: new Date().toISOString(),
                };
              } else {
                errors.push(`${circuitId}: history summarize failed (Gemini)`);
                history = history ? { ...history, links: historyScrape.links } : null;
              }
            } else if (history) {
              // Hash unchanged implies history is already set (see condition above —
              // sourceHash only matches an existing value when one exists), but TS can't
              // narrow through the optional-chaining comparison, so guard explicitly.
              history = { ...history, links: historyScrape.links };
            }
          }
        } catch (err) {
          errors.push(`${circuitId}: history scrape failed — ${err}`);
        }
      }

      const merged: ScrapedCircuitData = {
        lengthKm: specsData?.lengthKm ?? wikiSpecs?.lengthKm ?? existing?.lengthKm ?? null,
        officialLaps: specsData?.officialLaps ?? existing?.officialLaps ?? null,
        raceDistanceKm: specsData?.raceDistanceKm ?? existing?.raceDistanceKm ?? null,
        firstGrandPrix: specsData?.firstGrandPrix ?? existing?.firstGrandPrix ?? null,
        fastestLap: specsData?.fastestLap ?? wikiSpecs?.fastestLap ?? existing?.fastestLap ?? null,
        trackImageUrl: specsData?.trackImageUrl ?? existing?.trackImageUrl ?? null,
        corners: wikiSpecs?.corners ?? existing?.corners ?? null,
        history,
      };

      const hasAnyData =
        merged.lengthKm !== null ||
        merged.officialLaps !== null ||
        merged.raceDistanceKm !== null ||
        merged.firstGrandPrix !== null ||
        merged.fastestLap !== null ||
        merged.trackImageUrl !== null ||
        merged.corners != null ||
        merged.history != null;

      if (fetched && hasAnyData) {
        await setCachedCircuitData("f1", circuitId, merged);
        synced++;
      } else {
        skipped++;
      }
    } catch (err) {
      errors.push(`${circuitId}: ${err}`);
    }
    await sleep(CIRCUIT_SCRAPE_DELAY_MS);
  }

  if (synced === 0 && !errors.length) errors.push("no circuit source returned any data");

  return { synced, skipped, errors };
}
