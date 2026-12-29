import Link from "next/link";
import { NextRaceHeroCard } from "@/components/series/NextRaceHeroCard";
import { StandingsTable, type StandingsRow } from "@/components/series/StandingsTable";
import { SpoilerGate } from "@/components/race/SpoilerGate";
import { LastRacePodium } from "@/components/calendar/LastRacePodium";
import { TopDriversStrip } from "@/components/calendar/TopDriversStrip";
import type { TopDriverEntry } from "@/lib/home-hub";
import type { Race } from "@/types/series";

export interface SeriesHubLabels {
  nextRound: string;
  viewDetails: string;
  schedule: string;
  weekend: string;
  lastRaceTitle: string;
  driversTitle: string;
  teamsTitle: string;
  viewAll: string;
  pointsAbbr: string;
  posLabel?: string;
  nameLabel?: string;
  pointsLabel?: string;
  standingsHidden: string;
}

export interface SeriesHubWidgetsProps {
  slug: string;
  color: string;
  nextRace: Race | null;
  homeRace?: React.ReactNode;
  circuitPhotoUrl: string | null;
  circuitCoords: [number, number] | null;
  lastRace: Race | null;
  lastRaceSeason: number;
  topDrivers: TopDriverEntry[];
  teamStandingsRows: StandingsRow[];
  labels: SeriesHubLabels;
  lastRaceSpoiler: string | null;
  standingsSpoiler: string | null;
}

export function SeriesHubWidgets({
  slug,
  color,
  nextRace,
  homeRace,
  circuitPhotoUrl,
  circuitCoords,
  lastRace,
  lastRaceSeason,
  topDrivers,
  teamStandingsRows,
  labels,
  lastRaceSpoiler,
  standingsSpoiler,
}: SeriesHubWidgetsProps) {
  return (
    <div className="space-y-4">
      {nextRace && (
        <NextRaceHeroCard
          race={nextRace}
          slug={slug}
          color={color}
          circuitPhotoUrl={circuitPhotoUrl}
          circuitCoords={circuitCoords}
          weekendLabel={labels.weekend}
          nextRoundLabel={labels.nextRound}
          viewDetailsLabel={labels.viewDetails}
          scheduleLabel={labels.schedule}
        />
      )}

      {homeRace}

      {lastRace && (
        <SpoilerGate spoilerKey={lastRaceSpoiler} label={`${labels.lastRaceTitle}: ${lastRace.name}`}>
        <LastRacePodium
          race={lastRace}
          season={lastRaceSeason}
          slug={slug}
          color={color}
          title={labels.lastRaceTitle}
          pointsAbbr={labels.pointsAbbr}
        />
        </SpoilerGate>
      )}

      <SpoilerGate spoilerKey={standingsSpoiler} label={labels.standingsHidden}>
      {topDrivers.length > 0 && (
        <TopDriversStrip
          entries={topDrivers}
          slug={slug}
          color={color}
          title={labels.driversTitle}
          viewAllLabel={labels.viewAll}
          viewAllHref={`/${slug}/standings`}
          pointsAbbr={labels.pointsAbbr}
        />
      )}

      {teamStandingsRows.length > 0 && (
        <section>
          <div className="flex justify-between items-center mb-3">
            <h3 className="font-display text-xs font-semibold text-muted-foreground tracking-wide">{labels.teamsTitle}</h3>
            <Link href={`/${slug}/standings`} className="text-xs hover:opacity-70 transition-opacity" style={{ color }}>
              {labels.viewAll}
            </Link>
          </div>
          <StandingsTable
            color={color}
            rows={teamStandingsRows}
            posLabel={labels.posLabel}
            nameLabel={labels.nameLabel}
            ptsLabel={labels.pointsLabel}
          />
        </section>
      )}
      </SpoilerGate>
    </div>
  );
}
