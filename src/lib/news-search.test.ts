// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn }));

import { db } from "@/db";
import { cachedNews } from "@/db/schema";
import { searchNews } from "./cache";

const item = (title: string, extra: Partial<typeof cachedNews.$inferInsert> = {}) => ({
  seriesSlug: "f1", title, url: `https://example.com/${crypto.randomUUID()}`, publishedAt: new Date("2026-05-01T00:00:00Z"), ...extra,
});
const titles = async (query: string, slug?: string) => (await searchNews(query, slug)).map((n) => n.title);

beforeEach(async () => {
  await db.delete(cachedNews);
  await db.insert(cachedNews).values([
    item("İstanbul Park takvime döndü", { publishedAt: new Date("2026-05-03T00:00:00Z") }),
    item("Hülkenberg: Isınma turunda sorun yaşadık", { summary: "Audi pilotu İstanbul öncesi konuştu" }),
    item("MotoGP İstanbul'a gelmiyor", { seriesSlug: "motogp" }),
    item("Lastikler %50 aşındı"),
  ]);
});

describe("searchNews", () => {
  it.each([
    ["istanbul", 2],
    ["ISTANBUL", 2],
    ["İSTANBUL audi", 1],
    ["hulkenberg ısınma", 1],
    ["isinma", 1],
    ["%", 1],
    ["_", 0],
    ["ferrari", 0],
    ["   ", 0],
  ])("%j finds %i", async (query, count) => {
    expect(await titles(query, "f1")).toHaveLength(count);
  });

  it("covers every series when none is given, newest first", async () => {
    const found = await titles("istanbul");

    expect(found).toHaveLength(3);
    expect(found[0]).toBe("İstanbul Park takvime döndü");
  });
});
