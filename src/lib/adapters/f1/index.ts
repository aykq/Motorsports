import type { SeriesAdapter, Race, RaceResult, Standing, Driver, Circuit, StandingType } from "@/types/series";
import {
  jolpicaFetchSchedule,
  jolpicaFetchResults,
  jolpicaFetchRaceResults,
  jolpicaFetchDriverStandings,
  jolpicaFetchTeamStandings,
  jolpicaFetchDrivers,
  jolpicaFetchCircuits,
} from "./jolpica";
import { fetchLatestOpenF1Drivers } from "./openf1";
import { fetchOpenF1Schedule } from "./openf1-schedule";
import { getF1DriverImage } from "./driver-images";
import { scrapeF1RaceResults } from "./motorsport-com-scraper";
import { normalizeScrapedResults } from "./normalize-scraped-results";
import { raceResultsLookIncomplete } from "./results-completeness";
import { ensureOrder, renumberByPosition } from "./session-order";
import { isReadyToAnnounce } from "@/lib/source-chain";

async function mergeDriverHeadshots(
  drivers: Driver[],
  season: number
): Promise<Driver[]> {
  const withLocal = drivers.map((d) => ({
    ...d,
    image: getF1DriverImage(d.id) ?? d.image,
  }));

  const stillMissing = withLocal.some((d) => !d.image);
  if (!stillMissing) return withLocal;

  try {
    const openF1Drivers = await fetchLatestOpenF1Drivers(season);
    const headshotMap = new Map(
      openF1Drivers.map((d) => [d.name_acronym?.toUpperCase(), d.headshot_url ?? undefined])
    );
    return withLocal.map((d) => ({
      ...d,
      image: d.image ?? (d.code ? headshotMap.get(d.code.toUpperCase()) : undefined),
    }));
  } catch {
    return withLocal;
  }
}

export const f1Adapter: SeriesAdapter = {
  slug: "f1",
  name: "Formula 1",

  fetchSchedule: async (season: number): Promise<Race[]> => {
    const [jolpicaRaces, resultsMap, roster] = await Promise.all([
      jolpicaFetchSchedule(season),
      jolpicaFetchResults(season),
      jolpicaFetchDrivers(season).catch(() => [] as Driver[]),
    ]);

    const races = jolpicaRaces.length ? jolpicaRaces : await fetchOpenF1Schedule(season);

    const now = Date.now();
    // Only backfill individual rounds when the bulk fetch partly succeeded — a
    // total Jolpica outage shouldn't fan out into a request per race.
    const bulkPartlyWorked = resultsMap.size > 0;
    return Promise.all(
      races.map(async (race) => {
        let jolpicaResults = resultsMap.get(race.round) ?? [];

        // The bulk paginated results fetch drops rows when a page fails; a
        // completed race with a near-empty result set means that, not a short
        // race. Backfill from the single-round endpoint, which doesn't paginate.
        if (bulkPartlyWorked && raceResultsLookIncomplete(race, jolpicaResults.length)) {
          const single = await jolpicaFetchRaceResults(season, race.round).catch(() => []);
          if (single.length > jolpicaResults.length) jolpicaResults = single;
        }

        // Jolpica sonuçları yayınlamadan önce (genellikle birkaç saat) motorsport.com
        // kullan — sadece son 48 saatte bitmiş, iptal olmayan yarışlar için.
        const raceTime = new Date(race.date).getTime();
        const isRecentFinished =
          race.status !== "cancelled" &&
          raceTime < now &&
          raceTime > now - 48 * 60 * 60 * 1000;
        const scrape = async () => normalizeScrapedResults(await scrapeF1RaceResults(season, race.name, roster), roster);

        if (jolpicaResults.length) {
          const results = await ensureOrder(
            jolpicaResults,
            `${season}/${race.round} race jolpica`,
            renumberByPosition,
            isRecentFinished ? scrape : undefined
          );
          return { ...race, results };
        }

        if (isRecentFinished) {
          const msResults = await scrape().catch(() => []);
          if (isReadyToAnnounce("race", msResults, now - raceTime)) {
            return { ...race, results: await ensureOrder(msResults, `${season}/${race.round} race mscom`, renumberByPosition) };
          }
        }

        return race;
      })
    );
  },

  fetchStandings: (season: number, type: StandingType): Promise<Standing[]> =>
    type === "driver"
      ? jolpicaFetchDriverStandings(season)
      : jolpicaFetchTeamStandings(season),

  fetchDrivers: async (season: number): Promise<Driver[]> => {
    const current = await jolpicaFetchDrivers(season);
    // Jolpica derives drivers from the standings, which stay empty until the first race.
    if (current.length) return mergeDriverHeadshots(current, season);
    const [everyone, lastResults, onTrack] = await Promise.all([
      jolpicaFetchDrivers(season - 1),
      jolpicaFetchResults(season - 1).catch(() => new Map<number, RaceResult[]>()),
      fetchLatestOpenF1Drivers(season).catch(() => []),
    ]);
    // The standings also hold stand-ins and drivers who left during the year; the last race shows the current grid.
    const finalGrid = new Set(lastResults.get(Math.max(...lastResults.keys()))?.map((r) => r.driverId));
    const previous = finalGrid.size >= 20 ? everyone.filter((d) => finalGrid.has(d.id)) : everyone;
    const newNumbers = new Map(onTrack.map((d) => [d.name_acronym?.toUpperCase(), d.driver_number]));
    return mergeDriverHeadshots(
      previous.map((d) => ({ ...d, number: newNumbers.get(d.code?.toUpperCase()) ?? d.number })),
      season
    );
  },

  fetchCircuits: (season: number): Promise<Circuit[]> => jolpicaFetchCircuits(season),
};
