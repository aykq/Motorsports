import { afterEach, expect, it } from "vitest";
import { clickedAddress, isOpen } from "./navigation-target";

afterEach(() => { document.body.innerHTML = ""; });

function click(href: string, inApp = true) {
  document.body.innerHTML = `<a href="${href}"><span>go</span></a>`;
  const event = new MouseEvent("click", { bubbles: true, cancelable: true });
  let address: URL | null = null;
  const read = (e: MouseEvent) => { if (inApp) e.preventDefault(); address = clickedAddress(e); e.preventDefault(); };
  document.body.addEventListener("click", read, { once: true });
  document.querySelector("span")!.dispatchEvent(event);
  return (address as URL | null)?.pathname ?? null;
}

it("reads only clicks that open a page inside the app", () => {
  expect(click("/f1/teams")).toBe("/f1/teams");
  expect(click("/f1/teams", false)).toBeNull();
  expect(click("https://example.com/f1/teams")).toBeNull();
  expect(isOpen(new URL(window.location.href))).toBe(true);
  expect(isOpen(new URL("?year=2025", window.location.href))).toBe(false);
});
