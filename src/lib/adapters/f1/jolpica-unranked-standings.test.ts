// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
vi.mock("@/lib/error-log", () => ({ logError: vi.fn() }));
import {
  jolpicaFetchDrivers,
  jolpicaFetchDriverStandings,
  jolpicaFetchRoundDriverStandings,
  jolpicaFetchRoundTeamStandings,
  jolpicaFetchTeamStandings,
} from "@/lib/adapters/f1/jolpica";

// As Jolpica answered for 2026 round 1: Stroll was not classified in any race yet.
const ranked = { position: "1", positionText: "1", points: "25", wins: "1" };
const unranked = { positionText: "-", points: "0", wins: "0" };
const driver = (driverId: string, code: string) => ({ driverId, code, givenName: code, familyName: driverId });
const team = (constructorId: string) => ({ constructorId, name: constructorId });

beforeEach(() => {
  const list = {
    DriverStandings: [
      { ...ranked, Driver: driver("russell", "RUS"), Constructors: [team("mercedes")] },
      { ...unranked, Driver: driver("stroll", "STR"), Constructors: [team("aston_martin")] },
    ],
    ConstructorStandings: [
      { ...ranked, Constructor: team("mercedes") },
      { ...unranked, Constructor: team("aston_martin") },
    ],
  };
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ MRData: { StandingsTable: { StandingsLists: [list] } } }))));
});

it("keeps the whole table when a driver or team has no position yet", async () => {
  for (const standings of [
    await jolpicaFetchDriverStandings(2027),
    await jolpicaFetchRoundDriverStandings(2027, 1),
    await jolpicaFetchTeamStandings(2027),
    await jolpicaFetchRoundTeamStandings(2027, 1),
  ]) {
    expect(standings.map((s) => [s.position, s.points])).toEqual([[1, 25], [2, 0]]);
  }
});

it("keeps every driver on the drivers list", async () => {
  expect((await jolpicaFetchDrivers(2027)).map((d) => [d.id, d.standingsPosition])).toEqual([["russell", 1], ["stroll", 2]]);
});
