import { getCachedDrivers, getCachedNews, getCachedSchedule, getCachedStandings } from "@/lib/cache";
import { getCircuitPresentation } from "@/lib/circuit-data";
import { getF1Team, getF1TeamByName } from "@/lib/f1-teams";
import { getLastCompletedRace, getNextRace, getTopDriversWithPoints, getUpcomingRaces } from "@/lib/home-hub";
import { getScheduleSeason, getStandingsSeason } from "@/lib/season";
import { getSeriesConfig } from "@/lib/series-config";
import { latestSpoilerKey, POINTS_SESSIONS, RESULT_SESSIONS, sessionSpoilerKey } from "@/lib/spoilers";
import { getSpoilerFilter } from "@/lib/viewer";
import { formatRaceWeekend } from "@/components/series/NextRaceHeroCard";
import { HomeRaceCard } from "@/components/calendar/HomeRaceCard";
import { SeriesHubWidgets } from "@/components/calendar/SeriesHubWidgets";
import { NotificationInvite } from "@/components/home/NotificationInvite";
import { NewsStrip } from "@/components/news/NewsStrip";
import { PageHeader } from "@/components/layout/PageHeader";
import { RaceTimeline } from "@/components/race/RaceTimeline";
import { SpoilerGate } from "@/components/race/SpoilerGate";
import { SeriesSubNav } from "@/components/series/SeriesSubNav";
import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import type { StandingsRow } from "@/components/series/StandingsTable";

const SLUG = "f1";
const UPCOMING_SHOWN = 3;

export async function F1Home() {
  const config = getSeriesConfig(SLUG)!;
  const [season, standingsSeason] = await Promise.all([getScheduleSeason(SLUG), getStandingsSeason(SLUG)]);

  const [tSeries, tCalendar, tPoints, tStatus, locale, { races }, { races: standingsRaces }, { standings: driverStandings }, { standings: teamStandings }, { drivers }, news] =
    await Promise.all([
      getTranslations("seriesPage"),
      getTranslations("calendar"),
      getTranslations("standingsPage"),
      getTranslations("raceStatus"),
      getLocale(),
      getCachedSchedule(SLUG, season),
      getCachedSchedule(SLUG, standingsSeason),
      getCachedStandings(SLUG, standingsSeason, "driver"),
      getCachedStandings(SLUG, standingsSeason, "team"),
      getCachedDrivers(SLUG),
      getCachedNews(SLUG, 5),
    ]);

  const nextRace = getNextRace(races);
  const upcoming = getUpcomingRaces(races, UPCOMING_SHOWN);
  const homeRace = races.find((r) => r.circuitId === "istanbul" && r.status === "upcoming" && r !== nextRace);
  const currentLastRace = getLastCompletedRace(races);
  const lastRace = currentLastRace ?? getLastCompletedRace(standingsRaces);
  const lastRaceSeason = currentLastRace ? season : standingsSeason;
  const yearSuffix = (year: number) => (year === season ? "" : ` · ${year}`);

  const teamStandingsRows: StandingsRow[] = teamStandings.slice(0, 5).map((s) => ({
    position: s.position,
    name: (getF1Team(s.team?.id) ?? getF1TeamByName(s.team?.name))?.fullName ?? s.team?.name ?? "—",
    sub: "",
    href: s.team?.id ? `/${SLUG}/teams/${s.team.id}` : "#",
    points: s.points,
  }));

  const [hidden, tSpoiler] = await Promise.all([getSpoilerFilter(), getTranslations("spoiler")]);
  const newsSpoiler = hidden(latestSpoilerKey(races, season, RESULT_SESSIONS));

  const { circuitPhotoUrl, circuitCoords } = getCircuitPresentation(SLUG, nextRace);

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-6 pb-24 space-y-6">
      <PageHeader
        title={config.name}
        subtitle={<p className="text-xs text-muted-foreground font-mono">{tCalendar("season", { year: season })}</p>}
      />

      <SeriesSubNav slug={SLUG} color={config.color} active="overview" />

      <SeriesHubWidgets
        slug={SLUG}
        color={config.color}
        nextRace={nextRace}
        homeRace={homeRace && <HomeRaceCard race={homeRace} slug={SLUG} color={config.color} label={tCalendar("homeRace")} />}
        circuitPhotoUrl={circuitPhotoUrl}
        circuitCoords={circuitCoords}
        lastRace={lastRace}
        lastRaceSeason={lastRaceSeason}
        topDrivers={getTopDriversWithPoints(driverStandings, drivers, 5)}
        teamStandingsRows={teamStandingsRows}
        lastRaceSpoiler={hidden(lastRace && sessionSpoilerKey(lastRace, lastRaceSeason, "race"))}
        standingsSpoiler={hidden(latestSpoilerKey(standingsRaces, standingsSeason, POINTS_SESSIONS))}
        labels={{
          nextRound: tSeries("nextRound"),
          viewDetails: tSeries("viewDetails"),
          schedule: tSeries("schedule"),
          weekend: nextRace ? formatRaceWeekend(nextRace, locale) : "",
          lastRaceTitle: tCalendar("lastRace") + yearSuffix(lastRaceSeason),
          driversTitle: tSeries("drivers") + yearSuffix(standingsSeason),
          teamsTitle: tSeries("teams") + yearSuffix(standingsSeason),
          viewAll: tSeries("viewAll"),
          pointsAbbr: tPoints("pointsAbbr"),
          posLabel: tCalendar("posLabel"),
          nameLabel: tCalendar("nameLabel"),
          pointsLabel: tCalendar("pointsLabel"),
          standingsHidden: tSpoiler("standings"),
        }}
      />

      <NotificationInvite />

      {upcoming.length > 0 && (
        <section>
          <div className="flex justify-between items-center mb-3">
            <h3 className="font-display text-xs font-semibold text-muted-foreground tracking-wide">{tSeries("schedule")}</h3>
            <Link href={`/${SLUG}/schedule`} className="text-xs hover:opacity-70 transition-opacity" style={{ color: config.color }}>
              {tSeries("viewAll")}
            </Link>
          </div>
          <RaceTimeline
            races={upcoming}
            season={season}
            series={config}
            subSeriesMap={new Map()}
            subConfigs={[]}
            locale={locale}
            nowLabel={tStatus("completed")}
            statusLabels={{
              upcoming: tStatus("upcoming"),
              live: tStatus("live"),
              completed: tStatus("completed"),
              cancelled: tStatus("cancelled"),
              next: tCalendar("nextRace"),
            }}
          />
        </section>
      )}

      <SpoilerGate spoilerKey={newsSpoiler && `news-${newsSpoiler}`} label={tSpoiler("news")}>
        <NewsStrip news={news} color={config.color} title={tSeries("latestNews")} viewAllLabel={tSeries("viewAll")} />
      </SpoilerGate>

      {races.length === 0 && (
        <p className="text-center py-16 text-sm text-muted-foreground">{tSeries("noData")}</p>
      )}
    </div>
  );
}
