"use client";

import { usePathname } from "next/navigation";
import { SeriesTabs } from "@/components/series/SeriesTabs";
import { seriesTabOf } from "@/lib/series-tabs";

export function PageTransitionWrapper({ showNonF1Series, children }: { showNonF1Series: boolean; children: React.ReactNode }) {
  const pathname = usePathname();
  const current = seriesTabOf(pathname, showNonF1Series);

  return (
    <>
      {current && <SeriesTabs config={current.config} active={current.tab} showNonF1Series={showNonF1Series} />}
      <div
        key={current ? "tabs" : pathname}
        data-tab-content={current ? "" : undefined}
        className={current ? undefined : "animate-in fade-in slide-in-from-bottom-3 duration-300"}
      >
        {children}
      </div>
    </>
  );
}
