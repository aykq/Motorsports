import { NextResponse } from "next/server";
import { and, eq, gt } from "drizzle-orm";
import { db } from "@/db";
import { errorLog } from "@/db/schema";
import { verifyCronSecret } from "@/lib/cron-auth";
import { fetchAndCacheNews } from "@/lib/scrapers/motorsportNews";
import { getShowNonF1Series } from "@/lib/app-settings";
import { logError } from "@/lib/error-log";
import { prewarmNewsImages } from "@/lib/news-image-prewarm";

const SUPPORTED_SERIES = ["f1", "motogp", "moto2", "wec"] as const;

const RUNS_BEFORE_ALERT = 3;
// Assumes the hourly schedule in docker-compose.yml: the window holds exactly the previous two runs.
const FAILURE_WINDOW_MS = 150 * 60 * 1000;

async function isPersistentFailure(): Promise<boolean> {
  const recent = await db.query.errorLog.findMany({
    where: and(eq(errorLog.source, "cron/news"), gt(errorLog.createdAt, new Date(Date.now() - FAILURE_WINDOW_MS))),
  });
  const failedRuns = recent.filter((row) => (row.context as { allFailed?: boolean } | null)?.allFailed);
  return failedRuns.length >= RUNS_BEFORE_ALERT - 1;
}

export async function POST(request: Request) {
  if (!verifyCronSecret(request.headers.get("x-cron-secret"))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    const showNonF1 = await getShowNonF1Series();
    const seriesToFetch = showNonF1 ? SUPPORTED_SERIES : SUPPORTED_SERIES.filter((s) => s === "f1");

    const results: Record<string, string> = {};
    const errors: string[] = [];
    let failedCount = 0;
    await Promise.allSettled(
      seriesToFetch.map(async (slug) => {
        try {
          const news = await fetchAndCacheNews(slug);
          errors.push(...news.errors.map((e) => `${slug}: ${e}`));
          const failed = news.errors.length > 0 && news.inserted + news.skipped === 0;
          if (failed) failedCount++;
          results[slug] = failed ? news.errors.join("; ") : "ok";
        } catch (err) {
          failedCount++;
          errors.push(`${slug}: ${String(err)}`);
          results[slug] = String(err);
        }
      })
    );

    const failed = failedCount === seriesToFetch.length;
    if (errors.length) {
      const alert = failed && (await isPersistentFailure());
      await logError({
        source: "cron/news",
        severity: alert ? "error" : "warning",
        message: errors.join("; "),
        context: { allFailed: failed },
      });
    }

    // News reads are no longer cross-request cached (see src/lib/cache.ts), so
    // there is no tag to revalidate — fresh rows land on the next page render.

    // Warm the image optimizer cache for the images the /news list will render,
    // so the first visitor after this scrape gets a disk hit instead of a cold
    // CDN fetch + resize. Never let a warm failure fail the cron.
    const prewarm = await prewarmNewsImages().catch(() => null);

    return NextResponse.json({ ok: !failed, results, errors, prewarm }, { status: failed ? 500 : 200 });
  } catch (err) {
    await logError({ source: "cron/news", severity: "error", message: err instanceof Error ? err.message : String(err) });
    return NextResponse.json({ ok: false, error: "Internal error" }, { status: 500 });
  }
}
