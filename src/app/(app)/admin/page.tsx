import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/admin-guard";
import { db } from "@/db";
import { cachedRaces, users, accounts, pushSubscriptions, notificationLog } from "@/db/schema";
import { max, count, sql } from "drizzle-orm";
import { AdminPanel } from "./AdminPanel";
import { getRecentNotificationsAction, getErrorLogAction, getErrorLogSourcesAction, getErrorLogBadgeCountAction } from "./actions";
import { getTranslations } from "next-intl/server";
import { getShowNonF1Series } from "@/lib/app-settings";
import { getLatestRacedSeason, seasonsUpTo } from "@/lib/season";
import { ShieldAlert } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  const t = await getTranslations("admin");
  return { title: t("title") };
}

async function getLastSyncTimes(): Promise<Record<string, string | null>> {
  const rows = await db
    .select({ seriesSlug: cachedRaces.seriesSlug, lastSync: max(cachedRaces.fetchedAt) })
    .from(cachedRaces)
    .groupBy(cachedRaces.seriesSlug);
  return Object.fromEntries(
    rows.map((r) => [r.seriesSlug, r.lastSync ? r.lastSync.toISOString() : null])
  );
}

async function getInitialUsers() {
  const [userRows, accountRows] = await Promise.all([
    db.select().from(users).orderBy(users.createdAt),
    db.select({ userId: accounts.userId, provider: accounts.provider }).from(accounts),
  ]);
  const providerMap = new Map(accountRows.map((a) => [a.userId, a.provider]));
  return userRows.map((u) => ({
    ...u,
    createdAt: u.createdAt.toISOString(),
    provider: providerMap.get(u.id) ?? null,
  }));
}

async function getAdminStats() {
  const [userRows, subRows, notifRows] = await Promise.all([
    db.select({
      total: count(),
      pending: sql<number>`cast(count(*) filter (where status = 'pending') as int)`,
      approved: sql<number>`cast(count(*) filter (where status = 'approved') as int)`,
      blocked: sql<number>`cast(count(*) filter (where status = 'blocked') as int)`,
    }).from(users),
    db.select({
      seriesEnabled: pushSubscriptions.seriesEnabled,
    }).from(pushSubscriptions),
    db.select({
      total: count(),
      devices: sql<number>`cast(coalesce(sum(${notificationLog.sentCount}), 0) as int)`,
    }).from(notificationLog),
  ]);

  const userStats = userRows[0] ?? { total: 0, pending: 0, approved: 0, blocked: 0 };
  const notifStats = notifRows[0] ?? { total: 0, devices: 0 };

  const subscriptionsBySeries: Record<string, number> = {};
  for (const sub of subRows) {
    for (const slug of sub.seriesEnabled) {
      subscriptionsBySeries[slug] = (subscriptionsBySeries[slug] ?? 0) + 1;
    }
  }

  return {
    totalUsers: userStats.total,
    pendingUsers: Number(userStats.pending),
    approvedUsers: Number(userStats.approved),
    blockedUsers: Number(userStats.blocked),
    activeSubscriptions: subRows.length,
    subscriptionsBySeries,
    notificationsSent: Number(notifStats.total),
    devicesReached: Number(notifStats.devices),
  };
}

export default async function AdminPage() {
  const adminId = await requireAdmin();
  if (!adminId) redirect("/");

  const t = await getTranslations("admin");

  const [
    lastSyncTimes, initialUsers, stats, initialNotifications, showNonF1Series,
    initialErrorLogs, errorLogSources, errorLogBadgeCount, latestSeason,
  ] = await Promise.all([
    getLastSyncTimes(),
    getInitialUsers(),
    getAdminStats(),
    getRecentNotificationsAction({ limit: 10 }),
    getShowNonF1Series(),
    getErrorLogAction({ limit: 20 }),
    getErrorLogSourcesAction(),
    getErrorLogBadgeCountAction(),
    getLatestRacedSeason("f1"),
  ]);

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-6 space-y-4">
      <PageHeader title={t("title")} icon={<ShieldAlert className="w-5 h-5 text-muted-foreground" />} />
      <AdminPanel
        currentUserId={adminId}
        seasons={seasonsUpTo("f1", latestSeason)}
        stats={stats}
        lastSyncTimes={lastSyncTimes}
        initialUsers={initialUsers}
        initialNotifications={initialNotifications}
        initialShowNonF1Series={showNonF1Series}
        initialErrorLogs={initialErrorLogs}
        errorLogSources={errorLogSources}
        errorLogBadgeCount={errorLogBadgeCount}
      />
    </div>
  );
}
