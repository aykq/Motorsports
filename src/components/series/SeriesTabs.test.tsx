import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("next/link", () => ({ default: ({ children, ...rest }: React.ComponentProps<"a">) => <a {...rest}>{children}</a> }));

import { SeriesTabs } from "./SeriesTabs";
import { getSeriesConfig } from "@/lib/series-config";

afterEach(cleanup);

it("links the overview to the home page and marks the open tab", () => {
  render(<SeriesTabs config={getSeriesConfig("f1")!} active="drivers" showNonF1Series={false} />);

  expect(screen.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/", "/f1/schedule", "/f1/standings", "/f1/drivers", "/f1/teams", "/f1/circuits"]);
  expect(document.querySelector('[aria-current="page"]')?.getAttribute("href")).toBe("/f1/drivers");
});

it("highlights only the open tab", () => {
  const { rerender } = render(<SeriesTabs config={getSeriesConfig("f1")!} active="drivers" showNonF1Series={false} />);
  rerender(<SeriesTabs config={getSeriesConfig("f1")!} active="teams" showNonF1Series={false} />);

  expect([...document.querySelectorAll("[data-glide-pill]")].map((el) => el.parentElement?.getAttribute("href"))).toEqual(["/f1/teams"]);
});
