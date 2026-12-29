export type RaceStatus = "upcoming" | "live" | "completed" | "cancelled";

export type SessionType =
  | "practice1"
  | "practice2"
  | "practice3"
  | "qualifying"
  | "sprintQuali"
  | "sprint"
  | "race";

export interface RaceSession {
  type: SessionType;
  date: string;
}

export interface RaceResult {
  position: number;
  driverId: string;
  driverName: string;
  driverCode?: string;
  driverNumber?: number;
  team: string;
  time?: string;
  gap?: string;
  points: number;
  status: string;
  fastestLap?: boolean;
  fastestLapTime?: string;
  gridPosition?: number;
  laps?: number;
  coDrivers?: string[];
  carClass?: string;
  teamId?: string;
}

export interface Race {
  round: number;
  name: string;
  circuitId: string;
  circuitName: string;
  location: string;
  country: string;
  date: string;
  sessions: RaceSession[];
  status: RaceStatus;
  // The source gave no session times, so date and sessions are placeholders.
  sessionTimesEstimated?: boolean;
  // When the source's calendar first came back without this round (epoch ms).
  missingSince?: number;
  results?: RaceResult[];
  circuitLat?: number;
  circuitLng?: number;
}

export interface Driver {
  id: string;
  firstName: string;
  lastName: string;
  code?: string;
  number?: number;
  nationality: string;
  team?: string;
  teamId?: string;
  image?: string;
  standingsPosition?: number;
  category?: string;
  carModel?: string;
}

export interface Team {
  id: string;
  name: string;
  nationality?: string;
}

export interface Circuit {
  id: string;
  name: string;
  location: string;
  country: string;
  lat?: number;
  lng?: number;
}

export interface Standing {
  position: number;
  points: number;
  wins: number;
  driver?: Driver;
  team?: Team;
}

export type StandingType = "driver" | "team";

export interface SeriesAdapter {
  slug: string;
  name: string;
  fetchSchedule: (season: number) => Promise<Race[]>;
  fetchStandings: (season: number, type: StandingType) => Promise<Standing[]>;
  fetchDrivers: (season: number) => Promise<Driver[]>;
  fetchCircuits: (season: number) => Promise<Circuit[]>;
}

// ─── Race Detail ─────────────────────────────────────────────────────────────

export interface PitStop {
  driverId: string;
  driverName: string;
  lap: number;
  stop: number;
  duration: string;
}

export type TireCompound = "SOFT" | "MEDIUM" | "HARD" | "INTERMEDIATE" | "WET" | "UNKNOWN";

export interface TireStint {
  driverNumber: number;
  compound: TireCompound;
  lapStart: number;
  lapEnd: number;
  tyreAgeAtStart: number;
}

export interface RaceControlEvent {
  lap?: number;
  category: string;
  message: string;
  flag?: string;
  driverNumber?: number;
  driverAcronym?: string;
}

export interface WeatherDay {
  date: string;
  tempMin: number;
  tempMax: number;
  precipitationProbability: number;
  windSpeed: number;
  weatherCode: number;
}

export interface QualifyingDriverResult {
  position: number;
  driverId: string;
  driverName: string;
  driverCode?: string;
  team: string;
  q1?: string;
  q2?: string;
  q3?: string;
}

export interface PracticeDriverResult {
  position: number;
  driverNumber?: number;
  driverId?: string;
  driverName: string;
  driverCode?: string;
  team?: string;
  lapTime: string;
  gap?: string;
}

export interface RaceDetail {
  pitStops: PitStop[];
  tireStints: TireStint[];
  raceControl: RaceControlEvent[];
  raceControlTr: string[];
  driverStandingsAfter: Standing[];
  teamStandingsAfter: Standing[];
  weather: WeatherDay[];
  qualifyingResults?: QualifyingDriverResult[];
  sprintQualiResults?: QualifyingDriverResult[];
  sprintResults?: RaceResult[];
  practice1Results?: PracticeDriverResult[];
  practice2Results?: PracticeDriverResult[];
  practice3Results?: PracticeDriverResult[];
  raceControlFetched?: boolean;
  stintsFetched?: boolean;
  // Whether the OpenF1 practice fetch actually ran (empty result != failure).
  practice1Fetched?: boolean;
  practice2Fetched?: boolean;
  practice3Fetched?: boolean;
  practice1Complete?: boolean;
  practice2Complete?: boolean;
  practice3Complete?: boolean;
  qualifyingComplete?: boolean;
  sprintQualiComplete?: boolean;
  raceDataComplete?: boolean;
  sprintComplete?: boolean;
  qualifyingReady?: boolean;
  sprintReady?: boolean;
  sprintQualiReady?: boolean;
  recap?: { tr: string; en: string; sourceHash: string };
}

export type RaceWithYear = Race & { raceYear: number };

export interface CircuitHistoryData {
  tr: string;
  en: string;
  sourceHash: string;
  links: { url: string; label: string }[];
  updatedAt: string; // ISO timestamp
}

// f1.com'un pist sayfasından scrape edilen veri — bkz. src/lib/adapters/f1/circuit-scraper.ts
export interface ScrapedCircuitData {
  lengthKm: number | null;
  officialLaps: number | null;
  raceDistanceKm: number | null;
  firstGrandPrix: number | null;
  fastestLap: { time: string; driver: string; year: number } | null;
  trackImageUrl: string | null;
  corners?: number | null;
  history?: CircuitHistoryData | null;
}
