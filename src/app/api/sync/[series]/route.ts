import { NextRequest, NextResponse } from "next/server";
import { syncSeries } from "@/lib/sync";
import { verifyCronSecret } from "@/lib/cron-auth";
import { logError } from "@/lib/error-log";
import { getShowNonF1Series } from "@/lib/app-settings";
import { isActiveRaceWeekend } from "@/lib/race-detail";
import { db } from "@/db";
import { cachedRaces } from "@/db/schema";
import { and, eq } from "drizzle-orm";
import type { Race } from "@/types/series";

const HOUR_MS = 60 * 60 * 1000;
const QUIET_SYNC_INTERVAL_MS = 5 * HOUR_MS;
const RESULTS_PERIOD_MS = 48 * HOUR_MS;

// The crontab calls this every 30 minutes to catch race results; between race weekends that only burns the Jolpica quota.
async function isF1SyncDue(season: number): Promise<boolean> {
  const rows = await db.query.cachedRaces.findMany({ where: and(eq(cachedRaces.seriesSlug, "f1"), eq(cachedRaces.season, season)) });
  const now = Date.now();
  const lastSync = Math.max(0, ...rows.map((r) => r.fetchedAt.getTime()));
  if (now - lastSync >= QUIET_SYNC_INTERVAL_MS) return true;
  return rows.some((r) => {
    const race = r.data as Race;
    const sinceStart = now - new Date(race.date).getTime();
    return race.status !== "cancelled" && ((sinceStart >= 0 && sinceStart < RESULTS_PERIOD_MS) || isActiveRaceWeekend(race));
  });
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ series: string }> }
) {
  if (!verifyCronSecret(req.headers.get("x-cron-secret"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { series } = await params;

  try {
    // Non-F1 seriler UI'da gizliyken host crontab'ının döngüsü (her seri için ayrı
    // curl) yine de bu route'u tetikliyor — burada erken çıkmak, admin panelindeki
    // manuel "şimdi senkronize et" (syncSeriesAction, syncSeries'i doğrudan çağırıyor,
    // bu route'u değil) etkilenmeden otomatik scraping'i durdurur.
    if (series !== "f1" && !(await getShowNonF1Series())) {
      return NextResponse.json({ ok: true, skipped: "non-f1 series hidden" });
    }

    const season = new Date().getFullYear();
    if (series === "f1" && !(await isF1SyncDue(season))) {
      return NextResponse.json({ ok: true, skipped: "synced recently" });
    }

    const result = await syncSeries(series, season);
    if (result.errors.length) {
      await logError({ source: "api/sync", severity: result.failed ? "error" : "warning", message: `${series}: ${result.errors.join("; ")}` });
    }
    if (result.failed) return NextResponse.json({ ok: false, error: "Sync failed", result }, { status: 500 });
    return NextResponse.json({ ok: true, result });
  } catch (err) {
    await logError({ source: "api/sync", severity: "error", message: `${series}: ${err instanceof Error ? err.message : String(err)}` });
    return NextResponse.json({ ok: false, error: "Sync failed" }, { status: 500 });
  }
}
