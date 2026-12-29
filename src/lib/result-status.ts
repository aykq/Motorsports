export function classifyStatus(status: string, gap?: string) {
  const s = status.toLowerCase().trim();
  // Lapped: "+1 Lap", "+2 Laps" (Jolpica); "Lapped"; or gap "+1 Lap" (scraper)
  const isLapped =
    s === "lapped" ||
    (s.startsWith("+") && s.includes("lap")) ||
    (gap != null && /^\+?\d+\s*(lap|laps)$/i.test(gap.trim()));
  const isDNS =
    s === "did not start" || s === "withdrew" || s === "dns" || s === "withdrawn";
  const isFinished = s === "finished" || isLapped;
  const isDNF = !isFinished && !isDNS;
  // isRed: ONLY for DNF and DNS — never for lapped or time gaps
  // Secondary guard: anything whose status starts with "+" is not red (covers all Jolpica lapped/gap formats)
  const isRed = (isDNF || isDNS) && !status.startsWith("+");
  return { isLapped, isDNS, isDNF, isFinished, isOut: isDNF || isDNS, isRed };
}

/** The short label of a driver who has no finishing position, or null for everyone who was classified, lapped cars included. */
export function outLabel(status: string, gap?: string): "DNS" | "DSQ" | "DNF" | null {
  if (!status || status.startsWith("+")) return null;
  const { isDNS, isFinished } = classifyStatus(status, gap);
  if (isFinished) return null;
  if (isDNS) return "DNS";
  return /disq|exclu|^dsq$/i.test(status) ? "DSQ" : "DNF";
}
