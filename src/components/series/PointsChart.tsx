"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import type { PointsLine, PointsProgress } from "@/lib/points-progress";

const HEIGHT = 240;
const LABEL_GAP = 13;
const DEFAULT_COUNT = 5;
const MAX_SELECTED = 8;
const dashOf = (line: PointsLine) => [undefined, "5 4", "1.5 4"][Math.min(line.teamIndex, 2)];

function tickStep(max: number): number {
  return [5, 10, 25, 50, 100, 200].find((step) => max / step <= 5) ?? 500;
}

/** Keeps labels in order and apart, inside the plot height. */
export function spreadLabels(ys: number[], height = HEIGHT, gap = LABEL_GAP): number[] {
  const order = ys.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y);
  order.forEach((l, k) => { if (k) l.y = Math.max(l.y, order[k - 1].y + gap); });
  for (let k = order.length - 1, limit = height; k >= 0; k--, limit = order[k + 1].y - gap) order[k].y = Math.min(order[k].y, limit);
  const out = [...ys];
  order.forEach(({ y, i }) => { out[i] = y; });
  return out;
}

function LineKey({ line }: { line: PointsLine }) {
  return (
    <svg width="16" height="4" className="shrink-0" aria-hidden>
      <line x1="0" x2="16" y1="2" y2="2" stroke={line.color} strokeWidth="2.5" strokeDasharray={dashOf(line)} />
    </svg>
  );
}

