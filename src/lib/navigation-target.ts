import { useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";

let target: string | null = null;
const listeners = new Set<() => void>();

export function setNavigationTarget(address: string | null) {
  if (target === address) return;
  target = address;
  listeners.forEach((notify) => notify());
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => void listeners.delete(notify);
}

/** Path and query of the link just pressed, until its page arrives. */
export function usePendingAddress(): string | null {
  return useSyncExternalStore(subscribe, () => target, () => null);
}

export function usePendingPathname(): string | null {
  return usePendingAddress()?.split("?")[0] ?? null;
}

/** Where the user is heading, so menus can react to the press instead of waiting for the page. */
export function useTargetPathname(): string {
  const pathname = usePathname();
  return usePendingPathname() ?? pathname;
}

/** The in-app address a click is about to open, or null when it opens nothing here. */
export function clickedAddress(event: MouseEvent): URL | null {
  // Next's Link cancels the browser's own navigation, which is how an in-app one is recognised.
  if (!event.defaultPrevented || !(event.target instanceof Element)) return null;
  const anchor = event.target.closest<HTMLAnchorElement>("a[href]");
  if (!anchor || anchor.target === "_blank") return null;
  const url = new URL(anchor.href);
  return url.origin === window.location.origin ? url : null;
}

export function isOpen(url: URL): boolean {
  return url.pathname + url.search === window.location.pathname + window.location.search;
}
