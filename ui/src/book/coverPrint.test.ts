import { describe, expect, it } from 'vitest';
import type { PrintItem } from '../api/bindings/PrintItem';
import { coverDesign, coverGeometry, spineTextBox } from './cover';
import { newBook, type Book, type Frame } from './model';
import { blurbCoverJob, plainJob, type PrintContext } from './printList';
import type { Measure } from './textLayout';

type Text = Extract<PrintItem, { TextLine: unknown }>['TextLine'];
type Photo = Extract<PrintItem, { Photo: unknown }>['Photo'];
type Fill = Extract<PrintItem, { Fill: unknown }>['Fill'];
const texts = (items: PrintItem[]): Text[] => items.flatMap((it) => ('TextLine' in it ? [it.TextLine] : []));
const photos = (items: PrintItem[]): Photo[] => items.flatMap((it) => ('Photo' in it ? [it.Photo] : []));
const fills = (items: PrintItem[]): Fill[] => items.flatMap((it) => ('Fill' in it ? [it.Fill] : []));

/** Half the size per character. */
const measure: Measure = (text, style) => text.length * style.size * 0.5;
const ctx: PrintContext = { photos: new Map([['p1', { id: 'p1', width: 3000, height: 1000 }]]), measure };

function book(pages = 20): Book {
  const b = newBook('Japan 2026', 'standard');
  while (2 * b.spreads.length - 2 < pages) b.spreads.push({ ...structuredClone(b.spreads[1]!), id: crypto.randomUUID() });
  b.cover = { ...b.cover, frames: [], texts: [] };
  return b;
}

function frame(rect: Frame['rect'], photoId: string | null = 'p1'): Frame {
  return { id: crypto.randomUUID(), rect, photoId, crop: null, caption: '', border: false, captionSpace: 0 };
}

describe('blurbCoverJob', () => {
  it('is one page of (1760 + spine) × 918 with the trim inset 22', () => {
    const job = blurbCoverJob(book(), ctx);
    expect(job.pages).toHaveLength(1);
    const page = job.pages[0]!;
    expect([page.width, page.height]).toEqual([1793, 918]);
    expect(page.trim).toEqual({ x: 22, y: 22, w: 1749, h: 874 });
    expect(job.title).toBe('Japan 2026');
  });

  it('prints a wrap photo over the whole page, out to the wrap edge', () => {
    const b = book();
    b.cover = coverDesign('wrap-photo', b);
    b.cover.frames[0]!.photoId = 'p1';
    const [p] = photos(blurbCoverJob(b, ctx).pages[0]!.items);
    expect(p!.rect).toEqual({ x: 0, y: 0, w: 1793, h: 918 });
  });

  it('places a front item 22 pt in from the page, by the front panel, and keeps it on the page', () => {
    const b = book();
    const g = coverGeometry(33);
    b.cover.frames.push(frame({ x: g.front.x + 100, y: 100, w: 300, h: 100 }));
    const [p] = photos(blurbCoverJob(b, ctx).pages[0]!.items);
    expect(p!.rect).toEqual({ x: 22 + g.front.x + 100, y: 122, w: 300, h: 100 });
  });

  it('prints black text as black ink and black paper as rich black, as the pages do', () => {
    const b = book();
    b.settings.paperColor = { kind: 'black' };
    b.cover = { ...coverDesign('front-photo-band', b), id: b.cover.id };
    const items = blurbCoverJob(b, ctx).pages[0]!.items;
    expect(fills(items)[0]!.color).toBe('RichBlack');
    expect(texts(items).find((t) => t.text === 'Japan 2026')!.color).toBe('BlackInk');
    expect(texts(items).every((t) => t.rotate === 'None')).toBe(true);
  });

  it('prints the spine text a quarter turn clockwise when it fits (Review Focus 5)', () => {
    const b = book(80); // standard, 74 to 146 pages: 41 pt
    b.cover.texts.push(spineTextBox(b, 41));
    const spine = texts(blurbCoverJob(b, ctx).pages[0]!.items).filter((t) => t.rotate === 'Clockwise90');
    expect(spine.map((t) => t.text)).toEqual(['Japan 2026']);
    const line = spine[0]!;
    // Centred on the spine across, its middle half way down the trim.
    const size = line.size;
    const ascent = 1.01377;
    const centreX = 22 + 858 + 41 / 2;
    // The glyph tops face +x: the baseline sits left of the line's middle.
    expect(line.x).toBeLessThan(centreX);
    expect(line.x).toBeGreaterThan(centreX - size * ascent);
    expect(line.align).toBe('Centre');
    expect(line.baseline).toBeCloseTo(22 + 874 / 2, 6);
  });

  it('leaves the spine text out when the spine is too narrow for it, and keeps it in the book (Review Focus 5)', () => {
    const b = book(80);
    b.cover.texts.push(spineTextBox(b, 41));
    b.settings.spineOverride = 33;
    const job = blurbCoverJob(b, ctx);
    expect(texts(job.pages[0]!.items)).toEqual([]);
    expect(b.cover.texts).toHaveLength(1);
  });

  it('every item is on the page and every number is finite', () => {
    const b = book(80);
    b.cover = coverDesign('wrap-photo', b);
    b.cover.frames[0]!.photoId = 'p1';
    b.cover.texts.push(spineTextBox(b, 41));
    const page = blurbCoverJob(b, ctx).pages[0]!;
    for (const t of texts(page.items)) expect([t.x, t.baseline, t.size].every(Number.isFinite)).toBe(true);
    for (const r of [...fills(page.items), ...photos(page.items)].map((i) => i.rect)) {
      expect(r.x >= 0 && r.y >= 0 && r.x + r.w <= page.width + 1e-9 && r.y + r.h <= page.height + 1e-9).toBe(true);
    }
  });
});

describe('plainJob with covers', () => {
  it('leaves spine text off the front and back pages', () => {
    const b = book(80);
    b.cover.texts.push(spineTextBox(b, 41));
    const job = plainJob(b, ctx, { bleed: false, marks: false, covers: true });
    const all = [job.pages[0]!, job.pages[job.pages.length - 1]!].flatMap((p) => texts(p.items));
    expect(all).toEqual([]);
  });

  it('with bleed, a borderless photo at the spine edge runs into the bleed there, as a page does at the fold', () => {
    const b = book(80);
    b.settings.border = { ...b.settings.border, on: false };
    const g = coverGeometry(41);
    b.cover.frames.push(frame({ x: g.front.x, y: 100, w: 200, h: 200 }), frame({ x: g.back.x + g.back.w - 200, y: 100, w: 200, h: 200 }));
    const job = plainJob(b, ctx, { bleed: true, marks: false, covers: true });
    const front = job.pages[0]!;
    const back = job.pages[job.pages.length - 1]!;
    const [f] = photos(front.items);
    const [k] = photos(back.items);
    expect(f!.rect.x).toBeCloseTo(0, 9);
    expect(k!.rect.x + k!.rect.w).toBeCloseTo(back.width, 9);
  });
});
