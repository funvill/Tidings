import { describe, expect, it } from 'vitest';
import type { PrintItem } from '../api/bindings/PrintItem';
import type { PrintJob } from '../api/bindings/PrintJob';
import { spinePt } from './blurb';
import { coverGeometry } from './cover';
import { applyLayout, BUILT_IN_LAYOUTS, type LayoutDef } from './layouts';
import { newBook, type Book, type Frame, type Rect, type TextBox } from './model';
import { blurbPagesJob, CAPTION_LINE, frameParts, hasBorder, pageItems, plainJob, printedFrame, type PrintContext } from './printList';
import type { Measure } from './textLayout';

// ------------------------------------------------------------------ helpers

type Photo = Extract<PrintItem, { Photo: unknown }>['Photo'];
type Text = Extract<PrintItem, { TextLine: unknown }>['TextLine'];
type Fill = Extract<PrintItem, { Fill: unknown }>['Fill'];

const photoOf = (it: PrintItem): Photo | undefined => ('Photo' in it ? it.Photo : undefined);
const textOf = (it: PrintItem): Text | undefined => ('TextLine' in it ? it.TextLine : undefined);
const fillOf = (it: PrintItem): Fill | undefined => ('Fill' in it ? it.Fill : undefined);
const photos = (items: PrintItem[]) => items.map(photoOf).filter((p) => p !== undefined);
const texts = (items: PrintItem[]) => items.map(textOf).filter((t) => t !== undefined);
const fills = (items: PrintItem[]) => items.map(fillOf).filter((f) => f !== undefined);

const SRGB_BLACK = { Srgb: { r: 0, g: 0, b: 0 } };

/** Half the size in points per character: easy to reason about. */
const measure: Measure = (text, style) => text.length * style.size * 0.5;

const LIBRARY: Array<{ id: string; width: number; height: number }> = [
  { id: 'p1', width: 1000, height: 750 },
  { id: 'p2', width: 1500, height: 1000 },
  { id: 'p3', width: 800, height: 1200 },
];

function ctxWith(list = LIBRARY): PrintContext {
  return { photos: new Map(list.map((p) => [p.id, p])), measure };
}
const ctx = ctxWith();

function book(): Book {
  return newBook('Japan 2026', 'premium-matte');
}

function frame(rect: Rect, photoId: string | null = 'p1', over: Partial<Frame> = {}): Frame {
  return { id: crypto.randomUUID(), rect, photoId, crop: null, caption: '', border: null, captionSpace: 0, ...over };
}

function textBox(rect: Rect, text: string, b: Book, over: Partial<TextBox> = {}): TextBox {
  return { id: crypto.randomUUID(), rect, text, style: { ...b.settings.textStyle }, role: 'free', ...over };
}

const def = (id: string): LayoutDef => {
  const found = BUILT_IN_LAYOUTS.find((d) => d.id === id);
  if (!found) throw new Error(`no layout ${id}`);
  return found;
};

/** The items of book page `n` (1-based) in the Blurb job. */
function blurbPage(b: Book, n: number, c: PrintContext = ctx): PrintItem[] {
  const page = blurbPagesJob(b, c).pages[n - 1];
  if (!page) throw new Error(`no page ${n}`);
  return page.items;
}

function close(a: number, b: number, eps = 1e-9): boolean {
  return Math.abs(a - b) <= eps;
}

function expectRect(got: Rect, want: Rect, eps = 1e-9): void {
  expect(close(got.x, want.x, eps) && close(got.y, want.y, eps) && close(got.w, want.w, eps) && close(got.h, want.h, eps), JSON.stringify(got)).toBe(true);
}

/** Every number in the job is finite, every rect has size, every text size is positive, every colour channel a byte. */
function expectSound(job: PrintJob): void {
  for (const page of job.pages) {
    for (const item of page.items) {
      const f = fillOf(item);
      const p = photoOf(item);
      const t = textOf(item);
      const rect = f?.rect ?? p?.rect;
      if (rect) {
        expect([rect.x, rect.y, rect.w, rect.h].every(Number.isFinite)).toBe(true);
        expect(rect.w > 0 && rect.h > 0).toBe(true);
      }
      if (p) {
        expect([p.crop.x, p.crop.y, p.crop.w, p.crop.h].every(Number.isFinite)).toBe(true);
      }
      if (t) {
        expect(Number.isFinite(t.size) && t.size > 0 && Number.isFinite(t.x) && Number.isFinite(t.baseline)).toBe(true);
        expect(t.text.trim()).not.toBe('');
      }
      const color = f?.color ?? t?.color;
      if (color && typeof color === 'object') {
        for (const v of [color.Srgb.r, color.Srgb.g, color.Srgb.b]) expect(Number.isInteger(v) && v >= 0 && v <= 255).toBe(true);
      }
    }
  }
}

/** A photo's crop lies inside the photo and has the printed rect's shape, so nothing is stretched. */
function expectUnstretched(p: Photo, c: PrintContext = ctx): void {
  const id = p.path.replace(/^photo:/, '');
  const info = c.photos.get(id);
  if (!info) throw new Error(`no photo ${id}`);
  const eps = 1e-9;
  expect(p.crop.x >= -eps && p.crop.y >= -eps, JSON.stringify(p.crop)).toBe(true);
  expect(p.crop.x + p.crop.w <= 1 + eps && p.crop.y + p.crop.h <= 1 + eps, JSON.stringify(p.crop)).toBe(true);
  const cropShape = (p.crop.w * info.width) / (p.crop.h * info.height);
  expect(close(cropShape, p.rect.w / p.rect.h, 1e-9)).toBe(true);
}

// -------------------------------------------------------------- the brief

