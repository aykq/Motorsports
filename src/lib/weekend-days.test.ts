import { expect, it } from "vitest";
import { weekendDays } from "./weekend-days";
import type { RaceSession } from "@/types/series";

const session = (type: RaceSession["type"], date: string): RaceSession => ({ type, date });
const summary = (sessions: RaceSession[], lng: number | null) => weekendDays(sessions, lng).map((d) => [d.date, d.sessions.map((s) => s.type).join()]);

it("puts late American sessions on the day at the circuit", () => {
  expect(summary([
    session("race", "2026-11-22T04:00:00Z"),
    session("practice1", "2026-11-20T00:30:00Z"),
    session("practice2", "2026-11-20T04:00:00Z"),
    session("practice3", "2026-11-21T00:30:00Z"),
    session("qualifying", "2026-11-21T04:00:00Z"),
  ], -115.17)).toEqual([["2026-11-19", "practice1,practice2"], ["2026-11-20", "practice3,qualifying"], ["2026-11-21", "race"]]);
});

it("takes the day as written when the source gave no session times", () => {
  const days = weekendDays([
    session("practice1", "2021-10-22T00:00:00Z"),
    session("practice2", "2021-10-22T00:00:00Z"),
    session("qualifying", "2021-10-23T00:00:00Z"),
    session("race", "2021-10-24T19:00:00Z"),
  ], -97.6);
  expect(days.map((d) => [d.date, d.sessions.map((s) => s.timeKnown)])).toEqual([["2021-10-22", [false, false]], ["2021-10-23", [false]], ["2021-10-24", [true]]]);
});

it("keeps European and Asian weekends on their own days", () => {
  expect(summary([session("qualifying", "2026-03-07T05:00:00Z"), session("race", "2026-03-08T04:00:00Z")], 144.97)).toEqual([["2026-03-07", "qualifying"], ["2026-03-08", "race"]]);
  expect(summary([session("race", "2026-09-06T13:00:00Z")], null)).toEqual([["2026-09-06", "race"]]);
});
