import { eq, and, inArray } from "drizzle-orm";
import { db } from "@/db";
import { sentNotifications } from "@/db/schema";
import { deliverPush, type PushDelivery, type PushPayload } from "@/lib/push";
import { getSeriesConfig } from "@/lib/series-config";
import { recomputeRaceStatus, getRaceDetailRaw } from "@/lib/cache";
import { getShowNonF1Series } from "@/lib/app-settings";
import { raceDurationHours } from "@/lib/race-duration";
import { favoriteResult } from "@/lib/favorite-result";
import { getSessionTypeConfig } from "@/lib/session-types";
import type { Race, RaceDetail, SessionType } from "@/types/series";

const STATUS_DRIVEN_SERIES = new Set(["motogp", "moto2", "moto3", "wec"]);

// syncActiveSessionData() (race-detail.ts, runs every 2 min) already computes these
// flags with tuned thresholds (Q3 driver count, sprint classification size, etc.) and
// writes them into the same cached RaceDetail the results pages read. Re-deriving
// readiness here from raw OpenF1/Jolpica calls would just duplicate that logic with a
// second, divergent definition of "complete" — reading the flag keeps one source of truth.
const F1_RESULTS_FLAGS: Partial<Record<string, ReadonlyArray<keyof RaceDetail>>> = {
  practice1: ["practice1Complete"],
  practice2: ["practice2Complete"],
  practice3: ["practice3Complete"],
  qualifying: ["qualifyingComplete", "qualifyingReady"],
  sprintQuali: ["sprintQualiComplete", "sprintQualiReady"],
  sprint: ["sprintComplete", "sprintReady"],
};

/** Exported for testing. */
export async function isF1SessionResultsReady(
  seriesSlug: string,
  season: number,
  round: number,
  sessionType: string,
  raceResults: Race["results"]
): Promise<boolean> {
  // The stored results, so the page behind the notification already shows them.
  if (sessionType === "race") return (raceResults?.length ?? 0) >= 15;
  const flags = F1_RESULTS_FLAGS[sessionType];
  if (!flags) return false;
  const detail = await getRaceDetailRaw(seriesSlug, season, round);
  return flags.some((flag) => Boolean(detail?.[flag]));
}

async function getF1SessionResults(season: number, race: Race, type: SessionType) {
  if (type === "race") return race.results ?? [];
  const detail = await getRaceDetailRaw("f1", season, race.round);
  return detail?.[`${type}Results`] ?? [];
}

const RESULTS_WINDOW: Record<string, number> = {
  practice1:   12 * 60 * 60 * 1000,
  practice2:   12 * 60 * 60 * 1000,
  practice3:   12 * 60 * 60 * 1000,
  qualifying:  12 * 60 * 60 * 1000,
  sprintQuali: 12 * 60 * 60 * 1000,
  sprint:      12 * 60 * 60 * 1000,
  race:        32 * 60 * 60 * 1000,
};

// For non-F1 series we can't query live results, so a non-race session's
// results are only considered ready once it has plausibly finished — i.e. after
// this much elapsed since its start. Without this, "results announced" fired the
// instant the session started (together with the "started" notification).
const NON_RACE_RESULTS_DELAY_MS: Record<string, number> = {
  qualifying:  60 * 60 * 1000,
  sprintQuali: 45 * 60 * 1000,
  sprint:      75 * 60 * 1000,
};

const RESULTS_TTL_S = 12 * 60 * 60;
const START_TTL_S = 30 * 60;

const SESSION_LABELS: Record<string, string> = {
  practice1: "1. Antrenman",
  practice2: "2. Antrenman",
  practice3: "3. Antrenman",
  qualifying: "Sıralama Turları",
  sprintQuali: "Sprint Sıralama",
  sprint: "Sprint Yarışı",
  race: "Yarış",
};

const SESSION_ICONS: Record<string, string> = {
  practice1: "🔧",
  practice2: "🔧",
  practice3: "🔧",
  qualifying: "⏱️",
  sprintQuali: "⏱️",
  sprint: "💨",
  race: "🏁",
};

interface NotifTarget {
  seriesSlug: string;
  season: number;
  round: number;
  sessionType: string;
  notifType: string;
  sessionTime: number;
  leadMs: number; // how long before the session this notification can go out
}

// sent_notification.notifType holds "<type>@<session time>" for a notification that was handled and
// "<type>@<session time>!<subscription id>" for each subscriber it still has to be retried for.
const notifKey = (t: NotifTarget) => `${t.notifType}@${new Date(t.sessionTime).toISOString()}`;

const sessionRows = (t: NotifTarget) =>
  and(
    eq(sentNotifications.seriesSlug, t.seriesSlug),
    eq(sentNotifications.season, t.season),
    eq(sentNotifications.round, t.round),
    eq(sentNotifications.sessionType, t.sessionType)
  );