describe('blurbPagesJob', () => {
  it('gives a new 20-page book 20 pages of 855 × 864 with alternating trim boxes', () => {
    const job = blurbPagesJob(book(), ctx);
    expect(job.title).toBe('Japan 2026');
    expect(job.pages).toHaveLength(20);
    job.pages.forEach((p, i) => {
      expect([p.width, p.height]).toEqual([855, 864]);
      const right = (i + 1) % 2 === 1;
      expect(p.trim).toEqual({ x: right ? 0 : 9, y: 9, w: 846, h: 846 });
    });
  });

  it("starts a white page with a white fill over the whole PDF page", () => {
    for (const n of [1, 2, 7, 20]) {
      expect(blurbPage(book(), n)[0]).toEqual({ Fill: { rect: { x: 0, y: 0, w: 855, h: 864 }, color: { Srgb: { r: 255, g: 255, b: 255 } } } });
    }
  });

  it('starts a black page with a rich black fill', () => {
    const b = book();
    b.spreads[1]!.paper.right = { kind: 'black' };
    expect(blurbPage(b, 3)[0]).toEqual({ Fill: { rect: { x: 0, y: 0, w: 855, h: 864 }, color: 'RichBlack' } });
    expect(fillOf(blurbPage(b, 2)[0]!)?.color).toEqual({ Srgb: { r: 255, g: 255, b: 255 } });
  });

  it('a black book colour makes every page rich black unless the page has its own', () => {
    const b = book();
    b.settings.paperColor = { kind: 'black' };
    b.spreads[2]!.paper.left = { kind: 'white' };
    expect(fillOf(blurbPage(b, 3)[0]!)?.color).toBe('RichBlack');
    expect(fillOf(blurbPage(b, 4)[0]!)?.color).toEqual({ Srgb: { r: 255, g: 255, b: 255 } });
  });

  it('prints a full-page layout on a right page at exactly the PDF page', () => {
    const b = book();
    applyLayout(b.spreads[1]!, 'right', def('full-page'), b.settings);
    b.spreads[1]!.frames[0]!.photoId = 'p1';
    const items = blurbPage(b, 3);
    const [p] = photos(items);
    expect(p!.rect).toEqual({ x: 0, y: 0, w: 855, h: 864 });
    // a frame that reaches the bleed has no border
    expect(fills(items)).toHaveLength(1);
    expectUnstretched(p!);
  });

  it('a frame inside the margin with the default border is a white fill at the frame, then the photo inset by 1 pt', () => {
    const b = book();
    b.spreads[1]!.frames.push(frame({ x: 900, y: 100, w: 200, h: 150 }));
    const items = blurbPage(b, 3);
    expect(items).toHaveLength(3);
    // right page: x - 846, y + 9
    expect(items[1]).toEqual({ Fill: { rect: { x: 54, y: 109, w: 200, h: 150 }, color: { Srgb: { r: 255, g: 255, b: 255 } } } });
    const p = photoOf(items[2]!)!;
    expectRect(p.rect, { x: 55, y: 110, w: 198, h: 148 });
    // The 4:3 photo fills the 4:3 frame; the border covers its edge rather than squeezing it.
    expectRect(p.crop, { x: 1 / 200, y: 1 / 150, w: 198 / 200, h: 148 / 150 });
    expectUnstretched(p);
  });

  it('a frame with its border off gives the photo alone at the frame rect', () => {
    const b = book();
    b.spreads[1]!.frames.push(frame({ x: 900, y: 100, w: 200, h: 150 }, 'p1', { border: false }));
    const items = blurbPage(b, 3);
    expect(items).toHaveLength(2);
    expect(photoOf(items[1]!)).toEqual({ path: 'photo:p1', rect: { x: 54, y: 109, w: 200, h: 150 }, crop: { x: 0, y: 0, w: 1, h: 1 } });
  });

  it('the book border setting off gives the photo alone; a frame can turn it back on', () => {
    const b = book();
    b.settings.border.on = false;
    b.spreads[1]!.frames.push(frame({ x: 900, y: 100, w: 200, h: 150 }));
    b.spreads[1]!.frames.push(frame({ x: 1200, y: 100, w: 200, h: 150 }, 'p2', { border: true }));
    const items = blurbPage(b, 3);
    expect(fills(items)).toHaveLength(2);
    expect(photos(items)).toHaveLength(2);
  });

  it('a border in a picked colour and width is used', () => {
    const b = book();
    b.settings.border = { on: true, width: 3, color: { kind: 'srgb', r: 10, g: 20, b: 30 } };
    b.spreads[1]!.frames.push(frame({ x: 900, y: 100, w: 200, h: 150 }));
    const items = blurbPage(b, 3);
    expect(fillOf(items[1]!)?.color).toEqual({ Srgb: { r: 10, g: 20, b: 30 } });
    expectRect(photoOf(items[2]!)!.rect, { x: 57, y: 112, w: 194, h: 144 });
  });

  it('a frame across the fold is on both pages, one page width apart, with nothing extended at the fold', () => {
    const b = book();
    b.spreads[2]!.frames.push(frame({ x: 700, y: 200, w: 300, h: 200 }));
    const left = photos(blurbPage(b, 4));
    const right = photos(blurbPage(b, 5));
    expect(left).toHaveLength(1);
    expect(right).toHaveLength(1);
    const [l, r] = [left[0]!, right[0]!];
    // the border insets the photo by 1 pt; the fold does not stretch it
    expectRect(l.rect, { x: 710, y: 210, w: 298, h: 198 });
    expectRect(r.rect, { x: -145, y: 210, w: 298, h: 198 });
    expect(l.rect.x - r.rect.x).toBe(855);
    expect(r.rect.x).toBeLessThan(0);
    expect(r.crop).toEqual(l.crop);
    // the fold is at 855 on the left page and 0 on the right: the same point of the picture
    const atFold = (p: Photo, foldX: number) => p.crop.x + (p.crop.w * (foldX - p.rect.x)) / p.rect.w;
    expect(close(atFold(l, 855), atFold(r, 0))).toBe(true);
    // its border is on both pages too
    expect(fills(blurbPage(b, 4))).toHaveLength(2);
    expect(fills(blurbPage(b, 5))).toHaveLength(2);
  });

  it('gives a caption a text line below its photo in the caption style', () => {
    const b = book();
    b.spreads[1]!.frames.push(frame({ x: 100, y: 100, w: 200, h: 150 }, 'p1', { caption: 'Kyoto', captionSpace: 14.4 }));
    const items = blurbPage(b, 2);
    const [p] = photos(items);
    const [t] = texts(items);
    // left page: x + 9, y + 9; the photo keeps its whole frame (the strip is below it)
    expectRect(p!.rect, { x: 110, y: 110, w: 198, h: 148 });
    expect(t).toMatchObject({ text: 'Kyoto', font: { family: 'Inter', bold: false }, size: 9, color: 'BlackInk', align: 'Left' });
    expect(t!.x).toBe(109);
    expect(close(t!.baseline, 259 + 9 * 1.01377)).toBe(true);
    expect(t!.baseline).toBeGreaterThan(p!.rect.y + p!.rect.h);
  });

  it('writes photo paths as photo:<id>', () => {
    const b = book();
    b.spreads[3]!.frames.push(frame({ x: 100, y: 100, w: 200, h: 150 }, 'p2'));
    expect(photos(blurbPage(b, 6)).map((p) => p.path)).toEqual(['photo:p2']);
  });

  it('an empty frame produces no photo item and no border', () => {
    const b = book();
    b.spreads[1]!.frames.push(frame({ x: 100, y: 100, w: 200, h: 150 }, null));
    const items = blurbPage(b, 2);
    expect(photos(items)).toHaveLength(0);
    expect(items).toHaveLength(1);
  });
});

