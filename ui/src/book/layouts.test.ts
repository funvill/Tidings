import { describe, expect, it } from 'vitest';
import { applyLayout, BUILT_IN_LAYOUTS, layoutBox, layoutFromPage, layoutsFor, shuffleLayout, type LayoutDef } from './layouts';
import { newBook, type BookSettings, type Frame, type Spread } from './model';

const settings = newBook('t', 'premium-matte').settings;
function withSettings(captionSize: number, margin: number): BookSettings {
  const copy = structuredClone(settings);
  copy.captionStyle.size = captionSize;
  copy.margin = margin;
  return copy;
}
const def = (id: string): LayoutDef => {
  const found = BUILT_IN_LAYOUTS.find((d) => d.id === id);
  if (!found) throw new Error(`no layout ${id}`);
  return found;
};

function at<T>(list: readonly T[], i: number): T {
  const v = list[i];
  if (v === undefined) throw new Error(`no item ${i}`);
  return v;
}

const COUNTS: Record<string, number> = {
  large: 1,
  'full-page': 1,
  'side-by-side': 2,
  three: 3,
  'grid-2x2': 4,
  'mixed-2x2-text': 4,
  five: 5,
  'grid-2x3': 6,
  'grid-3x2-text': 6,
  seven: 7,
  eight: 8,
  'grid-5x5-text': 25,
  'captions-5x4': 20,
  'grid-9x9-text': 81,
  'text-two-columns': 0,
  'spread-full': 1,
  'spread-4x4': 32,
  'spread-full-with-four': 5,
  'two-stacked': 2,
  'landscape-portrait': 2,
  'three-tall': 3,
  'five-side': 5,
  'five-mixed': 5,
  'six-four-wide': 6,
  'six-three-wide': 6,
  'six-two-wide': 6,
  'seven-side': 7,
  'seven-mixed': 7,
  'eight-tall': 8,
  'grid-3x3': 9,
  ten: 10,
  eleven: 11,
  'grid-3x4': 12,
  'grid-4x3': 12,
  thirteen: 13,
  fourteen: 14,
  'grid-5x3': 15,
  'grid-4x4': 16,
};

/** The mixed layouts added for the draft: how many wide, tall and square frames each makes on a page. */
const SHAPES: Record<string, { wide: number; tall: number; square: number }> = {
  'two-stacked': { wide: 2, tall: 0, square: 0 },
  'landscape-portrait': { wide: 1, tall: 1, square: 0 },
  'three-tall': { wide: 0, tall: 1, square: 2 },
  'five-side': { wide: 3, tall: 0, square: 2 },
  'five-mixed': { wide: 2, tall: 3, square: 0 },
  'six-four-wide': { wide: 4, tall: 2, square: 0 },
  'six-three-wide': { wide: 3, tall: 3, square: 0 },
  'six-two-wide': { wide: 2, tall: 4, square: 0 },
  'seven-side': { wide: 7, tall: 0, square: 0 },
  'seven-mixed': { wide: 4, tall: 3, square: 0 },
  'eight-tall': { wide: 0, tall: 8, square: 0 },
};

function count(id: string): number {
  const n = COUNTS[id];
  if (n === undefined) throw new Error(`no count for ${id}`);
  return n;
}

function emptySpread(): Spread {
  return { id: 's', frames: [], texts: [], layoutId: null, editedByHand: false, locked: false, paper: { left: null, right: null } };
}

function photoFrame(id: string, photoId: string, x: number, y: number, caption = ''): Frame {
  return { id, rect: { x, y, w: 100, h: 100 }, photoId, crop: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 }, caption, border: null, captionSpace: 0 };
}

function intersects(a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }): boolean {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 1e-9 && h > 1e-9;
}