// Compares sentAt instead of the key: rows without a time suffix and small corrections of the start
// time still count as sent, a row from before a postponement does not.
async function getNotifState(t: NotifTarget): Promise<{ sent: boolean; retryKeys: string[] }> {
  const rows = await db.query.sentNotifications.findMany({ where: sessionRows(t) });
  const current = rows.filter(
    (r) => r.notifType.split("@")[0] === t.notifType && r.sentAt.getTime() >= t.sessionTime - t.leadMs
  );
  return {
    sent: current.length > 0,
    retryKeys: current.map((r) => r.notifType).filter((key) => key.includes("!")),
  };
}

async function insertNotifRows(t: NotifTarget, keys: string[]): Promise<number> {
  const inserted = await db
    .insert(sentNotifications)
    .values(
      keys.map((notifType) => ({
        seriesSlug: t.seriesSlug,
        season: t.season,
        round: t.round,
        sessionType: t.sessionType,
        notifType,
        sentAt: new Date(),
      }))
    )
    .onConflictDoNothing()
    .returning({ id: sentNotifications.id });
  return inserted.length;
}

// The claim (unique insert, or delete ... returning for a retry) must come before the push, so
// overlapping cron runs cannot both send. Returns null when another run holds the claim.
async function dispatch(
  t: NotifTarget,
  state: { sent: boolean; retryKeys: string[] },
  payload: PushPayload
): Promise<PushDelivery | null> {
  const key = notifKey(t);
  let onlyIds: string[] | undefined;

  if (state.sent) {
    const claimed = await db
      .delete(sentNotifications)
      .where(and(sessionRows(t), inArray(sentNotifications.notifType, state.retryKeys)))
      .returning({ notifType: sentNotifications.notifType });
    if (!claimed.length) return null;
    onlyIds = claimed.map((r) => r.notifType.slice(r.notifType.indexOf("!") + 1));
  } else if (!(await insertNotifRows(t, [key]))) {
    return null;
  }

  let retryIds = onlyIds ?? [];
  try {
    const delivery = await deliverPush(t.seriesSlug, t.sessionType, payload, onlyIds);
    retryIds = delivery.retryIds;
    return delivery;
  } catch (err) {
    if (!onlyIds) {
      await db.delete(sentNotifications).where(and(sessionRows(t), eq(sentNotifications.notifType, key)));
    }
    throw err;
  } finally {
    if (retryIds.length) await insertNotifRows(t, retryIds.map((id) => `${key}!${id}`));
  }
}

export interface NotifySessionsResult {
  sent: string[];
  errors: string[];
  failed: boolean; // nothing was sent although a new notification was due; a repeated retry does not count
}

