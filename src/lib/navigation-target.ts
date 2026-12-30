import { useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";

let target: string | null = null;
const listeners = new Set<() => void>();

export function setNavigationTarget(pathname: string | null) {
  if (target === pathname) return;
  target = pathname;
  listeners.forEach((notify) => notify());
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => void listeners.delete(notify);
}

/** The path of the link just pressed, until its page arrives. */
export function usePendingPathname(): string | null {
  return useSyncExternalStore(subscribe, () => target, () => null);
}

/** Where the user is heading, so menus can react to the press instead of waiting for the page. */
export function useTargetPathname(): string {
  const pathname = usePathname();
  return usePendingPathname() ?? pathname;
}

/** The in-app address a click is about to open, or null when it opens nothing new here. */
export function clickedAddress(event: MouseEvent): URL | null {
  // Next's Link cancels the browser's own navigation, which is how an in-app one is recognised.
  if (!event.defaultPrevented || !(event.target instanceof Element)) return null;
  const anchor = event.target.closest<HTMLAnchorElement>("a[href]");
  if (!anchor || anchor.target === "_blank") return null;
  const url = new URL(anchor.href);
  const here = window.location;
  return url.origin === here.origin && url.pathname + url.search !== here.pathname + here.search ? url : null;
}
