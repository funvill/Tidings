// Text shown by the print checks: each problem's sentence, the Checks button
// in the top bar, the Checks panel and the export dialog's list of warnings.

import type { Check, CheckLevel, Finding, Place } from "../book/checks";
import { paperLabels } from "./book";

const count = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

/** "page 12" or "the cover". */
function on(place: Place): string {
  return place === "cover" ? "the cover" : `page ${place}`;
}

/** "Page 12" or "The cover", to start a sentence. */
function startOn(place: Place): string {
  return place === "cover" ? "The cover" : `Page ${place}`;
}

/** "“a”", "“a” and “b”", "“a”, “b” and “c”". */
function quoted(chars: string[]): string {
  const q = chars.map((c) => `“${c}”`);
  if (q.length <= 1) return q.join("");
  return `${q.slice(0, -1).join(", ")} and ${q[q.length - 1]}`;
}

const points = (pt: number) => (Number.isInteger(pt) ? String(pt) : pt.toFixed(1));

/** One sentence for one problem. */
export function checkSentence(f: Finding): string {
  switch (f.code) {
    case "missing-photo":
      return `A photo on ${on(f.place)} can't be found: ${f.fileName}`;
    case "page-count-too-many":
      return `The book has ${count(f.pages, "page", "pages")}; ${paperLabels[f.paper]} allows up to ${f.max}.`;
    case "page-count-too-few":
      return `The book has ${count(f.pages, "page", "pages")}; Blurb needs at least ${f.min}.`;
    case "page-count-odd":
      return `The book has ${count(f.pages, "page", "pages")}; Blurb needs an even number.`;
    case "very-low-dpi":
      return `A photo on ${on(f.place)} would print at ${f.dpi} DPI. Make its frame smaller or use a larger photo.`;
    case "low-dpi":
      return `A photo on ${on(f.place)} would print at ${f.dpi} DPI.`;
    case "bleed-gap":
      return `A photo on ${on(f.place)} stops between the trim and the bleed edge; a sliver of paper may show.`;
    case "text-near-edge":
      return `Text on ${on(f.place)} is outside the safe area.`;
    case "text-overflow":
      return `Text on ${on(f.place)} doesn't fit its box.`;
    case "unsupported-character":
      return `Text on ${on(f.place)} uses ${quoted(f.chars)}, which the font ${f.family} doesn't have.`;
    case "empty-frame":
      return f.count === 1 ? `${startOn(f.place)} has an empty frame.` : `${startOn(f.place)} has ${f.count} empty frames.`;
    case "across-fold":
      return `A photo runs across the fold on pages ${f.left}–${f.right}; a little of it is lost in the binding.`;
    case "spine-text":
      return "The spine is too narrow for text; the spine text won't be printed.";
    case "spine-override":
      return `The spine width was typed in by hand (${points(f.spine)} pt).`;
    case "spine-table-old":
      return `Tidings' spine table is from ${f.date}. Check the width with Blurb's calculator.`;
    case "not-placed":
      return f.count === 1
        ? "1 photo is in the book's library but on no page."
        : `${f.count} photos are in the book's library but on no page.`;
    case "cover-empty":
      return "The cover has no photo or title.";
  }
}

/** The findings as checks, each with its sentence. */
export function withText(findings: readonly Finding[]): Check[] {
  return findings.map((f) => ({ level: f.level, code: f.code, spreadIndex: f.spreadIndex, itemId: f.itemId, text: checkSentence(f) }));
}

/** "1 error", "3 warnings", "2 notes". */
export function levelCount(level: CheckLevel, n: number): string {
  if (level === "error") return count(n, "error", "errors");
  if (level === "warning") return count(n, "warning", "warnings");
  return count(n, "note", "notes");
}

export const checksText = {
  // The top bar
  button: "Checks",
  /** The Checks button's name: "Checks, 2 errors and 1 warning", "Checks, nothing to fix". */
  buttonName: (errors: number, warnings: number) => {
    const parts = [errors > 0 ? levelCount("error", errors) : null, warnings > 0 ? levelCount("warning", warnings) : null].filter(
      (p): p is string => p !== null,
    );
    return parts.length === 0 ? "Checks, nothing to fix" : `Checks, ${parts.join(" and ")}`;
  },

  // The panel
  panel: "Checks",
  groupName: (level: CheckLevel, n: number) => levelCount(level, n),
  levelWord: { error: "Error", warning: "Warning", note: "Note" } as Record<CheckLevel, string>,
  nothingToFix: "Nothing to fix",
  nothingToFixHint: "The book is ready to export.",
  fontsWaiting: "Text checks wait for the fonts to load.",
  coverageWaiting: "Checks for characters the fonts lack wait for the list of characters.",
  waiting: "Checking the book…",
  intro: "Errors stop the Blurb export; warnings and notes don't.",
  goTo: (sentence: string) => sentence,

  // The export dialog
  warningsHeading: (n: number) => (n === 1 ? "There is 1 warning:" : `There are ${n} warnings:`),
  exportAnyway: "Export anyway",
  review: "Review",
  moreErrors: (n: number) => (n === 1 ? "1 more problem stops the export." : `${n} more problems stop the export.`),
};
