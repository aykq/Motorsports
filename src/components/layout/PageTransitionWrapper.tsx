"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { SeriesTabs } from "@/components/series/SeriesTabs";
import { directionBetween, enter, leave } from "@/lib/motion";
import { clickedAddress, setNavigationTarget, usePendingPathname } from "@/lib/navigation-target";
import { seriesTabOf } from "@/lib/series-tabs";

const GIVE_UP_MS = 10_000;

export function PageTransitionWrapper({ showNonF1Series, children }: { showNonF1Series: boolean; children: React.ReactNode }) {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const pending = usePendingPathname();
  const content = useRef<HTMLDivElement>(null);
  const leaving = useRef<Animation | null>(null);
  const shown = useRef({ pathname, search });

  const current = seriesTabOf(pathname, showNonF1Series);
  const heading = pending ? seriesTabOf(pending, showNonF1Series) : null;
  const active = current && heading?.config.slug === current.config.slug ? heading.tab : current?.tab;

  useEffect(() => {
    let giveUp: ReturnType<typeof setTimeout> | undefined;
    const onClick = (event: MouseEvent) => {
      const url = clickedAddress(event);
      if (!url) return;
      setNavigationTarget(url.pathname);
      leaving.current ??= leave(content.current, directionBetween(window.location.pathname, url.pathname));
      clearTimeout(giveUp);
      giveUp = setTimeout(() => {
        setNavigationTarget(null);
        leaving.current?.cancel();
        leaving.current = null;
      }, GIVE_UP_MS);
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
    leaving.current?.cancel();
    leaving.current = null;
    setNavigationTarget(null);
    if (before.pathname !== pathname || wasLeaving) enter(content.current, directionBetween(before.pathname, pathname));
  }, [pathname, search]);

  return (
    <>
      {pending && <div aria-hidden className="slow-page-line" />}
      {current && active && <SeriesTabs config={current.config} active={active} showNonF1Series={showNonF1Series} />}
      <div ref={content}>{children}</div>
    </>
  );
}
