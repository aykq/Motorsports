import type { Race, SessionType } from "@/types/series";
import { getSessionTypeConfig } from "@/lib/session-types";

const MINUTE = 60_000;
const DURATION_MIN: Record<SessionType, number> = {
  practice1: 60, practice2: 60, practice3: 60, sprintQuali: 45, sprint: 45, qualifying: 60, race: 120,
};

export const MAIN_SESSIONS: SessionType[] = ["sprint", "qualifying", "race"];

const utc = (ms: number) => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, "");
const escapeText = (text: string) => text.replace(/[\\;,]/g, "\\$&").replace(/\r?\n/g, "\\n");

// RFC 5545 limits a line to 75 octets, and some calendar apps reject the whole feed over one long line.
function fold(line: string): string {
  const parts: string[] = [];
  let part = "";
  let bytes = 0;
  for (const char of line) {
    const size = Buffer.byteLength(char);
    if (bytes + size > 74) {
      parts.push(part);
      part = "";
      bytes = 0;
    }
    part += char;
    bytes += size;
  }
  return [...parts, part].join("\r\n ");
}

interface CalendarOptions {
  season: number;
  locale: "tr" | "en";
  sessions: SessionType[] | "all";
  appUrl: string;
  now?: number;
}

export function buildF1Calendar(races: Race[], { season, locale, sessions, appUrl, now = Date.now() }: CalendarOptions): string {
  const events = races.flatMap((race) =>
    race.sessions
      .filter((s) => sessions === "all" || sessions.includes(s.type))
      .flatMap((session) => {
        const start = new Date(session.date).getTime();
        const config = getSessionTypeConfig(session.type);
        const label = (locale === "tr" ? config?.labelTr : config?.labelEn) ?? session.type;
        return [
          "BEGIN:VEVENT",
          `UID:f1-${season}-${race.round}-${session.type}@mshub`,
          `DTSTAMP:${utc(now)}`,
          `DTSTART:${utc(start)}`,
          `DTEND:${utc(start + DURATION_MIN[session.type] * MINUTE)}`,
          `SUMMARY:${escapeText(`F1 ${label} · ${race.name}`)}`,
          `LOCATION:${escapeText(`${race.circuitName}, ${race.location}, ${race.country}`)}`,
          `URL:${appUrl}/f1/races/${race.round}?year=${season}`,
          `STATUS:${race.status === "cancelled" ? "CANCELLED" : "CONFIRMED"}`,
          "END:VEVENT",
        ];
      })
  );

  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//MSHub//F1//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:Formula 1 ${season}`,
    "REFRESH-INTERVAL;VALUE=DURATION:PT12H",
    "X-PUBLISHED-TTL:PT12H",
    ...events,
    "END:VCALENDAR",
    "",
  ].map(fold).join("\r\n");
}
