// Spread space on the screen. Points, the origin at the top-left of the left
// page's trim, the fold at x = 846, bleed 9 pt beyond the top, bottom and
// outside edges. The stage draws a point as `zoom` CSS pixels.

import { BLURB_12, coverSize, type Rect } from '../book/blurb';
import { bookSpine, COVER_INDEX } from '../book/cover';
import type { Book } from '../book/model';

export const TRIM = BLURB_12.trim;
export const BLEED = BLURB_12.bleed;
export const FOLD = TRIM;
/** The whole spread with its bleed, as the stage draws it. */
export const SPREAD_W = 2 * TRIM + 2 * BLEED;
export const SPREAD_H = TRIM + 2 * BLEED;

/** A length in points as CSS pixels at `zoom`, rounded to a thousandth so tests and styles read cleanly. */
export function px(points: number, zoom: number): string {
  return `${Math.round(points * zoom * 1000) / 1000}px`;
}

/** The `left/top/width/height` style of a rect in points, relative to a point `origin`. */
export function placeAt(r: Rect, zoom: number, origin: { x: number; y: number } = { x: 0, y: 0 }) {
  return { left: px(r.x - origin.x, zoom), top: px(r.y - origin.y, zoom), width: px(r.w, zoom), height: px(r.h, zoom) };
}

/** A page's trim box in spread space. */
export function trimBox(side: 'left' | 'right'): Rect {
  return { x: side === 'left' ? 0 : FOLD, y: 0, w: TRIM, h: TRIM };
}

/** A page's trim box with its bleed on the top, bottom and outside edges (none at the fold). */
export function bleedBox(side: 'left' | 'right'): Rect {
  return side === 'left'
    ? { x: -BLEED, y: -BLEED, w: TRIM + BLEED, h: TRIM + 2 * BLEED }
    : { x: FOLD, y: -BLEED, w: TRIM + BLEED, h: TRIM + 2 * BLEED };
}

/** What the stage draws for a view index: its size in points and how far the trim corner sits in from the element's corner. */
export interface StageShape {
  width: number;
  height: number;
  /** The margin before the trim corner: the bleed for a spread, the wrap for the cover. */
  margin: number;
}

/** A spread's shape on the stage. */
export const SPREAD_SHAPE: StageShape = { width: SPREAD_W, height: SPREAD_H, margin: BLEED };

/** The cover's shape on the stage: the whole cover PDF, wrap included. */
export function coverShape(spine: number): StageShape {
  const { w, h } = coverSize(spine);
  return { width: w, height: h, margin: BLURB_12.coverWrap };
}

/** The shape of what is on screen at view index `index`. */
export function stageShape(book: Book, index: number): StageShape {
  return index === COVER_INDEX ? coverShape(bookSpine(book).pt) : SPREAD_SHAPE;
}
