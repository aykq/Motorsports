// @vitest-environment node
import { describe, expect, it } from "vitest";
import { makeRace } from "@/test/fixtures";
import { buildF1Calendar, MAIN_SESSIONS } from "./ics";

const race = makeRace({
  round: 3,
  name: "São Paulo Grand Prix",
  circuitName: "Autódromo José Carlos Pace, a circuit with a name long enough to need a second line",
  sessions: [
    { type: "practice1", date: "2026-05-08T12:30:00Z" },
    { type: "race", date: "2026-05-10T12:00:00.000Z" },
  ],
});
const options = { season: 2026, locale: "tr" as const, sessions: MAIN_SESSIONS, appUrl: "https://hub.test", now: Date.parse("2026-05-01T00:00:00Z") };
const unfold = (ics: string) => ics.replace(/\r\n /g, "");

describe("buildF1Calendar", () => {
  it("writes the race with a stable id and its UTC time", () => {
    const ics = unfold(buildF1Calendar([race], options));

    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(ics).toContain("UID:f1-2026-3-race@mshub\r\n");
    expect(ics).toContain("DTSTART:20260510T120000Z\r\nDTEND:20260510T140000Z\r\n");
    expect(ics).toContain("URL:https://hub.test/f1/races/3?year=2026\r\n");
    expect(ics).toContain("STATUS:CONFIRMED\r\n");
  });

  it("escapes commas and keeps every line within 75 bytes", () => {
    const ics = buildF1Calendar([race], options);

    expect(unfold(ics)).toContain("LOCATION:Autódromo José Carlos Pace\\, a circuit");
    for (const line of ics.split("\r\n")) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
  });

  it("includes practice on request, in the chosen language", () => {
    expect(unfold(buildF1Calendar([race], { ...options, sessions: "all" })).match(/BEGIN:VEVENT/g)).toHaveLength(2);
    expect(buildF1Calendar([race], options)).toContain("SUMMARY:F1 Yarış");
    expect(buildF1Calendar([race], { ...options, locale: "en" })).toContain("SUMMARY:F1 Race");
  });

  it("marks a cancelled race instead of dropping it", () => {
    expect(buildF1Calendar([{ ...race, status: "cancelled" }], options)).toContain("STATUS:CANCELLED");
  });
});
