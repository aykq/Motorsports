import { getCachedSchedule } from "@/lib/cache";
import { buildF1Calendar, MAIN_SESSIONS } from "@/lib/ics";
import { getScheduleSeason } from "@/lib/season";

// Calendar apps cannot sign in, so this is public. It only repeats the published race calendar.
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const season = await getScheduleSeason("f1");
  const { races } = await getCachedSchedule("f1", season);

  const calendar = buildF1Calendar(races, {
    season,
    locale: searchParams.get("lang") === "en" ? "en" : "tr",
    sessions: searchParams.get("sessions") === "all" ? "all" : MAIN_SESSIONS,
    appUrl: process.env.NEXT_PUBLIC_APP_URL ?? "",
  });

  return new Response(calendar, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'inline; filename="f1.ics"',
      "Cache-Control": "public, max-age=3600",
    },
  });
}
