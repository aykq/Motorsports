export const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
const ENTER_MS = 380;
const STAGGER_MS = 30;
const MAX_BLOCKS = 7;
const SHIFT = 32;

/** 1 when moving forward (new content arrives from the right), -1 when moving back, 0 when neither. */
export type Direction = -1 | 0 | 1;

const AREAS = ["", "series", "favorites", "news", "settings", "admin"];
const TABS = ["", "schedule", "standings", "drivers", "teams", "circuits"];

function place(pathname: string): [area: number, depth: number, tab: number] {
  const [first = "", second = "", ...rest] = pathname.split("/").filter(Boolean);
  const area = AREAS.indexOf(first);
  if (area > 0) return [area, second ? 1 : 0, 0];
  const tab = TABS.indexOf(second);
  return [0, rest.length || tab < 0 ? 1 : 0, rest.length ? 0 : tab];
}

export function directionBetween(from: string, to: string): Direction {
  const a = place(from);
  const b = place(to);
  const i = a.findIndex((v, k) => v !== b[k]);
  return i < 0 ? 0 : b[i] > a[i] ? 1 : -1;
}

const yearIn = (search: string) => Number(new URLSearchParams(search).get("year") ?? Infinity);

/** Seasons are listed newest first, so an older one lies to the right. No year means the latest. */
export function directionBetweenSeasons(from: string, to: string): Direction {
  return yearIn(to) < yearIn(from) ? 1 : yearIn(to) > yearIn(from) ? -1 : 0;
}

export function canAnimate(el: Element | null): el is HTMLElement {
  return el instanceof HTMLElement && typeof el.animate === "function" && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

const offset = (direction: Direction, distance: number) =>
  direction ? `translate3d(${direction * distance}px, 0, 0)` : `translate3d(0, ${distance / 2}px, 0)`;

/** The page's own sections, so they can arrive one after another. */
function blocksOf(root: HTMLElement): HTMLElement[] {
  let container = root;
  for (let i = 0; i < 2 && container.childElementCount === 1; i++) container = container.firstElementChild as HTMLElement;
  const top = root.getBoundingClientRect().top;
  const onScreen = ([...container.children] as HTMLElement[]).filter((el) => {
    if (!(el instanceof HTMLElement)) return false;
    const box = el.getBoundingClientRect();
    return box.height > 0 && (box.top - top < window.innerHeight || (box.top < window.innerHeight && box.bottom > 0));
  });
  return onScreen.length ? onScreen : [root];
}

/** The sections that follow a menu which itself stays in place. */
const blocksAfter = (root: HTMLElement, menu: Element) =>
  blocksOf(root).filter((el) => menu.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);

export function enter(root: HTMLElement | null, direction: Direction, menu?: Element | null) {
  if (!canAnimate(root)) return;
  (menu ? blocksAfter(root, menu) : blocksOf(root)).forEach((el, i) => {
    el.animate([{ opacity: 0, transform: offset(direction, SHIFT) }, { transform: "none" }], {
      duration: ENTER_MS,
      delay: Math.min(i, MAX_BLOCKS) * STAGGER_MS,
      easing: EASE,
      fill: "backwards",
    });
  });
}

export function leave(root: HTMLElement | null, direction: Direction, menu?: Element | null): Animation[] {
  if (!canAnimate(root)) return [];
  return (menu ? blocksAfter(root, menu) : [root]).map((el) =>
    el.animate([{}, { opacity: 0.35, transform: offset(direction ? (-direction as Direction) : 0, 12) }], {
      duration: 160,
      easing: "ease-out",
      fill: "forwards",
    })
  );
}
