import { cache } from "react";
import type { Driver, Race, RaceDetail, RaceResult, PracticeDriverResult, QualifyingDriverResult, Standing, TireStint } from "@/types/series";
import { getCachedDrivers, getCachedSchedule, getRaceDetailRaw, setCachedRaceDetail, setCachedSchedule } from "@/lib/cache";
import { properName } from "@/lib/driver-name";
import { mergeFetchedRaceDetail, reconcilePracticeDrivers, type DriverIdentity } from "@/lib/race-detail-merge";
import {
  jolpicaFetchPitStops,
  jolpicaFetchRoundDriverStandings,
  jolpicaFetchRoundTeamStandings,
  jolpicaFetchQualifyingResults,
  jolpicaFetchRaceResults,
  jolpicaFetchSprintResults,
} from "@/lib/adapters/f1/jolpica";
import {
  findOpenF1AllSessionKeys,
  fetchOpenF1Stints,
  fetchOpenF1RaceControl,
  fetchOpenF1PracticeResults,
  fetchOpenF1QualifyingResults,
  fetchOpenF1SprintResults,
  fetchOpenF1RaceResults,
  OpenF1NoDataError,
} from "@/lib/adapters/f1/openf1";
import {
  scrapeF1PracticeResults,
  scrapeF1QualifyingResults,
  scrapeF1RaceResults,
  scrapeF1RaceStints,
  scrapeF1SprintResults,
} from "@/lib/adapters/f1/motorsport-com-scraper";
import { normalizeScrapedResults } from "@/lib/adapters/f1/normalize-scraped-results";
import { fetchRaceWeather } from "@/lib/weather";
import { translateRaceControlMessages } from "@/lib/gemini";
import { logError } from "@/lib/error-log";
import { needsRecap, writeRecap } from "@/lib/race-recap";
import { ensureOrder, hasConsistentPositions, rankByLapTime, rankByTimes, renumberByPosition } from "@/lib/adapters/f1/session-order";
import { firstNonEmpty, isReadyToAnnounce, isSessionComplete, type ResultSource, type SourceStep } from "@/lib/source-chain";

// Bir session'ın burada ne kadar süre "aktif" sayılıp yeniden denendiğini belirler.
// notify-sessions.ts'teki RESULTS_WINDOW ile eşit veya daha geniş olmalı — daha dar
// olursa (qualifying'de olduğu gibi 2h/12h) sonuç geç gelen bir session'ın complete
// flag'i hiç set edilmeden pencere kapanır ve bir daha asla denenmez.
const SESSION_WINDOW_MS: Record<string, number> = {
  practice1: 12 * 60 * 60 * 1000,
  practice2: 12 * 60 * 60 * 1000,
  practice3: 12 * 60 * 60 * 1000,
  qualifying: 12 * 60 * 60 * 1000,
  sprintQuali: 12 * 60 * 60 * 1000,
  sprint: 12 * 60 * 60 * 1000,
  race: 4 * 60 * 60 * 1000,
};

const EMPTY_DETAIL: RaceDetail = {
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
};

function driversByNumber(sources: RaceResult[]): Map<number, DriverIdentity> {
  return new Map(sources.flatMap((r) => (r.driverNumber != null ? [[r.driverNumber, { driverId: r.driverId, driverName: r.driverName }] as const] : [])));
}

const SPRINT_FINAL_SOURCE: ResultSource = "jolpica";

const MSCOM_PRACTICE = { practice1: "FP1", practice2: "FP2", practice3: "FP3" } as const;

function practiceSources(
  type: keyof typeof MSCOM_PRACTICE,
  sessionKey: number | undefined,
  season: number,
  raceName: string,
  getRoster: () => Promise<Driver[]>
): SourceStep<PracticeDriverResult>[] {
  const label = (source: string) => `${season} ${raceName} ${type} ${source}`;
  return [
    [
      "mscom",
      async () =>
        ensureOrder(
          await scrapeF1PracticeResults(season, raceName, MSCOM_PRACTICE[type], await getRoster()),
          label("mscom"),
          rankByLapTime
        ),
    ],
    [
      "openf1",
      sessionKey
        ? async () => ensureOrder(await fetchOpenF1PracticeResults(sessionKey), label("openf1"), rankByLapTime)
        : null,
    ],
  ];
}

function qualifyingSources(
  type: "qualifying" | "sprintQuali",
  sessionKey: number | undefined,
  season: number,
  round: number,
  raceName: string,
  getRoster: () => Promise<Driver[]>
): SourceStep<QualifyingDriverResult>[] {
  const label = (source: string) => `${season}/${round} ${type} ${source}`;
  const scrape = async () => scrapeF1QualifyingResults(season, raceName, type === "sprintQuali", await getRoster());
  const openF1: SourceStep<QualifyingDriverResult> = [
    "openf1",
    sessionKey
      ? async () =>
          ensureOrder(
            await fetchOpenF1QualifyingResults(sessionKey, driverIdByCode(await getRoster())),
            label("openf1"),
            rankByTimes
          )
      : null,
  ];
  const mscom: SourceStep<QualifyingDriverResult> = [
    "mscom",
    async () => ensureOrder(await scrape(), label("mscom"), rankByTimes),
  ];
  const jolpica: SourceStep<QualifyingDriverResult> = [
    "jolpica",
    () => jolpicaQualifyingInOrder(season, round, scrape),
  ];
  return type === "qualifying" ? [jolpica, mscom, openF1] : [mscom, openF1];
}

