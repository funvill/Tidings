import { describe, expect, it } from 'vitest';
import { REFERENCE_SIZE, makeMeasure } from './measure';

describe('the canvas measurer', () => {
  it('measures at one large reference size and scales, so the width does not depend on rounding at a small size', () => {
    const fonts: string[] = [];
    const ctx = {
      set font(value: string) {
        fonts.push(value);
      },
      measureText: (t: string) => ({ width: t.length * 0.5 * REFERENCE_SIZE }),
    };
    const measure = makeMeasure(ctx);
    expect(measure('abcd', { family: 'Inter', bold: false, size: 10 })).toBeCloseTo(20, 9);
    expect(measure('abcd', { family: 'Caveat', bold: true, size: 20 })).toBeCloseTo(40, 9);
    expect(fonts).toEqual([`400 ${REFERENCE_SIZE}px "Tidings Inter"`, `700 ${REFERENCE_SIZE}px "Tidings Caveat"`]);
  });

  it('is zero for no text', () => {
    const measure = makeMeasure({ font: '', measureText: () => ({ width: 0 }) });
    expect(measure('', { family: 'Inter', bold: false, size: 12 })).toBe(0);
  });
});
