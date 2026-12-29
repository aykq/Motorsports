import { getCachedSchedule, getCachedStandings } from "@/lib/cache";
import { summarizeSeason } from "@/lib/season-summary";
import { latestSpoilerKey, POINTS_SESSIONS } from "@/lib/spoilers";
import { getSpoilerFilter } from "@/lib/viewer";
import { SpoilerGate } from "@/components/race/SpoilerGate";
import { SeasonSummaryCard } from "@/components/series/SeasonSummaryCard";
import { getSeriesConfig } from "@/lib/series-config";
import { PageHeader } from "@/components/layout/PageHeader";
import { SeriesSubNav } from "@/components/series/SeriesSubNav";
import { SeasonPicker } from "@/components/series/SeasonPicker";
import { getStandingsSeason, parseSeason, seasonsUpTo } from "@/lib/season";
import { getF1Team, getF1TeamByName } from "@/lib/f1-teams";
import { getF1DriverImage } from "@/lib/adapters/f1/driver-images";
import { TeamLogo } from "@/components/series/TeamLogo";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { notFound } from "next/navigation";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { Metadata } from "next";

interface Props {
  params: Promise<{ series: string }>;
  searchParams: Promise<{ cat?: string; year?: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { series: slug } = await params;
  const config = getSeriesConfig(slug);
  const t = await getTranslations("standingsPage");
  return { title: `${config?.name ?? slug} • ${t("title")}` };
}

function TeamBadge({ teamId, teamName }: { teamId?: string; teamName?: string }) {
  const team = getF1Team(teamId) ?? getF1TeamByName(teamName);
  if (!team) return null;
  return (
    <TeamLogo
      src={team.logo}
      alt={team.name}
      fallbackColor={team.color}
      fallbackText={team.short.slice(0, 3)}
      className="h-4 w-auto shrink-0"
      fallbackClassName="w-7 h-4 rounded text-[9px] shrink-0"
    />
  );
}

export default async function StandingsPage({ params, searchParams }: Props) {
  const { series: slug } = await params;
  const { cat, year: yearParam } = await searchParams;
  const config = getSeriesConfig(slug);
  if (!config || !config.available) notFound();

  const t = await getTranslations("standingsPage");
  const subSeries = config.subSeries ?? [];
  const validCats = [slug, ...subSeries];
  const activeCat = validCats.includes(cat ?? "") ? (cat ?? slug) : slug;
  const latestSeason = await getStandingsSeason(activeCat);
  const year = parseSeason(yearParam) ?? latestSeason;

  const [{ standings: driverStandings }, { standings: teamStandings }, { races }] = await Promise.all([
    getCachedStandings(activeCat, year, "driver"),
    getCachedStandings(activeCat, year, "team"),
    getCachedSchedule(activeCat, year),
  ]);
  const summary = summarizeSeason(races);
  const [hidden, tSpoiler] = await Promise.all([getSpoilerFilter(), getTranslations("spoiler")]);
  const spoiler = activeCat === "f1" ? hidden(latestSpoilerKey(races, year, POINTS_SESSIONS)) : null;

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      <PageHeader
        backHref={`/${slug}`}
        backLabel={config.shortName}
        eyebrow={config.name}
        title={t("title")}
        subtitle={<p className="text-xs text-muted-foreground font-mono">{t("season", { year })}</p>}
      />

      <SeriesSubNav slug={slug} color={config.color} active="standings" />

      <SeasonPicker basePath={`/${slug}/standings`} seasons={seasonsUpTo(slug, latestSeason)} active={year} color={config.color} />

      {subSeries.length > 0 && (
        <div className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none]">
          {validCats.map((c) => {
            const catConfig = getSeriesConfig(c);
            const isActive = c === activeCat;
            return (
              <Link
                key={c}
                href={c === slug ? `/${slug}/standings` : `/${slug}/standings?cat=${c}`}
                className={`shrink-0 font-display text-[11px] font-semibold uppercase tracking-wider px-3 py-1.5 rounded-full border transition-colors ${isActive ? "text-white border-transparent" : "border-border text-muted-foreground hover:text-foreground"}`}
                style={isActive ? { backgroundColor: config.color, borderColor: config.color } : undefined}
              >
                {catConfig?.shortName ?? c.toUpperCase()}
              </Link>
            );
          })}
        </div>
      )}

      <SpoilerGate spoilerKey={spoiler} label={tSpoiler("standings")}>
      {summary && (
        <SeasonSummaryCard
          title={t("summary", { year })}
          rows={[
            { label: t("driverChampion"), value: driverStandings[0]?.driver && `${driverStandings[0].driver.firstName} ${driverStandings[0].driver.lastName}` },
            { label: t("teamChampion"), value: teamStandings[0]?.team?.name },
            ...([["mostWins", summary.wins], ["mostPodiums", summary.podiums], ["mostFastestLaps", summary.fastestLaps]] as const).map(([key, top]) => ({
              label: t(key),
              value: top && `${top.names.join(", ")} · ${top.count}`,
            })),
            { label: t("differentWinners"), value: t("winnersOfRaces", { winners: summary.winners, races: summary.races }) },
          ]}
        />
      )}

      <Tabs defaultValue="driver" className={summary ? "mt-6" : undefined}>
        <TabsList className="w-full">
          <TabsTrigger value="driver" className="flex-1">{t("drivers")}</TabsTrigger>
          <TabsTrigger value="team" className="flex-1">{t("teams")}</TabsTrigger>
        </TabsList>

