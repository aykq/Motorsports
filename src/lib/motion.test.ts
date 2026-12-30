import { afterEach, describe, expect, it, vi } from "vitest";
import { directionBetween, directionBetweenSeasons, enter, leave } from "./motion";

describe("directionBetween", () => {
  it("moves forward to tabs on the right and into detail pages, and back again", () => {
    expect(directionBetween("/", "/f1/schedule")).toBe(1);
    expect(directionBetween("/f1/teams", "/f1/standings")).toBe(-1);
    expect(directionBetween("/f1/circuits", "/f1/races/3")).toBe(1);
    expect(directionBetween("/f1/races/3", "/")).toBe(-1);
    expect(directionBetween("/f1/teams", "/news")).toBe(1);
    expect(directionBetween("/news/abc", "/news")).toBe(-1);
    expect(directionBetween("/f1/races/3", "/f1/races/4")).toBe(0);
  });
});

it("treats an older season as further right, and no year as the latest", () => {
  expect(directionBetweenSeasons("?year=2026", "?year=2024")).toBe(1);
  expect(directionBetweenSeasons("?year=2024", "?year=2025")).toBe(-1);
  expect(directionBetweenSeasons("", "?year=2025")).toBe(1);
  expect(directionBetweenSeasons("?year=2025", "?year=2025")).toBe(0);
});

it("moves only the sections below the season picker", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  const root = document.createElement("div");
  root.innerHTML = "<div><h2></h2><nav></nav><ul></ul><p></p></div>";
  const moved: string[] = [];
  [root, ...root.querySelectorAll<HTMLElement>("*")].forEach((el) => {
    el.getBoundingClientRect = () => ({ top: 0, bottom: 10, height: 10 }) as DOMRect;
    el.animate = () => { moved.push(el.tagName); return {} as Animation; };
  });
  leave(root, 1, root.querySelector("nav"));
  enter(root, 1, root.querySelector("nav"));
  expect(moved).toEqual(["UL", "P", "UL", "P"]);
  vi.unstubAllGlobals();
});

describe("enter", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("stays still for viewers who asked for reduced motion", () => {
    const root = document.createElement("div");
    root.animate = vi.fn();
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    enter(root, 1);
    expect(root.animate).not.toHaveBeenCalled();
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    enter(root, 1);
    expect(root.animate).toHaveBeenCalledOnce();
  });
});
