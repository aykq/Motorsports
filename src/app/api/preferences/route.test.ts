// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({ set: vi.fn() }));

vi.mock("@/lib/auth", () => ({ auth: async () => ({ user: { id: "u1" } }) }));
vi.mock("@/lib/cache", () => ({ getCachedDrivers: async () => ({ drivers: [{ id: "max_verstappen" }] }) }));
vi.mock("@/db", () => ({ db: { update: () => ({ set: (v: unknown) => ({ where: async () => m.set(v) }) }) } }));

import { PATCH } from "./route";

const patch = (body: unknown) => PATCH(new Request("http://localhost", { method: "PATCH", body: JSON.stringify(body) }));

beforeEach(() => m.set.mockReset());

describe("F1 preferences", () => {
  it.each([
    [{ favoriteDriver: "max_verstappen" }, { favoriteDriver: "max_verstappen" }],
    [{ favoriteDriver: null }, { favoriteDriver: null }],
    [{ hideResults: true }, { hideResults: true }],
    [{ hideResults: false }, { hideResults: false }],
  ])("saves %j", async (body, saved) => {
    expect((await patch(body)).status).toBe(200);
    expect(m.set).toHaveBeenCalledWith(saved);
  });

  it.each([{ favoriteDriver: 'x"]{}' }, { favoriteDriver: 5 }, { hideResults: "yes" }, {}])("refuses %j", async (body) => {
    expect((await patch(body)).status).toBe(400);
    expect(m.set).not.toHaveBeenCalled();
  });
});