export function PointsChart({ rounds, lines }: PointsProgress) {
  const t = useTranslations("standingsPage");
  const [selected, setSelected] = useState(() => lines.slice(0, DEFAULT_COUNT).map((l) => l.id));
  const [active, setActive] = useState<number | null>(null);

  const last = rounds.length - 1;
  const at = active ?? last;
  const shown = lines.filter((l) => selected.includes(l.id));
  const highest = Math.max(1, ...lines.flatMap((l) => l.points.map((p) => p ?? 0)));
  const step = tickStep(highest);
  const top = Math.ceil(highest / step) * step;
  const x = (i: number) => (i / last) * 100;
  const y = (points: number) => HEIGHT - (points / top) * HEIGHT;
  const path = (line: PointsLine) =>
    line.points.reduce((d, p, i) => (p === null ? d : `${d}${d ? "L" : "M"}${x(i)} ${y(p)}`), "");
  const endYs = shown.map((l) => y(l.points[last] ?? 0));
  const labelYs = spreadLabels(endYs);
  const xTicks = rounds.flatMap(({ round }, i) =>
    i === last || i === 0 || (round % 5 === 0 && last - i > 1) ? [{ round, i }] : []
  );
  const read = active === null ? [] : shown.flatMap((l) => { const points = l.points[at]; return points === null ? [] : [{ line: l, points }]; });
  const readYs = spreadLabels(read.map((r) => y(r.points)));
  const roundTitle = t("chartRound", { round: rounds[at].round, name: rounds[at].name });

  const follow = (e: React.PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    setActive(Math.max(0, Math.min(last, Math.round(((e.clientX - box.left) / box.width) * last))));
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    const next = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: last }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    setActive(Math.max(0, Math.min(last, next)));
  };
  const toggle = (id: string) =>
    setSelected((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : ids.length < MAX_SELECTED ? [...ids, id] : ids));

  return (
    <section className="rounded-xl border border-border bg-card p-4 space-y-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-display text-sm font-semibold">{t("chartTitle")}</h2>
        <p className="text-xs text-muted-foreground text-right">{roundTitle}</p>
      </div>

      <ul className="flex flex-wrap gap-x-4 gap-y-1.5">
        {shown.map((l) => (
          <li key={l.id} className="flex items-center gap-1.5 text-xs">
            <LineKey line={l} />
            <span className="text-muted-foreground">{l.code}</span>
            <span className="font-mono font-semibold tabular-nums min-w-[3ch]">{l.points[at] ?? "–"}</span>
          </li>
        ))}
      </ul>

      <div className="flex pt-2">
        <div className="relative w-10 shrink-0" style={{ height: HEIGHT }} aria-hidden>
          <svg width="12" height={HEIGHT} className="absolute right-0 top-0 overflow-visible">
            {read.map(({ line, points }, k) => (
              <line key={line.id} x1="1" x2="12" y1={readYs[k]} y2={y(points)} stroke={line.color} strokeWidth="1.5" />
            ))}
          </svg>
          {read.map(({ line, points }, k) => (
            <span key={line.id} data-reading className="absolute right-3.5 -translate-y-1/2 font-mono text-[10px] font-semibold leading-none tabular-nums" style={{ top: readYs[k] }}>{points}</span>
          ))}
          {active === null && Array.from({ length: top / step + 1 }, (_, k) => k * step).map((v) => (
            <span key={v} className="absolute right-2 -translate-y-1/2 font-mono text-[10px] text-muted-foreground" style={{ top: y(v) }}>{v}</span>
          ))}
        </div>

        <div className="flex-1 min-w-0">
          <div
            role="slider"
            tabIndex={0}
            aria-label={t("chartTitle")}
            aria-valuemin={1}
            aria-valuemax={rounds.length}
            aria-valuenow={at + 1}
            aria-valuetext={`${roundTitle}: ${shown.map((l) => `${l.name} ${l.points[at] ?? 0}`).join(", ")}`}
            className="relative cursor-crosshair touch-pan-y rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
            style={{ height: HEIGHT }}
            onPointerDown={follow}
            onPointerMove={follow}
            onPointerLeave={(e) => e.pointerType === "mouse" && setActive(null)}
            onKeyDown={onKeyDown}
          >
            <svg viewBox={`0 0 100 ${HEIGHT}`} preserveAspectRatio="none" className="absolute inset-0 w-full h-full overflow-visible" aria-hidden>
              <g fill="none" strokeLinejoin="round">
                {Array.from({ length: top / step + 1 }, (_, k) => (
                  <line key={k} x1="0" x2="100" y1={y(k * step)} y2={y(k * step)} stroke="var(--border)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
                ))}
                {lines.filter((l) => !selected.includes(l.id)).map((l) => (
                  <path key={l.id} d={path(l)} stroke="var(--muted-foreground)" strokeOpacity="0.22" strokeWidth="1" vectorEffect="non-scaling-stroke" />
                ))}
                {read.map(({ line, points }) => (
                  <line key={line.id} x1="0" x2={x(at)} y1={y(points)} y2={y(points)} stroke={line.color} strokeOpacity="0.55" strokeWidth="1" strokeDasharray="2 3" vectorEffect="non-scaling-stroke" />
                ))}
                {active !== null && (
                  <line x1={x(at)} x2={x(at)} y1="0" y2={HEIGHT} stroke="var(--muted-foreground)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
                )}
                {[...shown].reverse().map((l) => (
                  <path key={l.id} d={path(l)} stroke={l.color} strokeWidth="2" strokeDasharray={dashOf(l)} vectorEffect="non-scaling-stroke" />
                ))}
              </g>
            </svg>
            {[...shown].reverse().map((l) => {
              const points = l.points[at];
              return points !== null && (
                <span
                  key={l.id}
                  aria-hidden
                  className="absolute w-2 h-2 rounded-full -translate-x-1/2 -translate-y-1/2 ring-2 ring-card"
                  style={{ left: `${x(at)}%`, top: y(points), backgroundColor: l.color }}
                />
              );
            })}
          </div>
          <div className="relative h-5 mt-1.5" aria-hidden>
            {xTicks.filter(({ i }) => active === null || Math.abs(i - at) > 1).map(({ round, i }) => (
              <span key={round} className="absolute -translate-x-1/2 font-mono text-[10px] text-muted-foreground" style={{ left: `${x(i)}%` }}>{round}</span>
            ))}
            {active !== null && (
              <span className="absolute -translate-x-1/2 rounded bg-foreground px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-tight text-background" style={{ left: `${x(at)}%` }}>{rounds[at].round}</span>
            )}
          </div>
        </div>

        <div className="relative w-12 shrink-0" style={{ height: HEIGHT }} aria-hidden>
          <svg width="14" height={HEIGHT} className="absolute left-1.5 top-0 overflow-visible">
            {shown.map((l, k) => (
              <line key={l.id} x1="0" x2="12" y1={endYs[k]} y2={labelYs[k]} stroke={l.color} strokeWidth="1" />
            ))}
          </svg>
          {shown.map((l, k) => (
            <span key={l.id} className="absolute left-[22px] -translate-y-1/2 font-mono text-[10px] font-semibold leading-none" style={{ top: labelYs[k] }}>{l.code}</span>
          ))}
        </div>
      </div>

      <details>
        <summary className="cursor-pointer text-xs font-semibold text-muted-foreground hover:text-foreground py-1">
          {t("chartPick", { max: MAX_SELECTED })}
        </summary>
        <div className="flex flex-wrap gap-1.5 pt-2">
          {lines.map((l) => {
            const on = selected.includes(l.id);
            return (
              <button
                key={l.id}
                onClick={() => toggle(l.id)}
                disabled={!on && selected.length >= MAX_SELECTED}
                aria-pressed={on}
                aria-label={l.name}
                title={l.name}
                className={cn(
                  "flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-default",
                  on ? "border-foreground/40 bg-muted" : "border-border text-muted-foreground hover:text-foreground"
                )}
              >
                {on && <LineKey line={l} />}
                {l.code}
              </button>
            );
          })}
        </div>
      </details>
    </section>
  );
}
