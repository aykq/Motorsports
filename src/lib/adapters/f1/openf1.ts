import { z } from "zod";
import { properName } from "@/lib/driver-name";
import type {
  TireStint,
  TireCompound,
  RaceControlEvent,
  PracticeDriverResult,
  QualifyingDriverResult,
  RaceResult,
} from "@/types/series";
import { logError } from "@/lib/error-log";
import { makeRequestSpacer } from "@/lib/request-spacer";

const BASE_URL = "https://api.openf1.org/v1";

const OpenF1SessionSchema = z.object({
  session_key: z.number(),
  session_name: z.string(),
  session_type: z.string(),
  date_start: z.string(),
  date_end: z.string().optional(),
  year: z.number(),
  circuit_short_name: z.string(),
  country_name: z.string(),
  location: z.string(),
  meeting_key: z.number(),
  is_cancelled: z.boolean().nullable().optional(),
});

const OpenF1MeetingSchema = z.object({
  meeting_key: z.number(),
  meeting_name: z.string(),
  circuit_key: z.number(),
  circuit_short_name: z.string(),
  country_name: z.string(),
  location: z.string(),
  is_cancelled: z.boolean().nullable().optional(),
});

const OpenF1DriverSchema = z.object({
  driver_number: z.number(),
  broadcast_name: z.string().optional(),
  full_name: z.string(),
  first_name: z.string().optional(),
  last_name: z.string().optional(),
  name_acronym: z.string().optional(),
  team_name: z.string().optional(),
  team_colour: z.string().optional(),
  headshot_url: z.string().nullable().optional(),
  country_code: z.string().nullable().optional(),
  session_key: z.number(),
  meeting_key: z.number(),
});

const OpenF1StintSchema = z.object({
  session_key: z.number(),
  driver_number: z.number(),
  stint_number: z.number(),
  lap_start: z.number(),
  lap_end: z.number().nullable().optional(),
  compound: z.string().nullable().optional(),
  tyre_age_at_start: z.number().nullable().optional(),
  meeting_key: z.number().optional(),
});

const OpenF1RaceControlSchema = z.object({
  session_key: z.number(),
  date: z.string().optional(),
  driver_number: z.number().nullable().optional(),
  flag: z.string().nullable().optional(),
  lap_number: z.number().nullable().optional(),
  message: z.string(),
  scope: z.string().nullable().optional(),
  sector: z.number().nullable().optional(),
  category: z.string().optional(),
  meeting_key: z.number().optional(),
});

export type OpenF1Session = z.infer<typeof OpenF1SessionSchema>;
export type OpenF1Meeting = z.infer<typeof OpenF1MeetingSchema>;
export type OpenF1Driver = z.infer<typeof OpenF1DriverSchema>;

const FETCH_TIMEOUT_MS = 15_000;

// OpenF1 rejects sustained bursts with 429. A backfill run touches every race
// and fires ~8 calls each, so without spacing it hits ~100 requests in a second
// and every one fails. Space all OpenF1 traffic to ~2.5/s.
const spaceOpenF1Request = makeRequestSpacer(400);

export class OpenF1LiveLockError extends Error {}
// Thrown, not returned as [], so the session stays "not fetched" and backfill retries it.
export class OpenF1NoDataError extends Error {}

async function openF1Fetch<T>(path: string, schema: z.ZodType<T>): Promise<T> {
  const wait = spaceOpenF1Request();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(`${BASE_URL}${path}`, {
      headers: {
        Accept: "application/json",
        "User-Agent": "MotorsportsHub/1.0 (personal project)",
      },
      signal: controller.signal,
      next: { revalidate: 0 },
    });
    // OpenF1 canlı seans boyunca anahtarsız tüm erişimi 401 ile kapatır; arıza değil.
    if (res.status === 401) throw new OpenF1LiveLockError(`OpenF1 error 401: ${path}`);
    if (res.status === 404) throw new OpenF1NoDataError(`OpenF1 no data: ${path}`);
    if (!res.ok) throw new Error(`OpenF1 error ${res.status}: ${path}`);
    return schema.parse(await res.json());
  } finally {
    clearTimeout(timer);
  }
}

const SESSIONS_TTL_MS = 2 * 60 * 1000;
const sessionsCache = new Map<number, { at: number; data: OpenF1Session[] }>();

/** Test-only: reset the memoized /sessions responses. */
export function __clearOpenF1SessionCache(): void {
  sessionsCache.clear();
}

export async function fetchOpenF1Sessions(year: number): Promise<OpenF1Session[]> {
  const hit = sessionsCache.get(year);
  if (hit && Date.now() - hit.at < SESSIONS_TTL_MS) return hit.data;
  const data = await openF1Fetch(`/sessions?year=${year}`, z.array(OpenF1SessionSchema));
  sessionsCache.set(year, { at: Date.now(), data });
  return data;
}

