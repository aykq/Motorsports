"use client";

import { useLayoutEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { canAnimate, EASE } from "@/lib/motion";

const lastItem = new Map<string, HTMLElement>();
const lerp = (from: number, to: number, t: number) => from + (to - from) * t;

/** Both edges travel separately: the leading one runs ahead, so the pill stretches like a slipstream. */
function stretched(from: number, fromSize: number, size: number): [shift: number, scale: number] {
  const ahead = 0.9;
  const behind = 0.45;
  const start = lerp(from, 0, from > 0 ? ahead : behind);
  const end = lerp(from + fromSize, size, from > 0 ? behind : ahead);
  return [start, (end - start) / size];
}

/**
 * Highlight for the chosen item of a menu. Render it as a direct child of that item, which must be
 * `relative`, inside an `isolate` container. It glides over from the item chosen before in the same group.
 */
export function GlidePill({ group, className, style, children }: { group: string; className?: string; style?: React.CSSProperties; children?: React.ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const pill = ref.current;
    const item = pill?.parentElement;
    if (!pill || !item) return;
    const previous = lastItem.get(group);
    lastItem.set(group, item);
    if (!previous || previous === item || !previous.isConnected || !canAnimate(pill)) return;
    const from = previous.getBoundingClientRect();
    const to = item.getBoundingClientRect();
    if (!from.width || !to.width) return;
    const dx = from.left - to.left;
    const dy = from.top - to.top;
    const [mx, sx] = stretched(dx, from.width, to.width);
    const [my, sy] = stretched(dy, from.height, to.height);
    pill.animate(
      [
        { transform: `translate3d(${dx}px, ${dy}px, 0) scale(${from.width / to.width}, ${from.height / to.height})`, easing: "cubic-bezier(0.4, 0, 0.6, 1)" },
        { transform: `translate3d(${mx}px, ${my}px, 0) scale(${sx}, ${sy})`, easing: EASE, offset: 0.35 },
        { transform: "none" },
      ],
      { duration: 420 }
    );
  }, [group]);

  return (
    <span ref={ref} aria-hidden data-glide-pill className={cn("absolute inset-0 -z-10 origin-top-left pointer-events-none", className)} style={style}>
      {children}
    </span>
  );
}
