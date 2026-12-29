import webpush from "web-push";
import { db } from "@/db";
import { pushSubscriptions, notificationLog, users } from "@/db/schema";
import { and, inArray, eq } from "drizzle-orm";
import { DEFAULT_SESSION_TYPES } from "@/lib/session-types";
import { logError } from "@/lib/error-log";

// Lazy on purpose: next build imports this module in CI where VAPID env is absent and setVapidDetails throws.
let vapidConfigured = false;
function ensureVapid() {
  if (vapidConfigured) return;
  webpush.setVapidDetails(
    process.env.VAPID_EMAIL!,
    process.env.VAPID_PUBLIC_KEY!,
    process.env.VAPID_PRIVATE_KEY!
  );
  vapidConfigured = true;
}

export interface PushViewer {
  language: string | null;
  favoriteDriver: string | null;
  hideResults: boolean;
}

export interface PushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  ttl?: number; // seconds the push service may hold it for an offline device
  personal?: (viewer: PushViewer) => { title: string; body: string } | null;
}

const DEFAULT_TTL_S = 6 * 60 * 60;

export interface PushDelivery {
  sent: number;
  failed: number;
  undelivered: number; // failed without the expired subscriptions
  retryIds: string[]; // subscriptions whose failure may be temporary
}

// A failure here must not cost anyone the notification, only its personal wording.
async function loadViewers(userIds: string[]): Promise<Map<string, PushViewer>> {
  try {
    const rows = await db.query.users.findMany({
      where: inArray(users.id, [...new Set(userIds)]),
      columns: { id: true, language: true, favoriteDriver: true, hideResults: true },
    });
    return new Map(rows.map((r) => [r.id, r]));
  } catch (err) {
    logError({ source: "push/viewers", severity: "warning", message: err instanceof Error ? err.message : String(err) });
    return new Map();
  }
}

// Throws only before the first send, so a caller may safely repeat the whole delivery after an error.
export async function deliverPush(
  seriesSlug: string,
  sessionType: string | null,
  payload: PushPayload,
  onlyIds?: string[]
): Promise<PushDelivery> {
  ensureVapid();
  const { ttl = DEFAULT_TTL_S, personal, ...message } = payload;
  const subs = await db.query.pushSubscriptions.findMany();

  const targets = subs.filter((s) => {
    if (onlyIds && !onlyIds.includes(s.id)) return false;
    if (!s.seriesEnabled.includes(seriesSlug)) return false;
    if (sessionType === null) return true; // bypass filter for manual sends
    const prefs = (s.sessionPreferences as Record<string, string[]> | null) ?? {};
    const allowed = prefs[seriesSlug] ?? DEFAULT_SESSION_TYPES;
    return allowed.includes(sessionType);
  });

  const viewers = personal && targets.length ? await loadViewers(targets.map((s) => s.userId)) : new Map<string, PushViewer>();
  const messageFor = (userId: string) => {
    const viewer = viewers.get(userId);
    return JSON.stringify({ ...message, ...(viewer && personal?.(viewer)) });
  };

  let sent = 0;
  let failed = 0;
  const expiredIds: string[] = [];
  const retryIds: string[] = [];

  await Promise.allSettled(
    targets.map(async (sub) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: sub.keys as { p256dh: string; auth: string },
          },
          messageFor(sub.userId),
          { urgency: "high", TTL: ttl }
        );
        sent++;
      } catch (err: unknown) {
        const status = (err as { statusCode?: number }).statusCode;
        if (status === 410 || status === 404) {
          expiredIds.push(sub.id);
        } else if (status === undefined || status === 408 || status === 429 || status >= 500) {
          retryIds.push(sub.id);
        }
        failed++;
      }
    })
  );

  const delivery = { sent, failed, undelivered: failed - expiredIds.length, retryIds };

  if (expiredIds.length > 0) {
    try {
      await db.delete(pushSubscriptions).where(inArray(pushSubscriptions.id, expiredIds));
    } catch (err) {
      logError({ source: "push/expired-subscriptions", severity: "warning", message: err instanceof Error ? err.message : String(err) });
    }
  }

  if (onlyIds && sent === 0) return delivery;

  // Her gönderimi logla (manuel = sessionType null, otomatik = cron seans tipi).
  // Loglama hatası asıl gönderimi etkilemesin.
  try {
    await db.insert(notificationLog).values({
      seriesSlug,
      title: payload.title,
      body: payload.body,
      url: payload.url ?? null,
      source: sessionType === null ? "manual" : "auto",
      sentCount: sent,
      failedCount: failed,
    });
  } catch (err) {
    logError({ source: "push/notification-log", severity: "warning", message: err instanceof Error ? err.message : String(err) });
  }

  return delivery;
}

export async function sendPushToSubscribers(
  seriesSlug: string,
  sessionType: string | null,
  payload: PushPayload
): Promise<{ sent: number; failed: number }> {
  const { sent, failed } = await deliverPush(seriesSlug, sessionType, payload);
  return { sent, failed };
}

// Rol bazlı hedefleme — hangi seriye abone olduğuna bakılmaksızın role="admin"
// olan kullanıcının tüm push aboneliklerine gider. Hata-log push bildirimleri
// (bkz. src/lib/error-log.ts) bunu kullanır, seri filtresi burada anlamsız.
export async function sendPushToAdmins(
  payload: PushPayload,
  onlyUserId?: string
): Promise<{ sent: number; failed: number }> {
  ensureVapid();
  const subs = await db
    .select({
      id: pushSubscriptions.id,
      endpoint: pushSubscriptions.endpoint,
      keys: pushSubscriptions.keys,
    })
    .from(pushSubscriptions)
    .innerJoin(users, eq(pushSubscriptions.userId, users.id))
    .where(and(eq(users.role, "admin"), onlyUserId ? eq(users.id, onlyUserId) : undefined));

  let sent = 0;
  let failed = 0;
  const expiredIds: string[] = [];

  await Promise.allSettled(
    subs.map(async (sub) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: sub.keys as { p256dh: string; auth: string },
          },
          JSON.stringify(payload),
          { urgency: "high", TTL: DEFAULT_TTL_S }
        );
        sent++;
      } catch (err: unknown) {
        const status = (err as { statusCode?: number }).statusCode;
        if (status === 410 || status === 404) {
          expiredIds.push(sub.id);
        }
        failed++;
      }
    })
  );

  if (expiredIds.length > 0) {
    await db.delete(pushSubscriptions).where(inArray(pushSubscriptions.id, expiredIds));
  }

  return { sent, failed };
}
