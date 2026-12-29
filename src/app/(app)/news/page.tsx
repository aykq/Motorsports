import { getAllCachedNews, getCachedSchedule, searchNews } from "@/lib/cache";
import { requireAdmin } from "@/lib/admin-guard";
import { getShowNonF1Series } from "@/lib/app-settings";
import { getScheduleSeason } from "@/lib/season";
import { latestSpoilerKey, RESULT_SESSIONS } from "@/lib/spoilers";
import { getSpoilerFilter } from "@/lib/viewer";
import { SpoilerGate } from "@/components/race/SpoilerGate";
import { getTranslations } from "next-intl/server";
import type { Metadata } from "next";
import { NewsListSection } from "./NewsListSection";
import { NewsFreshnessBadge } from "./NewsFreshnessBadge";
import { NewsSearch } from "@/components/news/NewsSearch";
import { NewsSyncButton } from "@/components/news/NewsSyncButton";
import { PageHeader } from "@/components/layout/PageHeader";

export const metadata: Metadata = { title: "Haberler" };

export default async function NewsPage({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const { q } = await searchParams;
  const query = (Array.isArray(q) ? q[0] : q ?? "").trim().slice(0, 80);
  const t = await getTranslations("newsPage");
  const [news, adminId] = await Promise.all([
    query ? searchNews(query, (await getShowNonF1Series()) ? undefined : "f1") : getAllCachedNews(50),
    requireAdmin(),
  ]);
  const isAdmin = !!adminId;
  const [season, hidden, tSpoiler] = await Promise.all([getScheduleSeason("f1"), getSpoilerFilter(), getTranslations("spoiler")]);
  const spoiler = hidden(latestSpoilerKey((await getCachedSchedule("f1", season)).races, season, RESULT_SESSIONS));
  const displayedIds = news.map((n) => n.id);
  const displayedKey = displayedIds.join(",");

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-6 pb-24 space-y-5">
      <PageHeader title={t("title")} action={isAdmin && <NewsSyncButton />} />
      <NewsSearch query={query} />
      {!query && <NewsFreshnessBadge key={displayedKey} displayedIds={displayedIds} />}

      {news.length === 0 && (
        <p className="text-sm text-muted-foreground text-center py-16">
          {query ? t("noResults", { query }) : t("noNews")}
        </p>
      )}

      <SpoilerGate spoilerKey={spoiler && `news-${spoiler}`} label={tSpoiler("news")}>
        <NewsListSection key={query} news={news} />
      </SpoilerGate>
    </div>
  );
}
