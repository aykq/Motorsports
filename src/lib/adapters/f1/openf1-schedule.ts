import type { Race, RaceSession, SessionType } from "@/types/series";
import { fetchOpenF1Meetings, fetchOpenF1Sessions, type OpenF1Meeting, type OpenF1Session } from "./openf1";

type CircuitInfo = Pick<Race, "circuitId" | "circuitName" | "location" | "country" | "circuitLat" | "circuitLng">;

const circuit = (circuitId: string, circuitName: string, location: string, country: string, circuitLat: number, circuitLng: number): CircuitInfo => ({
  circuitId, circuitName, location, country, circuitLat, circuitLng,
});

// OpenF1 circuit_key -> the Jolpica circuit, so pages and history keep working when Jolpica takes over.
const CIRCUITS: Record<number, CircuitInfo> = {
  2: circuit("silverstone", "Silverstone Circuit", "Silverstone", "UK", 52.0786, -1.01694),
  4: circuit("hungaroring", "Hungaroring", "Budapest", "Hungary", 47.5789, 19.2486),
  7: circuit("spa", "Circuit de Spa-Francorchamps", "Spa", "Belgium", 50.4372, 5.97139),
  9: circuit("americas", "Circuit of the Americas", "Austin", "USA", 30.1328, -97.6411),
  10: circuit("albert_park", "Albert Park Grand Prix Circuit", "Melbourne", "Australia", -37.8497, 144.968),
  14: circuit("interlagos", "Autódromo José Carlos Pace", "São Paulo", "Brazil", -23.7036, -46.6997),
  19: circuit("red_bull_ring", "Red Bull Ring", "Spielberg", "Austria", 47.2197, 14.7647),
  22: circuit("monaco", "Circuit de Monaco", "Monte Carlo", "Monaco", 43.7347, 7.42056),
  23: circuit("villeneuve", "Circuit Gilles Villeneuve", "Montreal", "Canada", 45.5, -73.5228),
  39: circuit("monza", "Autodromo Nazionale di Monza", "Monza", "Italy", 45.6156, 9.28111),
  46: circuit("suzuka", "Suzuka Circuit", "Suzuka", "Japan", 34.8431, 136.541),
  49: circuit("shanghai", "Shanghai International Circuit", "Shanghai", "China", 31.3389, 121.22),
  59: circuit("istanbul", "Istanbul Park", "Istanbul", "Turkey", 40.9517, 29.405),
  61: circuit("marina_bay", "Marina Bay Street Circuit", "Marina Bay", "Singapore", 1.2914, 103.864),
  63: circuit("bahrain", "Bahrain International Circuit", "Sakhir", "Bahrain", 26.0325, 50.5106),
  65: circuit("rodriguez", "Autódromo Hermanos Rodríguez", "Mexico City", "Mexico", 19.4042, -99.0907),
  70: circuit("yas_marina", "Yas Marina Circuit", "Abu Dhabi", "UAE", 24.4672, 54.6031),
  144: circuit("baku", "Baku City Circuit", "Baku", "Azerbaijan", 40.3725, 49.8533),
  147: circuit("portimao", "Autódromo Internacional do Algarve", "Portimão", "Portugal", 37.227, -8.6267),
  149: circuit("jeddah", "Jeddah Corniche Circuit", "Jeddah", "Saudi Arabia", 21.6319, 39.1044),
  150: circuit("losail", "Lusail International Circuit", "Lusail", "Qatar", 25.49, 51.4542),
  151: circuit("miami", "Miami International Autodrome", "Miami", "USA", 25.9581, -80.2389),
  152: circuit("vegas", "Las Vegas Strip Street Circuit", "Las Vegas", "USA", 36.1147, -115.173),
  153: circuit("madring", "Madring", "Madrid", "Spain", 40.46528, -3.61528),
};

const SESSION_TYPES: Record<string, SessionType> = {
  "Practice 1": "practice1",
  "Practice 2": "practice2",
  "Practice 3": "practice3",
  "Sprint Qualifying": "sprintQuali",
  "Sprint Shootout": "sprintQuali",
  Sprint: "sprint",
  Qualifying: "qualifying",
  Race: "race",
};

function circuitOf(meeting: OpenF1Meeting): CircuitInfo {
  return (
    CIRCUITS[meeting.circuit_key] ?? {
      circuitId: meeting.circuit_short_name.toLowerCase().replace(/[^a-z0-9]+/g, "_"),
      circuitName: meeting.circuit_short_name,
      location: meeting.location,
      country: meeting.country_name,
    }
  );
}

export function buildOpenF1Schedule(meetings: OpenF1Meeting[], sessions: OpenF1Session[]): Race[] {
  return meetings
    .filter((m) => !m.is_cancelled)
    .flatMap((meeting) => {
      const weekend = sessions
        .filter((s) => s.meeting_key === meeting.meeting_key && !s.is_cancelled)
        .flatMap((s): RaceSession[] => (SESSION_TYPES[s.session_name] ? [{ type: SESSION_TYPES[s.session_name]!, date: s.date_start }] : []))
        .sort((a, b) => a.date.localeCompare(b.date));
      const race = weekend.find((s) => s.type === "race");
      return race ? [{ name: meeting.meeting_name, ...circuitOf(meeting), date: race.date, sessions: weekend, status: "upcoming" as const }] : [];
    })
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((race, i) => ({ round: i + 1, ...race }));
}

/** Preseason stand-in while Jolpica has no calendar. Empty once the season started: a cancelled round would renumber the rest. */
export async function fetchOpenF1Schedule(season: number): Promise<Race[]> {
  const [meetings, sessions] = await Promise.all([fetchOpenF1Meetings(season), fetchOpenF1Sessions(season)]);
  const races = buildOpenF1Schedule(meetings, sessions);
  const first = races[0]?.sessions[0];
  return first && new Date(first.date).getTime() > Date.now() ? races : [];
}
