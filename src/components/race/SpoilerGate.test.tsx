import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));

import { SpoilerGate } from "./SpoilerGate";

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe("SpoilerGate", () => {
  it("shows the content when there is nothing to hide", () => {
    render(<SpoilerGate spoilerKey={null}>VER P1</SpoilerGate>);

    expect(screen.getByText("VER P1")).toBeTruthy();
  });

  it("opens every block of the same result at once and stays open", () => {
    const page = (
      <>
        <SpoilerGate spoilerKey="f1-2027-1-race">podium</SpoilerGate>
        <SpoilerGate spoilerKey="f1-2027-1-race">standings</SpoilerGate>
        <SpoilerGate spoilerKey="f1-2027-1-qualifying">grid</SpoilerGate>
      </>
    );
    const { unmount } = render(page);
    expect(screen.queryByText(/podium|standings|grid/)).toBeNull();

    fireEvent.click(screen.getAllByRole("button")[0]);
    expect(document.body.textContent).toMatch(/podium.*standings/);
    expect(screen.queryByText("grid")).toBeNull();

    unmount();
    render(page);
    expect(document.body.textContent).toContain("podium");
  });

  it("stays closed when the stored value is broken", () => {
    localStorage.setItem("mshub:revealed-results", "{oops");
    render(<SpoilerGate spoilerKey="f1-2027-1-race">podium</SpoilerGate>);

    expect(screen.queryByText("podium")).toBeNull();
  });
});