describe('plainJob', () => {
  it('without bleed gives 846 × 846 pages whose trim is the page', () => {
    const job = plainJob(book(), ctx, { bleed: false, marks: false, covers: false });
    expect(job.pages).toHaveLength(20);
    for (const p of job.pages) {
      expect([p.width, p.height]).toEqual([846, 846]);
      expect(p.trim).toEqual({ x: 0, y: 0, w: 846, h: 846 });
      expect(fillOf(p.items[0]!)?.rect).toEqual({ x: 0, y: 0, w: 846, h: 846 });
    }
  });

  it('with bleed gives 864 × 864 pages with the trim inset 9 on every side', () => {
    const job = plainJob(book(), ctx, { bleed: true, marks: false, covers: false });
    for (const p of job.pages) {
      expect([p.width, p.height]).toEqual([864, 864]);
      expect(p.trim).toEqual({ x: 9, y: 9, w: 846, h: 846 });
      expect(fillOf(p.items[0]!)?.rect).toEqual({ x: 0, y: 0, w: 864, h: 864 });
    }
  });

  it('places a frame the same way on a plain page as on a Blurb page, shifted', () => {
    const b = book();
    b.spreads[1]!.frames.push(frame({ x: 900, y: 100, w: 200, h: 150 }, 'p1', { border: false }));
    const plain = plainJob(b, ctx, { bleed: false, marks: false, covers: false });
    expect(photos(plain.pages[2]!.items)[0]!.rect).toEqual({ x: 54, y: 100, w: 200, h: 150 });
    const bled = plainJob(b, ctx, { bleed: true, marks: false, covers: false });
    expect(photos(bled.pages[2]!.items)[0]!.rect).toEqual({ x: 63, y: 109, w: 200, h: 150 });
  });

  it('with bleed, a frame or text near the fold stays off the other page (its bleed at the fold is paper)', () => {
    const b = book();
    // ends 4 pt short of the fold: inside the right page's 9 pt fold bleed if it were drawn there
    b.spreads[1]!.frames.push(frame({ x: 642, y: 100, w: 200, h: 150 }, 'p1'));
    b.spreads[1]!.texts.push(textBox({ x: 800, y: 400, w: 44, h: 20 }, 'ab', b, { style: { ...b.settings.textStyle, align: 'right' } }));
    const job = plainJob(b, ctx, { bleed: true, marks: false, covers: false });
    expect(photos(job.pages[1]!.items)).toHaveLength(1);
    expect(texts(job.pages[1]!.items)).toHaveLength(1);
    expect(job.pages[2]!.items).toHaveLength(1);
  });

  it('adds thin black trim marks in the bleed corners only with bleed', () => {
    const b = book();
    const isBlack = (c: unknown) => JSON.stringify(c) === JSON.stringify(SRGB_BLACK);
    const marked = plainJob(b, ctx, { bleed: true, marks: true, covers: false });
    for (const p of marked.pages) {
      const marks = fills(p.items).filter((f) => isBlack(f.color));
      expect(marks).toHaveLength(8);
      for (const m of marks) {
        expect(Math.min(m.rect.w, m.rect.h)).toBeLessThanOrEqual(0.5);
        // each mark lies wholly in the bleed margin, outside the trim box
        const t = p.trim;
        const inside = m.rect.x < t.x + t.w && m.rect.x + m.rect.w > t.x && m.rect.y < t.y + t.h && m.rect.y + m.rect.h > t.y;
        expect(inside).toBe(false);
        expect(m.rect.x >= 0 && m.rect.y >= 0 && m.rect.x + m.rect.w <= p.width && m.rect.y + m.rect.h <= p.height).toBe(true);
      }
      // drawn last, over everything
      expect(p.items.slice(-8).every((it) => isBlack(fillOf(it)?.color))).toBe(true);
    }
    const unbled = plainJob(b, ctx, { bleed: false, marks: true, covers: false });
    for (const p of unbled.pages) expect(fills(p.items).filter((f) => isBlack(f.color))).toHaveLength(0);
  });

  it('writes black as sRGB black (the plain PDF has an sRGB profile, so no ink black)', () => {
    const b = book();
    b.spreads[1]!.paper.left = { kind: 'black' };
    b.settings.border.color = { kind: 'black' };
    b.spreads[1]!.frames.push(frame({ x: 100, y: 100, w: 200, h: 150 }, 'p1', { caption: 'Kyoto' }));
    b.spreads[1]!.texts.push(textBox({ x: 100, y: 400, w: 300, h: 40 }, 'Text', b));
    const job = plainJob(b, ctx, { bleed: true, marks: true, covers: true });
    const colours = job.pages.flatMap((p) => p.items).map((it) => fillOf(it)?.color ?? textOf(it)?.color);
    expect(colours).not.toContain('BlackInk');
    expect(colours).not.toContain('RichBlack');
    const page = job.pages[2]!.items; // book page 2, after the front cover
    expect(fillOf(page[0]!)?.color).toEqual(SRGB_BLACK);
    expect(fillOf(page[1]!)?.color).toEqual(SRGB_BLACK);
    expect(texts(page).map((t) => t.color)).toEqual([SRGB_BLACK, SRGB_BLACK]);
    // the Blurb job keeps ink black
    const blurb = blurbPage(b, 2);
    expect(fillOf(blurb[0]!)?.color).toBe('RichBlack');
    expect(fillOf(blurb[1]!)?.color).toBe('BlackInk');
    expect(texts(blurb).map((t) => t.color)).toEqual(['BlackInk', 'BlackInk']);
  });

  it('with bleed, a frame at the fold is extended into the fold-side bleed (each page is its own sheet)', () => {
    const b = book();
    applyLayout(b.spreads[1]!, 'right', def('full-page'), b.settings);
    b.spreads[1]!.frames[0]!.photoId = 'p1';
    b.spreads[1]!.frames.push(frame({ x: 446, y: 100, w: 400, h: 300 }, 'p1', { border: false, crop: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 } }));
    const job = plainJob(b, ctx, { bleed: true, marks: false, covers: false });
    const [full] = photos(job.pages[2]!.items);
    expectRect(full!.rect, { x: 0, y: 0, w: 864, h: 864 });
    expectUnstretched(full!);
    const [left] = photos(job.pages[1]!.items);
    expectRect(left!.rect, { x: 455, y: 109, w: 409, h: 300 });
    // the picture stays put: P spans 500 pt from x = 396; 9 pt more is 0.018
    expectRect(left!.crop, { x: 0.1, y: 0.1, w: 0.818, h: 0.8 });
    // not into the other page
    expect(photos(job.pages[2]!.items)).toHaveLength(1);
    // without bleed, and on Blurb pages, nothing is extended at the fold
    const plain = plainJob(b, ctx, { bleed: false, marks: false, covers: false });
    expectRect(photos(plain.pages[1]!.items)[0]!.rect, { x: 446, y: 100, w: 400, h: 300 });
    expectRect(photos(blurbPage(b, 2))[0]!.rect, { x: 455, y: 109, w: 400, h: 300 });
    expectRect(photos(blurbPage(b, 3))[0]!.rect, { x: 0, y: 0, w: 855, h: 864 });
  });

  it('with bleed, a bordered frame at the fold keeps its border on the trim line and is not extended', () => {
    const b = book();
    b.spreads[1]!.frames.push(frame({ x: 446, y: 100, w: 400, h: 300 }, 'p1'));
    const job = plainJob(b, ctx, { bleed: true, marks: false, covers: false });
    expectRect(fills(job.pages[1]!.items)[1]!.rect, { x: 455, y: 109, w: 400, h: 300 });
  });

  it('with covers puts the front panel first and the back panel last', () => {
    const b = book();
    const spine = spinePt('premium-matte', 20);
    const { front, back } = coverGeometry(spine);
    b.cover.frames.push(frame({ x: front.x + 100, y: front.y + 100, w: 200, h: 150 }, 'p1'));
    b.cover.frames.push(frame({ x: back.x + 300, y: back.y + 50, w: 200, h: 150 }, 'p2', { border: false }));
    const job = plainJob(b, ctx, { bleed: false, marks: false, covers: true });
    expect(job.pages).toHaveLength(22);
    const first = job.pages[0]!;
    const last = job.pages[21]!;
    expect([first.width, first.height]).toEqual([front.w, front.h]);
    expect(first.trim).toEqual({ x: 0, y: 0, w: front.w, h: front.h });
    expect(fillOf(first.items[1]!)?.rect).toEqual({ x: 100, y: 100, w: 200, h: 150 });
    expect(photos(first.items).map((p) => p.path)).toEqual(['photo:p1']);
    expect(photos(last.items)).toEqual([expect.objectContaining({ path: 'photo:p2', rect: { x: 300, y: 50, w: 200, h: 150 } })]);
    const bled = plainJob(b, ctx, { bleed: true, marks: false, covers: true });
    expect([bled.pages[0]!.width, bled.pages[0]!.height]).toEqual([front.w + 18, front.h + 18]);
    expect(bled.pages[0]!.trim).toEqual({ x: 9, y: 9, w: front.w, h: front.h });
  });
});

