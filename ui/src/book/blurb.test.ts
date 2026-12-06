import { describe, expect, it } from 'vitest';
import {
  BLURB_12,
  coverPanels,
  coverSize,
  maxPages,
  pageCountProblem,
  pageSide,
  pageTrimBox,
  spinePt,
  SPINE_TABLE_DATE,
  type Paper,
} from './blurb';

describe('page geometry', () => {
  it('puts the trim against the binding edge', () => {
    expect(pageSide(1)).toBe('right');
    expect(pageSide(2)).toBe('left');
    expect(pageTrimBox(1)).toEqual({ x: 0, y: 9, w: 846, h: 846 }); // binding on the left
    expect(pageTrimBox(2)).toEqual({ x: 9, y: 9, w: 846, h: 846 }); // binding on the right
    expect(pageTrimBox(3)).toEqual(pageTrimBox(1));
  });
  it('rejects page numbers below 1', () => {
    expect(() => pageSide(0)).toThrow(RangeError);
    expect(() => pageTrimBox(0)).toThrow(RangeError);
    expect(() => pageTrimBox(-3)).toThrow(RangeError);
  });
  it('keeps the constants from docs/print-facts.md', () => {
    expect(BLURB_12.pageW).toBe(855);
    expect(BLURB_12.pageH).toBe(864);
    expect(BLURB_12.fold).toBe(45);
  });
});

describe('page counts', () => {
  it('knows the maximum per paper', () => {
    expect(maxPages('standard')).toBe(440);
    expect(maxPages('premium-lustre')).toBe(240);
    expect(maxPages('premium-matte')).toBe(240);
    expect(maxPages('mohawk-eggshell')).toBe(240);
    expect(maxPages('prophoto-pearl')).toBe(240);
  });
  it('knows the page limits', () => {
    expect(pageCountProblem('standard', 21)).toBe('odd');
    expect(pageCountProblem('standard', 18)).toBe('too-few');
    expect(pageCountProblem('standard', 20)).toBeNull();
    expect(pageCountProblem('standard', 440)).toBeNull();
    expect(pageCountProblem('standard', 442)).toBe('too-many');
    expect(pageCountProblem('premium-lustre', 240)).toBeNull();
    expect(pageCountProblem('premium-lustre', 242)).toBe('too-many');
  });
});

describe('cover', () => {
  it('sizes the ImageWrap cover around the spine', () => {
    expect(coverSize(33)).toEqual({ w: 1793, h: 918 });
    expect(coverSize(41)).toEqual({ w: 1801, h: 918 });
    const p = coverPanels(33);
    expect(p.back).toEqual({ x: 22, y: 22, w: 858, h: 874 });
    expect(p.spine).toEqual({ x: 880, y: 22, w: 33, h: 874 });
    expect(p.front).toEqual({ x: 913, y: 22, w: 858, h: 874 });
  });
});

// [paper, [last page count of a step, spine of that step]...]; the next even count steps up.
const STEPS: Record<string, { papers: Paper[]; steps: [number, number][] }> = {
  standard: {
    papers: ['standard'],
    steps: [[72, 33], [146, 41], [220, 54], [294, 66], [368, 79], [440, 89]],
  },
  premium: {
    papers: ['premium-lustre', 'premium-matte'],
    steps: [[50, 33], [100, 41], [160, 54], [200, 66], [240, 79]],
  },
  mohawk: {
    papers: ['mohawk-eggshell', 'prophoto-pearl'],
    steps: [[40, 33], [80, 41], [120, 54], [160, 66], [200, 79], [240, 89]],
  },
};

describe('spine table', () => {
  it('has a date', () => {
    expect(SPINE_TABLE_DATE).toBe('2026-12-06');
  });
  it('reads the spine from the table', () => {
    expect(spinePt('standard', 20)).toBe(33);
    expect(spinePt('standard', 100)).toBe(41);
  });
  for (const [group, { papers, steps }] of Object.entries(STEPS)) {
    for (const paper of papers) {
      it(`steps at the recorded boundaries for ${paper} (${group})`, () => {
        expect(spinePt(paper, 20)).toBe(steps[0]?.[1]);
        for (const [last, spine] of steps) {
          expect(spinePt(paper, last)).toBe(spine);
        }
        // One count past each step's last page is the next step's spine.
        for (let i = 0; i + 1 < steps.length; i++) {
          expect(spinePt(paper, (steps[i]?.[0] ?? 0) + 2)).toBe(steps[i + 1]?.[1]);
        }
        expect(spinePt(paper, maxPages(paper))).toBe(steps.at(-1)?.[1]);
      });
    }
  }
  it('throws for page counts outside the valid range', () => {
    expect(() => spinePt('standard', 18)).toThrow(RangeError);
    expect(() => spinePt('standard', 442)).toThrow(RangeError);
    expect(() => spinePt('standard', 21)).toThrow(RangeError);
    expect(() => spinePt('premium-matte', 242)).toThrow(RangeError);
  });
});
