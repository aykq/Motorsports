import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("@/lib/error-log", () => ({ logError: vi.fn() }));

import { jolpicaFetchQualifyingResults } from "./jolpica";
import { parseF1ResultsIndex } from "./motorsport-com-scraper";

afterEach(() => {
  vi.restoreAllMocks();
});

const row = (position: number, times: { Q1?: string; Q2?: string; Q3?: string }) => ({
  position: String(position),
  Driver: { driverId: `d${position}`, givenName: "D", familyName: String(position), code: "DDD", nationality: "X" },
  Constructor: { constructorId: "t", name: "T", nationality: "X" },
  ...times,
});

function jolpicaAnswers(rows: ReturnType<typeof row>[]) {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json({ MRData: { RaceTable: { Races: [{ round: "20", raceName: "Brazilian Grand Prix", QualifyingResults: rows }] } } })
  );
}

describe("Jolpica qualifying published before its times", () => {
  it("is treated as not published", async () => {
    jolpicaAnswers([row(1, { Q1: "", Q2: "", Q3: "" }), row(2, { Q1: "", Q2: "", Q3: "" })]);

    expect(await jolpicaFetchQualifyingResults(2026, 20)).toEqual([]);
  });

  it("is accepted once times are there, including a driver without one", async () => {
    jolpicaAnswers([row(1, { Q1: "1:30.939", Q2: "1:29.207", Q3: "1:27.470" }), row(2, { Q1: "" })]);

    expect(await jolpicaFetchQualifyingResults(2026, 20)).toHaveLength(2);
  });
});

it("ignores last year's events on a results index that redirected there", () => {
  const html = `<a href="/f1/results/2026/bahrain-gp-in-malaysia/">a</a><a href="/f1/results/2027/bahrain-gp/">b</a>`;

  expect(parseF1ResultsIndex(html, 2027).map((l) => l.slug)).toEqual(["bahrain-gp"]);
  expect(parseF1ResultsIndex(html, 2026).map((l) => l.slug)).toEqual(["bahrain-gp-in-malaysia"]);
});
