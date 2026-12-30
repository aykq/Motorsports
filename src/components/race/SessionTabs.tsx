"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { GlidePill } from "@/components/motion/GlidePill";
import { enter } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { SpoilerGate } from "@/components/race/SpoilerGate";
import { PracticeSection, type PracticeLabels } from "@/components/race/PracticeSection";
import { QualifyingSection, type QualifyingLabels } from "@/components/race/QualifyingSection";
import { RaceResultsSection, type RaceLabels } from "@/components/race/RaceResultsSection";
import type {
  PracticeDriverResult,
  QualifyingDriverResult,
  RaceResult,
  TireStint,
  RaceControlEvent,
  Standing,
} from "@/types/series";

type TabType = "practice1" | "practice2" | "practice3" | "sprintQuali" | "sprint" | "qualifying" | "race";

export interface SessionTab {
  type: TabType;
  shortLabel: string;
  fullLabel: string;
}

interface Props {
  tabs: SessionTab[];
  defaultTab: TabType;
  practice1Results: PracticeDriverResult[];
  practice2Results: PracticeDriverResult[];
  practice3Results: PracticeDriverResult[];
  qualifyingResults: QualifyingDriverResult[];
  sprintQualiResults: QualifyingDriverResult[];
  sprintResults: RaceResult[];
  raceResults: RaceResult[];
  tireStints: TireStint[];
  raceControl: RaceControlEvent[];
  raceControlTr: string[];
  driverStandingsAfter: Standing[];
  teamStandingsAfter: Standing[];
  slug: string;
  practiceLabels: PracticeLabels;
  qualifyingLabels: QualifyingLabels;
  raceLabels: RaceLabels;
  spoilerKeys: Partial<Record<TabType, string | null>>;
}

export function SessionTabs({
  tabs,
  defaultTab,
  practice1Results,
  practice2Results,
  practice3Results,
  qualifyingResults,
  sprintQualiResults,
  sprintResults,
  raceResults,
  tireStints,
  raceControl,
  raceControlTr,
  driverStandingsAfter,
  teamStandingsAfter,
  slug,
  practiceLabels,
  qualifyingLabels,
  raceLabels,
  spoilerKeys,
}: Props) {
  const [active, setActive] = useState<TabType>(defaultTab);
  const content = useRef<HTMLDivElement>(null);
  const activeIndex = tabs.findIndex((t) => t.type === active);
  const shownIndex = useRef(activeIndex);

  useLayoutEffect(() => {
    if (shownIndex.current === activeIndex) return;
    enter(content.current, activeIndex > shownIndex.current ? 1 : -1);
    shownIndex.current = activeIndex;
  }, [activeIndex]);

  if (!tabs.length) return null;

  const activeTab = tabs.find((t) => t.type === active) ?? tabs[tabs.length - 1]!;

  const practiceData: Record<string, PracticeDriverResult[]> = {
    practice1: practice1Results,
    practice2: practice2Results,
    practice3: practice3Results,
  };

  const isPractice = active === "practice1" || active === "practice2" || active === "practice3";

  return (
    <div className="space-y-4">
      {/* Segmented tab bar */}
      <div className="overflow-x-auto -mx-4 px-4 [scrollbar-width:thin] [scrollbar-color:theme(colors.border)_transparent]">
        <div className="isolate inline-flex items-center gap-0.5 bg-muted/70 p-1 rounded-xl min-w-max">
          {tabs.map((tab) => (
            <button
              key={tab.type}
              onClick={() => setActive(tab.type)}
              className={cn(
                "relative font-display uppercase px-3.5 py-1.5 rounded-lg text-[11px] font-bold tracking-widest whitespace-nowrap transition-colors duration-200 outline-none focus-visible:ring-2 focus-visible:ring-ring",
                active === tab.type
                  ? "text-foreground"
                  : "text-muted-foreground hover:text-foreground/80"
              )}
            >
              {active === tab.type && (
                <GlidePill group="session-tabs" className="rounded-lg bg-background shadow-sm" />
              )}
              <span className="relative">{tab.shortLabel}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Content */}
      <div key={active} ref={content}>
        <SpoilerGate spoilerKey={spoilerKeys[active] ?? null}>
        {isPractice && (
          <PracticeSection
            sessionLabel={activeTab.fullLabel}
            results={practiceData[active] ?? []}
            labels={practiceLabels}
            slug={slug}
          />
        )}

        {active === "sprint" && (
          <RaceResultsSection
            results={sprintResults}
            tireStints={[]}
            raceControl={[]}
            raceControlTr={[]}
            driverStandingsAfter={[]}
            teamStandingsAfter={[]}
            labels={raceLabels}
            slug={slug}
          />
        )}

        {(active === "qualifying" || active === "sprintQuali") && (
          <div className="space-y-3">
            <h2 className="font-display text-xs font-semibold text-muted-foreground tracking-wide">
              {active === "sprintQuali" ? activeTab.fullLabel : qualifyingLabels.qualifyingResults}
            </h2>
            <QualifyingSection
              results={active === "sprintQuali" ? sprintQualiResults : qualifyingResults}
              labels={qualifyingLabels}
              slug={slug}
              sprint={active === "sprintQuali"}
            />
          </div>
        )}

        {active === "race" && (
          <RaceResultsSection
            results={raceResults}
            tireStints={tireStints}
            raceControl={raceControl}
            raceControlTr={raceControlTr}
            driverStandingsAfter={driverStandingsAfter}
            teamStandingsAfter={teamStandingsAfter}
            labels={raceLabels}
            slug={slug}
          />
        )}
        </SpoilerGate>
      </div>
    </div>
  );
}
