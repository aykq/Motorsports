"use client";

import { useTransition, useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { useTranslations, useLocale } from "next-intl";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import {
  RefreshCw, Trash2, Bell, Settings, CheckCircle, XCircle,
  Loader2, Users, Hand, Cpu, ChevronDown, Clock, Link as LinkIcon,
  AlertTriangle, AlertCircle,
} from "lucide-react";
import {
  syncSeriesAction, refetchRaceDetailAction, sendTestNotifAction,
  clearDriverCacheAction, getRecentNotificationsAction, type RecentNotification,
  syncF1ScheduleAction, syncF1DriverStandingsAction, syncF1TeamStandingsAction,
  syncF1DriversAction, syncF1CircuitsAction, setNonF1VisibilityAction,
  getErrorLogAction, getErrorLogBadgeCountAction, type ErrorLogEntry,
} from "./actions";
import { UsersTable } from "./UsersTable";
import { NewsSyncButton } from "@/components/news/NewsSyncButton";
import { Switch } from "@/components/ui/switch";

const NOTIF_PAGE = 10;
const LOG_PAGE = 20;
const LOG_POLL_INTERVAL_MS = 30_000;
const FRESH_LOG_ANIMATION_MS = 3_000;

const ALL_SERIES = ["f1", "wec", "motogp", "moto2", "moto3", "gt3", "gt4", "carrera-cup"] as const;

const SERIES_COLOR: Record<string, string> = {
  f1: "#e11d48", wec: "#0ea5e9", motogp: "#f97316", moto2: "#fb923c",
  moto3: "#fbbf24", gt3: "#22c55e", gt4: "#eab308", "carrera-cup": "#a855f7",
};

function syncDotColor(lastSync: string | null, hidden: boolean): string {
  if (hidden) return "#71717a";
  if (!lastSync) return "#ef4444";
  const diff = Date.now() - new Date(lastSync).getTime();
  if (diff < 7 * 60 * 60 * 1000) return "#22c55e";
  if (diff < 24 * 60 * 60 * 1000) return "#f59e0b";
  return "#ef4444";
}

function formatDateTime(iso: string | null, locale: string): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat(locale, {
    day: "2-digit", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
    timeZone: "Europe/Istanbul",
  }).format(new Date(iso));
}

function formatRelative(iso: string | null, locale: string): string {
  if (!iso) return "—";
  const diff = Date.now() - new Date(iso).getTime();
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto", style: "short" });
  const m = Math.round(diff / 60000);
  if (m < 1) return rtf.format(0, "minute");
  if (m < 60) return rtf.format(-m, "minute");
  const h = Math.round(m / 60);
  if (h < 24) return rtf.format(-h, "hour");
  return rtf.format(-Math.round(h / 24), "day");
}

interface Toast { id: number; ok: boolean; message: string; }
let toastId = 0;

interface AdminUser {
  id: string; name: string | null; email: string | null;
  image: string | null; status: string; role: string; createdAt: string; provider: string | null;
}

interface Stats {
  totalUsers: number; pendingUsers: number;
  approvedUsers: number; blockedUsers: number;
  activeSubscriptions: number;
  subscriptionsBySeries: Record<string, number>;
  notificationsSent: number; devicesReached: number;
}

interface Props {
  currentUserId: string;
  seasons: number[];
  stats: Stats;
  lastSyncTimes: Record<string, string | null>;
  initialUsers: AdminUser[];
  initialNotifications: RecentNotification[];
  initialShowNonF1Series: boolean;
  initialErrorLogs: ErrorLogEntry[];
  errorLogSources: string[];
  errorLogBadgeCount: number;
}

function StatCard({ accent, label, value }: { accent: string; label: string; value: number }) {
  return (
    <div className="relative rounded-xl bg-card border border-border overflow-hidden p-4 flex flex-col gap-1.5">
      <span className="absolute inset-x-0 top-0 h-0.5" style={{ backgroundColor: accent }} />
      <span className="text-3xl font-mono font-bold tabular-nums leading-none">{value}</span>
      <span className="font-display text-[10px] text-muted-foreground tracking-wide leading-none">{label}</span>
    </div>
  );
}