// ------------------------------------------------------------- beyond it

describe('single pages', () => {
  it('the first spread prints only page 1, a right page, and the last only page 20, a left page', () => {
    const b = book();
    // frames on the pages that do not exist
    b.spreads[0]!.frames.push(frame({ x: 100, y: 100, w: 200, h: 150 }, 'p1'));
    b.spreads[10]!.frames.push(frame({ x: 1000, y: 100, w: 200, h: 150 }, 'p2'));
    // and on the ones that do
    b.spreads[0]!.frames.push(frame({ x: 1000, y: 100, w: 200, h: 150 }, 'p3', { border: false }));
    b.spreads[10]!.frames.push(frame({ x: 300, y: 100, w: 200, h: 150 }, 'p3', { border: false }));
    const job = blurbPagesJob(b, ctx);
    expect(photos(job.pages[0]!.items)).toEqual([expect.objectContaining({ rect: { x: 154, y: 109, w: 200, h: 150 } })]);
    expect(photos(job.pages[19]!.items)).toEqual([expect.objectContaining({ rect: { x: 309, y: 109, w: 200, h: 150 } })]);
  });

  it('pageItems refuses a page the spread does not have', () => {
    const b = book();
    expect(() => pageItems(b, 0, 'left', ctx, { x: 9, y: 9 })).toThrow(RangeError);
    expect(() => pageItems(b, 10, 'right', ctx, { x: 0, y: 9 })).toThrow(RangeError);
    expect(() => pageItems(b, 11, 'left', ctx, { x: 9, y: 9 })).toThrow(RangeError);
  });

  it('a frame on the first spread reaching into the missing left page is not extended there', () => {
    const b = book();
    b.spreads[0]!.frames.push(frame({ x: 800, y: 100, w: 200, h: 150 }, 'p1', { border: false }));
    const [p] = photos(blurbPage(b, 1));
    expect(p!.rect).toEqual({ x: -46, y: 109, w: 200, h: 150 });
  });
});

