import type { Race, SessionType } from "@/types/series";

const SPOILER_PERIOD_MS = 7 * 24 * 60 * 60 * 1000;

export const POINTS_SESSIONS: SessionType[] = ["sprint", "race"];
export const RESULT_SESSIONS: SessionType[] = ["sprintQuali", "sprint", "qualifying", "race"];

type Weekend = Pick<Race, "round" | "sessions" | "status">;

function sessionTime(race: Weekend, type: SessionType): number | null {
  const session = race.status === "cancelled" ? undefined : race.sessions.find((s) => s.type === type);
  return session ? new Date(session.date).getTime() : null;
}

/** Null when there is nothing to hide: not a result session, not started yet, or a week old. */
export function sessionSpoilerKey(race: Weekend, season: number, type: SessionType, now = Date.now()): string | null {
  const time = RESULT_SESSIONS.includes(type) ? sessionTime(race, type) : null;
  if (time === null || time > now || now - time > SPOILER_PERIOD_MS) return null;
  return `f1-${season}-${race.round}-${type}`;
}

export function latestSpoilerKey(races: Weekend[], season: number, types: SessionType[], now = Date.now()): string | null {
  const recent = races.flatMap((race) =>
    types.flatMap((type) => {
      const key = sessionSpoilerKey(race, season, type, now);
      return key ? [{ key, time: sessionTime(race, type)! }] : [];
    })
  );
  return recent.sort((a, b) => b.time - a.time)[0]?.key ?? null;
}
