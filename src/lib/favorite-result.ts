import type { PracticeDriverResult, QualifyingDriverResult, RaceResult, SessionType } from "@/types/series";

type AnyResult = PracticeDriverResult | QualifyingDriverResult | RaceResult;

function raceOutcome(result: RaceResult): string {
  const status = result.status.toLowerCase();
  if (/did not start|dns|withdr/.test(status)) return "yarışa çıkamadı";
  if (/disq|exclu/.test(status)) return "diskalifiye edildi";
  if (/^(finished|lapped|\+)/.test(status)) return `${result.position}. bitirdi`;
  return "yarışı tamamlayamadı";
}

/** Null when the driver took no part, so the caller keeps the general message. */
export function favoriteResult(
  results: AnyResult[],
  driverId: string,
  sessionType: SessionType
): { summary: string; points: number } | null {
  const result = results.find((r) => r.driverId === driverId);
  if (!result) return null;

  const name = result.driverName.trim().split(/\s+/).pop()!;
  const isRace = sessionType === "race" || sessionType === "sprint";
  return isRace && "status" in result
    ? { summary: `${name} ${raceOutcome(result)}`, points: result.points }
    : { summary: `${name} ${result.position}. sırada`, points: 0 };
}
