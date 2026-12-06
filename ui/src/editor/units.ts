// Lengths as the side panel shows them: stored in points (72 to the inch),
// shown and typed in inches to two decimals.

const PER_INCH = 72;

/** Points as inches, to two decimals: 36 is "0.50". */
export function inchesText(points: number): string {
  return (points / PER_INCH).toFixed(2);
}

/** A plain decimal: an optional sign, digits, and a point or comma; no exponent, hex or separators. */
const DECIMAL = /^[+-]?(\d+([.,]\d*)?|[.,]\d+)$/;

/** Inches typed in (a trailing "in" is allowed, and a decimal comma) as points; null when it is not a plain number. */
export function pointsFromInches(text: string): number | null {
  const cleaned = text.trim().replace(/\s*(in|inch|inches|")$/i, "");
  if (!DECIMAL.test(cleaned)) return null;
  const value = Number(cleaned.replace(",", "."));
  return Number.isFinite(value) ? value * PER_INCH : null;
}