describe('bleed', () => {
  it('a frame off the top and outside edge of a left page is extended to the bleed, its crop widened so the picture stays put', () => {
    const b = book();
    // 1000 × 750 photo, crop 0.8 × 0.8 of it: 4:3, the frame's shape
    b.spreads[1]!.frames.push(frame({ x: 0, y: 0, w: 400, h: 300 }, 'p1', { crop: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 } }));
    const items = blurbPage(b, 2);
    const [p] = photos(items);
    expectRect(p!.rect, { x: 0, y: 0, w: 409, h: 309 });
    // The photo spans 500 × 375 pt from (-50, -37.5); the extra 9 pt each way are 0.018 and 0.024 of it.
    expectRect(p!.crop, { x: 0.082, y: 0.076, w: 0.818, h: 0.824 });
    expectUnstretched(p!);
    // no border on a frame that bleeds
    expect(fills(items)).toHaveLength(1);
  });

  it('a frame off the top and outside edge of a right page is extended the same way', () => {
    const b = book();
    b.spreads[1]!.frames.push(frame({ x: 1292, y: 0, w: 400, h: 300 }, 'p1', { crop: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 } }));
    const [p] = photos(blurbPage(b, 3));
    expectRect(p!.rect, { x: 446, y: 0, w: 409, h: 309 });
    expectRect(p!.crop, { x: 0.1, y: 0.076, w: 0.818, h: 0.824 });
    expectUnstretched(p!);
  });

  it('a picture with nothing spare on the bleed side but room on the other is slid, not zoomed', () => {
    const b = book();
    // the crop starts at the photo's left edge: no picture left of the frame
    b.spreads[1]!.frames.push(frame({ x: 0, y: 0, w: 400, h: 300 }, 'p1', { crop: { x: 0, y: 0.1, w: 0.8, h: 0.8 } }));
    const [p] = photos(blurbPage(b, 2));
    expectRect(p!.rect, { x: 0, y: 0, w: 409, h: 309 });
    // same scale (0.818 of the photo for 409 pt), slid 9 pt so the crop stays in the photo
    expectRect(p!.crop, { x: 0, y: 0.076, w: 0.818, h: 0.824 });
    expectUnstretched(p!);
  });

  it('a frame off the bottom of a page is extended to the bottom bleed', () => {
    const b = book();
    b.spreads[1]!.frames.push(frame({ x: 100, y: 546, w: 400, h: 300 }, 'p1', { crop: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 } }));
    const [p] = photos(blurbPage(b, 2));
    expectRect(p!.rect, { x: 109, y: 555, w: 400, h: 309 });
    expectRect(p!.crop, { x: 0.1, y: 0.1, w: 0.8, h: 0.824 });
  });

  it('a frame already past the bleed edge is not pulled in', () => {
    const b = book();
    b.spreads[1]!.frames.push(frame({ x: -30, y: -20, w: 400, h: 300 }, 'p1', { crop: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 } }));
    const [p] = photos(blurbPage(b, 2));
    expectRect(p!.rect, { x: -21, y: -11, w: 400, h: 300 });
    expectRect(p!.crop, { x: 0.1, y: 0.1, w: 0.8, h: 0.8 });
  });

  it('a cover-fit photo with no spare picture is zoomed in just enough to fill the bleed, never stretched', () => {
    const b = book();
    // 3:2 photo in a 3:2 frame: the cover fit is the whole photo
    b.spreads[1]!.frames.push(frame({ x: 0, y: 0, w: 300, h: 200 }, 'p2'));
    const [p] = photos(blurbPage(b, 2));
    expectRect(p!.rect, { x: 0, y: 0, w: 309, h: 209 });
    expectUnstretched(p!);
    expect(p!.crop.h).toBeCloseTo(1, 12);
    expect(p!.crop.w).toBeLessThan(1);
  });

  it('without bleed (a plain PDF) a frame at the trim is not extended', () => {
    const b = book();
    b.spreads[1]!.frames.push(frame({ x: 0, y: 0, w: 400, h: 300 }, 'p1', { crop: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 } }));
    const job = plainJob(b, ctx, { bleed: false, marks: false, covers: false });
    const [p] = photos(job.pages[1]!.items);
    expect(p!.rect).toEqual({ x: 0, y: 0, w: 400, h: 300 });
    expect(p!.crop).toEqual({ x: 0.1, y: 0.1, w: 0.8, h: 0.8 });
    // still no border: the frame reaches the trim
    expect(fills(job.pages[1]!.items)).toHaveLength(1);
  });

  it('a full-spread photo is continuous across the fold and extended only on the outside edges', () => {
    const b = book();
    applyLayout(b.spreads[3]!, 'spread', def('spread-full'), b.settings);
    b.spreads[3]!.frames[0]!.photoId = 'p2';
    const [l] = photos(blurbPage(b, 6));
    const [r] = photos(blurbPage(b, 7));
    expectRect(l!.rect, { x: 0, y: 0, w: 1710, h: 864 });
    expectRect(r!.rect, { x: -855, y: 0, w: 1710, h: 864 });
    expect(r!.crop).toEqual(l!.crop);
    expectUnstretched(l!);
  });
});

