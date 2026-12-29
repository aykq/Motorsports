import { Skeleton } from "@/components/ui/skeleton";
import { RaceCardSkeleton, SeriesHeroSkeleton } from "@/components/ui/skeletons";

export default function CalendarLoading() {
  return (
    <div className="max-w-3xl mx-auto px-4 pt-4 pb-24 space-y-6">
      <Skeleton className="h-7 w-32" />
      <SeriesHeroSkeleton />
      <div className="space-y-3">
        {Array.from({ length: 7 }).map((_, i) => (
          <RaceCardSkeleton key={i} />
        ))}
      </div>
    </div>
  );
}