describe('the built-in layouts', () => {
  it('have unique ids and the frame counts of the gallery', () => {
    const ids = BUILT_IN_LAYOUTS.map((d) => d.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.sort()).toEqual(Object.keys(COUNTS).sort());
    for (const d of BUILT_IN_LAYOUTS) {
      expect(d.frames).toHaveLength(count(d.id));
      expect(d.builtIn).toBe(true);
    }
  });

  it('keep every frame and text inside 0..1', () => {
    for (const d of BUILT_IN_LAYOUTS) {
      for (const r of [...d.frames, ...d.texts.map((t) => t.rect)]) {
        expect(r.x, d.id).toBeGreaterThanOrEqual(-1e-9);
        expect(r.y, d.id).toBeGreaterThanOrEqual(-1e-9);
        expect(r.x + r.w, d.id).toBeLessThanOrEqual(1 + 1e-9);
        expect(r.y + r.h, d.id).toBeLessThanOrEqual(1 + 1e-9);
        expect(r.w, d.id).toBeGreaterThan(0);
        expect(r.h, d.id).toBeGreaterThan(0);
      }
    }
  });

  it('do not overlap, except the photo behind spread-full-with-four', () => {
    for (const d of BUILT_IN_LAYOUTS) {
      const frames = d.id === 'spread-full-with-four' ? d.frames.slice(1) : d.frames;
      for (let i = 0; i < frames.length; i++) {
        for (let j = i + 1; j < frames.length; j++) expect(intersects(at(frames, i), at(frames, j)), `${d.id} ${i} ${j}`).toBe(false);
      }
      // With a footer strip the frames stop above it, so its nominal rect is not compared.
      if (d.footerLines) continue;
      for (const t of d.texts) for (const f of frames) expect(intersects(t.rect, f), `${d.id} text`).toBe(false);
    }
  });

  it('the mixed layouts make the frame shapes they are named for, inside the margins', () => {
    for (const [id, want] of Object.entries(SHAPES)) {
      const d = def(id);
      expect(d.scope, id).toBe('page');
      expect(d.bleed, id).toBe(false);
      for (const side of ['left', 'right'] as const) {
        const s = emptySpread();
        applyLayout(s, side, d, settings);
        expect(s.frames, id).toHaveLength(count(id));
        const box = layoutBox(side, d, settings, null);
        for (const f of s.frames) {
          expect(f.rect.x, id).toBeGreaterThanOrEqual(box.x - 1e-6);
          expect(f.rect.y, id).toBeGreaterThanOrEqual(box.y - 1e-6);
          expect(f.rect.x + f.rect.w, id).toBeLessThanOrEqual(box.x + box.w + 1e-6);
          expect(f.rect.y + f.rect.h, id).toBeLessThanOrEqual(box.y + box.h + 1e-6);
        }
        const shapes = s.frames.map((f) => f.rect.w / f.rect.h);
        expect(
          {
            wide: shapes.filter((a) => a > 1.1).length,
            tall: shapes.filter((a) => a < 0.9).length,
            square: shapes.filter((a) => a >= 0.9 && a <= 1.1).length,
          },
          id,
        ).toEqual(want);
      }
    }
  });

  it('have the right scope, bleed, footer and captions', () => {
    expect(def('spread-4x4').scope).toBe('spread');
    expect(def('spread-full').bleed).toBe(true);
    expect(def('full-page').bleed).toBe(true);
    expect(def('grid-2x2').bleed).toBe(false);
    expect(def('captions-5x4').captions).toBe(true);
    expect(def('grid-5x5-text').texts.map((t) => t.role)).toEqual(['footer']);
    expect(def('text-two-columns').texts.map((t) => t.role)).toEqual(['heading', 'column', 'column']);
  });
});

describe('layoutBox', () => {
  it('insets the trim by the margin, or goes out to the bleed', () => {
    expect(layoutBox('right', def('grid-2x2'), settings, null)).toEqual({ x: 882, y: 36, w: 774, h: 774 });
    expect(layoutBox('left', def('grid-2x2'), settings, null)).toEqual({ x: 36, y: 36, w: 774, h: 774 });
    expect(layoutBox('left', def('full-page'), settings, null)).toEqual({ x: -9, y: -9, w: 855, h: 864 });
    expect(layoutBox('right', def('full-page'), settings, null)).toEqual({ x: 846, y: -9, w: 855, h: 864 });
    expect(layoutBox('spread', def('spread-full'), settings, null)).toEqual({ x: -9, y: -9, w: 1710, h: 864 });
  });

  it('keeps a spread layout to the one page of the first or last spread', () => {
    expect(layoutBox('spread', def('spread-full'), settings, 'right')).toEqual({ x: 846, y: -9, w: 855, h: 864 });
    expect(layoutBox('spread', def('spread-4x4'), settings, 'left')).toEqual({ x: 36, y: 36, w: 774, h: 774 });
  });
});