describe('frames that print nothing', () => {
  it('a removed photo or one not in the library prints as an empty frame', () => {
    const b = book();
    b.removed = ['p1'];
    b.spreads[1]!.frames.push(frame({ x: 100, y: 100, w: 200, h: 150 }, 'p1'));
    b.spreads[1]!.frames.push(frame({ x: 400, y: 100, w: 200, h: 150 }, 'nope'));
    const items = blurbPage(b, 2);
    expect(photos(items)).toHaveLength(0);
    expect(items).toHaveLength(1);
  });

  it('skips frames and text that have no usable size', () => {
    const b = book();
    b.spreads[1]!.frames.push(frame({ x: 100, y: 100, w: 0, h: 150 }, 'p1'));
    b.spreads[1]!.frames.push(frame({ x: NaN, y: 100, w: 100, h: 150 }, 'p1'));
    b.spreads[1]!.frames.push(frame({ x: 100, y: 100, w: 100, h: Infinity }, 'p1'));
    b.spreads[1]!.frames.push(frame({ x: 100, y: 100, w: 1.5, h: 150 }, 'p1')); // the border leaves no photo
    b.spreads[1]!.texts.push(textBox({ x: 100, y: 400, w: 300, h: 100 }, 'Hello', b, { style: { ...b.settings.textStyle, size: 0 } }));
    b.spreads[1]!.texts.push(textBox({ x: 100, y: 400, w: 300, h: 100 }, 'Hello', b, { style: { ...b.settings.textStyle, size: NaN } }));
    b.spreads[1]!.texts.push(textBox({ x: 100, y: NaN, w: 300, h: 100 }, 'Hello', b));
    b.spreads[1]!.texts.push(textBox({ x: 100, y: 400, w: 300, h: 100 }, ' \n\n  ', b));
    const job = blurbPagesJob(b, ctx);
    expectSound(job);
    expect(photos(job.pages[1]!.items)).toHaveLength(0);
    expect(texts(job.pages[1]!.items)).toHaveLength(0);
  });

  it('rounds and clamps picked colours to bytes', () => {
    const b = book();
    b.spreads[1]!.paper.left = { kind: 'srgb', r: 127.6, g: 300, b: -5 };
    expect(fillOf(blurbPage(b, 2)[0]!)?.color).toEqual({ Srgb: { r: 128, g: 255, b: 0 } });
    b.spreads[1]!.paper.left = { kind: 'srgb', r: NaN, g: 1, b: 2 };
    expect(fillOf(blurbPage(b, 2)[0]!)?.color).toEqual({ Srgb: { r: 0, g: 1, b: 2 } });
  });
});

describe('captions', () => {
  it('with captionSpace 0 a caption takes one line off the bottom of the frame and the photo the rest', () => {
    const b = book();
    b.spreads[1]!.frames.push(frame({ x: 100, y: 100, w: 200, h: 150 }, 'p1', { caption: 'Kyoto' }));
    const items = blurbPage(b, 2);
    const line = 9 * CAPTION_LINE;
    const [p] = photos(items);
    const [t] = texts(items);
    expectRect(fillOf(items[1]!)!.rect, { x: 109, y: 109, w: 200, h: 150 - line });
    expectRect(p!.rect, { x: 110, y: 110, w: 198, h: 150 - line - 2 });
    // the picture is cut, not squeezed: the crop keeps the frame's scale
    expectRect(p!.crop, { x: 1 / 200, y: 1 / 150, w: 198 / 200, h: (150 - line - 2) / 150 });
    expectUnstretched(p!);
    expect(close(t!.baseline, 9 + 100 + 150 - line + 9 * 1.01377)).toBe(true);
    expect(t!.baseline).toBeLessThan(9 + 100 + 150);
  });

  it('with captionSpace above 0 the caption sits in the space below the frame and the photo keeps the frame', () => {
    const b = book();
    b.settings.border.on = false;
    b.spreads[1]!.frames.push(frame({ x: 100, y: 100, w: 200, h: 150 }, 'p1', { caption: 'Kyoto', captionSpace: 20 }));
    const items = blurbPage(b, 2);
    expect(photos(items)[0]!.rect).toEqual({ x: 109, y: 109, w: 200, h: 150 });
    expect(close(texts(items)[0]!.baseline, 9 + 250 + 9 * 1.01377)).toBe(true);
  });

  it('an empty caption takes no room', () => {
    const b = book();
    b.settings.border.on = false;
    b.spreads[1]!.frames.push(frame({ x: 100, y: 100, w: 200, h: 150 }, 'p1', { caption: ' ' }));
    const items = blurbPage(b, 2);
    expect(photos(items)[0]!.rect).toEqual({ x: 109, y: 109, w: 200, h: 150 });
    expect(texts(items)).toHaveLength(0);
  });

  it('frameParts gives the editor the same photo rect and caption strip', () => {
    const style = book().settings.captionStyle;
    const f = frame({ x: 10, y: 20, w: 100, h: 80 }, 'p1', { caption: 'A' });
    expect(frameParts(f, style)).toEqual({ photo: { x: 10, y: 20, w: 100, h: 80 - 9 * CAPTION_LINE }, caption: { x: 10, y: 20 + 80 - 9 * CAPTION_LINE, w: 100, h: 9 * CAPTION_LINE } });
    const g = frame({ x: 10, y: 20, w: 100, h: 80 }, 'p1', { caption: 'A', captionSpace: 15 });
    expect(frameParts(g, style)).toEqual({ photo: { x: 10, y: 20, w: 100, h: 80 }, caption: { x: 10, y: 100, w: 100, h: 15 } });
    expect(frameParts(frame({ x: 10, y: 20, w: 100, h: 80 }), style)).toEqual({ photo: { x: 10, y: 20, w: 100, h: 80 }, caption: null });
  });

  it('a long caption breaks into lines with layoutText, overflow included', () => {
    const b = book();
    // 4.5 pt a character at 9 pt: "aaaa bbbb cccc" is 63 pt, so a 30 pt strip holds one word a line
    b.spreads[1]!.frames.push(frame({ x: 100, y: 100, w: 30, h: 150 }, 'p1', { caption: 'aaaa bbbb cccc', captionSpace: 14.4 }));
    const lines = texts(blurbPage(b, 2));
    expect(lines.map((l) => l.text)).toEqual(['aaaa', 'bbbb', 'cccc']);
    expect(close(lines[1]!.baseline - lines[0]!.baseline, 9 * 1.3)).toBe(true);
  });
});

