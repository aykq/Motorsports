// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({ write: vi.fn(), adminId: vi.fn() }));

vi.mock("@/lib/admin-guard", () => ({ requireAdmin: m.adminId }));
vi.mock("@/lib/auth", () => ({ signIn: vi.fn() }));
vi.mock("@/lib/email", () => ({ sendUnblockedEmail: vi.fn() }));
vi.mock("@/lib/error-log", () => ({ logError: vi.fn() }));
vi.mock("@/lib/sse", () => ({ broadcastUserStatus: vi.fn() }));
vi.mock("@/db", () => {
  const where = async () => m.write();
  return {
    db: {
      query: { users: { findFirst: async () => ({ email: null, status: "approved" }) } },
      update: () => ({ set: () => ({ where }) }),
      delete: () => ({ where }),
    },
  };
});

import { createApprovalToken } from "@/lib/admin-token";
import { POST as changeUser } from "./users/route";
import { POST as decide } from "./action/route";

const post = (body: unknown) => new Request("http://localhost", { method: "POST", body: JSON.stringify(body) });

beforeEach(() => {
  vi.stubEnv("ADMIN_SECRET", "test-secret");
  m.write.mockReset();
  m.adminId.mockReset().mockResolvedValue("admin");
});

describe("an admin's own account", () => {
  it.each(["block", "pending", "delete"])("cannot be changed with %s", async (action) => {
    expect((await changeUser(post({ userId: "admin", action }))).status).toBe(400);
    expect(m.write).not.toHaveBeenCalled();
  });

  it.each(["block", "reject"])("cannot be changed with %s from an approval link", async (action) => {
    expect((await decide(post({ token: createApprovalToken("admin"), action }))).status).toBe(400);
    expect(m.write).not.toHaveBeenCalled();
  });
});

it.each(["block", "delete"])("other accounts can still be changed with %s", async (action) => {
  expect((await changeUser(post({ userId: "someone", action }))).status).toBe(200);
  expect(m.write).toHaveBeenCalled();
});

it("refuses a tampered approval link", async () => {
  const token = createApprovalToken("someone");

  expect((await decide(post({ token: `${token.slice(0, -1)}${token.endsWith("0") ? "1" : "0"}`, action: "block" }))).status).toBe(400);
  expect(m.write).not.toHaveBeenCalled();
});
