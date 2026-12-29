"use client";

import { useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { getSeriesConfig } from "@/lib/series-config";
import type { NewsListItem } from "@/lib/cache";

function timeAgo(date: Date | null, t: ReturnType<typeof useTranslations>): string {
  if (!date) return "";
  const diff = Date.now() - date.getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return t("timeJustNow");
  if (m < 60) return t("timeMinutes", { m });
  const h = Math.floor(m / 60);
  if (h < 24) return t("timeHours", { h });
  return t("timeDays", { d: Math.floor(h / 24) });
}

export function NewsListSection({ news }: { news: NewsListItem[] }) {
  const t = useTranslations("newsPage");
  const [prevNews, setPrevNews] = useState(news);
  const [newIndexMap, setNewIndexMap] = useState(new Map<string, number>());

  if (news !== prevNews) {
    const prevIds = new Set(prevNews.map((n) => n.id));
    const map = new Map<string, number>();
    let newIdx = 0;
    for (const item of news) {
      if (!prevIds.has(item.id)) map.set(item.id, newIdx++);
    }
    setPrevNews(news);
    setNewIndexMap(map);
  }

  return (
    <div className="flex flex-col gap-2">
      {news.map((item) => {
        const config = getSeriesConfig(item.seriesSlug);
        const seriesColor = config?.color ?? "#6b7280";
        const seriesName = config?.shortName ?? item.seriesSlug.toUpperCase();
        const newItemIdx = newIndexMap.get(item.id);
        const isNew = newItemIdx !== undefined;

        return (
          <Link
            key={item.id}
            href={`/news/${item.id}`}
            style={isNew ? { animationDelay: `${Math.min(newItemIdx!, 12) * 40}ms` } : undefined}
            className={cn(
              "relative flex items-stretch bg-card border border-border rounded-xl overflow-hidden hover:bg-accent/30 transition-colors",
              isNew && "animate-in fade-in-0 slide-in-from-top-3 [animation-fill-mode:backwards] duration-300",
            )}
          >
            <div className="w-1 shrink-0" style={{ backgroundColor: seriesColor }} />
            <div className="flex-1 min-w-0 flex gap-3 p-3">
              <div className="flex-1 min-w-0 flex flex-col gap-1.5">
                <div className="flex items-center gap-2">
                  <span
                    className="font-display text-[10px] font-bold uppercase px-1.5 py-0.5 rounded tracking-wider"
                    style={{ color: seriesColor, backgroundColor: `${seriesColor}20` }}
                  >
                    {seriesName}
                  </span>
                  <span suppressHydrationWarning className="font-mono text-[10px] text-muted-foreground">
                    {timeAgo(item.publishedAt, t)}
                  </span>
                </div>
                <p className="text-sm font-semibold leading-snug line-clamp-2">{item.title}</p>
                {item.summary && (
                  <p className="text-[11px] text-muted-foreground leading-snug line-clamp-1">
                    {item.summary}
                  </p>
                )}
              </div>
              {item.imageUrl && (
                <div className="shrink-0 w-20 h-16 rounded-lg overflow-hidden bg-muted relative">
                  <Image src={item.imageUrl} alt="" fill sizes="80px" className="object-cover" />
                </div>
              )}
            </div>
          </Link>
        );
      })}
    </div>
  );
}