async function jolpicaQualifyingInOrder(
  season: number,
  round: number,
  scrape: () => Promise<QualifyingDriverResult[]>
): Promise<QualifyingDriverResult[]> {
  return ensureOrder(await jolpicaFetchQualifyingResults(season, round), `${season}/${round} qualifying jolpica`, rankByTimes, scrape);
}

async function jolpicaSprintInOrder(
  season: number,
  round: number,
  scrape: () => Promise<RaceResult[]>
): Promise<RaceResult[]> {
  return ensureOrder(await jolpicaFetchSprintResults(season, round), `${season}/${round} sprint jolpica`, renumberByPosition, scrape);
}

function sprintSources(
  sessionKey: number | undefined,
  season: number,
  round: number,
  raceName: string,
  getRoster: () => Promise<Driver[]>
): SourceStep<RaceResult>[] {
  const label = (source: string) => `${season}/${round} sprint ${source}`;
  const scrape = async () => scrapeF1SprintResults(season, raceName, await getRoster());
  return [
    ["jolpica", () => jolpicaSprintInOrder(season, round, scrape)],
    ["mscom", async () => ensureOrder(await scrape(), label("mscom"), renumberByPosition)],
    [
      "openf1",
      sessionKey
        ? async () =>
            ensureOrder(
              await fetchOpenF1SprintResults(sessionKey, driverIdByCode(await getRoster())),
              label("openf1"),
              renumberByPosition
            )
        : null,
    ],
  ];
}

const hasQualifyingTimes = (rows: QualifyingDriverResult[] | undefined) => !!rows?.some((r) => r.q1 || r.q2 || r.q3);

const racePoints = (race: Race) => (race.results ?? []).reduce((sum, r) => sum + r.points, 0);
const totalPoints = (standings: Standing[] | undefined) => (standings ?? []).reduce((sum, s) => sum + s.points, 0);

/** Points by which the standings differ from the previous standings plus this weekend's results; 0 when that cannot be told. */
function pointsOff(standings: Standing[], before: Standing[] | null, race: Race, sprintResults: RaceResult[] | undefined): number {
  const hadSprint = race.sessions.some((s) => s.type === "sprint");
  if (!before || !race.results?.length || (hadSprint && !sprintResults?.length)) return 0;
  const difference = new Map<string, number>();
  const add = (driverId: string | undefined, points: number) => driverId && difference.set(driverId, (difference.get(driverId) ?? 0) + points);
  for (const s of standings) add(s.driver?.id, s.points);
  if (!difference.size) return 0;
  for (const s of before) add(s.driver?.id, -s.points);
  for (const r of [...race.results, ...(sprintResults ?? [])]) add(r.driverId, -r.points);
  return [...difference.values()].reduce((sum, d) => sum + Math.abs(d), 0);
}

// Jolpica fills these in hours after the race, when the session windows are already closed.
async function refillLateData(season: number, race: Race, stored: RaceDetail, pointsBefore: number, before: Standing[] | null): Promise<RaceDetail | null> {
  const patch: Partial<RaceDetail> = {};

  if (race.sessions.some((s) => s.type === "qualifying") && !hasQualifyingTimes(stored.qualifyingResults)) {
    const { results, source } = await firstNonEmpty(
      qualifyingSources("qualifying", undefined, season, race.round, race.name, () => getCachedDrivers("f1").then((r) => r.drivers))
    );
    if (hasQualifyingTimes(results)) {
      patch.qualifyingResults = results;
      if (isSessionComplete("qualifying", source, results)) patch.qualifyingComplete = true;
    }
  }

  // Right after a race Jolpica still answers with the standings from the round before.
  const storedPoints = totalPoints(stored.driverStandingsAfter);
  // A result can also change days later, which leaves the stored total right and the drivers wrong.
  const storedOff = pointsOff(stored.driverStandingsAfter, before, race, stored.sprintResults);
  if (storedPoints <= pointsBefore || storedPoints < pointsBefore + racePoints(race) || storedOff > 0) {
    const [drivers, teams] = await Promise.all([
      jolpicaFetchRoundDriverStandings(season, race.round),
      jolpicaFetchRoundTeamStandings(season, race.round),
    ]);
    const closer = totalPoints(drivers) > pointsBefore && pointsOff(drivers, before, race, stored.sprintResults) < storedOff;
    if (totalPoints(drivers) > Math.max(pointsBefore, storedPoints) || closer) {
      patch.driverStandingsAfter = drivers;
      if (teams.length) patch.teamStandingsAfter = teams;
    }
  }

  return Object.keys(patch).length ? { ...stored, ...patch } : null;
}