export function fetchOpenF1Meetings(year: number): Promise<OpenF1Meeting[]> {
  return openF1Fetch(`/meetings?year=${year}`, z.array(OpenF1MeetingSchema));
}

export async function fetchOpenF1Drivers(sessionKey: number): Promise<OpenF1Driver[]> {
  const drivers = await openF1Fetch(
    `/drivers?session_key=${sessionKey}`,
    z.array(OpenF1DriverSchema)
  );
  const seen = new Set<number>();
  return drivers
    .filter((d) => {
      if (seen.has(d.driver_number)) return false;
      seen.add(d.driver_number);
      return true;
    })
    .map((d) => ({ ...d, full_name: properName(d.full_name) }));
}

export async function fetchLatestOpenF1Drivers(year: number): Promise<OpenF1Driver[]> {
  const sessions = await fetchOpenF1Sessions(year);
  const now = Date.now();
  const latest = sessions
    .filter((s) => new Date(s.date_start).getTime() <= now)
    .sort((a, b) => b.date_start.localeCompare(a.date_start))[0];
  if (!latest) return [];
  return fetchOpenF1Drivers(latest.session_key);
}

export async function findOpenF1RaceSessionKey(
  year: number,
  raceDateStr: string
): Promise<number | null> {
  try {
    const sessions = await fetchOpenF1Sessions(year);
    const raceDayStr = new Date(raceDateStr).toISOString().split("T")[0];
    const session = sessions
      .filter((s) => s.session_type === "Race")
      .find((s) => s.date_start.startsWith(raceDayStr));
    return session?.session_key ?? null;
  } catch {
    return null;
  }
}

function normalizeCompound(raw: string | null | undefined): TireCompound {
  const upper = (raw ?? "").toUpperCase();
  if (upper === "SOFT") return "SOFT";
  if (upper === "MEDIUM") return "MEDIUM";
  if (upper === "HARD") return "HARD";
  if (upper === "INTERMEDIATE") return "INTERMEDIATE";
  if (upper === "WET") return "WET";
  return "UNKNOWN";
}

// Throws on fetch failure — callers rely on empty vs. thrown to tell "no data"
// from "fetch failed" (see race-detail-merge).
export async function fetchOpenF1Stints(sessionKey: number): Promise<TireStint[]> {
  const raw = await openF1Fetch(
    `/stints?session_key=${sessionKey}`,
    z.array(OpenF1StintSchema)
  );
  return raw
    .filter((s) => s.lap_end != null)
    .map((s) => ({
      driverNumber: s.driver_number,
      compound: normalizeCompound(s.compound),
      lapStart: s.lap_start,
      lapEnd: s.lap_end!,
      tyreAgeAtStart: s.tyre_age_at_start ?? 0,
    }));
}

const SESSION_TYPE_TO_OF1_NAME: Record<string, string> = {
  practice1: "Practice 1",
  practice2: "Practice 2",
  practice3: "Practice 3",
  qualifying: "Qualifying",
  sprintQuali: "Sprint Qualifying",
  sprint: "Sprint",
  race: "Race",
};

export async function findOpenF1AllSessionKeys(
  year: number,
  sessions: Array<{ type: string; date: string }>
): Promise<Map<string, number>> {
  const keyMap = new Map<string, number>();
  let of1Sessions: OpenF1Session[];
  try {
    of1Sessions = await fetchOpenF1Sessions(year);
  } catch (err) {
    if (err instanceof OpenF1LiveLockError) {
      console.warn(`[openf1/findOpenF1AllSessionKeys] live session lock, skipping: ${err.message}`);
      return keyMap;
    }
    await logError({
      source: "openf1/findOpenF1AllSessionKeys",
      severity: "warning",
      message: `sessions?year=${year} fetch failed: ${err instanceof Error ? err.message : String(err)}`,
    });
    return keyMap;
  }
  for (const session of sessions) {
    const of1Name = SESSION_TYPE_TO_OF1_NAME[session.type];
    const dayStr = new Date(session.date).toISOString().split("T")[0];
    let match = of1Sessions.find(
      (s) => s.session_name === of1Name && s.date_start.startsWith(dayStr)
    );
    if (!match) {
      const sameDay = of1Sessions.filter((s) => s.date_start.startsWith(dayStr));
      const ts = new Date(session.date).getTime();
      sameDay.sort(
        (a, b) =>
          Math.abs(new Date(a.date_start).getTime() - ts) -
          Math.abs(new Date(b.date_start).getTime() - ts)
      );
      match = sameDay[0];
    }
    if (match) keyMap.set(session.type, match.session_key);
  }
  return keyMap;
}

