import { describe, expect, it } from 'vitest';
import type { Measure } from '../book/textLayout';
import { newBook, type Book, type Frame } from '../book/model';
import { cssColor, drawSpread, stripDrawing, type DrawContext } from './drawing';

/** Five points a character. */
const five: Measure = (text) => Array.from(text).length * 5;

function frame(id: string, rect: Frame['rect'], photoId: string | null, over: Partial<Frame> = {}): Frame {
  return { id, rect, photoId, crop: null, caption: '', border: null, ...over };
}

function bookWith(index: number, frames: Frame[]): Book {
  const book = newBook('Test', 'premium-matte');
  book.spreads[index]!.frames = frames;
  return book;
}

function ctx(over: Partial<DrawContext> = {}): DrawContext {
  return {
    photos: new Map([
      ['a', { id: 'a', width: 600, height: 400 }],
      ['b', { id: 'b', width: 600, height: 400 }],
    ]),
    missing: new Set(),
    measure: five,
    ...over,
  };
}

describe('drawSpread', () => {
  it('draws a framed photo inside its 1 pt border, cropped to cover', () => {
    const book = bookWith(2, [frame('f1', { x: 100, y: 100, w: 200, h: 200 }, 'a')]);
    const [f] = drawSpread(book, 2, ctx()).frames;
    expect(f!.state).toBe('photo');
    expect(f!.border!.rect).toEqual({ x: 100, y: 100, w: 200, h: 200 });
    expect(f!.border!.color).toBe('#ffffff');
    expect(f!.photo!.rect).toEqual({ x: 101, y: 101, w: 198, h: 198 });
    // A 3:2 photo covers the square frame with the middle two thirds of its
    // width (300 pt wide drawn); the border hides 1 pt of that on each side.
    expect(f!.photo!.crop.x).toBeCloseTo(51 / 300, 6);
    expect(f!.photo!.crop.w).toBeCloseTo(198 / 300, 6);
    expect(f!.photo!.crop.y).toBeCloseTo(1 / 200, 6);
    expect(f!.photo!.crop.h).toBeCloseTo(198 / 200, 6);
  });

  it('gives a frame on the outside trim no border and pushes it into the bleed, as print does', () => {
    const book = bookWith(2, [frame('f1', { x: 0, y: 0, w: 300, h: 200 }, 'a')]);
    const [f] = drawSpread(book, 2, ctx()).frames;
    expect(f!.border).toBeNull();
    expect(f!.photo!.rect).toEqual({ x: -9, y: -9, w: 309, h: 209 });
  });

  it('draws a frame across the fold once, whole, on a middle spread', () => {
    const book = bookWith(2, [frame('f1', { x: 700, y: 100, w: 300, h: 200 }, 'a')]);
    const { frames } = drawSpread(book, 2, ctx());
    expect(frames).toHaveLength(1);
    expect(frames[0]!.photo!.rect).toEqual({ x: 701, y: 101, w: 298, h: 198 });
  });

  it('shows a frame with no photo, or with a photo the book does not have, as empty', () => {
    const book = bookWith(2, [
      frame('f1', { x: 100, y: 100, w: 200, h: 200 }, null),
      frame('f2', { x: 400, y: 100, w: 200, h: 200 }, 'gone'),
      frame('f3', { x: 900, y: 100, w: 200, h: 200 }, 'b'),
    ]);
    book.removed = ['b'];
    const states = drawSpread(book, 2, ctx()).frames.map((f) => [f.id, f.state, f.photo]);
    expect(states).toEqual([
      ['f1', 'empty', null],
      ['f2', 'empty', null],
      ['f3', 'empty', null],
    ]);
  });

  it('shows a photo whose file is missing as missing, with no picture', () => {
    const book = bookWith(2, [frame('f1', { x: 100, y: 100, w: 200, h: 200 }, 'a')]);
    const [f] = drawSpread(book, 2, ctx({ missing: new Set(['a']) })).frames;
    expect(f!.state).toBe('missing');
    expect(f!.photoId).toBe('a');
    expect(f!.photo).toBeNull();
  });

  it('gives the printed resolution of the photo', () => {
    // 600 px over 480 pt (6.67 in) is 90 DPI.
    const book = bookWith(2, [frame('f1', { x: 100, y: 100, w: 480, h: 320 }, 'a')]);
    const [f] = drawSpread(book, 2, ctx()).frames;
    expect(f!.dpi).toBeCloseTo(90);
  });

  it('places caption lines and text box lines where print puts them, only when the fonts are ready', () => {
    const book = bookWith(2, [frame('f1', { x: 100, y: 100, w: 200, h: 200 }, 'a', { caption: 'Kyoto' })]);
    book.spreads[2]!.texts = [
      {
        id: 't1',
        rect: { x: 900, y: 50, w: 300, h: 100 },
        text: 'Hello there',
        style: { family: 'Caveat', bold: true, size: 20, color: { kind: 'srgb', r: 255, g: 0, b: 16 }, align: 'centre' },
        role: 'free',
      },
    ];
    const drawn = drawSpread(book, 2, ctx());
    const caption = drawn.frames[0]!.captions;
    expect(caption).toHaveLength(1);
    expect(caption[0]).toMatchObject({ text: 'Kyoto', family: 'Inter', size: 9, x: 100, align: 'left' });
    // The caption takes one line (9 × 1.6) off the bottom of the frame.
    expect(drawn.frames[0]!.photo!.rect.h).toBeCloseTo(200 - 14.4 - 2);
    const [line] = drawn.texts[0]!.lines;
    expect(line).toMatchObject({ text: 'Hello there', family: 'Caveat', bold: true, x: 1050, align: 'centre', color: '#ff0010' });

    const noFonts = drawSpread(book, 2, ctx({ measure: null }));
    expect(noFonts.frames[0]!.captions).toEqual([]);
    expect(noFonts.texts[0]!.lines).toEqual([]);
    expect(noFonts.texts[0]!.id).toBe('t1');
  });

  it('gives the paper of each page the first and last spread have', () => {
    const book = newBook('Test', 'premium-matte');
    book.spreads[0]!.paper.right = { kind: 'black' };
    expect(drawSpread(book, 0, ctx()).pages).toEqual([{ side: 'right', paper: '#000000' }]);
    expect(drawSpread(book, 10, ctx()).pages).toEqual([{ side: 'left', paper: '#ffffff' }]);
    expect(drawSpread(book, 3, ctx()).pages.map((p) => p.side)).toEqual(['left', 'right']);
  });

  it('gives the caption of an empty frame too, as print does', () => {
    const book = bookWith(2, [frame('f1', { x: 100, y: 100, w: 200, h: 200 }, null, { caption: 'Soon' })]);
    const [f] = drawSpread(book, 2, ctx()).frames;
    expect(f!.captions.map((l) => l.text)).toEqual(['Soon']);
  });
});

describe('stripDrawing', () => {
  it('keeps the drawing of a spread that has not changed', () => {
    const book = bookWith(2, [frame('f1', { x: 100, y: 100, w: 200, h: 200 }, 'a')]);
    const c = ctx({ measure: null });
    const first = stripDrawing(book, 2, c);
    expect(stripDrawing(book, 2, c)).toBe(first);
    const changed = { ...book, spreads: book.spreads.map((s, i) => (i === 2 ? { ...s, locked: true } : s)) };
    expect(stripDrawing(changed, 2, c)).not.toBe(first);
  });
});

describe('cssColor', () => {
  it('turns book colours into CSS colours', () => {
    expect(cssColor({ kind: 'srgb', r: 1, g: 2, b: 255 })).toBe('#0102ff');
    expect(cssColor({ kind: 'black' })).toBe('#000000');
    expect(cssColor({ kind: 'white' })).toBe('#ffffff');
  });
});
