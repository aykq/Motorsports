import type { PracticeDriverResult, QualifyingDriverResult, RaceResult, SessionType } from "@/types/series";

export type MessageLanguage = "tr" | "en";
type AnyResult = PracticeDriverResult | QualifyingDriverResult | RaceResult;

function raceOutcome(result: RaceResult, lang: MessageLanguage): string {
  const status = result.status.toLowerCase();
  const say = (tr: string, en: string) => (lang === "tr" ? tr : en);
  if (/did not start|dns|withdr/.test(status)) return say("yarışa çıkamadı", "did not start");
  if (/disq|exclu/.test(status)) return say("diskalifiye edildi", "was disqualified");
  if (/^(finished|lapped|\+)/.test(status)) return say(`${result.position}. bitirdi`, `finished P${result.position}`);
  return say("yarışı tamamlayamadı", "did not finish");
}

/** Null when the driver took no part, so the caller keeps the general message. */
export function favoriteResult(
  results: AnyResult[],
  driverId: string,
  sessionType: SessionType,
  lang: MessageLanguage = "tr"
): { summary: string; points: number } | null {
  const result = results.find((r) => r.driverId === driverId);
  if (!result) return null;

  const name = result.driverName.trim().split(/\s+/).pop()!;
  const isRace = sessionType === "race" || sessionType === "sprint";
  return isRace && "status" in result
    ? { summary: `${name} ${raceOutcome(result, lang)}`, points: result.points }
    : { summary: lang === "tr" ? `${name} ${result.position}. sırada` : `${name} P${result.position}`, points: 0 };
}
