// Spine widths for a Blurb Large Square 12 x 12 ImageWrap hardcover, in points.
// Source: docs/print-facts.md, step 2 (Blurb's size calculator).
// Premium Lustre and Premium Matte are one calculator option, so they share a group.
// Treat this as a default: the person can type Blurb's number over it.

import type { Paper } from './blurb';

export const SPINE_TABLE_DATE = '2026-12-06';

/** One step: every even page count from the previous step's end + 2 up to `lastPages` has this spine. */
export interface SpineStep {
  lastPages: number;
  spine: number;
}

export const STANDARD_STEPS: readonly SpineStep[] = [
  { lastPages: 72, spine: 33 },
  { lastPages: 146, spine: 41 },
  { lastPages: 220, spine: 54 },
  { lastPages: 294, spine: 66 },
  { lastPages: 368, spine: 79 },
  { lastPages: 440, spine: 89 },
];

export const PREMIUM_STEPS: readonly SpineStep[] = [
  { lastPages: 50, spine: 33 },
  { lastPages: 100, spine: 41 },
  { lastPages: 160, spine: 54 },
  { lastPages: 200, spine: 66 },
  { lastPages: 240, spine: 79 },
];

export const MOHAWK_STEPS: readonly SpineStep[] = [
  { lastPages: 40, spine: 33 },
  { lastPages: 80, spine: 41 },
  { lastPages: 120, spine: 54 },
  { lastPages: 160, spine: 66 },
  { lastPages: 200, spine: 79 },
  { lastPages: 240, spine: 89 },
];

export function stepsFor(paper: Paper): readonly SpineStep[] {
  switch (paper) {
    case 'standard':
      return STANDARD_STEPS;
    case 'premium-lustre':
    case 'premium-matte':
      return PREMIUM_STEPS;
    case 'mohawk-eggshell':
    case 'prophoto-pearl':
      return MOHAWK_STEPS;
  }
}
