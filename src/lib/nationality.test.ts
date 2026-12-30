import { expect, it } from "vitest";
import { nationalityLabel } from "./nationality";

it.each([
  ["Dutch", "tr", "Hollandalı"],
  ["Dutch", "en", "Dutch"],
  ["Martian", "tr", "Martian"],
  [undefined, "tr", ""],
])("%s in %s is %s", (nationality, locale, label) => {
  expect(nationalityLabel(nationality, locale)).toBe(label);
});