async function fetchFinishedRaceResults(
  season: number,
  race: Race,
  sessionKey: number | undefined,
  getRoster: () => Promise<Driver[]>
): Promise<RaceResult[]> {
  const label = (source: string) => `${season}/${race.round} race ${source}`;
  const { results } = await firstNonEmpty<RaceResult>([
    ["jolpica", async () => ensureOrder(await jolpicaFetchRaceResults(season, race.round), label("jolpica"), renumberByPosition)],
    [
      "mscom",
      async () => {
        const roster = await getRoster();
        const scraped = normalizeScrapedResults(await scrapeF1RaceResults(season, race.name, roster), roster);
        return ensureOrder(scraped, label("mscom"), renumberByPosition);
      },
    ],
    [
      "openf1",
      sessionKey
        ? async () =>
            ensureOrder(await fetchOpenF1RaceResults(sessionKey, driverIdByCode(await getRoster())), label("openf1"), renumberByPosition)
        : null,
    ],
  ]);
  return results;
}

function driverIdByCode(drivers: Driver[]): Map<string, string> {
  return new Map(drivers.flatMap((d) => (d.code ? [[d.code, d.id] as const] : [])));
}

export function isActiveRaceWeekend(race: Race): boolean {
  const now = Date.now();
  const TWO_DAYS_MS = 2 * 24 * 60 * 60 * 1000;
  const firstSession = race.sessions[0];
  if (!firstSession) return false;
  const firstSessionTime = new Date(firstSession.date).getTime();
  const raceTime = new Date(race.date).getTime();
  return firstSessionTime <= now + TWO_DAYS_MS && raceTime > now - 4 * 60 * 60 * 1000;
}

// Sadece DB'den okur — canlı OpenF1/Jolpica fetch YOK. Veri tazeliği tamamen
// arka plan cron'una ait: syncRaceDetails() (6 saatte bir), syncPendingRaceControl()
// ve syncActiveSessionData() (session-sync, 2 dakikada bir) bu detayları besliyor.
// Önceden burada TTL/eksik-alan kontrolüyle sayfa açılışında canlı fetch tetikleniyordu —
// art arda farklı yarış sayfalarına bakan bir kullanıcı için her seferinde 5-6 eşzamanlı
// OpenF1 isteği anlamına geliyordu. Artık sayfa hiçbir zaman kendi fetch tetiklemiyor;
// cron henüz yetişmediyse kullanıcı geçici olarak eksik/boş veri görür, bir sonraki
// cron cycle'ında (veya syncPendingRaceControl'ün kısa aralığında) dolar.
//
// Must stay React cache() (per-request only), not unstable_cache: its SWR
// revalidate serves a stale entry to the first visitor after a quiet gap.
export const getRaceDetail = cache(
  async (slug: string, season: number, round: number): Promise<RaceDetail> => {
    const cached = await getRaceDetailRaw(slug, season, round).catch(() => null);
    return cached ?? EMPTY_DETAIL;
  }
);

// The first run has a whole season to write, and the free Gemini quota is per minute.
const RECAPS_PER_RUN = 3;

