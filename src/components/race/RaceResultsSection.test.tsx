import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";

vi.mock("next-intl", () => ({ useLocale: () => "tr", useTranslations: () => (key: string, values?: { count: number }) => `${key} ${values?.count}` }));
vi.mock("next/link", () => ({ default: ({ children }: { children: React.ReactNode }) => children }));

import { RaceResultsSection, type RaceLabels } from "./RaceResultsSection";
import type { RaceResult } from "@/types/series";

afterEach(cleanup);

it("shows laps behind the winner instead of the source's gap for lapped cars", () => {
  const row = (position: number, extra: Partial<RaceResult>) => ({ position, driverId: `d${position}`, driverName: `D ${position}`, team: "T", points: 0, status: "Finished", ...extra }) as RaceResult;
  const results = [row(1, { time: "1:42:00.785", laps: 62 }), row(2, { gap: "+7.335", laps: 62 }), row(3, { status: "Lapped", gap: "+5.006", laps: 60 }), row(11, { status: "Lapped", gap: "+2.171", laps: 61 })];
  render(<RaceResultsSection results={results} tireStints={[]} raceControl={[]} raceControlTr={[]} driverStandingsAfter={[]} teamStandingsAfter={[]} labels={{} as RaceLabels} slug="f1" />);

  const text = document.body.textContent;
  expect(text).toContain("+7.335");
  expect(text).toContain("lapsDown 2");
  expect(text).toContain("lapsDown 1");
  expect(text).not.toMatch(/2\.171|5\.006/);
});
