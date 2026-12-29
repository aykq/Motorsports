import type { Driver } from "@/types/series";

const normalize = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

/**
 * Matches by last name, not car number: until the first race of a season the stored roster still has
 * last year's numbers, and the champion's #1 moves to another driver.
 */
export function matchDriver(roster: Driver[], scrapedName: string, number: number | undefined): Driver | undefined {
  const name = normalize(scrapedName);
  const sameName = roster.filter((d) => {
    const last = normalize(d.lastName);
    return last !== "" && (name === last || name.endsWith(` ${last}`));
  });
  return sameName.length > 1 ? sameName.find((d) => d.number === number) : sameName[0];
}
