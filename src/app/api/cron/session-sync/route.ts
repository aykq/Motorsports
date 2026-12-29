import { NextResponse } from "next/server";
import { verifyCronSecret } from "@/lib/cron-auth";
import { db } from "@/db";
import { recomputeRaceStatus } from "@/lib/cache";
import { isActiveRaceWeekend, syncActiveSessionData, syncPendingRaceControl } from "@/lib/race-detail";
import type { Race } from "@/types/series";
import { logError } from "@/lib/error-log";
import { getShowNonF1Series } from "@/lib/app-settings";

// Aktif yarış hafta sonlarında FP/quali/sprint/yarış seans verisini çeker.
// Ayrıca aktif hafta sonu penceresi kapandıktan sonra da (yarış bitti ama race
// control hâlâ eksikse) kısa aralıklarla denemeye devam eder — kullanıcı sayfayı
// açmadan veri hazır olsun diye.
// Crontab'dan sık aralıkla (2-5 dk) çağrılmalı — yapacak iş yoksa hemen döner.
export async function POST(request: Request) {
  if (!verifyCronSecret(request.headers.get("x-cron-secret"))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    const allRows = await db.query.cachedRaces.findMany();
    const showNonF1 = await getShowNonF1Series();
    const activeRows = allRows.filter(
      (row) => (showNonF1 || row.seriesSlug === "f1") && isActiveRaceWeekend(row.data as Race)
    );
    const season = new Date().getFullYear();
    const errors: string[] = [];
    let succeeded = 0;

    for (const row of activeRows) {
      const race = row.data as Race;
      try {
        await syncActiveSessionData(row.seriesSlug, row.season, race);
        succeeded++;
      } catch (err) {
        errors.push(`${row.seriesSlug} R${race.round}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    try {
      const f1Races = allRows.filter((row) => row.seriesSlug === "f1" && row.season === season).map((row) => recomputeRaceStatus(row.data as Race, row.seriesSlug));
      await syncPendingRaceControl("f1", season, f1Races);
    } catch (err) {
      errors.push(`f1 race-control catchup: ${err instanceof Error ? err.message : String(err)}`);
    }

    const failed = errors.length > 0 && succeeded === 0;
    if (errors.length) {
      await logError({ source: "cron/session-sync", severity: failed ? "error" : "warning", message: errors.join("; ") });
    }
    return NextResponse.json({ ok: !failed, active: activeRows.length, errors }, { status: failed ? 500 : 200 });
  } catch (err) {
    await logError({
      source: "cron/session-sync",
      severity: "error",
      message: err instanceof Error ? err.message : String(err),
    });
    return NextResponse.json({ ok: false, error: "Internal error" }, { status: 500 });
  }
}
