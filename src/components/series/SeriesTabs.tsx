"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { CalendarDays, Car, LayoutGrid, MapPin, Trophy, User, type LucideIcon } from "lucide-react";
import { GlidePill } from "@/components/motion/GlidePill";
import { seriesHome } from "@/lib/series-tabs";
import type { SeriesTabKey } from "@/lib/series-tabs";
import type { SeriesConfig } from "@/lib/series-config";

const ICONS: Record<SeriesTabKey, LucideIcon> = {
  overview: LayoutGrid,
  schedule: CalendarDays,
  standings: Trophy,
  drivers: User,
  teams: Car,
  circuits: MapPin,
};
const TABS = Object.keys(ICONS) as SeriesTabKey[];

function TabLabel({ tab, active }: { tab: SeriesTabKey; active: boolean }) {
  const t = useTranslations("seriesPage");
  const Icon = ICONS[tab];

  return (
    <span
      className={`flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 px-0.5 sm:px-3 py-1.5 text-[9px] min-[360px]:text-[10px] sm:text-xs font-medium whitespace-nowrap transition-colors duration-200 ${
        active ? "text-[var(--tab)]" : "text-muted-foreground hover:text-foreground"
      }`}
    >
      <Icon className="shrink-0 w-4 h-4 sm:w-3.5 sm:h-3.5 md:hidden lg:block" />
      <span className="sm:hidden">{t(`tabsShort.${tab}`)}</span>
      <span className="hidden sm:inline">{t(tab)}</span>
    </span>
  );
}

export function SeriesTabs({ config, active, showNonF1Series }: { config: SeriesConfig; active: SeriesTabKey; showNonF1Series: boolean }) {
  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 pt-6 space-y-4">
      <h1 className="font-display text-2xl font-bold tracking-tight leading-tight">{config.name}</h1>
      <nav
        aria-label={config.name}
        className="isolate grid grid-cols-6 sm:flex gap-0.5 sm:gap-1 bg-card/60 border border-border rounded-xl p-1"
        style={{ "--tab": config.color } as React.CSSProperties}
      >
        {TABS.map((tab) => (
          <Link
            key={tab}
            href={tab === "overview" ? seriesHome(config.slug, showNonF1Series) : `/${config.slug}/${tab}`}
            aria-current={tab === active ? "page" : undefined}
            className="relative min-w-0 sm:flex-auto rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {tab === active && <GlidePill group="series-tabs" className="rounded-lg bg-[color-mix(in_oklch,var(--tab)_16%,transparent)]" />}
            <TabLabel tab={tab} active={tab === active} />
          </Link>
        ))}
      </nav>
    </div>
  );
}
