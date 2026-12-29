import { cache } from "react";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { auth } from "@/lib/auth";
import { getCachedSchedule } from "@/lib/cache";
import { latestSpoilerKey, POINTS_SESSIONS } from "@/lib/spoilers";

export const getViewer = cache(async () => {
  const session = await auth();
  if (!session?.user?.id) return null;
  const viewer = await db.query.users.findFirst({
    where: eq(users.id, session.user.id),
    columns: { language: true, theme: true, status: true, role: true, favoriteDriver: true, hideResults: true },
  });
  return viewer ?? null;
});

export async function getSeriesStandingsSpoiler(slug: string, season: number): Promise<string | null> {
  if (slug !== "f1") return null;
  const [hidden, { races }] = await Promise.all([getSpoilerFilter(), getCachedSchedule(slug, season)]);
  return hidden(latestSpoilerKey(races, season, POINTS_SESSIONS));
}

/** Passes a spoiler key through only for viewers who asked to have results hidden. */
export async function getSpoilerFilter(): Promise<(key: string | null) => string | null> {
  const viewer = await getViewer();
  return (key) => (viewer?.hideResults ? key : null);
}