export async function syncRaceDetails(
  slug: string,
  season: number,
  races: Race[]
): Promise<{ synced: number; errors: string[] }> {
  if (slug !== "f1") return { synced: 0, errors: [] };

  const errors: string[] = [];
  let synced = 0;
  const recapQueue: Array<{ race: Race; detail: RaceDetail }> = [];
  let pointsBefore = 0;
  let standingsBefore: Standing[] | null = [];

  // Whole current season, not a 14-day window. Fully-populated races take the
  // fast path below (one DB read, no API); only real gaps hit OpenF1, and the
  // *Fetched flags stop them retrying once healed.
  const started = races.filter((r) => r.status === "completed" || r.status === "live").sort((a, b) => a.round - b.round);
  for (const race of started) {
    const before = standingsBefore;
    standingsBefore = null;
    try {
      const isCompleted = race.status === "completed";

      // Fetch existing raw detail upfront — used for translation check and preserving completion flags
      let rawDetail = await getRaceDetailRaw(slug, season, race.round);

      // Missing = the session happened, its result is empty, and no fetch ever
      // succeeded (flag unset). A genuinely empty "fetched" session is left alone.
      const practiceMissing = (
        type: "practice1" | "practice2" | "practice3",
        results: PracticeDriverResult[] | undefined,
        fetched: boolean | undefined
      ) =>
        race.sessions.some((s) => s.type === type) &&
        fetched !== true &&
        (results ?? []).length === 0;

      const missingPracticeData =
        isCompleted &&
        rawDetail !== null &&
        (practiceMissing("practice1", rawDetail.practice1Results, rawDetail.practice1Fetched) ||
          practiceMissing("practice2", rawDetail.practice2Results, rawDetail.practice2Fetched) ||
          practiceMissing("practice3", rawDetail.practice3Results, rawDetail.practice3Fetched));
      // Aynı getRaceDetail()'in cacheValid'i gibi: stint ve sprint verisi de "tamamen
      // fetch edildi" sayılmak için ayrıca kontrol edilmeli, sadece practice değil.
      const missingStintsData = isCompleted && rawDetail !== null && rawDetail.stintsFetched !== true;
      const hasSprintSession = race.sessions.some((s) => s.type === "sprint");
      const missingSprintResults =
        isCompleted && hasSprintSession && rawDetail !== null && !rawDetail.sprintComplete;

      // Tamamlanmış yarış ve TÜM veri (sonuçlar, standings, stint, practice, sprint,
      // race control) zaten DB'de duruyorsa → sadece çeviri kontrol et (API fetch yapma).
      // raceControl.length>0 şartı YOK: temiz bir yarışta (bayrak/olay yok — chequered flag
      // dahil, isNotableRaceControlEvent() bunu "notable" saymıyor) raceControl hep boş
      // dönüyor ama bu, fetch'in başarısız olduğu anlamına gelmiyor — length şartı olsaydı
      // böyle bir yarış her 6 saatlik full sync'te sonsuza dek yeniden OpenF1'e (5 eşzamanlı
      // istek) çekilirdi, sırf olay yok diye.
      if (isCompleted) {
        if (
          rawDetail?.raceControlFetched === true &&
          !missingPracticeData &&
          !missingStintsData &&
          !missingSprintResults
        ) {
          const refilled = await refillLateData(season, race, rawDetail, pointsBefore, before);
          if (refilled) {
            await setCachedRaceDetail(slug, season, race.round, refilled);
            rawDetail = refilled;
            synced++;
          }
          pointsBefore = Math.max(pointsBefore, totalPoints(rawDetail.driverStandingsAfter));
          if (rawDetail.driverStandingsAfter.length) standingsBefore = rawDetail.driverStandingsAfter;

          // Practice drivers are derived from race.results by car number and
          // written once; if race.results were later corrected, re-derive.
          const byNumber = driversByNumber([
            ...(race.results ?? []),
            ...(rawDetail.sprintResults ?? []),
          ]);
          if (byNumber.size > 0) {
            const cur1 = rawDetail.practice1Results ?? [];
            const cur2 = rawDetail.practice2Results ?? [];
            const cur3 = rawDetail.practice3Results ?? [];
            const p1 = reconcilePracticeDrivers(cur1, byNumber);
            const p2 = reconcilePracticeDrivers(cur2, byNumber);
            const p3 = reconcilePracticeDrivers(cur3, byNumber);
            const curSq = rawDetail.sprintQualiResults;
            const sq = curSq?.some((r) => r.driverName !== properName(r.driverName))
              ? curSq.map((r) => ({ ...r, driverName: race.results?.find((x) => x.driverId === r.driverId)?.driverName ?? properName(r.driverName) }))
              : curSq;
            if (p1 !== cur1 || p2 !== cur2 || p3 !== cur3 || sq !== curSq) {
              rawDetail = { ...rawDetail, practice1Results: p1, practice2Results: p2, practice3Results: p3, sprintQualiResults: sq };
              await setCachedRaceDetail(slug, season, race.round, rawDetail);
              synced++;
            }
          }

          const needsTr =
            rawDetail.raceControl.length > 0 &&
            (!rawDetail.raceControlTr?.length ||
              rawDetail.raceControlTr[0] === rawDetail.raceControl[0]?.message);
          if (needsTr) {
            await new Promise((r) => setTimeout(r, 2000));
            const translated = await translateRaceControlMessages(
              rawDetail.raceControl.map((e) => e.message)
            );
            if (translated.length) {
              rawDetail = { ...rawDetail, raceControlTr: translated };
              await setCachedRaceDetail(slug, season, race.round, rawDetail);
              synced++;
            }
          }

          if (needsRecap(race, rawDetail)) recapQueue.push({ race, detail: rawDetail });
          continue;
        }
      }

      // Veri eksik veya live yarış → tam re-fetch
      const fresh = await fetchF1RaceDetail(season, race.round, race, isCompleted);

      const existingTr = rawDetail?.raceControlTr ?? [];
      const trIsEmpty = existingTr.length === 0 && fresh.raceControl.length > 0;
      const trIsBad =
        existingTr.length > 0 &&
        fresh.raceControl.length > 0 &&
        existingTr[0] === fresh.raceControl[0]?.message;
      const hasNewEvents = fresh.raceControl.length > (rawDetail?.raceControl.length ?? 0);

      let raceControlTr = existingTr;

      if (hasNewEvents || trIsEmpty || trIsBad) {
        await new Promise((r) => setTimeout(r, 2000));
        const translated = await translateRaceControlMessages(
          fresh.raceControl.map((e) => e.message)
        );
        if (translated.length) raceControlTr = translated;
      }

      // mergeFetchedRaceDetail keeps what a failed refetch would otherwise wipe.
      await setCachedRaceDetail(slug, season, race.round, {
        ...mergeFetchedRaceDetail(rawDetail, fresh),
        raceControlTr,
      });
      synced++;
    } catch (err) {
      errors.push(`round ${race.round}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // Start at a different race each run, so recaps that keep failing cannot use up every attempt.
  const start = recapQueue.length ? Math.floor(Date.now() / (6 * 60 * 60 * 1000)) % recapQueue.length : 0;
  for (const { race, detail } of [...recapQueue.slice(start), ...recapQueue.slice(0, start)].slice(0, RECAPS_PER_RUN)) {
    const recap = await writeRecap(race, detail);
    if (!recap) continue;
    await setCachedRaceDetail(slug, season, race.round, { ...detail, recap });
    synced++;
  }

  return { synced, errors };
}

export async function syncActiveSessionData(
  slug: string,
  season: number,
  race: Race,
  { ignoreWindow = false }: { ignoreWindow?: boolean } = {}
): Promise<boolean> {
  if (slug !== "f1") return false;

  const now = Date.now();
  const existing = (await getRaceDetailRaw(slug, season, race.round)) ?? { ...EMPTY_DETAIL };

  const activeSessions = race.sessions.filter((s) => {
    const t = new Date(s.date).getTime();
    if (t > now) return false;
    const windowMs = SESSION_WINDOW_MS[s.type] ?? 4 * 60 * 60 * 1000;
    if (!ignoreWindow && now > t + windowMs) return false;
    const done = (complete: boolean | undefined, rows: ReadonlyArray<{ position: number }> | undefined) =>
      !!complete && hasConsistentPositions(rows ?? []);
    if (s.type === "practice1" && done(existing.practice1Complete, existing.practice1Results)) return false;
    if (s.type === "practice2" && done(existing.practice2Complete, existing.practice2Results)) return false;
    if (s.type === "practice3" && done(existing.practice3Complete, existing.practice3Results)) return false;
    if (s.type === "qualifying" && done(existing.qualifyingComplete, existing.qualifyingResults)) return false;
    if (s.type === "sprintQuali" && done(existing.sprintQualiComplete, existing.sprintQualiResults)) return false;
    if (s.type === "race" && existing.raceDataComplete) return false;
    if (s.type === "sprint" && done(existing.sprintComplete, existing.sprintResults)) return false;
    return true;
  });

  if (!activeSessions.length) return false;

  const byNumber = driversByNumber([
    ...(race.results ?? []),
    ...(existing.sprintResults ?? []),
  ]);

  const of1Types = new Set(["practice1", "practice2", "practice3", "qualifying", "sprintQuali", "race", "sprint"]);
  const of1Sessions = activeSessions.filter((s) => of1Types.has(s.type));
  const sessionKeyMap =
    of1Sessions.length > 0
      ? await findOpenF1AllSessionKeys(season, of1Sessions)
      : new Map<string, number>();

  let roster: Promise<Driver[]> | null = null;
  const getRoster = () => (roster ??= getCachedDrivers(slug).then((r) => r.drivers));

  const updated = { ...existing };
  let changed = false;

  for (const session of activeSessions) {
    const type = session.type;
    const elapsed = now - new Date(session.date).getTime();
    try {
      if (type === "practice1" || type === "practice2" || type === "practice3") {
        const sessionKey = sessionKeyMap.get(type);
        const { results: raw, source, succeeded } = await firstNonEmpty(
          practiceSources(type, sessionKey, season, race.name, getRoster)
        );
        const results = reconcilePracticeDrivers(raw, byNumber);
        // "Fetched" is the OpenF1 retry flag (see race-detail-merge); completion is separate.
        const fetched = succeeded.includes("openf1");
        const complete = elapsed >= 50 * 60 * 1000 && isSessionComplete("practice", source, results);
        if (!fetched && !results.length) continue;
        if (type === "practice1") { if (results.length) updated.practice1Results = results; if (fetched) updated.practice1Fetched = true; if (complete) updated.practice1Complete = true; }
        if (type === "practice2") { if (results.length) updated.practice2Results = results; if (fetched) updated.practice2Fetched = true; if (complete) updated.practice2Complete = true; }
        if (type === "practice3") { if (results.length) updated.practice3Results = results; if (fetched) updated.practice3Fetched = true; if (complete) updated.practice3Complete = true; }
        changed = true;
        console.log(`[cron] session sync: ${slug} R${race.round} ${type} via ${source ?? "none"} (${results.length} drivers, complete: ${complete})`);
      }

      if (type === "qualifying" || type === "sprintQuali") {
        const { results, source } = await firstNonEmpty(
          qualifyingSources(type, sessionKeyMap.get(type), season, race.round, race.name, getRoster)
        );
        const q3Count = results.filter((r) => r.q3).length;
        const complete = elapsed >= 40 * 60 * 1000 && isSessionComplete(type, source, results);
        if (results.length > 0) {
          if (type === "qualifying") { updated.qualifyingResults = results; if (complete) updated.qualifyingComplete = true; if (isReadyToAnnounce("qualifying", results, elapsed)) updated.qualifyingReady = true; }
          else { updated.sprintQualiResults = results; if (complete) updated.sprintQualiComplete = true; if (isReadyToAnnounce("sprintQuali", results, elapsed)) updated.sprintQualiReady = true; }
          changed = true;
        }
        console.log(`[cron] session sync: ${slug} R${race.round} ${type} via ${source ?? "none"} (Q3 drivers: ${q3Count})`);
      }

      if (type === "sprint") {
        const { results: sprintResults, source } = await firstNonEmpty(
          sprintSources(sessionKeyMap.get("sprint"), season, race.round, race.name, getRoster)
        );
        if (source === SPRINT_FINAL_SOURCE) {
          updated.sprintResults = sprintResults;
          if (sprintResults.length >= 18) updated.sprintComplete = true;
        } else if (sprintResults.length > 0 && !updated.sprintComplete) {
          updated.sprintResults = sprintResults;
        }
        if (isReadyToAnnounce("sprint", sprintResults, elapsed)) updated.sprintReady = true;
        // Also pull live OpenF1 data while sprint is ongoing
        if (!updated.sprintComplete) {
          const sessionKey = sessionKeyMap.get("sprint");
          if (sessionKey) {
            // allSettled: one call failing must not drop the other's result.
            const [stintsR, rcR] = await Promise.allSettled([
              fetchOpenF1Stints(sessionKey),
              fetchOpenF1RaceControl(sessionKey),
            ]);
            if (stintsR.status === "fulfilled") updated.tireStints = stintsR.value;
            if (rcR.status === "fulfilled") {
              const raceControl = rcR.value;
              const hasNewEvents = raceControl.length > updated.raceControl.length;
              updated.raceControl = raceControl;
              if (hasNewEvents && raceControl.length > 0) {
                const translated = await translateRaceControlMessages(
                  raceControl.map((e) => e.message)
                );
                if (translated.length) updated.raceControlTr = translated;
              }
            }
          }
        }
        console.log(`[cron] session sync: ${slug} R${race.round} sprint (results: ${sprintResults.length}, complete: ${!!updated.sprintComplete})`);
        changed = true;
      }

      if (type === "race") {
        if ((race.results?.length ?? 0) < 18 && elapsed >= 60 * 60 * 1000) {
          // A failing results source must not keep the live stints and race control below from being stored.
          const results = await fetchFinishedRaceResults(season, race, sessionKeyMap.get("race"), getRoster).catch((err): RaceResult[] => {
            logError({ source: "race-detail/finished-race-results", severity: "warning", message: `${slug} R${race.round}: ${err instanceof Error ? err.message : String(err)}` });
            return [];
          });
          if (results.length > (race.results?.length ?? 0) && isReadyToAnnounce("race", results, elapsed)) {
            race = { ...race, results };
            await setCachedSchedule(slug, season, [race]);
          }
        }
        if (race.results && race.results.length >= 18) {
          const fresh = await fetchF1RaceDetail(season, race.round, race, true);
          const storedTr = updated.raceControlTr ?? [];
          const sameEvents = fresh.raceControl.length === storedTr.length && fresh.raceControl[0]?.message === updated.raceControl[0]?.message;
          const existingTr = sameEvents || !fresh.raceControlFetched ? storedTr : [];
          let raceControlTr = existingTr;

          if (fresh.raceControl.length > 0) {
            if (!existingTr.length) {
              await new Promise((r) => setTimeout(r, 2000));
              const translated = await translateRaceControlMessages(
                fresh.raceControl.map((e) => e.message)
              );
              if (translated.length) raceControlTr = translated;
            }
          }

          // Guard the weekend's practice/stint data against a failed fetch here.
          Object.assign(updated, mergeFetchedRaceDetail(updated, fresh), { raceControlTr });
          const complete = fresh.raceControlFetched === true && fresh.stintsFetched === true;
          if (complete) updated.raceDataComplete = true;
          console.log(`[cron] session sync: ${slug} R${race.round} race ${complete ? "COMPLETE" : "details incomplete"}`);
        } else {
          const sessionKey = sessionKeyMap.get("race");
          if (sessionKey) {
            const [stintsR, rcR] = await Promise.allSettled([
              fetchOpenF1Stints(sessionKey),
              fetchOpenF1RaceControl(sessionKey),
            ]);
            if (stintsR.status === "fulfilled") updated.tireStints = stintsR.value;
            if (rcR.status === "fulfilled") {
              const raceControl = rcR.value;
              const hasNewEvents = raceControl.length > updated.raceControl.length;
              updated.raceControl = raceControl;
              if (hasNewEvents && raceControl.length > 0) {
                const translated = await translateRaceControlMessages(
                  raceControl.map((e) => e.message)
                );
                if (translated.length) updated.raceControlTr = translated;
              }
            }
          }
          console.log(`[cron] session sync: ${slug} R${race.round} race live (results: ${race.results?.length ?? 0})`);
        }
        changed = true;
      }
    } catch (err) {
      logError({ source: "race-detail/sync-active-session", severity: err instanceof OpenF1NoDataError ? "warning" : "error", message: `${slug} R${race.round} ${type}: ${err instanceof Error ? err.message : String(err)}` });
    }
  }

  if (changed) {
    await setCachedRaceDetail(slug, season, race.round, updated);
  }
  return changed;
}

export async function refetchActiveWeekendSessions(season: number): Promise<number> {
  const { races } = await getCachedSchedule("f1", season);
  let synced = 0;
  for (const race of races.filter(isActiveRaceWeekend)) {
    if (await syncActiveSessionData("f1", season, race, { ignoreWindow: true })) synced++;
  }
  return synced;
}

export async function refetchRaceDetail(season: number, round: number): Promise<boolean> {
  const { races } = await getCachedSchedule("f1", season);
  const race = races.find((r) => r.round === round && r.status === "completed");
  if (!race) return false;

  const stored = await getRaceDetailRaw("f1", season, round);
  const fresh = await fetchF1RaceDetail(season, round, race, true);
  const merged = mergeFetchedRaceDetail(stored, fresh);
  for (const key of Object.keys(stored ?? {}) as (keyof RaceDetail)[]) {
    const [before, after] = [stored![key], merged[key]];
    if (Array.isArray(before) && before.length && Array.isArray(after) && !after.length) Object.assign(merged, { [key]: before });
  }
  const sameEvents = stored?.raceControl.length === merged.raceControl.length;
  merged.raceControlTr = sameEvents
    ? stored!.raceControlTr
    : await translateRaceControlMessages(merged.raceControl.map((e) => e.message));
  await setCachedRaceDetail("f1", season, round, merged);
  return true;
}

const RACE_CONTROL_CATCHUP_WINDOW_MS = 6 * 60 * 60 * 1000;

// Yarış bitip aktif hafta sonu penceresi (isActiveRaceWeekend) kapandıktan sonra da
// race control verisi hâlâ eksikse (OpenF1 gecikmeli yayınlamış/geçici hata olmuş olabilir)
// kullanıcı sayfayı açmadan, arka planda kısa aralıklarla denemeye devam eder.
// raceControlFetched true olan yarışlar hemen atlanır — gerçek iş sadece eksik olanda yapılır.
export async function syncPendingRaceControl(
  slug: string,
  season: number,
  races: Race[]
): Promise<void> {
  if (slug !== "f1") return;

  const now = Date.now();
  const pending = races.filter(
    (r) => r.status === "completed" && now - new Date(r.date).getTime() < RACE_CONTROL_CATCHUP_WINDOW_MS
  );

  for (const race of pending) {
    try {
      const raw = await getRaceDetailRaw(slug, season, race.round);
      if (raw?.raceControlFetched === true) continue;

      const fresh = await fetchF1RaceDetail(season, race.round, race, true);
      if (!fresh.raceControlFetched) continue;

      if (fresh.raceControl.length > 0) {
        const translated = await translateRaceControlMessages(
          fresh.raceControl.map((e) => e.message)
        );
        if (translated.length) fresh.raceControlTr = translated;
        else if (raw?.raceControl.length === fresh.raceControl.length) fresh.raceControlTr = raw.raceControlTr;
      }

      await setCachedRaceDetail(slug, season, race.round, mergeFetchedRaceDetail(raw, fresh));
    } catch (err) {
      logError({
        source: "race-detail/syncPendingRaceControl",
        severity: "warning",
        message: `${slug} R${race.round}: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }
}

async function fetchF1RaceDetail(
  season: number,
  round: number,
  race: Race,
  isCompleted: boolean
): Promise<RaceDetail> {
  const now = new Date();

  const raceSession = race.sessions.find((s) => s.type === "race");
  const qualifyingSession = race.sessions.find((s) => s.type === "qualifying");
  const fp1Session = race.sessions.find((s) => s.type === "practice1");
  const fp2Session = race.sessions.find((s) => s.type === "practice2");
  const fp3Session = race.sessions.find((s) => s.type === "practice3");

  const sprintSession = race.sessions.find((s) => s.type === "sprint");
  const qualifyingDone = qualifyingSession ? new Date(qualifyingSession.date) < now : false;
  const sprintDone = sprintSession ? new Date(sprintSession.date) < now : false;
  const fp1Done = fp1Session ? new Date(fp1Session.date) < now : false;
  const fp2Done = fp2Session ? new Date(fp2Session.date) < now : false;
  const fp3Done = fp3Session ? new Date(fp3Session.date) < now : false;

  // OpenF1'de anahtar aranacak seanslar
  const sessionsToFind = [
    ...(isCompleted && raceSession ? [raceSession] : []),
    ...(fp1Done && fp1Session ? [fp1Session] : []),
    ...(fp2Done && fp2Session ? [fp2Session] : []),
    ...(fp3Done && fp3Session ? [fp3Session] : []),
  ];

  let roster: Promise<Driver[]> | null = null;
  const getRoster = () => (roster ??= getCachedDrivers("f1").then((r) => r.drivers));

  const [
    pitStopsResult,
    weatherResult,
    driverStandingsResult,
    teamStandingsResult,
    qualifyingResult,
    sprintResult,
    sessionKeyMapResult,
  ] = await Promise.allSettled([
    isCompleted ? jolpicaFetchPitStops(season, round) : Promise.resolve([]),
    !isCompleted && race.circuitLat && race.circuitLng
      ? fetchRaceWeather(race.circuitLat, race.circuitLng, race.date)
      : Promise.resolve([]),
    isCompleted ? jolpicaFetchRoundDriverStandings(season, round) : Promise.resolve([]),
    isCompleted ? jolpicaFetchRoundTeamStandings(season, round) : Promise.resolve([]),
    qualifyingDone
      ? jolpicaQualifyingInOrder(season, round, async () => scrapeF1QualifyingResults(season, race.name, false, await getRoster()))
      : Promise.resolve([]),
    sprintDone
      ? jolpicaSprintInOrder(season, round, async () => scrapeF1SprintResults(season, race.name, await getRoster()))
      : Promise.resolve([]),
    sessionsToFind.length > 0
      ? findOpenF1AllSessionKeys(season, sessionsToFind)
      : Promise.resolve(new Map<string, number>()),
  ]);

  const sessionKeyMap =
    sessionKeyMapResult.status === "fulfilled"
      ? sessionKeyMapResult.value
      : new Map<string, number>();

  const raceSessionKey = sessionKeyMap.get("race") ?? null;
  const fp1Key = sessionKeyMap.get("practice1") ?? null;
  const fp2Key = sessionKeyMap.get("practice2") ?? null;
  const fp3Key = sessionKeyMap.get("practice3") ?? null;
  const practice = (type: keyof typeof MSCOM_PRACTICE, done: boolean, key: number | null) =>
    done
      ? firstNonEmpty(practiceSources(type, key ?? undefined, season, race.name, getRoster))
      : Promise.resolve({ results: [] as PracticeDriverResult[], source: null, succeeded: [] as ResultSource[] });

  const [stintsResult, raceControlResult, fp1Result, fp2Result, fp3Result] =
    await Promise.allSettled([
      isCompleted
        ? firstNonEmpty<TireStint>([
            ["mscom", () => scrapeF1RaceStints(season, race.name)],
            ["openf1", raceSessionKey ? () => fetchOpenF1Stints(raceSessionKey) : null],
          ])
        : Promise.resolve({ results: [] as TireStint[], source: null, succeeded: [] as ResultSource[] }),
      raceSessionKey ? fetchOpenF1RaceControl(raceSessionKey) : Promise.resolve([]),
      practice("practice1", fp1Done, fp1Key),
      practice("practice2", fp2Done, fp2Key),
      practice("practice3", fp3Done, fp3Key),
    ]);
  const practiceResults = (r: typeof fp1Result) => (r.status === "fulfilled" ? r.value.results : []);
  const practiceFetched = (r: typeof fp1Result) => r.status === "fulfilled" && r.value.succeeded.includes("openf1");

  const pitStops = pitStopsResult.status === "fulfilled" ? pitStopsResult.value : [];
  const pointsBefore = isCompleted ? totalPoints((await getRaceDetailRaw("f1", season, round - 1))?.driverStandingsAfter) : 0;
  const fetchedStandings = driverStandingsResult.status === "fulfilled" ? driverStandingsResult.value : [];
  const standingsUpdated = totalPoints(fetchedStandings) > pointsBefore;

  const driverNameMap = new Map(
    (race.results ?? []).map((r) => [r.driverId, r.driverName])
  );
  const enrichedPitStops = pitStops.map((p) => ({
    ...p,
    driverName: driverNameMap.get(p.driverId) ?? p.driverId,
  }));

  const raceControl = raceControlResult.status === "fulfilled" ? raceControlResult.value : [];
  // raceControl boş dönebilir (olay yoksa) ama bu, başarılı bir fetch'ten ayırt edilmeli —
  // yoksa cacheValid hep false kalır ve her sayfa yüklemesi OpenF1'i yeniden çeker.
  const raceControlFetchSucceeded = raceSessionKey !== null && raceControlResult.status === "fulfilled";
  if (isCompleted && raceSessionKey === null) {
    await logError({
      source: "race-detail/fetchF1RaceDetail",
      severity: "warning",
      message: `OpenF1 race session key not found for season ${season} round ${round}`,
    });
  } else if (isCompleted && raceControlResult.status === "rejected") {
    await logError({
      source: "race-detail/fetchF1RaceDetail",
      severity: "warning",
      message: `race control fetch failed for season ${season} round ${round}: ${
        raceControlResult.reason instanceof Error ? raceControlResult.reason.message : String(raceControlResult.reason)
      }`,
    });
  }

  const qualifyingResults =
    qualifyingResult.status === "fulfilled" ? qualifyingResult.value : [];
  const q3Count = qualifyingResults.filter((r) => r.q3).length;

  const sprintResultsForMap = sprintResult.status === "fulfilled" ? sprintResult.value : [];
  const byNumber = driversByNumber([
    ...(race.results ?? []),
    ...sprintResultsForMap,
  ]);

  return {
    pitStops: enrichedPitStops,
    tireStints: stintsResult.status === "fulfilled" ? stintsResult.value.results : [],
    raceControl,
    raceControlTr: [],
    driverStandingsAfter: standingsUpdated ? fetchedStandings : [],
    teamStandingsAfter:
      standingsUpdated && teamStandingsResult.status === "fulfilled" ? teamStandingsResult.value : [],
    weather: weatherResult.status === "fulfilled" ? weatherResult.value : [],
    qualifyingResults,
    qualifyingComplete: q3Count >= 9 ? true : undefined,
    sprintResults:
      sprintResult.status === "fulfilled" ? sprintResult.value : [],
    sprintComplete:
      sprintResult.status === "fulfilled" && sprintResult.value.length >= 18 ? true : undefined,
    practice1Results: reconcilePracticeDrivers(practiceResults(fp1Result), byNumber),
    practice2Results: reconcilePracticeDrivers(practiceResults(fp2Result), byNumber),
    practice3Results: reconcilePracticeDrivers(practiceResults(fp3Result), byNumber),
    // *Fetched is true only when the OpenF1 call actually ran; an empty result
    // then means "no data", a rejection means "failed" (see race-detail-merge).
    practice1Fetched: practiceFetched(fp1Result),
    practice2Fetched: practiceFetched(fp2Result),
    practice3Fetched: practiceFetched(fp3Result),
    raceControlFetched: isCompleted && raceControlFetchSucceeded,
    stintsFetched:
      stintsResult.status === "fulfilled" &&
      (stintsResult.value.source === "mscom" || stintsResult.value.succeeded.includes("openf1")),
  };
}
