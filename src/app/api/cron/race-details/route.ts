import { NextResponse } from "next/server";
import { verifyCronSecret } from "@/lib/cron-auth";
import { getCachedSchedule } from "@/lib/cache";
import { syncRaceDetails } from "@/lib/race-detail";
import { logError } from "@/lib/error-log";
import { getLatestRacedSeason } from "@/lib/season";

// F1 race detail backfill — race control translation + missing practice/stint/
// sprint data for the current season. Runs on crontab after the 6h full sync.
export async function POST(request: Request) {
  if (!verifyCronSecret(request.headers.get("x-cron-secret"))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    const season = await getLatestRacedSeason("f1");
    const { races } = await getCachedSchedule("f1", season);
    const recent = races.filter((r) => r.status === "completed" || r.status === "live");

    if (!recent.length) return NextResponse.json({ ok: true, synced: 0 });

    const result = await syncRaceDetails("f1", season, recent);
    // Not `synced === 0`: races that are already complete are skipped without being counted.
    const failed = result.errors.length >= recent.length;
    if (result.errors.length) {
      await logError({ source: "cron/race-details", severity: failed ? "error" : "warning", message: result.errors.join("; ") });
    }
    return NextResponse.json({ ok: !failed, ...result }, { status: failed ? 500 : 200 });
  } catch (err) {
    await logError({
      source: "cron/race-details",
      severity: "error",
      message: err instanceof Error ? err.message : String(err),
    });
    return NextResponse.json({ ok: false, error: "Internal error" }, { status: 500 });
  }
}
