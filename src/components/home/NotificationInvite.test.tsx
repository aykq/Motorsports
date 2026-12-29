import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));

import { NotificationInvite } from "./NotificationInvite";

const sub = { endpoint: "https://push.example/a", toJSON: () => ({ keys: { p256dh: "p", auth: "a" } }) };
const getSubscription = vi.fn();
const requestPermission = vi.fn();
const fetchMock = vi.fn();

beforeEach(() => {
  localStorage.clear();
  getSubscription.mockReset().mockResolvedValue(null);
  requestPermission.mockReset().mockResolvedValue("granted");
  fetchMock.mockReset().mockResolvedValue({ ok: true, status: 200, json: async () => ({}) });
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("PushManager", class {});
  vi.stubGlobal("Notification", { permission: "default", requestPermission });
  vi.stubGlobal("fetch", fetchMock);
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: { ready: Promise.resolve({ pushManager: { getSubscription, subscribe: async () => sub } }) },
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

describe("NotificationInvite", () => {
  it("subscribes to F1 with the first click, before permission was ever given", async () => {
    render(<NotificationInvite />);
    fireEvent.click(await screen.findByText("enable"));

    expect(await screen.findByText("enabled")).toBeTruthy();
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ endpoint: sub.endpoint, seriesEnabled: ["f1"] });
  });

  it.each([
    ["the permission is refused", () => requestPermission.mockResolvedValue("default")],
    ["the server refuses", () => fetchMock.mockResolvedValue({ ok: false, status: 403 })],
  ])("says so when %s", async (_label, arrange) => {
    arrange();
    render(<NotificationInvite />);
    fireEvent.click(await screen.findByText("enable"));

    expect(await screen.findByText("failed")).toBeTruthy();
  });

  it("stays away after it is dismissed", async () => {
    const { unmount } = render(<NotificationInvite />);
    fireEvent.click(await screen.findByText("dismiss"));
    expect(screen.queryByText("title")).toBeNull();

    unmount();
    render(<NotificationInvite />);
    await settle();
    expect(screen.queryByText("title")).toBeNull();
  });

  it("is not shown on a device that is already subscribed", async () => {
    getSubscription.mockResolvedValue(sub);
    render(<NotificationInvite />);
    await settle();

    expect(screen.queryByText("title")).toBeNull();
  });
});
