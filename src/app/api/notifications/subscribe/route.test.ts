// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({ write: vi.fn(), status: vi.fn() }));

vi.mock("@/lib/auth", () => ({ auth: async () => ({ user: { id: "u1", status: "approved" } }) }));
vi.mock("@/lib/adapters", () => ({ getAdapter: () => ({}) }));
vi.mock("@/db", () => ({
  db: {
    query: {
      users: { findFirst: async () => ({ status: m.status() }) },
      pushSubscriptions: { findFirst: async () => undefined },
    },
    insert: () => ({ values: () => ({ onConflictDoUpdate: async () => m.write() }) }),
    update: () => ({ set: () => ({ where: async () => m.write() }) }),
  },
}));

import { PATCH, POST } from "./route";

const endpoint = "https://fcm.googleapis.com/fcm/send/abc";
const request = (body: unknown) => new Request("http://localhost", { method: "POST", body: JSON.stringify(body) });
const calls = [
  ["POST", () => POST(request({ endpoint, keys: { p256dh: "p", auth: "a" }, seriesEnabled: ["f1"] }))],
  ["PATCH", () => PATCH(request({ endpoint, seriesEnabled: ["f1"] }))],
] as const;

beforeEach(() => m.write.mockReset());

describe.each(calls)("%s with a session token that still says approved", (_method, call) => {
  it.each(["blocked", "pending"])("is refused once the user is %s", async (status) => {
    m.status.mockReturnValue(status);

    expect((await call()).status).toBe(403);
    expect(m.write).not.toHaveBeenCalled();
  });

  it("works for an approved user", async () => {
    m.status.mockReturnValue("approved");

    expect((await call()).status).toBe(200);
    expect(m.write).toHaveBeenCalledOnce();
  });
});
