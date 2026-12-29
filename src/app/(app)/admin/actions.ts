"use server";

import { db } from "@/db";
import { cachedDrivers, notificationLog, errorLog } from "@/db/schema";
import { eq, and, desc, gt, count } from "drizzle-orm";
import {
  syncSeries,
  syncScheduleOnly,
  syncDriverStandingsOnly,
  syncTeamStandingsOnly,
  syncDriversOnly,
  syncCircuitData,
} from "@/lib/sync";
import { refetchActiveWeekendSessions, refetchRaceDetail } from "@/lib/race-detail";
import { updateTag } from "next/cache";
import { sendPushToAdmins, sendPushToSubscribers } from "@/lib/push";
import { requireAdmin } from "@/lib/admin-guard";
import { fetchAndCacheNews, cleanAllNewsContent } from "@/lib/scrapers/motorsportNews";
import { getShowNonF1Series, setShowNonF1Series } from "@/lib/app-settings";
import { getTranslations } from "next-intl/server";
import { logError } from "@/lib/error-log";

async function checkAdmin(): Promise<string> {
  const adminId = await requireAdmin();
  if (!adminId) throw new Error("Unauthorized");
  return adminId;
}

export async function setNonF1VisibilityAction(
  value: boolean
): Promise<{ ok: boolean; message: string }> {
  await checkAdmin();
  try {
    await setShowNonF1Series(value);
    const t = await getTranslations("admin");
    return {
      ok: true,
      message: value ? t("nonF1VisibilityEnabled") : t("nonF1VisibilityDisabled"),
    };
  } catch (err) {
    await logError({ source: "admin/setNonF1Visibility", severity: "error", message: String(err) });
    return { ok: false, message: String(err) };
  }
}

export async function syncSeriesAction(slug: string): Promise<{ ok: boolean; message: string }> {
  await checkAdmin();
  const year = new Date().getFullYear();
  try {
    const result = await syncSeries(slug, year);
    const weekendSynced = slug === "f1" ? await refetchActiveWeekendSessions(year) : 0;
    updateTag("standings");
    const t = await getTranslations("admin");
    const msg = t("toastSyncResult", {
      races: result.racesCount,
      drivers: result.driversCount,
      details: result.raceDetailsSynced + weekendSynced,
    });
    return result.errors.length
      ? { ok: false, message: `${msg} · ${result.errors.join("; ")}` }
      : { ok: true, message: msg };
  } catch (err) {
    await logError({ source: "admin/syncSeries", severity: "error", message: String(err) });
    return { ok: false, message: String(err) };
  }
}

// ── Kategori-bazlı F1 sync butonları (admin panel) — hepsi sadece mevcut yılı
// çeker, geçmiş sezonlara asla dokunmaz.

export async function syncF1ScheduleAction(): Promise<{ ok: boolean; message: string }> {
  await checkAdmin();
  try {
    await syncScheduleOnly("f1", new Date().getFullYear());
    const t = await getTranslations("admin");
    return { ok: true, message: t("toastSyncCount", { count: 1 }) };
  } catch (err) {
    await logError({ source: "admin/syncF1Schedule", severity: "error", message: String(err) });
    return { ok: false, message: String(err) };
  }
}

export async function syncF1DriverStandingsAction(): Promise<{ ok: boolean; message: string }> {
  await checkAdmin();
  try {
    const count = await syncDriverStandingsOnly("f1", new Date().getFullYear());
    updateTag("standings");
    const t = await getTranslations("admin");
    return { ok: true, message: t("toastSyncCount", { count }) };
  } catch (err) {
    await logError({ source: "admin/syncF1DriverStandings", severity: "error", message: String(err) });
    return { ok: false, message: String(err) };
  }
}

export async function syncF1TeamStandingsAction(): Promise<{ ok: boolean; message: string }> {
  await checkAdmin();
  try {
    const count = await syncTeamStandingsOnly("f1", new Date().getFullYear());
    updateTag("standings");
    const t = await getTranslations("admin");
    return { ok: true, message: t("toastSyncCount", { count }) };
  } catch (err) {
    await logError({ source: "admin/syncF1TeamStandings", severity: "error", message: String(err) });
    return { ok: false, message: String(err) };
  }
}

export async function syncF1DriversAction(): Promise<{ ok: boolean; message: string }> {
  await checkAdmin();
  try {
    const count = await syncDriversOnly("f1", new Date().getFullYear());
    const t = await getTranslations("admin");
    return { ok: true, message: t("toastSyncCount", { count }) };
  } catch (err) {
    await logError({ source: "admin/syncF1Drivers", severity: "error", message: String(err) });
    return { ok: false, message: String(err) };
  }
}

export async function syncF1CircuitsAction(): Promise<{ ok: boolean; message: string }> {
  await checkAdmin();
  try {
    const result = await syncCircuitData(new Date().getFullYear());
    const t = await getTranslations("admin");
    return { ok: true, message: t("toastCircuitSync", { synced: result.synced, skipped: result.skipped }) };
  } catch (err) {
    await logError({ source: "admin/syncF1Circuits", severity: "error", message: String(err) });
    return { ok: false, message: String(err) };
  }
}

export async function refetchRaceDetailAction(
  season: number,
  round: number
): Promise<{ ok: boolean; message: string }> {
  await checkAdmin();
  try {
    const found = await refetchRaceDetail(season, round);
    const t = await getTranslations("admin");
    return { ok: found, message: t(found ? "toastRaceDetailRefetched" : "toastRaceNotFinished", { season, round }) };
  } catch (err) {
    await logError({ source: "admin/refetchRaceDetail", severity: "error", message: String(err) });
    return { ok: false, message: String(err) };
  }
}

