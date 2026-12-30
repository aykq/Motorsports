// @vitest-environment node
import { it, expect, vi, beforeEach } from "vitest";
vi.mock("@/lib/error-log", () => ({ logError: vi.fn() }));
vi.mock("@/lib/discord", () => ({ sendNewUserDiscordNotification: vi.fn(async () => {}) }));
vi.mock("@/lib/auth", () => ({ signIn: vi.fn() }));
import { NextRequest } from "next/server";
import { db } from "@/db";
import { users, accounts, sessions, verificationTokens } from "@/db/schema";
import { DrizzleAdapter } from "@auth/drizzle-adapter";
import { POST } from "./route";
beforeEach(async () => {
  await db.delete(users);
});

const post = (email: string) => POST(new NextRequest("http://x/api/send-magic-link", { method: "POST", body: JSON.stringify({ email }) })).then((r) => r.json());
it("an approved user typing a capital letter still gets a sign-in mail", async () => {
  await db.insert(users).values({ email: "audit@example.org", status: "approved" });
  expect((await post("Audit@example.org")).status).toBe("email-sent");
});
it("an approved capital-letter signup is found by Auth.js", async () => {
  await post("Newbie@example.org");
  const a = DrizzleAdapter(db, { usersTable: users, accountsTable: accounts, sessionsTable: sessions, verificationTokensTable: verificationTokens });
  expect(await a.getUserByEmail!("newbie@example.org")).not.toBeNull();
});
