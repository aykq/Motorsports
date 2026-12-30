// @vitest-environment node
import { it, expect, vi } from "vitest";
vi.mock("@/lib/error-log", () => ({ logError: vi.fn() }));
import { jolpicaFetchRaceResults } from "@/lib/adapters/f1/jolpica";
it("keeps the number the car carried in that race", async () => {
  const row = { number: "1", position: "1", points: "25", status: "Finished", Constructor: { constructorId: "rb", name: "RB" }, Driver: { driverId: "max_verstappen", permanentNumber: "3", code: "VER", givenName: "Max", familyName: "Verstappen" } };
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ MRData: { total: "1", RaceTable: { Races: [{ round: "9", Results: [row] }] } } }))));
  expect((await jolpicaFetchRaceResults(2025, 9))[0].driverNumber).toBe(1);
});