export function AdminPanel({
  currentUserId, seasons, stats, lastSyncTimes, initialUsers, initialNotifications, initialShowNonF1Series,
  initialErrorLogs, errorLogSources, errorLogBadgeCount: initialErrorLogBadgeCount,
}: Props) {
  const router = useRouter();
  const t = useTranslations("admin");
  const locale = useLocale();
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [showNonF1Series, setShowNonF1SeriesState] = useState(initialShowNonF1Series);
  const [nonF1Pending, startNonF1Transition] = useTransition();
  const [syncPending, startSyncTransition] = useTransition();
  const [syncingSlug, setSyncingSlug] = useState<string | null>(null);
  const [syncAllPending, setSyncAllPending] = useState(false);
  const [categoryPending, setCategoryPending] = useState<string | null>(null);
  const [syncTimes, setSyncTimes] = useState(lastSyncTimes);
  const [refetchSeason, setRefetchSeason] = useState(seasons[0]);
  const [refetchRound, setRefetchRound] = useState("");
  const [refetchPending, startRefetchTransition] = useTransition();
  const [clearDriverSlug, setClearDriverSlug] = useState("");
  const [clearDriverPending, startClearDriverTransition] = useTransition();
  const [notifSlug, setNotifSlug] = useState("f1");
  const [notifTitle, setNotifTitle] = useState("");
  const [notifBody, setNotifBody] = useState("");
  const [notifOnlyMe, setNotifOnlyMe] = useState(true);
  const [notifPending, startNotifTransition] = useTransition();
  // Son gönderilen bildirimler
  const [recent, setRecent] = useState<RecentNotification[]>(initialNotifications);
  const [recentFilter, setRecentFilter] = useState<string>("");
  const [recentOffset, setRecentOffset] = useState(initialNotifications.length);
  const [recentHasMore, setRecentHasMore] = useState(initialNotifications.length >= NOTIF_PAGE);
  const [recentPending, startRecentTransition] = useTransition();
  // Hata logları
  const [logs, setLogs] = useState<ErrorLogEntry[]>(initialErrorLogs);
  const [logSourceFilter, setLogSourceFilter] = useState<string>("");
  const [logSeverityFilter, setLogSeverityFilter] = useState<"" | "error" | "warning">("");
  const [logOffset, setLogOffset] = useState(initialErrorLogs.length);
  const [logHasMore, setLogHasMore] = useState(initialErrorLogs.length >= LOG_PAGE);
  const [logPending, startLogTransition] = useTransition();
  const [activeTab, setActiveTab] = useState("users");
  const [errorLogBadgeCount, setErrorLogBadgeCount] = useState(initialErrorLogBadgeCount);
  const [freshLogIds, setFreshLogIds] = useState<Set<string>>(new Set());

  function addToast(ok: boolean, message: string) {
    const id = ++toastId;
    setToasts((p) => [...p, { id, ok, message }]);
    setTimeout(() => setToasts((p) => p.filter((t) => t.id !== id)), 4000);
  }

  async function handleSyncAll() {
    setSyncAllPending(true);
    for (const slug of ALL_SERIES) {
      setSyncingSlug(slug);
      const result = await syncSeriesAction(slug);
      if (result.ok) setSyncTimes((p) => ({ ...p, [slug]: new Date().toISOString() }));
      addToast(result.ok, `${slug.toUpperCase()}: ${result.message}`);
    }
    setSyncingSlug(null);
    setSyncAllPending(false);
  }

  const F1_SYNC_CATEGORIES = [
    { key: "schedule", label: t("syncCategorySchedule"), action: syncF1ScheduleAction },
    { key: "driverStandings", label: t("syncCategoryDriverStandings"), action: syncF1DriverStandingsAction },
    { key: "teamStandings", label: t("syncCategoryTeamStandings"), action: syncF1TeamStandingsAction },
    { key: "drivers", label: t("syncCategoryDrivers"), action: syncF1DriversAction },
    { key: "circuits", label: t("syncCategoryCircuits"), action: syncF1CircuitsAction },
  ] as const;

  async function handleCategorySync(key: string, action: () => Promise<{ ok: boolean; message: string }>) {
    setCategoryPending(key);
    const result = await action();
    setCategoryPending(null);
    addToast(result.ok, `F1: ${result.message}`);
  }

  function handleSync(slug: string) {
    setSyncingSlug(slug);
    startSyncTransition(async () => {
      const result = await syncSeriesAction(slug);
      setSyncingSlug(null);
      if (result.ok) setSyncTimes((p) => ({ ...p, [slug]: new Date().toISOString() }));
      addToast(result.ok, `${slug.toUpperCase()}: ${result.message}`);
    });
  }

  function handleRefetchRace() {
    const round = parseInt(refetchRound);
    if (!round) return;
    startRefetchTransition(async () => {
      const result = await refetchRaceDetailAction(refetchSeason, round);
      addToast(result.ok, result.message);
      if (result.ok) setRefetchRound("");
    });
  }

  function handleClearDrivers() {
    if (!clearDriverSlug || !window.confirm(t("confirmClearDrivers", { slug: clearDriverSlug.toUpperCase() }))) return;
    startClearDriverTransition(async () => {
      const result = await clearDriverCacheAction(clearDriverSlug);
      addToast(result.ok, result.message);
      if (result.ok) setClearDriverSlug("");
    });
  }

  function handleToggleNonF1Series(next: boolean) {
    setShowNonF1SeriesState(next);
    startNonF1Transition(async () => {
      const result = await setNonF1VisibilityAction(next);
      if (!result.ok) setShowNonF1SeriesState(!next); // revert on failure
      addToast(result.ok, result.message);
    });
  }

  function handleNotif() {
    if (!notifOnlyMe && !window.confirm(t("confirmSendAll", { count: stats.subscriptionsBySeries[notifSlug] ?? 0 }))) return;
    startNotifTransition(async () => {
      const result = await sendTestNotifAction(notifSlug, notifTitle, notifBody, notifOnlyMe);
      addToast(result.ok, result.message);
      if (result.ok) {
        setNotifTitle("");
        setNotifBody("");
        // Listeyi ve sayaçları tazele
        const rows = await getRecentNotificationsAction({
          series: recentFilter || undefined,
          limit: NOTIF_PAGE,
          offset: 0,
        });
        setRecent(rows);
        setRecentOffset(rows.length);
        setRecentHasMore(rows.length >= NOTIF_PAGE);
        router.refresh();
      }
    });
  }

  function handleRecentFilter(series: string) {
    setRecentFilter(series);
    startRecentTransition(async () => {
      const rows = await getRecentNotificationsAction({
        series: series || undefined,
        limit: NOTIF_PAGE,
        offset: 0,
      });
      setRecent(rows);
      setRecentOffset(rows.length);
      setRecentHasMore(rows.length >= NOTIF_PAGE);
    });
  }

  function handleRecentLoadMore() {
    startRecentTransition(async () => {
      const rows = await getRecentNotificationsAction({
        series: recentFilter || undefined,
        limit: NOTIF_PAGE,
        offset: recentOffset,
      });
      setRecent((p) => [...p, ...rows]);
      setRecentOffset((o) => o + rows.length);
      setRecentHasMore(rows.length >= NOTIF_PAGE);
    });
  }

  function fetchLogs(source: string, severity: "" | "error" | "warning", offset: number) {
    return getErrorLogAction({
      source: source || undefined,
      severity: severity || undefined,
      limit: LOG_PAGE,
      offset,
    });
  }

  function handleLogSourceFilter(source: string) {
    setLogSourceFilter(source);
    startLogTransition(async () => {
      const rows = await fetchLogs(source, logSeverityFilter, 0);
      setLogs(rows);
      setLogOffset(rows.length);
      setLogHasMore(rows.length >= LOG_PAGE);
    });
  }

  function handleLogSeverityFilter(severity: "" | "error" | "warning") {
    setLogSeverityFilter(severity);
    startLogTransition(async () => {
      const rows = await fetchLogs(logSourceFilter, severity, 0);
      setLogs(rows);
      setLogOffset(rows.length);
      setLogHasMore(rows.length >= LOG_PAGE);
    });
  }

  function handleLogLoadMore() {
    startLogTransition(async () => {
      const rows = await fetchLogs(logSourceFilter, logSeverityFilter, logOffset);
      setLogs((p) => [...p, ...rows]);
      setLogOffset((o) => o + rows.length);
      setLogHasMore(rows.length >= LOG_PAGE);
    });
  }

  useEffect(() => {
    const interval = setInterval(async () => {
      if (document.visibilityState !== "visible") return;

      const count = await getErrorLogBadgeCountAction();
      setErrorLogBadgeCount(count);

      if (activeTab === "logs") {
        const rows = await fetchLogs(logSourceFilter, logSeverityFilter, 0);
        const existingIds = new Set(logs.map((l) => l.id));
        const fresh = rows.filter((r) => !existingIds.has(r.id));
        if (fresh.length > 0) {
          setLogs((prev) => [...fresh, ...prev]);
          setLogOffset((o) => o + fresh.length);
          const freshIds = new Set(fresh.map((r) => r.id));
          setFreshLogIds(freshIds);
          setTimeout(() => setFreshLogIds(new Set()), FRESH_LOG_ANIMATION_MS);
        }
      }
    }, LOG_POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [activeTab, logSourceFilter, logSeverityFilter, logs, errorLogBadgeCount]);

  const maxSubs = Math.max(...Object.values(stats.subscriptionsBySeries), 1);

  return (
    <div className="space-y-4">
      {/* Toasts */}
      <div className="fixed bottom-20 md:bottom-4 left-4 right-4 z-50 flex flex-col gap-2 pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={cn(
              "flex items-start gap-2 rounded-lg px-4 py-3 text-sm shadow-lg text-white pointer-events-auto",
              t.ok ? "bg-green-600" : "bg-destructive"
            )}
          >
            {t.ok
              ? <CheckCircle className="w-4 h-4 mt-0.5 shrink-0" />
              : <XCircle className="w-4 h-4 mt-0.5 shrink-0" />}
            <span>{t.message}</span>
          </div>
        ))}
      </div>

      {/* Overview */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <StatCard accent="#22c55e" label={t("statUsers")}         value={stats.totalUsers} />
        <StatCard accent="#3b82f6" label={t("statSubscriptions")} value={stats.activeSubscriptions} />
        <StatCard accent="#a855f7" label={t("notifSent")}         value={stats.notificationsSent} />
        <StatCard accent="#f59e0b" label={t("devicesReached")}    value={stats.devicesReached} />
      </div>

      {/* Tabs */}
      <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as string)}>
        <TabsList className="w-full grid grid-cols-5">
          <TabsTrigger value="users" className="flex items-center gap-1.5 text-[11px]">
            <Users className="hidden sm:block w-3 h-3 shrink-0" />
            <span>{t("tabUsers")}</span>
            {stats.pendingUsers > 0 && (
              <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[9px] font-bold text-white leading-none">
                {stats.pendingUsers}
              </span>
            )}
          </TabsTrigger>
          <TabsTrigger value="sync" className="flex items-center gap-1.5 text-[11px]">
            <RefreshCw className="hidden sm:block w-3 h-3 shrink-0" />
            {t("tabSync")}
          </TabsTrigger>
          <TabsTrigger value="notifications" className="flex items-center gap-1.5 text-[11px]">
            <Bell className="hidden sm:block w-3 h-3 shrink-0" />
            {t("tabNotifications")}
          </TabsTrigger>
          <TabsTrigger value="settings" className="flex items-center gap-1.5 text-[11px]">
            <Settings className="hidden sm:block w-3 h-3 shrink-0" />
            {t("tabSettings")}
          </TabsTrigger>
          <TabsTrigger value="logs" className="flex items-center gap-1.5 text-[11px]">
            <AlertTriangle className="hidden sm:block w-3 h-3 shrink-0" />
            <span>{t("tabLogs")}</span>
            {errorLogBadgeCount > 0 && (
              <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[9px] font-bold text-white leading-none">
                {errorLogBadgeCount}
              </span>
            )}
          </TabsTrigger>
        </TabsList>

        {/* ── Users ── */}
        <TabsContent value="users" className="mt-3">
          <UsersTable initialUsers={initialUsers} currentUserId={currentUserId} onError={(message) => addToast(false, message)} />
        </TabsContent>

        {/* ── Sync ── */}
        <TabsContent value="sync" className="mt-3 space-y-4">
          <section className="rounded-xl bg-card border border-border p-4 space-y-3">
            <p className="font-display text-xs font-semibold text-muted-foreground tracking-wide">{t("allSeries")}</p>
            <button
              onClick={handleSyncAll}
              disabled={syncPending || syncAllPending}
              className={cn(
                "w-full flex items-center justify-center gap-2 rounded-lg border border-border bg-background px-4 py-2.5 text-sm font-semibold transition-colors",
                "hover:bg-muted disabled:opacity-50 disabled:cursor-not-allowed"
              )}
            >
              {syncAllPending
                ? <><Loader2 className="w-4 h-4 animate-spin" /> {t("syncing", { slug: syncingSlug?.toUpperCase() ?? "" })}</>
                : <><RefreshCw className="w-4 h-4" /> {t("syncAll")}</>}
            </button>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {ALL_SERIES.map((slug) => {
                const isLoading = (syncPending || syncAllPending) && syncingSlug === slug;
                const dotColor = syncDotColor(syncTimes[slug] ?? null, slug !== "f1" && !showNonF1Series);
                return (
                  <button
                    key={slug}
                    onClick={() => handleSync(slug)}
                    disabled={syncPending || syncAllPending}
                    className={cn(
                      "flex flex-col gap-1.5 rounded-lg border border-border bg-background px-3 py-2.5 text-left transition-colors",
                      "hover:bg-muted disabled:opacity-50 disabled:cursor-not-allowed"
                    )}
                  >
                    <div className="flex items-center justify-between w-full">
                      <span
                        className="text-[11px] font-bold uppercase tracking-wider"
                        style={{ color: SERIES_COLOR[slug] ?? "currentColor" }}
                      >
                        {slug}
                      </span>
                      {isLoading
                        ? <Loader2 className="w-2.5 h-2.5 animate-spin text-muted-foreground" />
                        : <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: dotColor }} />}
                    </div>
                    <span className="text-[10px] text-muted-foreground tabular-nums">
                      {formatRelative(syncTimes[slug] ?? null, locale)}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="rounded-xl bg-card border border-border p-4 space-y-3">
            <p className="font-display text-xs font-semibold text-muted-foreground tracking-wide">{t("f1DetailedSync")}</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              {F1_SYNC_CATEGORIES.map(({ key, label, action }) => {
                const isLoading = categoryPending === key;
                return (
                  <button
                    key={key}
                    onClick={() => handleCategorySync(key, action)}
                    disabled={categoryPending !== null}
                    className={cn(
                      "flex items-center justify-center gap-1.5 rounded-lg border border-border bg-background px-2 py-2 text-[11px] font-medium text-center transition-colors",
                      "hover:bg-muted disabled:opacity-50 disabled:cursor-not-allowed"
                    )}
                  >
                    {isLoading
                      ? <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                      : <RefreshCw className="w-3 h-3 shrink-0" />}
                    {label}
                  </button>
                );
              })}
            </div>
          </section>

          <section className="rounded-xl bg-card border border-border p-4 space-y-3">
            <p className="font-display text-xs font-semibold text-muted-foreground tracking-wide">{t("raceDetailCache")}</p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <select
                aria-label={t("seasonLabel")}
                value={refetchSeason}
                onChange={(e) => setRefetchSeason(Number(e.target.value))}
                className="w-full sm:flex-1 rounded-md border border-border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              >
                {seasons.map((s) => <option key={s} value={s}>F1 {s}</option>)}
              </select>
              <div className="flex gap-2">
                <input
                  type="number"
                  placeholder={t("round")}
                  aria-label={t("round")}
                  value={refetchRound}
                  onChange={(e) => setRefetchRound(e.target.value)}
                  className="flex-1 sm:w-24 sm:flex-none rounded-md border border-border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                />
                <button
                  onClick={handleRefetchRace}
                  disabled={refetchPending || !refetchRound}
                  className={cn(
                    "flex items-center justify-center gap-1.5 rounded-md border border-border bg-background px-3 py-2 text-sm font-medium",
                    "hover:bg-muted disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                  )}
                >
                  {refetchPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
                  {t("refetch")}
                </button>
              </div>
            </div>
            <p className="text-[11px] text-muted-foreground">{t("raceDetailHint")}</p>
          </section>

          <section className="rounded-xl bg-card border border-border p-4 space-y-3">
            <p className="font-display text-xs font-semibold text-muted-foreground tracking-wide">{t("driverCache")}</p>
            <div className="flex gap-2">
              <select
                aria-label={t("selectSeries")}
                value={clearDriverSlug}
                onChange={(e) => setClearDriverSlug(e.target.value)}
                className="flex-1 rounded-md border border-border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              >
                <option value="">{t("selectSeries")}</option>
                {ALL_SERIES.map((s) => <option key={s} value={s}>{s.toUpperCase()}</option>)}
              </select>
              <button
                aria-label={t("driverCache")}
                onClick={handleClearDrivers}
                disabled={clearDriverPending || !clearDriverSlug}
                className={cn(
                  "flex items-center justify-center rounded-md bg-destructive px-3 py-2 text-destructive-foreground",
                  "hover:bg-destructive/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                )}
              >
                {clearDriverPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
              </button>
            </div>
            <p className="text-[11px] text-muted-foreground">{t("driverCacheHint")}</p>
          </section>

          {/* News sync */}
          <section className="rounded-xl bg-card border border-border p-4 space-y-3">
            <p className="font-display text-xs font-semibold text-muted-foreground tracking-wide">{t("news")}</p>
            <NewsSyncButton size="md" onResult={(result) => addToast(result.ok, result.message)} />
          </section>
        </TabsContent>

        {/* ── Notifications ── */}
        <TabsContent value="notifications" className="mt-3 space-y-4">
          <section className="rounded-xl bg-card border border-border p-4 space-y-3">
            <p className="font-display text-xs font-semibold text-muted-foreground tracking-wide">{t("subDistribution")}</p>
            {Object.keys(stats.subscriptionsBySeries).length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("noSubs")}</p>
            ) : (
              <div className="space-y-2">
                {Object.entries(stats.subscriptionsBySeries)
                  .sort((a, b) => b[1] - a[1])
                  .map(([slug, cnt]) => (
                    <div key={slug} className="flex items-center gap-3">
                      <span
                        className="text-[11px] font-bold uppercase tracking-wider w-20 shrink-0"
                        style={{ color: SERIES_COLOR[slug] ?? "currentColor" }}
                      >
                        {slug}
                      </span>
                      <div className="flex-1 h-1.5 rounded-full bg-border overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all"
                          style={{
                            width: `${(cnt / maxSubs) * 100}%`,
                            backgroundColor: SERIES_COLOR[slug] ?? "#71717a",
                          }}
                        />
                      </div>
                      <span className="text-xs tabular-nums font-mono text-muted-foreground w-4 text-right shrink-0">{cnt}</span>
                    </div>
                  ))}
              </div>
            )}
          </section>

          <section className="rounded-xl bg-card border border-border p-4 space-y-3">
            <p className="font-display text-xs font-semibold text-muted-foreground tracking-wide">{t("sendNotif")}</p>
            <select
              aria-label={t("selectSeries")}
              value={notifSlug}
              onChange={(e) => setNotifSlug(e.target.value)}
              className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
            >
              {ALL_SERIES.map((s) => <option key={s} value={s}>{s.toUpperCase()}</option>)}
            </select>
            <input
              type="text"
              placeholder={t("notifTitlePlaceholder")}
              value={notifTitle}
              onChange={(e) => setNotifTitle(e.target.value)}
              className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
            />
            <input
              type="text"
              placeholder={t("notifBodyPlaceholder")}
              value={notifBody}
              onChange={(e) => setNotifBody(e.target.value)}
              className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
            />
            <label className="flex items-center justify-between gap-3 text-sm">
              <span>{t("notifOnlyMe")}</span>
              <Switch checked={notifOnlyMe} onCheckedChange={setNotifOnlyMe} className="cursor-pointer shrink-0" />
            </label>
            <button
              onClick={handleNotif}
              disabled={notifPending || !notifTitle || !notifBody}
              className={cn(
                "w-full flex items-center justify-center gap-2 rounded-md bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground",
                "hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              )}
            >
              {notifPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Bell className="w-4 h-4" />}
              {t("send")}
            </button>
          </section>

          {/* Son gönderilen bildirimler */}
          <section className="rounded-xl bg-card border border-border p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="font-display text-xs font-semibold text-muted-foreground tracking-wide">{t("recentNotifs")}</p>
              <select
                aria-label={t("allSeries")}
                value={recentFilter}
                onChange={(e) => handleRecentFilter(e.target.value)}
                disabled={recentPending}
                className="rounded-md border border-border bg-background px-2 py-1 text-[11px] uppercase tracking-wider focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50"
              >
                <option value="">{t("allSeries")}</option>
                {ALL_SERIES.map((s) => <option key={s} value={s}>{s.toUpperCase()}</option>)}
              </select>
            </div>

            {recent.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                {recentPending ? t("loading") : t("recentEmpty")}
              </p>
            ) : (
              <ul className={cn("space-y-2 transition-opacity", recentPending && "opacity-50")}>
                {recent.map((n) => {
                  const accent = SERIES_COLOR[n.seriesSlug] ?? "#71717a";
                  const isManual = n.source === "manual";
                  return (
                    <li
                      key={n.id}
                      className="rounded-lg bg-background border border-border pl-3 pr-3 py-2.5"
                      style={{ borderLeftColor: accent, borderLeftWidth: "3px" }}
                    >
                      <div className="flex items-center gap-2 mb-1">
                        <span
                          className="text-[10px] font-bold uppercase tracking-wider shrink-0"
                          style={{ color: accent }}
                        >
                          {n.seriesSlug}
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-full bg-muted px-1.5 py-0.5 text-[9px] uppercase tracking-wider text-muted-foreground shrink-0">
                          {isManual ? <Hand className="w-2.5 h-2.5" /> : <Cpu className="w-2.5 h-2.5" />}
                          {isManual ? t("sourceManual") : t("sourceAuto")}
                        </span>
                        <span
                          className="ml-auto text-[10px] font-mono tabular-nums text-muted-foreground shrink-0"
                          title={formatDateTime(n.sentAt, locale)}
                        >
                          {formatRelative(n.sentAt, locale)}
                        </span>
                      </div>
                      <p className="text-sm font-medium leading-snug">{n.title}</p>
                      <p className="text-xs text-muted-foreground leading-snug line-clamp-2">{n.body}</p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono tabular-nums">
                        <span className="inline-flex items-center gap-1 text-emerald-500">
                          <CheckCircle className="w-3 h-3" />{n.sentCount}
                        </span>
                        {n.failedCount > 0 && (
                          <span className="inline-flex items-center gap-1 text-destructive">
                            <XCircle className="w-3 h-3" />{n.failedCount}
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1 text-muted-foreground">
                          <Clock className="w-3 h-3" />{formatDateTime(n.sentAt, locale)}
                        </span>
                        {n.url && (
                          <span className="inline-flex items-center gap-1 text-muted-foreground">
                            <LinkIcon className="w-3 h-3" />{n.url}
                          </span>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            {recentHasMore && (
              <button
                onClick={handleRecentLoadMore}
                disabled={recentPending}
                className={cn(
                  "w-full flex items-center justify-center gap-1.5 rounded-lg border border-border bg-background px-4 py-2 text-xs font-medium",
                  "hover:bg-muted disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                )}
              >
                {recentPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ChevronDown className="w-3.5 h-3.5" />}
                {t("loadMore")}
              </button>
            )}
          </section>
        </TabsContent>

        {/* ── Settings ── */}
        <TabsContent value="settings" className="mt-3 space-y-4">
          <section className="rounded-xl bg-card border border-border p-4 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium">{t("nonF1VisibilityTitle")}</p>
                <p className="text-xs text-muted-foreground mt-0.5">{t("nonF1VisibilityDescription")}</p>
              </div>
              <Switch
                checked={showNonF1Series}
                onCheckedChange={handleToggleNonF1Series}
                disabled={nonF1Pending}
                className="cursor-pointer shrink-0"
              />
            </div>
          </section>
        </TabsContent>

        {/* ── Logs ── */}
        <TabsContent value="logs" className="mt-3 space-y-4">
          <section className="rounded-xl bg-card border border-border p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="font-display text-xs font-semibold text-muted-foreground tracking-wide">{t("tabLogs")}</p>
              <div className="flex gap-2">
                <select
                  aria-label={t("errorLogAllSeverities")}
                  value={logSeverityFilter}
                  onChange={(e) => handleLogSeverityFilter(e.target.value as "" | "error" | "warning")}
                  disabled={logPending}
                  className="rounded-md border border-border bg-background px-2 py-1 text-[11px] uppercase tracking-wider focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50"
                >
                  <option value="">{t("errorLogAllSeverities")}</option>
                  <option value="error">{t("severityError")}</option>
                  <option value="warning">{t("severityWarning")}</option>
                </select>
                <select
                  aria-label={t("errorLogAllSources")}
                  value={logSourceFilter}
                  onChange={(e) => handleLogSourceFilter(e.target.value)}
                  disabled={logPending}
                  className="rounded-md border border-border bg-background px-2 py-1 text-[11px] tracking-wider focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50"
                >
                  <option value="">{t("errorLogAllSources")}</option>
                  {errorLogSources.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
            </div>

            {logs.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                {logPending ? t("loading") : t("errorLogEmpty")}
              </p>
            ) : (
              <ul className={cn("space-y-2 transition-opacity", logPending && "opacity-50")}>
                {logs.map((l) => {
                  const isError = l.severity === "error";
                  const accent = isError ? "#ef4444" : "#f59e0b";
                  return (
                    <li
                      key={l.id}
                      className={cn(
                        "rounded-lg bg-background border border-border pl-3 pr-3 py-2.5",
                        freshLogIds.has(l.id) && "animate-in fade-in-0 slide-in-from-top-3 [animation-fill-mode:backwards] duration-300",
                      )}
                      style={{ borderLeftColor: accent, borderLeftWidth: "3px" }}
                    >
                      <div className="flex items-center gap-2 mb-1">
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider shrink-0" style={{ color: accent }}>
                          {isError ? <AlertTriangle className="w-3 h-3" /> : <AlertCircle className="w-3 h-3" />}
                          {isError ? t("severityError") : t("severityWarning")}
                        </span>
                        <span className="inline-flex items-center rounded-full bg-muted px-1.5 py-0.5 text-[9px] font-mono text-muted-foreground shrink-0">
                          {l.source}
                        </span>
                        <span
                          className="ml-auto text-[10px] font-mono tabular-nums text-muted-foreground shrink-0"
                          title={formatDateTime(l.createdAt, locale)}
                        >
                          {formatRelative(l.createdAt, locale)}
                        </span>
                      </div>
                      <p className="text-sm leading-snug break-words">{l.message}</p>
                      {l.context && (
                        <details className="mt-1.5">
                          <summary className="text-[11px] text-muted-foreground cursor-pointer">{t("errorLogDetails")}</summary>
                          <pre className="mt-1 text-[10px] font-mono bg-muted rounded p-2 overflow-x-auto">
                            {JSON.stringify(l.context, null, 2)}
                          </pre>
                        </details>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            {logHasMore && (
              <button
                onClick={handleLogLoadMore}
                disabled={logPending}
                className={cn(
                  "w-full flex items-center justify-center gap-1.5 rounded-lg border border-border bg-background px-4 py-2 text-xs font-medium",
                  "hover:bg-muted disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                )}
              >
                {logPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ChevronDown className="w-3.5 h-3.5" />}
                {t("loadMore")}
              </button>
            )}
          </section>
        </TabsContent>
      </Tabs>
    </div>
  );
}
