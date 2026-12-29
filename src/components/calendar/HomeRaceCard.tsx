import Link from "next/link";
import { Countdown } from "@/components/race/Countdown";
import type { Race } from "@/types/series";

interface HomeRaceCardProps {
  race: Race;
  slug: string;
  color: string;
  label: string;
}

export function HomeRaceCard({ race, slug, color, label }: HomeRaceCardProps) {
  return (
    <Link
      href={`/${slug}/circuits/${race.circuitId}`}
      className="flex items-center justify-between gap-3 flex-wrap bg-card rounded-xl border border-border border-l-4 p-4 hover:bg-accent/30 transition-colors"
      style={{ borderLeftColor: color }}
    >
      <div className="min-w-0">
        <p className="font-display text-[11px] font-semibold uppercase tracking-wide" style={{ color }}>{label}</p>
        <p className="text-sm font-semibold truncate">{race.name}</p>
        <p className="text-xs text-muted-foreground truncate">{race.circuitName}</p>
      </div>
      <Countdown targetDate={race.date} compact />
    </Link>
  );
}
