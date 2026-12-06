// Lengths as the side panel shows them: stored in points (72 to the inch),
// shown and typed in inches to two decimals.

const PER_INCH = 72;

/** Points as inches, to two decimals: 36 is "0.50". */
export function inchesText(points: number): string {
  return (points / PER_INCH).toFixed(2);
}

/** Inches typed in (a trailing "in" is allowed) as points; null when it is not a number. */
export function pointsFromInches(text: string): number | null {
  const cleaned = text.trim().replace(/\s*(in|inch|inches|")$/i, "");
  if (cleaned === "") return null;
  const value = Number(cleaned);
  return Number.isFinite(value) ? value * PER_INCH : null;
}
