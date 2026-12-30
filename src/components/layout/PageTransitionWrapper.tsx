"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { SeriesTabs } from "@/components/series/SeriesTabs";
import { directionBetween, directionBetweenSeasons, enter, leave } from "@/lib/motion";
import { clickedAddress, isOpen, setNavigationTarget, usePendingPathname } from "@/lib/navigation-target";
import { seriesTabOf } from "@/lib/series-tabs";

const GIVE_UP_MS = 10_000;

type Address = { pathname: string; search: string };

/** Picking another season moves only what is below the picker. */
function moveBetween(from: Address, to: Address, root: HTMLElement | null) {
  const season = from.pathname === to.pathname ? directionBetweenSeasons(from.search, to.search) : 0;
  return {
    season: season !== 0,
    direction: season || directionBetween(from.pathname, to.pathname),
    menu: season ? root?.querySelector("[data-season-picker]") : null,
  };
}

export function PageTransitionWrapper({ showNonF1Series, children }: { showNonF1Series: boolean; children: React.ReactNode }) {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const pending = usePendingPathname();
  const content = useRef<HTMLDivElement>(null);
  const leaving = useRef<Animation[] | null>(null);
  const shown = useRef({ pathname, search });

  const current = seriesTabOf(pathname, showNonF1Series);
  const heading = pending ? seriesTabOf(pending, showNonF1Series) : null;
  const active = current && heading?.config.slug === current.config.slug ? heading.tab : current?.tab;

  useEffect(() => {
    let giveUp: ReturnType<typeof setTimeout> | undefined;
    const settle = () => {
      setNavigationTarget(null);
      leaving.current?.forEach((animation) => animation.cancel());
      leaving.current = null;
    };
    const onClick = (event: MouseEvent) => {
      const url = clickedAddress(event);
      if (!url) return;
      clearTimeout(giveUp);
      if (isOpen(url)) return settle();
      setNavigationTarget(url.pathname + url.search);
      if (!leaving.current) {
        const { direction, menu } = moveBetween(window.location, url, content.current);
        leaving.current = leave(content.current, direction, menu);
      }
      giveUp = setTimeout(settle, GIVE_UP_MS);
    };
    window.addEventListener("click", onClick);
    return () => {
      window.removeEventListener("click", onClick);
      clearTimeout(giveUp);
    };
  }, []);

  useLayoutEffect(() => {
    const before = shown.current;
    if (before.pathname === pathname && before.search === search) return;
    shown.current = { pathname, search };
    const wasLeaving = leaving.current !== null;
    leaving.current?.forEach((animation) => animation.cancel());
    leaving.current = null;
    setNavigationTarget(null);
    const { season, direction, menu } = moveBetween(before, { pathname, search }, content.current);
    if (before.pathname !== pathname || season || wasLeaving) enter(content.current, direction, menu);
  }, [pathname, search]);

  return (
    <>
      {pending && <div aria-hidden className="slow-page-line" />}
      {current && active && <SeriesTabs config={current.config} active={active} showNonF1Series={showNonF1Series} />}
      <div ref={content}>{children}</div>
    </>
  );
}
