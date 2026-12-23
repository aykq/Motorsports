const ENDURANCE_SPEED_KMH = 180;

// "24 Hours of Le Mans" → 24, "Qatar 1812 km" → 10, no length in the name → null
export function raceDurationHours(raceName: string): number | null {
  const hours = raceName.match(/(\d+)\s*hour/i);
  if (hours) return parseInt(hours[1], 10);
  const km = raceName.match(/(\d+)\s*km\b/i);
  if (km) return Math.round(parseInt(km[1], 10) / ENDURANCE_SPEED_KMH);
  return null;
}
