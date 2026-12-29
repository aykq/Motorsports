import { auth } from "@/lib/auth";
import { db } from "@/db";
import { users } from "@/db/schema";
import { eq } from "drizzle-orm";

// Reads the database: the session token keeps saying "approved" after a user was blocked.
export async function requireApprovedUser(): Promise<string | null> {
  const session = await auth();
  if (!session?.user?.id) return null;
  const dbUser = await db.query.users.findFirst({
    where: eq(users.id, session.user.id),
    columns: { status: true },
  });
  return dbUser?.status === "approved" ? session.user.id : null;
}

export async function requireAdmin(): Promise<string | null> {
  const session = await auth();
  if (!session?.user?.id) return null;
  const dbUser = await db.query.users.findFirst({
    where: eq(users.id, session.user.id),
    columns: { role: true, status: true },
  });
  return dbUser?.role === "admin" && dbUser.status === "approved" ? session.user.id : null;
}
