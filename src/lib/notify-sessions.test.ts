import { describe, it, expect, vi, beforeEach } from "vitest";

const { getRaceDetailRaw } = vi.hoisted(() => ({
  getRaceDetailRaw: vi.fn(),
}));

vi.mock("@/db", () => ({ db: {} }));
vi.mock("@/db/schema", () => ({ sentNotifications: {} }));
vi.mock("@/lib/push", () => ({ sendPushToSubscribers: vi.fn() }));
vi.mock("@/lib/series-config", () => ({ getSeriesConfig: vi.fn() }));
vi.mock("@/lib/app-settings", () => ({ getShowNonF1Series: vi.fn() }));
vi.mock("@/lib/cache", () => ({ recomputeRaceStatus: vi.fn(), getRaceDetailRaw }));

import { isF1SessionResultsReady } from "./notify-sessions";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("isF1SessionResultsReady", () => {
  it.each([[14, false], [15, true]])("race sessions wait for the stored results: %i rows -> %s", async (count, expected) => {
    const ready = await isF1SessionResultsReady("f1", 2026, 15, "race", Array(count).fill({}) as never);

    expect(ready).toBe(expected);
    expect(getRaceDetailRaw).not.toHaveBeenCalled();
  });

  it.each([
    ["practice1", "practice1Complete"],
    ["practice2", "practice2Complete"],
    ["practice3", "practice3Complete"],
    ["qualifying", "qualifyingComplete"],
    ["qualifying", "qualifyingReady"],
    ["sprint", "sprintReady"],
    ["sprintQuali", "sprintQualiComplete"],
    ["sprint", "sprintComplete"],
  ])("reads %s readiness from the %s flag already computed by session-sync", async (sessionType, flag) => {
    getRaceDetailRaw.mockResolvedValue({ [flag]: true });

    const ready = await isF1SessionResultsReady("f1", 2026, 15, sessionType, undefined);

    expect(ready).toBe(true);
    expect(getRaceDetailRaw).toHaveBeenCalledWith("f1", 2026, 15);
  });

  it("is false when the flag is not yet set", async () => {
    getRaceDetailRaw.mockResolvedValue({ qualifyingComplete: false });

    const ready = await isF1SessionResultsReady("f1", 2026, 15, "qualifying", undefined);

    expect(ready).toBe(false);
  });

  it("is false when there is no cached RaceDetail yet", async () => {
    getRaceDetailRaw.mockResolvedValue(null);

    const ready = await isF1SessionResultsReady("f1", 2026, 15, "qualifying", undefined);

    expect(ready).toBe(false);
  });

  it("is false for an unrecognized session type without touching the cache", async () => {
    const ready = await isF1SessionResultsReady("f1", 2026, 15, "something-new", undefined);

    expect(ready).toBe(false);
    expect(getRaceDetailRaw).not.toHaveBeenCalled();
  });
});
