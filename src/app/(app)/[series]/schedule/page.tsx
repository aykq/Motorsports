import { getCachedSchedule } from "@/lib/cache";
import { getSeriesConfig } from "@/lib/series-config";
import { CalendarSubscribe } from "@/components/race/CalendarSubscribe";
import { RaceTimeline } from "@/components/race/RaceTimeline";
import { TabIntro } from "@/components/series/TabIntro";
import { SeasonPicker } from "@/components/series/SeasonPicker";
import { getScheduleSeason, parseSeason, seasonsUpTo } from "@/lib/season";
import { sessionSpoilerKey } from "@/lib/spoilers";
import { getSpoilerFilter } from "@/lib/viewer";
import { notFound } from "next/navigation";
import { getTranslations, getLocale } from "next-intl/server";
import type { Metadata } from "next";
import type { Race } from "@/types/series";

interface Props {
  params: Promise<{ series: string }>;
  searchParams: Promise<{ year?: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { series: slug } = await params;
  const config = getSeriesConfig(slug);
  const t = await getTranslations("schedulePage");
  return { title: `${config?.name ?? slug} • ${t("title")}` };
}

export default async function SchedulePage({ params, searchParams }: Props) {
  const { series: slug } = await params;
  const { year: yearParam } = await searchParams;
  const config = getSeriesConfig(slug);
  if (!config || !config.available) notFound();

  const [t, tRace, raceStatusT, locale] = await Promise.all([
    getTranslations("schedulePage"),
    getTranslations("racePage"),
    getTranslations("raceStatus"),
    getLocale(),
  ]);

  const latestSeason = await getScheduleSeason(slug);
  const year = parseSeason(yearParam) ?? latestSeason;

  const subConfigs = (config.subSeries ?? [])
    .map((s) => getSeriesConfig(s))
    .filter((c) => c !== undefined && c.available);

  const [{ races }, ...subResults] = await Promise.all([
    getCachedSchedule(slug, year),
    ...subConfigs.map((c) => getCachedSchedule(c!.slug, year)),
  ]);

  const subSeriesMap = new Map<string, Map<string, Race>>();
  subResults.forEach((result, i) => {
    const subConfig = subConfigs[i]!;
    result.races.forEach((race) => {
      if (!subSeriesMap.has(race.circuitId)) {
        subSeriesMap.set(race.circuitId, new Map());
      }
      subSeriesMap.get(race.circuitId)!.set(subConfig.slug, race);
    });
  });

  const hidden = await getSpoilerFilter();

  const statusLabels = {
    upcoming: raceStatusT("upcoming"),
    live: raceStatusT("live"),
    completed: raceStatusT("completed"),
    cancelled: raceStatusT("cancelled"),
    next: t("nextRace"),
    winner: t("winner"),
  };

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 pt-5 pb-6 space-y-6">
      <TabIntro title={t("title")} detail={t("season", { year, count: races.length })} />

      <SeasonPicker basePath={`/${slug}/schedule`} seasons={seasonsUpTo(slug, latestSeason)} active={year} color={config.color} />

      {slug === "f1" && year === latestSeason && <CalendarSubscribe appUrl={process.env.NEXT_PUBLIC_APP_URL ?? ""} />}

      {races.length > 0 ? (
        <RaceTimeline
          races={races}
          season={year}
          series={config}
          subSeriesMap={subSeriesMap}
          subConfigs={subConfigs.filter((c) => c !== undefined) as NonNullable<typeof subConfigs[number]>[]}
          locale={locale}
          nowLabel={raceStatusT("completed")}
          statusLabels={statusLabels}
          roundLabel={(round) => tRace("round", { round })}
          isHidden={(race) => slug === "f1" && !!hidden(sessionSpoilerKey(race, year, "race"))}
        />
      ) : (
        <div className="text-center py-16 text-muted-foreground">
          <p className="text-sm">{t("noData")}</p>
        </div>
      )}
    </div>
  );
}