describe('applyLayout', () => {
  it('puts grid-2x2 on a right page with the margin and gap', () => {
    const spread = emptySpread();
    applyLayout(spread, 'right', def('grid-2x2'), settings);
    expect(spread.layoutId).toBe('grid-2x2');
    expect(spread.frames).toHaveLength(4);
    for (const f of spread.frames) {
      expect(f.rect.w).toBeCloseTo(382.5, 9);
      expect(f.rect.h).toBeCloseTo(382.5, 9);
      expect(f.captionSpace).toBe(0);
    }
    expect(at(spread.frames, 0).rect.x).toBeCloseTo(846 + 36, 9);
    expect(at(spread.frames, 0).rect.y).toBeCloseTo(36, 9);
    expect(at(spread.frames, 1).rect.x).toBeCloseTo(846 + 36 + 382.5 + 9, 9);
  });

  it('spans the bleed for full-page and spread-full', () => {
    const left = emptySpread();
    applyLayout(left, 'left', def('full-page'), settings);
    expect(at(left.frames, 0).rect).toEqual({ x: -9, y: -9, w: 855, h: 864 });
    const both = emptySpread();
    applyLayout(both, 'spread', def('spread-full'), settings);
    expect(at(both.frames, 0).rect).toEqual({ x: -9, y: -9, w: 1710, h: 864 });
  });

  it('keeps the first four photos in reading order and returns the rest unplaced', () => {
    const spread = emptySpread();
    // Placed out of reading order on purpose.
    spread.frames = [
      photoFrame('f5', 'p5', 900, 400),
      photoFrame('f2', 'p2', 1100, 50),
      photoFrame('f1', 'p1', 900, 50),
      photoFrame('f6', 'p6', 1100, 400),
      photoFrame('f3', 'p3', 900, 200),
      photoFrame('f4', 'p4', 1100, 200),
    ];
    const { unplaced } = applyLayout(spread, 'right', def('grid-2x2'), settings);
    expect(unplaced).toEqual(['p5', 'p6']);
    expect(spread.frames.map((f) => f.photoId)).toEqual(['p1', 'p2', 'p3', 'p4']);
    expect(spread.frames.every((f) => f.crop === null)).toBe(true);
  });

  it('leaves frames empty when the page has fewer photos', () => {
    const spread = emptySpread();
    spread.frames = [photoFrame('a', 'p1', 900, 50), photoFrame('b', 'p2', 1100, 50)];
    const { unplaced } = applyLayout(spread, 'right', def('grid-2x2'), settings);
    expect(unplaced).toEqual([]);
    expect(spread.frames.map((f) => f.photoId)).toEqual(['p1', 'p2', null, null]);
  });

  it('moves a caption with its photo', () => {
    const spread = emptySpread();
    spread.frames = [photoFrame('a', 'p1', 900, 400, 'second'), photoFrame('b', 'p2', 900, 50, 'first')];
    applyLayout(spread, 'right', def('side-by-side'), settings);
    expect(spread.frames.map((f) => [f.photoId, f.caption])).toEqual([
      ['p2', 'first'],
      ['p1', 'second'],
    ]);
  });

  it('touches only the side it is applied to and keeps free text', () => {
    const spread = emptySpread();
    spread.frames = [photoFrame('l', 'left-photo', 100, 100), photoFrame('r', 'right-photo', 1000, 100)];
    spread.texts = [
      { id: 'free', rect: { x: 1000, y: 700, w: 100, h: 20 }, text: 'mine', style: settings.textStyle, role: 'free' },
      { id: 'ft', rect: { x: 1000, y: 800, w: 100, h: 20 }, text: 'Kyoto', style: settings.captionStyle, role: 'footer' },
    ];
    applyLayout(spread, 'right', def('grid-5x5-text'), settings);
    expect(spread.frames.filter((f) => f.photoId === 'left-photo')).toHaveLength(1);
    expect(at(spread.frames, 0).id).toBe('l');
    expect(spread.frames).toHaveLength(26);
    expect(spread.texts.find((t) => t.id === 'free')?.text).toBe('mine');
    const footer = spread.texts.filter((t) => t.role === 'footer');
    expect(footer).toHaveLength(1);
    expect(at(footer, 0).text).toBe('Kyoto');
    expect(at(footer, 0).rect.x).toBeCloseTo(882, 9);
    // A layout without that role drops the text.
    applyLayout(spread, 'right', def('grid-2x2'), settings);
    expect(spread.texts.filter((t) => t.role === 'footer')).toHaveLength(0);
  });

  it('moves the photo that spans the fold when a page layout is applied', () => {
    const spread = emptySpread();
    applyLayout(spread, 'spread', def('spread-full'), settings);
    at(spread.frames, 0).photoId = 'wide';
    const { unplaced } = applyLayout(spread, 'left', def('large'), settings);
    expect(unplaced).toEqual([]);
    expect(spread.frames).toHaveLength(1);
    expect(at(spread.frames, 0).photoId).toBe('wide');
  });

  it('gives each captioned photo room for its caption', () => {
    const spread = emptySpread();
    applyLayout(spread, 'left', def('captions-5x4'), settings);
    const space = settings.captionStyle.size * 1.6;
    expect(spread.frames).toHaveLength(20);
    for (const f of spread.frames) expect(f.captionSpace).toBeCloseTo(space, 9);
  });
});