        <TabsContent value="driver" className="mt-4 space-y-1.5">
          {driverStandings.length === 0 ? (
            <p className="text-center py-8 text-sm text-muted-foreground">{t("noData")}</p>
          ) : (
            driverStandings.map((s, i) => {
              const f1Team = getF1Team(s.driver?.teamId) ?? getF1TeamByName(s.driver?.team);
              const teamColor = f1Team?.color ?? config.color;
              const driverImage = slug === "f1"
                ? (getF1DriverImage(s.driver?.id ?? "") ?? s.driver?.image)
                : s.driver?.image;
              return (
                <Link
                  key={s.position}
                  href={s.driver ? `/${slug}/drivers/${s.driver.id}` : "#"}
                  data-driver={s.driver?.id}
                  className="flex items-center gap-3 px-3 py-2 rounded-lg bg-card border border-border overflow-hidden relative hover:bg-accent/50 transition-colors animate-in fade-in slide-in-from-bottom-1 duration-300"
                  style={{ animationDelay: `${Math.min(i * 35, 280)}ms` }}
                >
                  <div
                    className="absolute left-0 top-0 bottom-0 w-0.5"
                    style={{ backgroundColor: teamColor }}
                  />
                  <span
                    className="w-7 text-right font-mono font-bold text-base shrink-0"
                    style={s.position <= 3 ? { color: ["var(--pos-gold)", "var(--pos-silver)", "var(--pos-bronze)"][s.position - 1] } : {}}
                  >
                    {s.position}
                  </span>
                  {driverImage ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={driverImage}
                      alt={s.driver?.lastName ?? ""}
                      className="w-10 h-10 rounded-full object-cover object-top shrink-0"
                      style={{ backgroundColor: `${teamColor}20` }}
                    />
                  ) : (
                    <div
                      className="w-10 h-10 rounded-full flex items-center justify-center text-xs font-bold shrink-0"
                      style={{ backgroundColor: `${teamColor}20`, color: teamColor }}
                    >
                      {s.driver?.code ?? s.driver?.lastName?.[0] ?? "?"}
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold text-sm">
                      {s.driver?.firstName} {s.driver?.lastName}
                      {s.driver?.code && (
                        <span className="ml-1.5 text-xs text-muted-foreground font-normal">{s.driver.code}</span>
                      )}
                    </p>
                    <div className="flex items-center gap-1.5 mt-0.5">
                      <TeamBadge teamId={s.driver?.teamId} teamName={s.driver?.team} />
                      <p className="text-xs text-muted-foreground">{f1Team?.fullName ?? s.driver?.team}</p>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-mono font-bold text-sm tabular-nums">{s.points} <span className="text-muted-foreground font-normal text-xs">{t("pointsAbbr")}</span></p>
                    {s.wins > 0 && (
                      <p className="text-xs text-muted-foreground">{t("wins", { count: s.wins })}</p>
                    )}
                  </div>
                </Link>
              );
            })
          )}
        </TabsContent>

        <TabsContent value="team" className="mt-4 space-y-1.5">
          {teamStandings.length === 0 ? (
            <p className="text-center py-8 text-sm text-muted-foreground">{t("noData")}</p>
          ) : (
            teamStandings.map((s, i) => {
              const team = getF1Team(s.team?.id) ?? getF1TeamByName(s.team?.name);
              const teamColor = team?.color ?? config.color;
              return (
                <Link
                  key={s.position}
                  href={s.team?.id ? `/${activeCat}/teams/${s.team.id}` : "#"}
                  className="flex items-center gap-3 px-3 py-3 rounded-lg bg-card border border-border relative overflow-hidden hover:bg-accent/50 transition-colors animate-in fade-in slide-in-from-bottom-1 duration-300"
                  style={{ animationDelay: `${Math.min(i * 35, 280)}ms` }}
                >
                  <div
                    className="absolute left-0 top-0 bottom-0 w-0.5"
                    style={{ backgroundColor: teamColor }}
                  />
                  <span
                    className="w-7 text-right font-mono font-bold text-base shrink-0"
                    style={s.position <= 3 ? { color: ["var(--pos-gold)", "var(--pos-silver)", "var(--pos-bronze)"][s.position - 1] } : {}}
                  >
                    {s.position}
                  </span>
                  <TeamLogo
                    src={team?.logo}
                    alt={s.team?.name ?? ""}
                    fallbackColor={team?.color ?? "#52525b"}
                    fallbackText={team?.short ?? s.team?.name?.slice(0, 3).toUpperCase() ?? "?"}
                    className="h-8 w-10 shrink-0"
                    fallbackClassName="w-10 h-8 rounded-lg text-[10px] shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold text-sm">{team?.fullName ?? s.team?.name}</p>
                    {s.team?.nationality && (
                      <p className="text-xs text-muted-foreground">{s.team.nationality}</p>
                    )}
                  </div>
                  <div className="text-right shrink-0">
                    <Badge variant="secondary" className="font-bold">{s.points} {t("pointsAbbr")}</Badge>
                    {s.wins > 0 && (
                      <p className="text-xs text-muted-foreground mt-0.5">{t("wins", { count: s.wins })}</p>
                    )}
                  </div>
                </Link>
              );
            })
          )}
        </TabsContent>
      </Tabs>
      </SpoilerGate>
    </div>
  );
}
