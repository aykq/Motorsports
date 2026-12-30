"use client";

import Link from "next/link";
import { GlidePill } from "@/components/motion/GlidePill";
import { usePendingAddress } from "@/lib/navigation-target";
import { cn } from "@/lib/utils";

interface SeasonPickerProps {
  basePath: string;
  seasons: number[];
  active: number;
  color: string;
}

export function SeasonPicker({ basePath, seasons, active, color }: SeasonPickerProps) {
  const pending = usePendingAddress();
  if (seasons.length < 2) return null;
  const chosen = seasons.find((season) => pending === `${basePath}?year=${season}`) ?? active;

  return (
    <div data-season-picker className="isolate flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none]">
      {seasons.map((season) => {
        const isActive = season === chosen;
        return (
          <Link
            key={season}
            href={`${basePath}?year=${season}`}
            aria-current={isActive ? "page" : undefined}
            className={cn(
              "relative shrink-0 font-mono text-[11px] font-semibold px-3 py-1.5 rounded-full border transition-colors duration-200",
              isActive ? "text-white border-transparent" : "border-border text-muted-foreground hover:text-foreground"
            )}
          >
            {isActive && <GlidePill group={`season:${basePath}`} className="-inset-px rounded-full" style={{ backgroundColor: color }} />}
            {season}
          </Link>
        );
      })}
    </div>
  );
}