describe('layoutsFor and shuffleLayout', () => {
  it('lists the layouts with exactly that many frames', () => {
    expect(layoutsFor(6, 'page', BUILT_IN_LAYOUTS).map((d) => d.id)).toEqual(['grid-2x3', 'grid-3x2-text', 'six-four-wide', 'six-three-wide', 'six-two-wide']);
    expect(layoutsFor(1, 'spread', BUILT_IN_LAYOUTS).map((d) => d.id)).toEqual(['spread-full']);
    expect(layoutsFor(99, 'page', BUILT_IN_LAYOUTS)).toEqual([]);
  });

  it('goes to the next layout with the same count and cycles back', () => {
    const spread = emptySpread();
    applyLayout(spread, 'right', def('grid-2x3'), settings);
    const next = shuffleLayout(spread, 'right', BUILT_IN_LAYOUTS, settings);
    expect(next?.id).toBe('grid-3x2-text');
    applyLayout(spread, 'right', def('six-two-wide'), settings);
    expect(shuffleLayout(spread, 'right', BUILT_IN_LAYOUTS, settings)?.id).toBe('grid-2x3');
  });

  it('is null when there is no other layout to go to', () => {
    const spread = emptySpread();
    applyLayout(spread, 'right', def('grid-5x5-text'), settings);
    expect(shuffleLayout(spread, 'right', BUILT_IN_LAYOUTS, settings)).toBeNull();
  });
});

describe('layoutFromPage', () => {
  it.each([
    ['the default settings', 9, 36],
    ['a 12 pt caption', 12, 36],
    ['a 54 pt margin', 9, 54],
  ])('is the inverse of applyLayout for every built-in layout with %s', (_name, size, margin) => {
    const settings = withSettings(size, margin);
    for (const d of BUILT_IN_LAYOUTS) {
      const spread = emptySpread();
      const side = d.scope === 'spread' ? 'spread' : 'right';
      applyLayout(spread, side, d, settings);
      const back = layoutFromPage(spread, side, 'Mine', settings);
      expect(back.name).toBe('Mine');
      expect(back.builtIn).toBe(false);
      expect(back.scope).toBe(d.scope);
      expect(back.bleed, d.id).toBe(d.bleed);
      expect(back.captions, d.id).toBe(d.captions);
      expect(back.id).not.toBe(d.id);
      expect(back.frames).toHaveLength(d.frames.length);
      d.frames.forEach((f, i) => {
        for (const k of ['x', 'y', 'w', 'h'] as const) expect(at(back.frames, i)[k], `${d.id} ${i}${k}`).toBeCloseTo(f[k], 6);
      });
      expect(back.texts.map((t) => t.role)).toEqual(d.texts.map((t) => t.role));
      d.texts.forEach((t, i) => {
        for (const k of ['x', 'y', 'w', 'h'] as const) expect(at(back.texts, i).rect[k], `${d.id} text ${i}${k}`).toBeCloseTo(t.rect[k], 6);
      });
    }
  });

  it('refuses to save a spread layout from a single-page spread', () => {
    const spread = emptySpread();
    applyLayout(spread, 'spread', def('spread-full'), settings);
    expect(() => layoutFromPage(spread, 'spread', 'x', settings, 'right')).toThrow(/single|one page/i);
  });

  it('works from the left page too', () => {
    const spread = emptySpread();
    applyLayout(spread, 'left', def('mixed-2x2-text'), settings);
    const back = layoutFromPage(spread, 'left', 'L', settings);
    def('mixed-2x2-text').frames.forEach((f, i) => expect(at(back.frames, i).w).toBeCloseTo(f.w, 6));
  });
});

