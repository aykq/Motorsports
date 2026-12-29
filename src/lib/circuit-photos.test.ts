// @vitest-environment node
import { existsSync } from "node:fs";
import { expect, it, vi } from "vitest";

vi.mock("@/lib/cache", () => ({}));

import { f1RaceUrlSlugs } from "./adapters/f1/circuit-scraper";
import { getF1CircuitPhotoUrl } from "./circuit-data";

it("has a photo file for every circuit of the 2027 season", () => {
  const missing = Object.keys(f1RaceUrlSlugs(2027)).filter((id) => {
    const url = getF1CircuitPhotoUrl(id);
    return !url || !existsSync(`public${url}`);
  });

  expect(missing).toEqual([]);
});
