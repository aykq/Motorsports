"use client";

import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { Cloud, CloudDrizzle, CloudLightning, CloudRain, CloudSnow, CloudSun, Droplets, Sun, Thermometer, Wind, type LucideIcon } from "lucide-react";
import { useTranslations, useLocale } from "next-intl";
import { cn } from "@/lib/utils";
import { weekendDays, type WeekendDay } from "@/lib/weekend-days";
import type { RaceSession, RaceStatus } from "@/types/series";

interface DayForecast {
  date: string;
  tempMax: number;
  tempMin: number;
  code: number;
  precipProbability: number;
  precipUnit?: "mm" | "%";
  windSpeed: number;
}

interface LiveWeather {
  airTemp: number;
  trackTemp?: number;
  humidity?: number;
  windSpeed?: number;
  rainfall: boolean;
  source: "openf1" | "openmeteo";
}

const SESSION_WINDOW_BEFORE_MS = 15 * 60 * 1000;
const SESSION_WINDOW_AFTER_MS = 2 * 60 * 60 * 1000;

function findCurrentSession(sessions: RaceSession[]): RaceSession | null {
  const now = Date.now();
  return (
    sessions.find((s) => {
      const t = new Date(s.date).getTime();
      return now >= t - SESSION_WINDOW_BEFORE_MS && now <= t + SESSION_WINDOW_AFTER_MS;
    }) ?? null
  );
}

const LIVE_POLL_MS = 30_000;
const OF1_HEADERS = { "User-Agent": "MotorsportsHub/1.0" };

type Condition = "clear" | "partlyCloudy" | "cloudy" | "drizzle" | "rain" | "snow" | "showers" | "storm";

function conditionOf(code: number): Condition {
  if (code <= 1) return "clear";
  if (code <= 2) return "partlyCloudy";
  if (code <= 48) return "cloudy";
  if (code <= 57) return "drizzle";
  if (code <= 67) return "rain";
  if (code <= 77) return "snow";
  if (code <= 82) return "showers";
  if (code <= 86) return "snow";
  return "storm";
}

const RAIN = "repeating-linear-gradient(105deg, transparent 0 9px, rgb(255 255 255 / 0.13) 9px 10px)";
const SKY: Record<Condition, { icon: LucideIcon; tint: string; background: string }> = {
  clear: { icon: Sun, tint: "text-amber-300", background: "radial-gradient(circle at 85% 10%, rgb(253 224 71 / 0.45), transparent 55%), linear-gradient(170deg, #1c4a86, #3572b3)" },
  partlyCloudy: { icon: CloudSun, tint: "text-amber-200", background: "radial-gradient(circle at 85% 5%, rgb(253 224 71 / 0.25), transparent 50%), linear-gradient(170deg, #28486b, #4d7196)" },
  cloudy: { icon: Cloud, tint: "text-slate-200", background: "linear-gradient(170deg, #353e4b, #586475)" },
  drizzle: { icon: CloudDrizzle, tint: "text-sky-200", background: `${RAIN}, linear-gradient(170deg, #2a3b4e, #466079)` },
  rain: { icon: CloudRain, tint: "text-sky-200", background: `${RAIN}, linear-gradient(170deg, #172a40, #2f5072)` },
  showers: { icon: CloudRain, tint: "text-sky-200", background: `${RAIN}, linear-gradient(170deg, #172a40, #2f5072)` },
  snow: { icon: CloudSnow, tint: "text-white", background: "linear-gradient(170deg, #46586a, #63788c)" },
  storm: { icon: CloudLightning, tint: "text-amber-300", background: `${RAIN}, linear-gradient(170deg, #1d1a33, #453e6b)` },
};

const KMH_PER_MS = 3.6;

