import Link from "next/link";
import { cn } from "@/lib/utils";

interface SeasonPickerProps {
  basePath: string;
  seasons: number[];
  active: number;
  color: string;
}

export function SeasonPicker({ basePath, seasons, active, color }: SeasonPickerProps) {
  if (seasons.length < 2) return null;

  return (
    <div className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none]">
      {seasons.map((season) => {
        const isActive = season === active;
        return (
          <Link
            key={season}
            href={`${basePath}?year=${season}`}
            aria-current={isActive ? "page" : undefined}
            className={cn(
              "shrink-0 font-mono text-[11px] font-semibold px-3 py-1.5 rounded-full border transition-colors",
              isActive ? "text-white border-transparent" : "border-border text-muted-foreground hover:text-foreground"
            )}
            style={isActive ? { backgroundColor: color, borderColor: color } : undefined}
          >
            {season}
          </Link>
        );
      })}
    </div>
  );
}