export async function sendTestNotifAction(
  slug: string,
  title: string,
  body: string,
  onlyMe: boolean
): Promise<{ ok: boolean; message: string }> {
  const adminId = await checkAdmin();
  try {
    const payload = { title, body, url: `/${slug}` };
    const { sent, failed } = onlyMe
      ? await sendPushToAdmins(payload, adminId)
      : await sendPushToSubscribers(slug, null, payload);
    const t = await getTranslations("admin");
    const msg = t("toastNotifSent", { sent }) + (failed ? t("toastNotifFailed", { failed }) : "");
    return { ok: sent > 0, message: msg };
  } catch (err) {
    await logError({ source: "admin/sendTestNotif", severity: "error", message: String(err) });
    return { ok: false, message: String(err) };
  }
}

export interface RecentNotification {
  id: string;
  seriesSlug: string;
  title: string;
  body: string;
  url: string | null;
  source: string;
  sentCount: number;
  failedCount: number;
  sentAt: string;
}

export async function getRecentNotificationsAction(opts: {
  series?: string;
  offset?: number;
  limit?: number;
}): Promise<RecentNotification[]> {
  await checkAdmin();
  const limit = opts.limit ?? 10;
  const offset = opts.offset ?? 0;
  const rows = await db.query.notificationLog.findMany({
    where: opts.series ? eq(notificationLog.seriesSlug, opts.series) : undefined,
    orderBy: desc(notificationLog.sentAt),
    limit,
    offset,
  });
  return rows.map((r) => ({
    id: r.id,
    seriesSlug: r.seriesSlug,
    title: r.title,
    body: r.body,
    url: r.url,
    source: r.source,
    sentCount: r.sentCount,
    failedCount: r.failedCount,
    sentAt: r.sentAt.toISOString(),
  }));
}

export async function clearDriverCacheAction(
  slug: string
): Promise<{ ok: boolean; message: string }> {
  await checkAdmin();
  try {
    const result = await db
      .delete(cachedDrivers)
      .where(eq(cachedDrivers.seriesSlug, slug));
    const t = await getTranslations("admin");
    return { ok: true, message: t("toastDriverCacheCleared", { slug: slug.toUpperCase(), count: result.rowCount ?? 0 }) };
  } catch (err) {
    await logError({ source: "admin/clearDriverCache", severity: "error", message: String(err) });
    return { ok: false, message: String(err) };
  }
}

export async function syncNewsAction(): Promise<{ ok: boolean; message: string }> {
  await checkAdmin();
  const slugs = (await getShowNonF1Series()) ? ["f1", "motogp", "moto2", "wec"] : ["f1"];
  const results = await Promise.allSettled(slugs.map(fetchAndCacheNews));
  const t = await getTranslations("admin");
  const lines: string[] = [];
  let ok = true;
  results.forEach((r, i) => {
    const slug = slugs[i];
    if (r.status === "fulfilled") {
      const { urlsFound, inserted, skipped, errors } = r.value;
      if (errors.length) ok = false;
      lines.push(t("toastNewsItem", { slug, urls: urlsFound, inserted, skipped }));
    } else {
      ok = false;
      logError({ source: `admin/syncNews/${slug}`, severity: "warning", message: String(r.reason) });
      lines.push(t("toastNewsError", { slug, error: String(r.reason) }));
    }
  });
  await cleanAllNewsContent();
  // News reads aren't cached (see src/lib/cache.ts); the client refreshes after
  // this returns, so the admin sees their freshly-synced rows.
  return { ok, message: lines.join("\n") };
}

export async function getLastSyncTimesAction(): Promise<Record<string, string | null>> {
  await checkAdmin();
  const rows = await db.query.cachedRaces.findMany();
  const bySlug: Record<string, Date | null> = {};
  for (const row of rows) {
    const prev = bySlug[row.seriesSlug];
    if (!prev || row.fetchedAt > prev) {
      bySlug[row.seriesSlug] = row.fetchedAt;
    }
  }
  return Object.fromEntries(
    Object.entries(bySlug).map(([slug, d]) => [slug, d ? d.toISOString() : null])
  );
}

export interface ErrorLogEntry {
  id: string;
  source: string;
  severity: "error" | "warning";
  message: string;
  context: Record<string, unknown> | null;
  createdAt: string;
}

export async function getErrorLogAction(opts: {
  source?: string;
  severity?: "error" | "warning";
  offset?: number;
  limit?: number;
}): Promise<ErrorLogEntry[]> {
  await checkAdmin();
  const limit = opts.limit ?? 20;
  const offset = opts.offset ?? 0;
  const conditions = [];
  if (opts.source) conditions.push(eq(errorLog.source, opts.source));
  if (opts.severity) conditions.push(eq(errorLog.severity, opts.severity));
  const rows = await db.query.errorLog.findMany({
    where: conditions.length ? and(...conditions) : undefined,
    orderBy: desc(errorLog.createdAt),
    limit,
    offset,
  });
  return rows.map((r) => ({
    id: r.id,
    source: r.source,
    severity: r.severity as "error" | "warning",
    message: r.message,
    context: r.context as Record<string, unknown> | null,
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function getErrorLogSourcesAction(): Promise<string[]> {
  await checkAdmin();
  const rows = await db.selectDistinct({ source: errorLog.source }).from(errorLog).orderBy(errorLog.source);
  return rows.map((r) => r.source);
}

export async function getErrorLogBadgeCountAction(): Promise<number> {
  await checkAdmin();
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const rows = await db
    .select({ count: count() })
    .from(errorLog)
    .where(and(eq(errorLog.severity, "error"), gt(errorLog.createdAt, since)));
  return rows[0]?.count ?? 0;
}
