import { describe, expect, it } from "vitest";
import { seriesHome, seriesTabOf } from "./series-tabs";

const tabOf = (path: string, showNonF1 = false) => {
  const found = seriesTabOf(path, showNonF1);
  return found && `${found.config.slug} ${found.tab}`;
};

describe("seriesTabOf", () => {
  it("treats the home page as the F1 overview only while other series are hidden", () => {
    expect(tabOf("/")).toBe("f1 overview");
    expect(tabOf("/", true)).toBeNull();
    expect(tabOf("/f1", true)).toBe("f1 overview");
  });

  it.each([
    ["/f1/schedule", "f1 schedule"],
    ["/motogp/circuits", "motogp circuits"],
    ["/f1/drivers/max_verstappen", null],
    ["/f1/races/3", null],
    ["/f1/unknown", null],
    ["/news", null],
    ["/settings", null],
  ])("%s is %s", (path, tab) => {
    expect(tabOf(path)).toBe(tab);
  });
});

it("sends the F1 overview straight to the page it lives on", () => {
  expect(seriesHome("f1", false)).toBe("/");
  expect(seriesHome("f1", true)).toBe("/f1");
  expect(seriesHome("wec", false)).toBe("/wec");
});
