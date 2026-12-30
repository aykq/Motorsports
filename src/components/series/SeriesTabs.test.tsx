import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

const link = vi.hoisted(() => ({ pending: "" }));
vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("next/link", async () => {
  const { createContext, useContext } = await import("react");
  const Href = createContext("");
  return {
    default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <Href value={href}><a href={href} {...rest}>{children}</a></Href>,
    useLinkStatus: () => ({ pending: useContext(Href) === link.pending }),
  };
});

import { SeriesTabs } from "./SeriesTabs";
import { getSeriesConfig } from "@/lib/series-config";

afterEach(cleanup);

it("links the overview to the home page and marks the open tab", () => {
  render(<SeriesTabs config={getSeriesConfig("f1")!} active="drivers" showNonF1Series={false} />);

  expect(screen.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/", "/f1/schedule", "/f1/standings", "/f1/drivers", "/f1/teams", "/f1/circuits"]);
  expect(document.querySelector('[aria-current="page"]')?.getAttribute("href")).toBe("/f1/drivers");
});

it("highlights the pressed tab before its page arrives", () => {
  link.pending = "/f1/teams";
  render(<SeriesTabs config={getSeriesConfig("f1")!} active="drivers" showNonF1Series={false} />);

  expect(document.querySelector('a[href="/f1/teams"] [data-tab-pending]')?.className).toContain("font-semibold");
  expect(document.querySelectorAll("[data-tab-pending]")).toHaveLength(1);
});
