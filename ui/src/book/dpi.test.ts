import { describe, expect, it } from 'vitest';
import { LOW_DPI_ERROR, LOW_DPI_WARN, printedDpi } from './dpi';

describe('printedDpi', () => {
  it('is 300 for a 3000 px photo filling 720 pt', () => {
    const dpi = printedDpi({ width: 3000, height: 2000 }, { x: 0, y: 0, w: 1, h: 1 }, { x: 0, y: 0, w: 720, h: 480 });
    expect(dpi).toBeCloseTo(300, 6);
  });

  it('takes the lower of the two axes', () => {
    // 3000 px over 10 in is 300, 1000 px over 10 in is 100.
    const dpi = printedDpi({ width: 3000, height: 1000 }, { x: 0, y: 0, w: 1, h: 1 }, { x: 0, y: 0, w: 720, h: 720 });
    expect(dpi).toBeCloseTo(100, 6);
  });

  it('counts only the cropped part of the photo', () => {
    const dpi = printedDpi({ width: 3000, height: 3000 }, { x: 0, y: 0, w: 0.5, h: 0.5 }, { x: 0, y: 0, w: 720, h: 720 });
    expect(dpi).toBeCloseTo(150, 6);
  });

  it('treats no crop as the whole photo', () => {
    expect(printedDpi({ width: 720, height: 720 }, null, { x: 0, y: 0, w: 72, h: 72 })).toBeCloseTo(720, 6);
  });

  it('has the warning and error limits', () => {
    expect(LOW_DPI_WARN).toBe(150);
    expect(LOW_DPI_ERROR).toBe(100);
  });
});