describe('text boxes', () => {
  it('come after captions, in the text style, aligned as set', () => {
    const b = book();
    b.spreads[1]!.texts.push(textBox({ x: 1000, y: 100, w: 300, h: 100 }, 'Title', b, { style: { ...b.settings.textStyle, family: 'Caveat', bold: true, align: 'centre', color: { kind: 'srgb', r: 200, g: 0, b: 0 } } }));
    b.spreads[1]!.frames.push(frame({ x: 900, y: 300, w: 200, h: 150 }, 'p1', { caption: 'Under' }));
    const items = blurbPage(b, 3);
    const kinds = items.map((it) => Object.keys(it)[0]);
    expect(kinds).toEqual(['Fill', 'Fill', 'Photo', 'TextLine', 'TextLine']);
    const title = textOf(items[4]!)!;
    expect(title).toMatchObject({ text: 'Title', font: { family: 'Caveat', bold: true }, size: 11, color: { Srgb: { r: 200, g: 0, b: 0 } }, align: 'Centre', x: 1150 - 846 });
  });

  it('uses the exact font family names the PDF writer knows', () => {
    const b = book();
    for (const [i, family] of (['Inter', 'Source Serif 4', 'Caveat'] as const).entries()) {
      b.spreads[1]!.texts.push(textBox({ x: 100, y: 100 + 50 * i, w: 300, h: 40 }, family, b, { style: { ...b.settings.textStyle, family } }));
    }
    expect(texts(blurbPage(b, 2)).map((t) => t.font.family)).toEqual(['Inter', 'Source Serif 4', 'Caveat']);
  });

  it('prints lines that overflow the box but drops lines wholly off the page', () => {
    const b = book();
    // 11 pt lines, 14.3 pt apart, starting 800 pt down: the fifth starts below the bleed (855)
    b.spreads[1]!.texts.push(textBox({ x: 100, y: 800, w: 300, h: 100 }, 'a\nb\nc\nd\ne\nf', b));
    b.spreads[1]!.texts.push(textBox({ x: 100, y: 100, w: 300, h: 20 }, 'x\ny\nz', b));
    const lines = texts(blurbPage(b, 2)).map((t) => t.text);
    expect(lines).toEqual(['a', 'b', 'c', 'd', 'x', 'y', 'z']);
  });

  it('white text is sRGB white and black text is black ink', () => {
    const b = book();
    b.spreads[1]!.texts.push(textBox({ x: 100, y: 100, w: 300, h: 40 }, 'w', b, { style: { ...b.settings.textStyle, color: { kind: 'white' } } }));
    b.spreads[1]!.texts.push(textBox({ x: 100, y: 200, w: 300, h: 40 }, 'k', b));
    expect(texts(blurbPage(b, 2)).map((t) => t.color)).toEqual([{ Srgb: { r: 255, g: 255, b: 255 } }, 'BlackInk']);
  });

  it('a text box crossing the fold prints its lines on both pages; one wholly on the left is not on the right', () => {
    const b = book();
    // 20 characters at 5.5 pt: 800 to 910, across the fold at 846
    b.spreads[1]!.texts.push(textBox({ x: 800, y: 100, w: 300, h: 40 }, 'across the fold here', b));
    b.spreads[1]!.texts.push(textBox({ x: 100, y: 300, w: 300, h: 40 }, 'left', b));
    expect(texts(blurbPage(b, 2)).map((t) => t.text)).toEqual(['across the fold here', 'left']);
    expect(texts(blurbPage(b, 3)).map((t) => t.text)).toEqual(['across the fold here']);
  });
});

describe('a whole book', () => {
  function bigBook(): Book {
    const b = newBook('Big', 'standard');
    const layout = def('grid-2x3');
    const spreads = 121; // 240 pages
    b.spreads = Array.from({ length: spreads }, (_, i) => ({ ...structuredClone(b.spreads[0]!), id: `s${i}` }));
    let n = 0;
    b.spreads.forEach((s, i) => {
      if (i > 0) applyLayout(s, 'left', layout, b.settings);
      if (i < spreads - 1) applyLayout(s, 'right', layout, b.settings);
      for (const f of s.frames) {
        f.photoId = LIBRARY[n % LIBRARY.length]!.id;
        f.caption = n % 2 === 0 ? `Photo number ${n}` : '';
        n++;
      }
      s.texts.push(textBox({ x: 100, y: 820, w: 600, h: 20 }, `Page footer ${i}`, b));
    });
    return b;
  }

  it('builds 240 pages in reasonable time, every item sound and no photo stretched', () => {
    const b = bigBook();
    const start = performance.now();
    const job = blurbPagesJob(b, ctx);
    const took = performance.now() - start;
    expect(job.pages).toHaveLength(240);
    expect(took).toBeLessThan(2000);
    expectSound(job);
    const all = job.pages.flatMap((p) => photos(p.items));
    expect(all).toHaveLength(240 * 6);
    for (const p of all) expectUnstretched(p);
  });

  it('the plain PDF of it is sound too, with covers, bleed and marks', () => {
    const job = plainJob(bigBook(), ctx, { bleed: true, marks: true, covers: true });
    expect(job.pages).toHaveLength(242);
    expectSound(job);
  });
});

// ------------------------------------------------------------ fix round 1

describe('a stored crop of the wrong shape', () => {
  it('is refitted about its centre to the frame shape, inside the photo, never stretched', () => {
    const b = book();
    // a 4:3 photo's whole picture in a square frame: the shapes disagree
    b.spreads[1]!.frames.push(frame({ x: 100, y: 100, w: 300, h: 300 }, 'p1', { border: false, crop: { x: 0, y: 0, w: 1, h: 1 } }));
    const [p] = photos(blurbPage(b, 2));
    expectRect(p!.crop, { x: 0.125, y: 0, w: 0.75, h: 1 });
    expectUnstretched(p!);
  });

  it('a photo relinked to a file of another shape keeps its crop centre and is not stretched', () => {
    const c = ctxWith([{ id: 'r1', width: 1000, height: 1500 }]);
    const b = book();
    // the crop was made for a 1500 × 1000 file: {1/6, 0, 2/3, 1} is square there
    b.spreads[1]!.frames.push(frame({ x: 100, y: 100, w: 300, h: 300 }, 'r1', { border: false, crop: { x: 1 / 6, y: 0, w: 2 / 3, h: 1 } }));
    const [p] = photos(blurbPage(b, 2, c));
    expectUnstretched(p!, c);
    expectRect(p!.crop, { x: 1 / 6, y: 0.5 - 2 / 9, w: 2 / 3, h: 4 / 9 });
    const shape = (p!.crop.w * 1000) / (p!.crop.h * 1500);
    expect(close(shape, p!.rect.w / p!.rect.h)).toBe(true);
  });

  it('a crop of the right shape is used as it is', () => {
    const b = book();
    b.spreads[1]!.frames.push(frame({ x: 100, y: 100, w: 400, h: 300 }, 'p1', { border: false, crop: { x: 0.05, y: 0.15, w: 0.8, h: 0.8 } }));
    expect(photos(blurbPage(b, 2))[0]!.crop).toEqual({ x: 0.05, y: 0.15, w: 0.8, h: 0.8 });
  });
});

