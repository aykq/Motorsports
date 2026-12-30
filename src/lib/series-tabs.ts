import { getSeriesConfig, type SeriesConfig } from "@/lib/series-config";

const TAB_KEYS = ["overview", "schedule", "standings", "drivers", "teams", "circuits"] as const;
export type SeriesTabKey = (typeof TAB_KEYS)[number];

/** The F1 overview is the home page while the other series are hidden. */
export function seriesHome(slug: string, showNonF1Series: boolean): string {
  return slug === "f1" && !showNonF1Series ? "/" : `/${slug}`;
}

/** The series and tab a path shows, or null for pages without the tab bar. */
export function seriesTabOf(pathname: string, showNonF1Series: boolean): { config: SeriesConfig; tab: SeriesTabKey } | null {
  const [slug = "", tab = "overview", ...rest] = pathname === "/" && !showNonF1Series ? ["f1"] : pathname.split("/").filter(Boolean);
  const config = getSeriesConfig(slug);
  const known = TAB_KEYS.find((key) => key === tab);
  return config?.available && known && !rest.length ? { config, tab: known } : null;
}
