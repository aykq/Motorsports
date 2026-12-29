// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("web-push", () => ({ default: { setVapidDetails: vi.fn(), sendNotification: send } }));

import { db } from "@/db";
import { errorLog, pushSubscriptions, users } from "@/db/schema";
import { eq } from "drizzle-orm";
import { logError } from "./error-log";

const HOUR = 60 * 60 * 1000;
const NOW = Date.parse("2026-10-09T08:00:00Z");
const fail = (message = "Jolpica error 500") => logError({ source: "api/sync", severity: "error", message });

beforeEach(async () => {
  await db.delete(errorLog);
  await db.delete(users).where(eq(users.id, "throttle-admin"));
  await db.insert(users).values({ id: "throttle-admin", email: "throttle@test.local", role: "admin", status: "approved" });
  await db.insert(pushSubscriptions).values({ userId: "throttle-admin", endpoint: "https://push.example/throttle", keys: { p256dh: "p", auth: "a" } });
  send.mockReset().mockResolvedValue({});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await db.delete(users).where(eq(users.id, "throttle-admin"));
  await db.delete(errorLog);
});

it("pushes a repeating error at once and then every 6 hours, but records each one", async () => {
  for (const hours of [0, 1, 5.9, 6.1, 7]) {
    vi.setSystemTime(NOW + hours * HOUR);
    await fail();
  }

  expect(send).toHaveBeenCalledTimes(2);
  expect(await db.query.errorLog.findMany()).toHaveLength(5);
});

it("does not hold back a different error", async () => {
  await fail();
  await fail("database is down");

  expect(send).toHaveBeenCalledTimes(2);
});
