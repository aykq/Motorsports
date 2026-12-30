import { getF1Team, getF1TeamByName } from "@/lib/f1-teams";
import type { Race, Standing } from "@/types/series";

export interface PointsLine {
  id: string;
  code: string;
  name: string;
  color: string;
  /** 0 for the best placed driver of a team, 1 for the next, and so on. */
  teamIndex: number;
  /** One entry per round; null before the driver's first standings entry. */
  points: (number | null)[];
}

export interface PointsProgress {
  rounds: { round: number; name: string }[];
  lines: PointsLine[];
}

const MIN_COVERAGE = 0.8;

/** Null when too few of the season's races have standings stored to draw an honest line. */
export function pointsProgress(
  races: Race[],
  standingsByRound: Map<number, Standing[]>,
  current: Standing[],
  fallbackColor: string
): PointsProgress | null {
  const finished = races.filter((r) => r.status === "completed").sort((a, b) => a.round - b.round);
  const covered = finished.filter((r) => standingsByRound.get(r.round)?.length);
  if (covered.length < 2 || covered.length < finished.length * MIN_COVERAGE) return null;

  const byRound = covered.map((r) => new Map(standingsByRound.get(r.round)!.map((s) => [s.driver?.id, s.points])));
  const teamCounts = new Map<string, number>();
  const lines = current.flatMap(({ driver }): PointsLine[] => {
    if (!driver) return [];
    const team = getF1Team(driver.teamId) ?? getF1TeamByName(driver.team);
    const teamKey = team?.constructorId ?? driver.team ?? driver.id;
    const teamIndex = teamCounts.get(teamKey) ?? 0;
    teamCounts.set(teamKey, teamIndex + 1);
    return [{
      id: driver.id,
      code: driver.code ?? driver.lastName.slice(0, 3).toUpperCase(),
      name: `${driver.firstName} ${driver.lastName}`,
      // McLaren's darkened light-theme text color is indistinguishable from Ferrari red as a line.
      color: (team?.constructorId === "mclaren" ? team.color : team?.textColor) ?? fallbackColor,
      teamIndex,
      points: byRound.map((points) => points.get(driver.id) ?? null),
    }];
  });
  return { rounds: covered.map(({ round, name }) => ({ round, name })), lines };
}
