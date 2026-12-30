import { afterEach, describe, expect, it, vi } from "vitest";
import { directionBetween, enter } from "./motion";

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
