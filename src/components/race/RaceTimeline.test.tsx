import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";

vi.mock("next/link", () => ({ default: ({ children }: { children: React.ReactNode }) => children }));

import { RaceTimeline } from "./RaceTimeline";
import { getSeriesConfig } from "@/lib/series-config";
import { at, HOUR, makeRace } from "@/test/fixtures";
import type { Race, RaceResult } from "@/types/series";

afterEach(cleanup);

const labels = { upcoming: "upcoming", live: "live", completed: "completed", cancelled: "cancelled", next: "next", winner: "winner" };
const won = (round: number): Race =>
  makeRace({ round, status: "completed", date: at(-round * 24 * HOUR), results: [{ position: 1, driverId: "max", driverCode: "VER", driverName: "Max Verstappen" } as RaceResult] });

it("shows the winner of a finished race, unless the viewer hides that result", () => {
  const races = [won(1), won(2), makeRace({ round: 3, status: "completed", date: at(-72 * HOUR), results: [] })];
  const { container } = render(
    <RaceTimeline races={races} season={2026} series={getSeriesConfig("f1")!} subSeriesMap={new Map()} subConfigs={[]} locale="en" nowLabel="now" statusLabels={labels} roundLabel={(n) => `Race ${n}`} isHidden={(race) => race.round === 1} />
  );
  const rows = [...container.querySelectorAll("li")].map((li) => li.textContent ?? "");

  expect(rows.find((r) => r.includes("Race 2"))).toContain("Verstappen");
  expect(rows.find((r) => r.includes("Race 1"))).not.toMatch(/Verstappen|VER/);
  expect(rows.find((r) => r.includes("Race 1"))).toContain("completed");
  expect(rows.find((r) => r.includes("Race 3"))).toContain("completed");
});
