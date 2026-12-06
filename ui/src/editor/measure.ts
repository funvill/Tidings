// Text width from the browser's canvas, in the book fonts (fonts.ts), for the
// pure line breaking in ../book/textLayout.ts.

import type { Measure } from '../book/textLayout';
import { cssFont } from './fonts';

/** Text is measured at this size and scaled, so small sizes are not rounded to whole pixels. */
export const REFERENCE_SIZE = 200;

/** The part of a canvas 2D context the measurer uses. */
export interface MeasureContext {
  font: string;
  measureText(text: string): { width: number };
}

/** A Measure over a canvas context. The book fonts must be loaded first (loadBookFonts). */
export function makeMeasure(ctx: MeasureContext): Measure {
  return (text, style) => {
    if (text === '') return 0;
    ctx.font = cssFont({ ...style, size: REFERENCE_SIZE });
    return (ctx.measureText(text).width * style.size) / REFERENCE_SIZE;
  };
}

/** A Measure on a canvas of its own. */
export function canvasMeasure(): Measure {
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) throw new Error('The page cannot measure text.');
  return makeMeasure(ctx);
}