function formatLapTime(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secStr = (seconds % 60).toFixed(3).padStart(6, "0");
  return `${mins}:${secStr}`;
}

function lapTimeToMs(timeStr: string): number {
  const [minStr, secStr] = timeStr.split(":");
  if (!minStr || !secStr) return Infinity;
  return (parseInt(minStr) * 60 + parseFloat(secStr)) * 1000;
}

// z.record ile raw fetch — API field type değişimlerine karşı dayanıklı
const RawRowsSchema = z.array(z.record(z.string(), z.unknown()));

async function fetchPracticeBestLaps(sessionKey: number): Promise<Map<number, number>> {
  const bestByDriver = new Map<number, number>();
  let rawLaps: z.infer<typeof RawRowsSchema>;
  try {
    rawLaps = await openF1Fetch(`/laps?session_key=${sessionKey}`, RawRowsSchema);
  } catch (err) {
    if (!(err instanceof OpenF1NoDataError)) throw err;
    // OpenF1 can file a session's laps under another session_key (2026 Mexico FP3); session_result still holds each best lap.
    const rows = await openF1Fetch(`/session_result?session_key=${sessionKey}`, RawRowsSchema);
    for (const row of rows) {
      if (typeof row.driver_number === "number" && typeof row.duration === "number" && row.duration > 0) {
        bestByDriver.set(row.driver_number, row.duration);
      }
    }
    return bestByDriver;
  }

  for (const lap of rawLaps) {
    const driverNum = typeof lap.driver_number === "number" ? lap.driver_number : null;
    const lapDuration = typeof lap.lap_duration === "number" ? lap.lap_duration : null;
    const isPitOut = lap.is_pit_out_lap === true;

    if (!driverNum || !lapDuration || isPitOut || lapDuration <= 0) continue;

    const current = bestByDriver.get(driverNum);
    if (current == null || lapDuration < current) {
      bestByDriver.set(driverNum, lapDuration);
    }
  }
  return bestByDriver;
}

// Throws on fetch failure — see fetchOpenF1Stints.
export async function fetchOpenF1PracticeResults(
  sessionKey: number
): Promise<PracticeDriverResult[]> {
  const [bestByDriver, drivers] = await Promise.all([
    fetchPracticeBestLaps(sessionKey),
    fetchOpenF1Drivers(sessionKey),
  ]);

  const driverMap = new Map(drivers.map((d) => [d.driver_number, d]));

  const results: PracticeDriverResult[] = [];
  for (const [driverNum, bestSecs] of bestByDriver) {
    const driver = driverMap.get(driverNum);
    results.push({
      position: 0,
      driverNumber: driverNum,
      driverName: driver?.full_name ?? `#${driverNum}`,
      driverCode: driver?.name_acronym,
      team: driver?.team_name,
      lapTime: formatLapTime(bestSecs),
    });
  }

  results.sort((a, b) => lapTimeToMs(a.lapTime) - lapTimeToMs(b.lapTime));
  results.forEach((r, i) => { r.position = i + 1; });

  if (results.length > 0) {
    const fastestMs = lapTimeToMs(results[0]!.lapTime);
    results.forEach((r, i) => {
      if (i > 0) {
        const gapMs = lapTimeToMs(r.lapTime) - fastestMs;
        r.gap = `+${(gapMs / 1000).toFixed(3)}`;
      }
    });
  }

  return results;
}

// Jolpica has no sprint qualifying endpoint, so SQ1/SQ2/SQ3 come from OpenF1's
// session_result (duration = [SQ1, SQ2, SQ3] seconds, null when eliminated).
// Throws on fetch failure — see fetchOpenF1Stints.
export async function fetchOpenF1QualifyingResults(
  sessionKey: number,
  driverIdByCode: Map<string, string>
): Promise<QualifyingDriverResult[]> {
  const [rows, drivers] = await Promise.all([
    openF1Fetch(
      `/session_result?session_key=${sessionKey}`,
      z.array(z.record(z.string(), z.unknown()))
    ),
    fetchOpenF1Drivers(sessionKey),
  ]);
  const driverMap = new Map(drivers.map((d) => [d.driver_number, d]));

  const lap = (v: unknown) => (typeof v === "number" && v > 0 ? formatLapTime(v) : undefined);

  const results: QualifyingDriverResult[] = [];
  for (const row of rows) {
    const num = typeof row.driver_number === "number" ? row.driver_number : null;
    if (num === null) continue;
    const driver = driverMap.get(num);
    const code = driver?.name_acronym;
    const [q1, q2, q3] = Array.isArray(row.duration) ? row.duration : [];
    results.push({
      position: typeof row.position === "number" ? row.position : results.length + 1,
      driverId: (code && driverIdByCode.get(code)) ?? code?.toLowerCase() ?? String(num),
      driverName: driver?.full_name ?? `#${num}`,
      driverCode: code,
      team: driver?.team_name ?? "",
      q1: lap(q1),
      q2: lap(q2),
      q3: lap(q3),
    });
  }

  return results.sort((a, b) => a.position - b.position);
}