describe('hasBorder', () => {
  const style = (b: Book) => b.settings;
  it('one rule: the frame or the book asks for a border, and no edge of the frame reaches the top, bottom or outside trim', () => {
    const b = book();
    const inside = frame({ x: 100, y: 100, w: 200, h: 150 });
    const top = frame({ x: 100, y: 0, w: 200, h: 150 });
    const outside = frame({ x: 1500, y: 100, w: 192, h: 150 });
    const fold = frame({ x: 646, y: 100, w: 200, h: 150 });
    expect(hasBorder(b, 1, inside)).toBe(true);
    expect(hasBorder(b, 1, fold)).toBe(true);
    // touching one trim edge: no border, whether the book or the frame asked
    expect(hasBorder(b, 1, top)).toBe(false);
    expect(hasBorder(b, 1, { ...top, border: true })).toBe(false);
    expect(hasBorder(b, 1, outside)).toBe(false);
    expect(hasBorder(b, 1, { ...outside, border: true })).toBe(false);
    // asked off
    expect(hasBorder(b, 1, { ...inside, border: false })).toBe(false);
    style(b).border.on = false;
    expect(hasBorder(b, 1, inside)).toBe(false);
    expect(hasBorder(b, 1, { ...inside, border: true })).toBe(true);
    style(b).border.width = 0;
    expect(hasBorder(b, 1, { ...inside, border: true })).toBe(false);
  });

  it('agrees with the print: a frame touching one trim edge prints no border fill, with or without border: true', () => {
    for (const border of [null, true]) {
      const b = book();
      b.spreads[1]!.frames.push(frame({ x: 100, y: 0, w: 200, h: 150 }, 'p1', { border }));
      const items = blurbPage(b, 2);
      expect(fills(items)).toHaveLength(1);
      expect(photos(items)[0]!.rect).toEqual({ x: 109, y: 0, w: 200, h: 159 });
    }
  });
});

describe('printedFrame', () => {
  const P1 = { width: 1000, height: 750 };

  it('gives the screen the border, the photo rect and crop and the caption strip the print uses, in spread space', () => {
    const b = book();
    const f = frame({ x: 900, y: 100, w: 200, h: 150 }, 'p1', { caption: 'Kyoto' });
    b.spreads[1]!.frames.push(f);
    const got = printedFrame(b, 1, f, P1);
    const line = 9 * CAPTION_LINE;
    expect(got.border).toEqual({ rect: { x: 900, y: 100, w: 200, h: 150 - line }, width: 1, color: { kind: 'white' } });
    const items = blurbPage(b, 3);
    const p = photos(items)[0]!;
    expectRect(got.photo!.rect, { x: p.rect.x + 846, y: p.rect.y - 9, w: p.rect.w, h: p.rect.h });
    expect(got.photo!.crop).toEqual(p.crop);
    expect(got.caption).toEqual({ x: 900, y: 250 - line, w: 200, h: line });
  });

  it('includes the bleed extension and the crop after it', () => {
    const b = book();
    const f = frame({ x: 0, y: 0, w: 400, h: 300 }, 'p1', { crop: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 } });
    const got = printedFrame(b, 1, f, P1);
    expect(got.border).toBeNull();
    expectRect(got.photo!.rect, { x: -9, y: -9, w: 409, h: 309 });
    expectRect(got.photo!.crop, { x: 0.082, y: 0.076, w: 0.818, h: 0.824 });
  });

  it('includes the refit of a crop of the wrong shape', () => {
    const b = book();
    const f = frame({ x: 100, y: 100, w: 300, h: 300 }, 'r1', { border: false, crop: { x: 1 / 6, y: 0, w: 2 / 3, h: 1 } });
    expectRect(printedFrame(b, 1, f, { width: 1000, height: 1500 }).photo!.crop, { x: 1 / 6, y: 0.5 - 2 / 9, w: 2 / 3, h: 4 / 9 });
  });

  it('an empty frame has no photo and no border but keeps its caption strip', () => {
    const b = book();
    const f = frame({ x: 100, y: 100, w: 200, h: 150 }, null, { caption: 'Here', captionSpace: 14.4 });
    expect(printedFrame(b, 1, f, undefined)).toEqual({ border: null, photo: null, caption: { x: 100, y: 250, w: 200, h: 14.4 } });
  });

  it('on the cover, a frame at the trim runs out into the 22 pt wrap and nothing extends at the spine folds', () => {
    const b = book();
    const f = frame({ x: 0, y: 0, w: 300, h: 200 }, 'p2', { border: false });
    expect(printedFrame(b, -1, f, { width: 1500, height: 1000 }).photo!.rect).toEqual({ x: -22, y: -22, w: 322, h: 222 });
    const atFold = frame({ x: 858 + 33, y: 100, w: 300, h: 200 }, 'p2', { border: false });
    expect(printedFrame(b, -1, atFold, { width: 1500, height: 1000 }).photo!.rect).toEqual({ x: 891, y: 100, w: 300, h: 200 });
  });
});

describe('captions on frames without a photo', () => {
  it('an empty frame and a frame whose photo was removed still print their captions', () => {
    const b = book();
    b.removed = ['p1'];
    b.spreads[1]!.frames.push(frame({ x: 100, y: 100, w: 200, h: 150 }, null, { caption: 'Empty here', captionSpace: 14.4 }));
    b.spreads[1]!.frames.push(frame({ x: 400, y: 100, w: 200, h: 150 }, 'p1', { caption: 'Removed here' }));
    b.spreads[1]!.frames.push(frame({ x: 100, y: 400, w: 200, h: 150 }, 'nope', { caption: 'Unknown here' }));
    const items = blurbPage(b, 2);
    expect(photos(items)).toHaveLength(0);
    expect(fills(items)).toHaveLength(1);
    expect(texts(items).map((t) => t.text)).toEqual(['Empty here', 'Removed here', 'Unknown here']);
  });
});
