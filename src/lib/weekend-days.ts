import type { RaceSession } from "@/types/series";

const HOUR_MS = 60 * 60 * 1000;

export interface WeekendDay {
  /** Calendar day at the circuit, YYYY-MM-DD. */
  date: string;
  sessions: (RaceSession & { timeKnown: boolean })[];
}

const isMidnight = (session: RaceSession) => new Date(session.date).toISOString().slice(11, 19) === "00:00:00";

/** Groups sessions by the day at the circuit: a Las Vegas race is on Saturday there but on Sunday in Istanbul and UTC. */
export function weekendDays(sessions: RaceSession[], lng: number | null): WeekendDay[] {
  // Sessions run far from local midnight, so solar time is close enough to pick the day.
  const offsetHours = lng === null ? 3 : Math.round(lng / 15);
  // The 2021 calendar has dates without times, which arrive as midnight UTC on several sessions at once.
  const datesOnly = sessions.filter(isMidnight).length > 1;
  const days = new Map<string, WeekendDay["sessions"]>();
  for (const session of [...sessions].sort((a, b) => +new Date(a.date) - +new Date(b.date))) {
    const timeKnown = !(datesOnly && isMidnight(session));
    const date = new Date(+new Date(session.date) + (timeKnown ? offsetHours * HOUR_MS : 0)).toISOString().slice(0, 10);
    days.set(date, [...(days.get(date) ?? []), { ...session, timeKnown }]);
  }
  return [...days].map(([date, list]) => ({ date, sessions: list }));
}