export async function notifySessions(): Promise<NotifySessionsResult> {
  const now = Date.now();
  const sent: string[] = [];
  const errors: string[] = [];
  let newFailures = 0;

  const preWindows = {
    pre_1h:  { start: now + 55 * 60 * 1000, end: now + 65 * 60 * 1000 },
    pre_15m: { start: now + 10 * 60 * 1000, end: now + 20 * 60 * 1000 },
    start:   { start: now -  4 * 60 * 1000, end: now +  6 * 60 * 1000 },
  };

  const report = (label: string, isRetry: boolean, delivery: PushDelivery | null) => {
    if (!delivery) return; // another concurrent run already sent this
    if (delivery.sent > 0 || delivery.undelivered === 0) sent.push(label);
    if (delivery.undelivered > 0) {
      if (!isRetry) newFailures++;
      errors.push(`${label}: ${delivery.undelivered} push deliveries failed, ${delivery.retryIds.length} will be retried`);
    }
  };

  const [allRaces, showNonF1Series] = await Promise.all([
    db.query.cachedRaces.findMany(),
    getShowNonF1Series(),
  ]);

  for (const row of allRaces) {
    if (!showNonF1Series && row.seriesSlug !== "f1") continue;

    const race = recomputeRaceStatus(row.data as Race, row.seriesSlug);
    if (race.status === "cancelled") continue;

    for (const session of (race.sessions ?? [])) {
      const sessionTime = new Date(session.date).getTime();
      const label = SESSION_LABELS[session.type] ?? session.type;
      const labelEn = getSessionTypeConfig(session.type)?.labelEn ?? session.type;
      const icon  = SESSION_ICONS[session.type] ?? "🏎️";
      const tag   = `[${row.seriesSlug} R${race.round} ${session.type}]`;
      const seriesName = getSeriesConfig(row.seriesSlug)?.shortName ?? row.seriesSlug.toUpperCase();

      const minutesLeft = Math.max(1, Math.round((sessionTime - now) / 60_000));
      const pushTag = `${row.seriesSlug}-${row.season}-${race.round}-${session.type}`;

      const target = {
        seriesSlug: row.seriesSlug,
        season: row.season,
        round: race.round,
        sessionType: session.type,
        sessionTime,
      };

      // Pre-session notifications — kullanıcı tercihleri push fonksiyonunda filtrelenir
      for (const [notifType, window] of Object.entries(preWindows)) {
        if (sessionTime < window.start || sessionTime > window.end) continue;

        try {
          const notif = { ...target, notifType, leadMs: window.end - now };
          const state = await getNotifState(notif);
          if (state.sent && !state.retryKeys.length) continue;

          const title =
            notifType === "pre_1h"  ? `${icon} ${label} 1 saat sonra başlıyor` :
            notifType === "pre_15m" ? `${icon} ${label} ${minutesLeft} dakika sonra başlıyor` :
                                      `${icon} ${label} başladı!`;
          const titleEn =
            notifType === "pre_1h"  ? `${icon} ${labelEn} starts in 1 hour` :
            notifType === "pre_15m" ? `${icon} ${labelEn} starts in ${minutesLeft} minutes` :
                                      `${icon} ${labelEn} has started!`;
          const body = `${seriesName} · ${race.name} — ${race.circuitName}`;

          report(`${tag} ${notifType}`, state.sent, await dispatch(notif, state, {
            title,
            body,
            personal: ({ language }) => (language === "en" ? { title: titleEn, body } : null),
            url: `/${row.seriesSlug}`,
            tag: pushTag,
            ttl: notifType === "start" ? START_TTL_S : minutesLeft * 60,
          }));
        } catch (err) {
          newFailures++;
          errors.push(`${tag} ${notifType}: ${err}`);
        }
      }

      // Results notifications
      const maxMs = RESULTS_WINDOW[session.type];
      if (maxMs === undefined) continue;

      const elapsed = now - sessionTime;
      if (elapsed < 0 || elapsed > maxMs) continue;

      try {
        const notif = { ...target, notifType: "results", leadMs: 0 };
        const state = await getNotifState(notif);
        if (state.sent && !state.retryKeys.length) continue;

        let resultsReady = state.sent;

        if (resultsReady) {
          // already announced, only failed deliveries are left
        } else if (row.seriesSlug === "f1") {
          resultsReady = await isF1SessionResultsReady(
            row.seriesSlug, row.season, race.round, session.type, race.results
          );
        } else {
          if (session.type === "race") {
            if (STATUS_DRIVEN_SERIES.has(row.seriesSlug)) {
              resultsReady = race.status === "completed";
            } else {
              const hours = raceDurationHours(race.name);
              const liveWindowMs = hours !== null
                ? (hours + 2) * 60 * 60 * 1000
                : /endurance/i.test(race.name) || /le mans/i.test(race.name) ? 5 * 60 * 60 * 1000 : 3 * 60 * 60 * 1000;
              resultsReady = elapsed > liveWindowMs;
            }
          } else {
            // Non-race sessions (sprint, qualifying, sprintQuali): ready only once
            // the session has plausibly finished — never at its start.
            const delay = NON_RACE_RESULTS_DELAY_MS[session.type] ?? 60 * 60 * 1000;
            resultsReady = elapsed > delay;
          }
        }

        if (!resultsReady) continue;

        const f1Results = row.seriesSlug === "f1" ? await getF1SessionResults(row.season, race, session.type) : [];
        const resultsBody = `${seriesName} · ${race.name} — ${race.circuitName}`;

        report(`${tag} results`, state.sent, await dispatch(notif, state, {
          title: `${icon} ${label} Sonuçları Açıklandı`,
          body: resultsBody,
          personal: ({ favoriteDriver, hideResults, language }) => {
            const lang = language === "en" ? "en" : "tr";
            const own = favoriteDriver && !hideResults ? favoriteResult(f1Results, favoriteDriver, session.type, lang) : null;
            if (!own) return lang === "en" ? { title: `${icon} ${labelEn} results are in`, body: resultsBody } : null;
            const points = own.points > 0 ? ` · +${own.points} ${lang === "en" ? "points" : "puan"}` : "";
            return { title: `${icon} ${lang === "en" ? labelEn : label}: ${own.summary}`, body: resultsBody + points };
          },
          url: `/${row.seriesSlug}/races/${race.round}?year=${row.season}`,
          tag: pushTag,
          ttl: RESULTS_TTL_S,
        }));
      } catch (err) {
        newFailures++;
        errors.push(`${tag} results: ${err}`);
      }
    }
  }

  return { sent, errors, failed: newFailures > 0 && sent.length === 0 };
}
