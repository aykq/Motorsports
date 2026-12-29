import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));

import { InstallPrompt } from "./InstallPrompt";

const DAY = 24 * 60 * 60 * 1000;

function offerInstall(outcome: "accepted" | "dismissed" = "dismissed") {
  const event = Object.assign(new Event("beforeinstallprompt"), { prompt: async () => {}, userChoice: Promise.resolve({ outcome }) });
  act(() => void window.dispatchEvent(event));
  act(() => void vi.advanceTimersByTime(3000));
}

const isShown = () => !!screen.queryByText("title");

function openPage(outcome?: "accepted" | "dismissed") {
  cleanup();
  render(<InstallPrompt />);
  offerInstall(outcome);
  return isShown();
}

async function press(label: string) {
  await act(async () => void fireEvent.click(screen.getByText(label)));
  act(() => void vi.advanceTimersByTime(500));
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.useFakeTimers();
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.stubGlobal("onbeforeinstallprompt", null);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("InstallPrompt", () => {
  it.each(["notNow", "install"])("stays away for 30 days after a refusal with %s, then asks once more", async (button) => {
    expect(openPage()).toBe(true);
    await press(button);

    offerInstall();
    expect(isShown()).toBe(false);
    sessionStorage.clear();
    expect(openPage()).toBe(false);

    vi.advanceTimersByTime(30 * DAY);
    expect(openPage()).toBe(true);
    await press(button);

    vi.advanceTimersByTime(365 * DAY);
    expect(openPage()).toBe(false);
  });

  it("never asks again once the app is installed", async () => {
    openPage("accepted");
    await press("install");

    vi.advanceTimersByTime(365 * DAY);
    expect(openPage()).toBe(false);
  });

  it("gives no manual hint where the browser itself decides when to offer the install", () => {
    render(<InstallPrompt />);
    act(() => void vi.advanceTimersByTime(10_000));

    expect(isShown()).toBe(false);
  });
});