async function resolveMeetingKey(raceDate: string): Promise<number | null> {
  const year = new Date(raceDate).getFullYear();
  const raceTs = new Date(raceDate).getTime();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(
      `https://api.openf1.org/v1/sessions?session_type=Race&year=${year}`,
      { headers: OF1_HEADERS, signal: controller.signal }
    );
    if (!res.ok) return null;
    const sessions: Array<{ meeting_key: number; date_start: string }> = await res.json();
    const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
    const nearby = sessions
      .filter((s) => Math.abs(new Date(s.date_start).getTime() - raceTs) < SEVEN_DAYS_MS)
      .sort(
        (a, b) =>
          Math.abs(new Date(a.date_start).getTime() - raceTs) -
          Math.abs(new Date(b.date_start).getTime() - raceTs)
      );
    return nearby[0]?.meeting_key ?? null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchOpenF1Weather(meetingKey: number): Promise<Omit<LiveWeather, "source"> | null> {
  const res = await fetch(
    `https://api.openf1.org/v1/weather?meeting_key=${meetingKey}`,
    { headers: OF1_HEADERS }
  );
  if (!res.ok) return null;
  const wx: Array<{
    air_temperature: number;
    track_temperature?: number;
    humidity?: number;
    wind_speed?: number;
    rainfall: number | boolean;
  }> = await res.json();
  if (!wx.length) return null;
  const last = wx[wx.length - 1];
  return {
    airTemp: Math.round(last.air_temperature),
    trackTemp: last.track_temperature != null ? Math.round(last.track_temperature) : undefined,
    humidity: last.humidity != null ? Math.round(last.humidity) : undefined,
    windSpeed: last.wind_speed != null ? Math.round(last.wind_speed * KMH_PER_MS) : undefined,
    rainfall: !!last.rainfall,
  };
}

interface Props {
  raceDate: string;
  sessions: RaceSession[];
  /** Null hides the weather and leaves the timetable. */
  coords: [lat: number, lng: number] | null;
  status: RaceStatus;
  accentColor: string;
  enableOpenF1?: boolean;
}

const FORECAST_HORIZON_DAYS = 16;

export function RaceWeekend({ raceDate, sessions, coords, status, accentColor, enableOpenF1 = false }: Props) {
  const [lat, lng] = coords ?? [null, null];
  const t = useTranslations("racePage");
  const tSessions = useTranslations("sessions");
  const tWeather = useTranslations("weather");
  const tTab = useTranslations("tabLabels");
  const locale = useLocale();
  const [forecast, setForecast] = useState<DayForecast[] | null>(null);
  const [live, setLive] = useState<LiveWeather | null>(null);
  const [liveUpdatedAt, setLiveUpdatedAt] = useState<Date | null>(null);
  const [loading, setLoading] = useState(true);
  const meetingKeyRef = useRef<number | null>(null);
  const [currentSession, setCurrentSession] = useState<RaceSession | null>(() => findCurrentSession(sessions));
  const [nowMs] = useState(() => Date.now());

  const days = useMemo(() => weekendDays(sessions, lng), [sessions, lng]);

  const daysUntilRace = useMemo(() => {
    // Anchored on the last session (usually race day), not the first: fetchForecast
    // requests a range through this date, and Open-Meteo rejects the whole range if
    // any part of it falls outside its forecast horizon.
    const lastDay = days.at(-1);
    if (!lastDay) return Infinity;
    return Math.ceil((new Date(lastDay.date).getTime() - nowMs) / (1000 * 60 * 60 * 24));
  }, [days, nowMs]);

  const tooFarAhead = daysUntilRace > FORECAST_HORIZON_DAYS && status === "upcoming";

  const fetchForecast = useCallback(async () => {
    if (!days.length || lat === null) return;
    try {
      const res = await fetch(
        `/api/weather?lat=${lat}&lng=${lng}&start_date=${days[0].date}&end_date=${days.at(-1)!.date}`
      );
      if (!res.ok) return;
      const data = await res.json();
      if (data?.days) setForecast(data.days as DayForecast[]);
    } catch { /* silent */ }
  }, [lat, lng, days]);

  const fetchLiveWeather = useCallback(async (): Promise<boolean> => {
    try {
      if (!meetingKeyRef.current) {
        meetingKeyRef.current = await resolveMeetingKey(raceDate);
      }
      if (!meetingKeyRef.current) return false;

      const data = await fetchOpenF1Weather(meetingKeyRef.current);
      if (!data) return false;

      setLive({ ...data, source: "openf1" });
      setLiveUpdatedAt(new Date());
      return true;
    } catch {
      return false;
    }
  }, [raceDate]);

  const fetchMeteoLive = useCallback(async () => {
    try {
      const today = new Date().toISOString().split("T")[0];
      const res = await fetch(`/api/weather?lat=${lat}&lng=${lng}&date=${today}`);
      if (!res.ok) return;
      const data: { temp: number; code: number } | null = await res.json();
      if (!data) return;
      setLive({
        airTemp: data.temp,
        rainfall: data.code >= 51,
        source: "openmeteo",
      });
    } catch { /* silent */ }
  }, [lat, lng]);

  useEffect(() => {
    if (tooFarAhead || lat === null) return;
    let interval: ReturnType<typeof setInterval> | null = null;
    let sessionCheckInterval: ReturnType<typeof setInterval> | null = null;
    let cancelled = false;

    // Seans bazlı anlık durum tespiti (dakikada bir güncellenir)
    sessionCheckInterval = setInterval(() => {
      if (!cancelled) setCurrentSession(findCurrentSession(sessions));
    }, 60_000);

    async function init() {
      setLoading(true);
      const active = findCurrentSession(sessions);
      const isLiveOrCompleted = status === "live" || status === "completed" || active !== null;
      const isPolling = status === "live" || active !== null;

      await Promise.allSettled([
        fetchForecast(),
        (async () => {
          if (!isLiveOrCompleted) return;
          if (enableOpenF1) {
            const ok = await fetchLiveWeather();
            if (!ok && !cancelled && isPolling) await fetchMeteoLive();
          } else if (isPolling) {
            await fetchMeteoLive();
          }
        })(),
      ]);

      if (!cancelled) setLoading(false);

      if (isPolling && !cancelled) {
        interval = setInterval(async () => {
          if (cancelled) return;
          if (enableOpenF1) {
            const ok = await fetchLiveWeather();
            if (!ok) await fetchMeteoLive();
          } else {
            await fetchMeteoLive();
          }
        }, LIVE_POLL_MS);
      }
    }

    init();
    return () => {
      cancelled = true;
      if (interval) clearInterval(interval);
      if (sessionCheckInterval) clearInterval(sessionCheckInterval);
    };
  }, [status, sessions, fetchForecast, fetchLiveWeather, fetchMeteoLive, tooFarAhead, enableOpenF1, lat]);

  const daysUntilAvailable = daysUntilRace - FORECAST_HORIZON_DAYS;
  const availableDate =
    tooFarAhead && days.length > 0
      ? new Date(+new Date(days.at(-1)!.date) - FORECAST_HORIZON_DAYS * 24 * 60 * 60 * 1000).toLocaleDateString(locale, { day: "numeric", month: "long", timeZone: "UTC" })
      : "";
  const showSky = lat !== null && !tooFarAhead && (loading || forecast !== null);
  const isLive = status === "live" || currentSession !== null;
  const raining = live?.rainfall && isLive;

  const percent = (value: number) => (locale === "tr" ? `%${value}` : `${value}%`);
  const readings = live
    ? [
        { icon: Thermometer, label: tWeather("air"), value: `${live.airTemp}°C` },
        { icon: Thermometer, label: tWeather("track"), value: live.trackTemp != null && `${live.trackTemp}°C` },
        { icon: Droplets, label: tWeather("humidity"), value: live.humidity != null && percent(live.humidity) },
        { icon: Wind, label: tWeather("wind"), value: live.windSpeed != null && `${live.windSpeed} km/h` },
      ].filter((reading) => reading.value)
    : [];

  return (
    <section className="space-y-2">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-display text-xs font-semibold text-muted-foreground tracking-wide">{tWeather("title")}</h2>
        <p className="text-[10px] text-muted-foreground">{tWeather("timezone", { zone: t("ist") })}</p>
      </div>

      <div className="rounded-xl border border-border bg-card overflow-hidden">
        <div className="flex overflow-x-auto divide-x divide-border [scrollbar-width:none]">
          {days.map((day) => (
            <Day key={day.date} date={day.date} sessions={day.sessions} forecast={forecast?.find((f) => f.date === day.date)} showSky={showSky} dimPast={status !== "completed"} nowMs={nowMs} accentColor={accentColor} locale={locale} sessionLabel={(type) => tSessions(type)} conditionLabel={(condition) => tWeather(`conditions.${condition}`)} />
          ))}
        </div>

        {tooFarAhead && lat !== null && (
          <p className="border-t border-border px-3 py-2.5 flex items-center gap-2 text-xs text-muted-foreground">
            <CloudSun className="w-4 h-4 shrink-0" />
            {daysUntilAvailable === 1 ? tWeather("availableTomorrow") : tWeather("availableOn", { date: availableDate })}
          </p>
        )}

        {readings.length > 0 && (
          <div className="border-t border-border px-3 py-3 space-y-2.5">
            <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              {isLive && <span className="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse" />}
              {isLive ? [tWeather("live"), currentSession && tTab(currentSession.type)].filter(Boolean).join(" · ") : tWeather("atFinish")}
              {isLive && liveUpdatedAt && (
                <span className="ml-auto font-mono text-[10px]">{liveUpdatedAt.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })}</span>
              )}
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-3 gap-y-2.5">
              {readings.map(({ icon: Icon, label, value }) => (
                <div key={label} className="flex items-center gap-2">
                  <Icon className="w-4 h-4 shrink-0 text-muted-foreground" />
                  <span className="text-xs text-muted-foreground">{label}</span>
                  <span className="font-mono text-sm font-semibold tabular-nums whitespace-nowrap">{value}</span>
                </div>
              ))}
            </div>
            {raining && (
              <p className="flex items-center gap-2 rounded-md bg-sky-500/10 px-2.5 py-1.5 text-xs text-sky-600 dark:text-sky-400">
                <CloudRain className="w-3.5 h-3.5 shrink-0" />
                {tWeather("rainActive")}
              </p>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

const TIME_ZONE = "Europe/Istanbul";

interface DayProps {
  date: string;
  sessions: WeekendDay["sessions"];
  forecast?: DayForecast;
  showSky: boolean;
  dimPast: boolean;
  nowMs: number;
  accentColor: string;
  locale: string;
  sessionLabel: (type: RaceSession["type"]) => string;
  conditionLabel: (condition: Condition) => string;
}

function Day({ date, sessions, forecast, showSky, dimPast, nowMs, accentColor, locale, sessionLabel, conditionLabel }: DayProps) {
  const noon = new Date(`${date}T12:00:00Z`);
  const weekday = noon.toLocaleDateString(locale, { weekday: "short", timeZone: "UTC" });
  const dayMonth = noon.toLocaleDateString(locale, { day: "numeric", month: "short", timeZone: "UTC" });
  const condition = forecast && conditionOf(forecast.code);
  const sky = condition && SKY[condition];
  const Icon = sky?.icon;
  const percent = (value: number) => (locale === "tr" ? `%${value}` : `${value}%`);

  return (
    <div className="flex-1 min-w-[108px] flex flex-col">
      <div className={cn("relative px-3 pt-2.5 pb-3", showSky && "h-[138px]", sky ? "text-white" : "bg-muted/40")}>
        {sky && <div className="absolute inset-0 animate-in fade-in duration-500" style={{ background: sky.background }} />}
        <div className="relative flex h-full flex-col">
          <p className="text-xs">
            <span className="font-semibold">{weekday}</span> <span className={sky ? "text-white/85" : "text-muted-foreground"}>{dayMonth}</span>
          </p>
          {forecast && Icon && condition && (
            <div className="flex flex-1 flex-col justify-between pt-2">
              <div className="flex items-center justify-between gap-1">
                <p className="font-display text-2xl font-bold leading-none tabular-nums">
                  {forecast.tempMax}°<span className="ml-1 text-xs font-medium text-white/80">{forecast.tempMin}°</span>
                </p>
                <Icon className={cn("w-7 h-7 shrink-0", sky.tint)} />
              </div>
              <p className="text-[11px] leading-tight">{conditionLabel(condition)}</p>
              <div className="flex flex-col sm:flex-row sm:gap-x-2 text-[10px] text-white/85 whitespace-nowrap">
                <span className="flex items-center gap-0.5"><Droplets className="w-3 h-3" />{forecast.precipUnit === "mm" ? `${forecast.precipProbability} mm` : percent(forecast.precipProbability)}</span>
                <span className="flex items-center gap-0.5"><Wind className="w-3 h-3" />{forecast.windSpeed} km/h</span>
              </div>
            </div>
          )}
        </div>
      </div>

      <ul className="px-3 py-2.5 space-y-2">
        {sessions.map((session) => {
          const start = new Date(session.date);
          const isRace = session.type === "race";
          const otherDay = start.toLocaleDateString("en-CA", { timeZone: TIME_ZONE }) !== date;
          return (
            <li key={session.type} className={cn("leading-tight", dimPast && +start < nowMs && "opacity-55")}>
              <p className={cn("text-[11px]", isRace ? "font-semibold" : "text-muted-foreground")} style={isRace ? { color: accentColor } : undefined}>
                {sessionLabel(session.type)}
              </p>
              {session.timeKnown && <p className="font-mono text-xs font-semibold tabular-nums">
                {otherDay && <span className="mr-1 font-sans font-medium text-muted-foreground">{start.toLocaleDateString(locale, { weekday: "short", timeZone: TIME_ZONE })}</span>}
                {start.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", timeZone: TIME_ZONE })}
              </p>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