describe('spread-4x4', () => {
  it.each([36, 54])('keeps every photo %i pt (the margin) from the fold', (margin) => {
    const s = withSettings(9, margin);
    const spread = emptySpread();
    applyLayout(spread, 'spread', def('spread-4x4'), s);
    expect(spread.frames).toHaveLength(32);
    for (const f of spread.frames) {
      expect(Math.abs(f.rect.x - 846)).toBeGreaterThanOrEqual(margin - 1e-9);
      expect(Math.abs(f.rect.x + f.rect.w - 846)).toBeGreaterThanOrEqual(margin - 1e-9);
      expect(f.rect.x).toBeGreaterThanOrEqual(margin - 1e-9);
      expect(f.rect.x + f.rect.w).toBeLessThanOrEqual(1692 - margin + 1e-9);
    }
    const left = spread.frames.filter((f) => f.rect.x < 846);
    expect(left).toHaveLength(16);
    expect(Math.max(...left.map((f) => f.rect.x + f.rect.w))).toBeCloseTo(846 - margin, 9);
    expect(Math.min(...spread.frames.filter((f) => f.rect.x >= 846).map((f) => f.rect.x))).toBeCloseTo(846 + margin, 9);
  });
});

describe('spread layouts on a single-page spread', () => {
  it('are not offered', () => {
    expect(layoutsFor(1, 'spread', BUILT_IN_LAYOUTS, 'right')).toEqual([]);
    expect(layoutsFor(1, 'spread', BUILT_IN_LAYOUTS, null).map((d) => d.id)).toEqual(['spread-full']);
    const spread = emptySpread();
    applyLayout(spread, 'spread', def('spread-full'), settings);
    expect(shuffleLayout(spread, 'spread', BUILT_IN_LAYOUTS, settings, 'left')).toBeNull();
  });

  it('cannot be applied', () => {
    const spread = emptySpread();
    expect(() => applyLayout(spread, 'spread', def('spread-full'), settings, 'right')).toThrow(/single-page/);
    expect(spread.frames).toHaveLength(0);
    expect(spread.layoutId).toBeNull();
  });
});

describe('the footer strip', () => {
  it.each([
    [9, 36],
    [12, 36],
    [9, 54],
  ])('is one caption line tall: size %i, margin %i', (size, margin) => {
    const s = withSettings(size, margin);
    const spread = emptySpread();
    applyLayout(spread, 'right', def('grid-5x5-text'), s);
    const strip = size * 1.6;
    const footer = at(spread.texts, 0);
    expect(footer.role).toBe('footer');
    expect(footer.rect.h).toBeCloseTo(strip, 9);
    expect(footer.rect.x).toBeCloseTo(846 + margin, 9);
    expect(footer.rect.y + footer.rect.h).toBeCloseTo(846 - margin, 9);
    const bottom = Math.max(...spread.frames.map((f) => f.rect.y + f.rect.h));
    expect(bottom).toBeCloseTo(footer.rect.y - s.gap / 2, 9);
    expect(Math.min(...spread.frames.map((f) => f.rect.y))).toBeCloseTo(margin, 9);
  });
});

describe('reading order and borders', () => {
  it('keeps a nudged frame in its row', () => {
    const spread = emptySpread();
    spread.frames = [
      photoFrame('b', 'p2', 1100, 50.6),
      photoFrame('a', 'p1', 900, 50),
      photoFrame('d', 'p4', 1100, 300),
      photoFrame('c', 'p3', 900, 300.8),
    ];
    applyLayout(spread, 'right', def('grid-2x2'), settings);
    expect(spread.frames.map((f) => f.photoId)).toEqual(['p1', 'p2', 'p3', 'p4']);
  });

  it('carries the border setting with the photo', () => {
    const spread = emptySpread();
    spread.frames = [{ ...photoFrame('a', 'p1', 900, 400), border: false }, { ...photoFrame('b', 'p2', 900, 50), border: true }];
    applyLayout(spread, 'right', def('grid-2x2'), settings);
    expect(spread.frames.map((f) => f.border)).toEqual([true, false, null, null]);
  });
});
