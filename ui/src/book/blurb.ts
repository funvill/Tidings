// Blurb Large Square 12 x 12, ImageWrap hardcover, PDF to Book. All lengths in points.
// Numbers come from docs/print-facts.md.

import { SPINE_TABLE_DATE, stepsFor } from './blurbSpine';

export { SPINE_TABLE_DATE };

export type Paper =
  | 'standard'
  | 'premium-lustre'
  | 'premium-matte'
  | 'mohawk-eggshell'
  | 'prophoto-pearl';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const BLURB_12 = {
  trim: 846,
  pageW: 855,
  pageH: 864,
  bleed: 9,
  safe: 18,
  fold: 36,
  minPages: 20,
  coverWrap: 22,
  coverBoardW: 858,
  coverTrimH: 874,
} as const;

export function maxPages(paper: Paper): number {
  return paper === 'standard' ? 440 : 240;
}

function checkPageNumber(pageNumber: number): void {
  if (!Number.isInteger(pageNumber) || pageNumber < 1) {
    throw new RangeError(`Page number must be a whole number of at least 1, got ${pageNumber}`);
  }
}

/** Page 1 is a right-hand page. */
export function pageSide(pageNumber: number): 'left' | 'right' {
  checkPageNumber(pageNumber);
  return pageNumber % 2 === 1 ? 'right' : 'left';
}

/** The trim box inside the 855 x 864 PDF page. There is no bleed at the binding edge. */
export function pageTrimBox(pageNumber: number): Rect {
  const { trim, bleed } = BLURB_12;
  // A right-hand page binds on the left, so its bleed is only on the right.
  const x = pageSide(pageNumber) === 'right' ? 0 : bleed;
  return { x, y: bleed, w: trim, h: trim };
}

export function pageCountProblem(paper: Paper, pages: number): 'odd' | 'too-few' | 'too-many' | null {
  if (pages % 2 !== 0) return 'odd';
  if (pages < BLURB_12.minPages) return 'too-few';
  if (pages > maxPages(paper)) return 'too-many';
  return null;
}

export function spinePt(paper: Paper, pages: number): number {
  const problem = pageCountProblem(paper, pages);
  if (problem !== null) {
    throw new RangeError(`${pages} pages is not valid for ${paper} (${problem})`);
  }
  const step = stepsFor(paper).find((s) => pages <= s.lastPages);
  if (!step) throw new RangeError(`No spine step for ${pages} pages on ${paper}`);
  return step.spine;
}

export function coverSize(spine: number): { w: number; h: number } {
  const { coverBoardW, coverTrimH, coverWrap } = BLURB_12;
  return { w: 2 * (coverBoardW + coverWrap) + spine, h: coverTrimH + 2 * coverWrap };
}

/** The trim areas of the cover, inside the wrap. */
export function coverPanels(spine: number): { back: Rect; spine: Rect; front: Rect } {
  const { coverBoardW, coverTrimH, coverWrap } = BLURB_12;
  const y = coverWrap;
  const h = coverTrimH;
  return {
    back: { x: coverWrap, y, w: coverBoardW, h },
    spine: { x: coverWrap + coverBoardW, y, w: spine, h },
    front: { x: coverWrap + coverBoardW + spine, y, w: coverBoardW, h },
  };
}