const SPRINT_POINTS = [8, 7, 6, 5, 4, 3, 2, 1];
const RACE_POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];

export const fetchOpenF1SprintResults = (sessionKey: number, driverIdByCode: Map<string, string>) =>
  fetchClassification(sessionKey, driverIdByCode, SPRINT_POINTS);

export const fetchOpenF1RaceResults = (sessionKey: number, driverIdByCode: Map<string, string>) =>
  fetchClassification(sessionKey, driverIdByCode, RACE_POINTS);

function formatRaceTime(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const rest = formatLapTime(seconds % 3600);
  return hours ? `${hours}:${rest.padStart(9, "0")}` : rest;
}

async function fetchClassification(
  sessionKey: number,
  driverIdByCode: Map<string, string>,
  pointsByPosition: number[]
): Promise<RaceResult[]> {
  const [rows, drivers] = await Promise.all([
    openF1Fetch(
      `/session_result?session_key=${sessionKey}`,
      z.array(z.record(z.string(), z.unknown()))
    ),
    fetchOpenF1Drivers(sessionKey),
  ]);
  const driverMap = new Map(drivers.map((d) => [d.driver_number, d]));

  // Retirements come back with position null; classified rows first, then those in feed order.
  const usable = rows.filter((r) => typeof r.driver_number === "number");
  const classified = usable.filter((r) => typeof r.position === "number");
  const unclassified = usable.filter((r) => typeof r.position !== "number");
  let nextPosition = Math.max(0, ...classified.map((r) => r.position as number)) + 1;

  const results: RaceResult[] = [];
  for (const row of [...classified, ...unclassified]) {
    const num = row.driver_number as number;
    const position = typeof row.position === "number" ? row.position : nextPosition++;
    const driver = driverMap.get(num);
    const code = driver?.name_acronym;
    const out = row.dsq === true ? "Disqualified" : row.dns === true ? "Did not start" : row.dnf === true ? "Retired" : null;
    const gap = row.gap_to_leader;
    const gapStr = typeof gap === "number" ? `+${gap.toFixed(3)}` : typeof gap === "string" && gap ? gap : undefined;
    results.push({
      position,
      driverId: (code && driverIdByCode.get(code)) ?? code?.toLowerCase() ?? String(num),
      driverName: driver?.full_name ?? `#${num}`,
      driverCode: code,
      driverNumber: num,
      team: driver?.team_name ?? "",
      time: position === 1 && typeof row.duration === "number" ? formatRaceTime(row.duration) : undefined,
      gap: position !== 1 && !out ? gapStr : undefined,
      points: out ? 0 : (pointsByPosition[position - 1] ?? 0),
      status: out ?? "Finished",
      laps: typeof row.number_of_laps === "number" ? row.number_of_laps : undefined,
    });
  }
  return results.sort((a, b) => a.position - b.position);
}

function isNotableRaceControlEvent(msg: string, flag: string | null | undefined, category: string | undefined): boolean {
  const upper = msg.toUpperCase();
  if (category === "SafetyCar") return true;
  if (flag === "RED") return true;
  if (upper.includes("SAFETY CAR")) return true;
  if (upper.includes("VIRTUAL SAFETY CAR")) return true;
  if (upper.includes("PENALTY")) return true;
  if (upper.includes("DISQUALIFIED")) return true;
  if (upper.includes("BLACK AND WHITE")) return true;
  if (upper.includes("INVESTIGATION")) return true;
  if (upper.includes("RED FLAG")) return true;
  if (upper.includes("RACE SUSPENDED")) return true;
  if (upper.includes("RACE RESTART")) return true;
  return false;
}

export async function fetchOpenF1RaceControl(sessionKey: number): Promise<RaceControlEvent[]> {
  const raw = await openF1Fetch(
    `/race_control?session_key=${sessionKey}`,
    z.array(OpenF1RaceControlSchema)
  );
  return raw
    .filter((e) => isNotableRaceControlEvent(e.message, e.flag, e.category))
    .map((e) => ({
      lap: e.lap_number ?? undefined,
      category: e.category ?? "Other",
      message: e.message,
      flag: e.flag ?? undefined,
      driverNumber: e.driver_number ?? undefined,
    }));
}

