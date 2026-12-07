import { describe, expect, it } from 'vitest';
import { addSpineTitle, applyCoverLayout, bookSpine, coverDesign, coverGeometry, isSpineText, MIN_SPINE_FOR_TEXT, reflowCover, setBookTitle, setSpineOverride, spineTextFits } from './cover';
import { DEFAULT_DRAFT, makeDraft } from './draft';
import { setText } from './edit';
import { BUILT_IN_LAYOUTS } from './layouts';
import { newBook, type Book, type Frame, type Spread, type TextBox, type TextStyle } from './model';

const style = (size: number): TextStyle => ({ family: 'Inter', bold: true, size, color: { kind: 'black' }, align: 'centre' });

function frame(x: number, w: number, id: string = crypto.randomUUID()): Frame {
  return { id, rect: { x, y: 100, w, h: 200 }, photoId: null, crop: null, caption: '', border: null };
}

function text(x: number, w: number, id: string = crypto.randomUUID()): TextBox {
  return { id, rect: { x, y: 100, w, h: 600 }, text: 'Title', style: style(14), role: 'heading' };
}

function withPages(pages: number, paper: Book['settings']['paper'] = 'standard'): Book {
  const book = newBook('Japan 2026', paper);
  while (2 * book.spreads.length - 2 < pages) book.spreads.push({ ...structuredClone(book.spreads[1]!), id: crypto.randomUUID() });
  return book;
}

describe('coverGeometry', () => {
  it('puts the panels side by side in cover space, the origin at the trim top-left', () => {
    const g = coverGeometry(41);
    expect(g.back).toEqual({ x: 0, y: 0, w: 858, h: 874 });
    expect(g.spine).toEqual({ x: 858, y: 0, w: 41, h: 874 });
    expect(g.front).toEqual({ x: 899, y: 0, w: 858, h: 874 });
    expect(g.trim).toEqual({ x: 0, y: 0, w: 1757, h: 874 });
    expect(g.wrap).toBe(22);
    expect(g.safe).toBe(18);
  });
});

describe('bookSpine', () => {
  it('reads the table for the page count and paper', () => {
    expect(bookSpine(withPages(20))).toEqual({ pt: 33, overridden: false });
    expect(bookSpine(withPages(80))).toEqual({ pt: 41, overridden: false });
    expect(bookSpine(withPages(52, 'premium-matte'))).toEqual({ pt: 41, overridden: false });
  });

  it('returns the override when there is one', () => {
    const book = withPages(20);
    book.settings.spineOverride = 37;
    expect(bookSpine(book)).toEqual({ pt: 37, overridden: true });
  });

  it('never throws for a page count the table refuses', () => {
    const book = withPages(20);
    book.spreads.length = 3; // 4 pages
    expect(bookSpine(book).pt).toBe(33);
    expect(bookSpine(withPages(500)).pt).toBe(89);
  });
});

describe('spineTextFits', () => {
  it('needs room for the line inside the 9 pt each side, and the least spine Blurb takes text on', () => {
    expect(spineTextFits(41, style(14))).toBe(true);
    expect(spineTextFits(41, style(20))).toBe(false); // 41 − 18 = 23 < 24
    expect(spineTextFits(33, style(12))).toBe(false); // the line fits, the spine is under the least
    expect(spineTextFits(MIN_SPINE_FOR_TEXT, style(10))).toBe(true);
    expect(spineTextFits(Number.NaN, style(10))).toBe(false);
    // The spine box is a line deep at LINE_HEIGHT (1.3), as the checks lay it out: 14 pt needs 18.2 inside 36 − 18 (Minor 2).
    expect(spineTextFits(36, style(14))).toBe(false);
    expect(spineTextFits(37, style(14))).toBe(true);
  });
});

describe('reflowCover', () => {
  it('moves a front item by the change, re-centres a spine item and leaves a back item (Review Focus 4)', () => {
    const cover: Spread = { id: 'c', frames: [], texts: [], layoutId: null, editedByHand: false, locked: false, paper: { left: null, right: null } };
    cover.frames.push(frame(100, 300, 'back'), frame(1000, 300, 'front'));
    cover.texts.push(text(858 + 4, 25, 'spine'));
    reflowCover(cover, 33, 41);
    expect(cover.frames.find((f) => f.id === 'back')!.rect.x).toBe(100);
    expect(cover.frames.find((f) => f.id === 'front')!.rect.x).toBe(1008);
    expect(cover.texts[0]!.rect.x).toBe(858 + 4 + 4);
  });

  it('stretches an item that spans the spine, so a wrap photo still covers the cover', () => {
    const cover = coverDesign('wrap-photo', withPages(20));
    reflowCover(cover, 33, 54);
    expect(cover.frames[0]!.rect).toEqual({ x: 0, y: 0, w: 1716 + 54, h: 874 });
  });

  it('does nothing when the spine is the same', () => {
    const cover = coverDesign('front-photo-band', withPages(20));
    const before = structuredClone(cover);
    reflowCover(cover, 33, 33);
    expect(cover).toEqual(before);
  });
});

describe('coverDesign', () => {
  it('wrap-photo: one frame over the whole trim and the title on the front', () => {
    const book = withPages(20);
    const cover = coverDesign('wrap-photo', book);
    expect(cover.id).toBe(book.cover.id);
    expect(cover.frames).toHaveLength(1);
    expect(cover.frames[0]!.rect).toEqual({ x: 0, y: 0, w: 1749, h: 874 });
    const title = cover.texts.find((t) => t.text === 'Japan 2026')!;
    expect(title.rect.x).toBeGreaterThanOrEqual(858 + 33 + 18);
  });

  it('front-photo-band: a photo on the front and the title in a band below it, inside the safe line', () => {
    const book = withPages(20);
    book.subtitle = 'Spring';
    const cover = coverDesign('front-photo-band', book);
    const g = coverGeometry(33);
    expect(cover.frames).toHaveLength(1);
    const photo = cover.frames[0]!.rect;
    expect(photo.x).toBe(g.front.x);
    expect(photo.x + photo.w).toBe(g.front.x + g.front.w);
    expect(photo.y).toBe(0);
    const [title, subtitle] = cover.texts;
    expect(title!.text).toBe('Japan 2026');
    expect(subtitle!.text).toBe('Spring');
    for (const t of cover.texts) {
      expect(t.rect.y).toBeGreaterThan(photo.y + photo.h);
      expect(t.rect.x).toBeGreaterThanOrEqual(g.front.x + g.safe);
      expect(t.rect.y + t.rect.h).toBeLessThanOrEqual(874 - g.safe);
    }
  });
});

describe('isSpineText', () => {
  it('is a text box whose centre is on the spine', () => {
    expect(isSpineText(text(858 + 4, 25), 33)).toBe(true);
    expect(isSpineText(text(1000, 300), 33)).toBe(false);
  });
});

describe('cover edits', () => {
  it('applyCoverLayout lays out the front panel only, keeps free text and refuses a spread layout', () => {
    const book = withPages(20);
    const back = { ...frame(100, 300), id: 'back' };
    book.cover.frames.push(back);
    const def = BUILT_IN_LAYOUTS.find((d) => d.id === 'grid-2x2')!;
    applyCoverLayout(book, 'front', def);
    const g = coverGeometry(33);
    const front = book.cover.frames.filter((f) => f.id !== 'back');
    expect(front).toHaveLength(4);
    for (const f of front) {
      expect(f.rect.x).toBeGreaterThanOrEqual(g.front.x + book.settings.margin - 1e-9);
      expect(f.rect.x + f.rect.w).toBeLessThanOrEqual(g.front.x + g.front.w - book.settings.margin + 1e-9);
    }
    expect(book.cover.frames.some((f) => f.id === 'back')).toBe(true);
    expect(book.cover.texts.map((t) => t.text)).toContain('Japan 2026');
    expect(book.cover.editedByHand).toBe(true);
    const spread = BUILT_IN_LAYOUTS.find((d) => d.scope === 'spread')!;
    expect(() => applyCoverLayout(book, 'back', spread)).toThrow();
  });

  it('addSpineTitle puts the title on the spine, centred, as heading text', () => {
    const book = withPages(80);
    const id = addSpineTitle(book);
    const t = book.cover.texts.find((x) => x.id === id)!;
    expect(t.role).toBe('heading');
    expect(t.text).toBe('Japan 2026');
    expect(isSpineText(t, 41)).toBe(true);
    expect(t.rect.x + t.rect.w / 2).toBeCloseTo(858 + 41 / 2, 9);
  });

  it('the spine title is white over a photo frame that covers the spine, black on the plain spine', () => {
    const book = withPages(80);
    book.cover = coverDesign('front-photo-band', book);
    const plainId = addSpineTitle(book);
    const plain = book.cover.texts.find((x) => x.id === plainId)!;
    expect(plain.style.color).toEqual({ kind: 'black' });
    book.cover = coverDesign('wrap-photo', book);
    const photoId = addSpineTitle(book);
    const onPhoto = book.cover.texts.find((x) => x.id === photoId)!;
    expect(onPhoto.style.color).toEqual({ kind: 'white' });
  });

  it('setSpineOverride takes a sensible number or null, nothing else', () => {
    const book = withPages(20);
    setSpineOverride(book, 41);
    expect(book.settings.spineOverride).toBe(41);
    setSpineOverride(book, Number.NaN);
    expect(book.settings.spineOverride).toBe(41);
    setSpineOverride(book, -3);
    expect(book.settings.spineOverride).toBe(41);
    setSpineOverride(book, null);
    expect(book.settings.spineOverride).toBeNull();
  });

  it('setBookTitle changes the book title, the cover title, the spine title and the title page heading', () => {
    const book = withPages(80);
    book.spreads = makeDraft([], book.settings, BUILT_IN_LAYOUTS, DEFAULT_DRAFT, { title: book.title, subtitle: '' }).spreads;
    addSpineTitle(book);
    setBookTitle(book, 'title', 'Kyoto');
    expect(book.title).toBe('Kyoto');
    expect(book.cover.texts.filter((t) => t.text === 'Kyoto')).toHaveLength(2);
    expect(book.spreads[0]!.texts.map((t) => t.text)).toContain('Kyoto');
    expect(JSON.stringify(book)).not.toContain('Japan 2026');
  });

  it('setBookTitle follows the title typed a letter at a time, through an empty field (I3)', () => {
    const book = withPages(80);
    addSpineTitle(book);
    for (const t of ['', 'K', 'Ky', '', 'Kyo']) setBookTitle(book, 'title', t);
    expect(book.cover.texts.filter((t) => t.text === 'Kyo')).toHaveLength(2);
  });

  it('a subtitle typed on a new book reaches the cover, under the title, and clearing it keeps the place (I2)', () => {
    for (const kind of ['front-photo-band', 'wrap-photo'] as const) {
      const book = withPages(20);
      book.cover = coverDesign(kind, book);
      for (const t of ['S', 'Sub']) setBookTitle(book, 'subtitle', t);
      expect(book.subtitle).toBe('Sub');
      book.subtitle = 'Sub';
      const designed = coverDesign(kind, book).texts.find((t) => t.text === 'Sub')!;
      const sub = book.cover.texts.find((t) => t.text === 'Sub')!;
      expect(sub.rect, kind).toEqual(designed.rect);
      expect(sub.style, kind).toEqual(designed.style);
      setBookTitle(book, 'subtitle', '');
      setBookTitle(book, 'subtitle', 'Spring');
      expect(book.cover.texts.filter((t) => t.text === 'Spring'), kind).toHaveLength(1);
      expect(book.cover.texts.filter((t) => t.text !== 'Spring' && t.text !== 'Japan 2026'), kind).toEqual([]);
    }
  });

  it('a subtitle typed first on a book saved before titles were tied to the cover still reaches it (I2)', () => {
    const book = withPages(20);
    const old = JSON.parse(JSON.stringify(book, (k, v: unknown) => (k === 'binds' ? undefined : v))) as Book;
    setBookTitle(old, 'subtitle', 'Spring');
    old.subtitle = 'Spring';
    const designed = coverDesign('front-photo-band', old).texts.find((t) => t.text === 'Spring')!;
    expect(old.cover.texts.find((t) => t.text === 'Spring')?.rect).toEqual(designed.rect);
  });

  it('a cover title the person wrote over by hand stays theirs', () => {
    const book = withPages(20);
    const title = book.cover.texts.find((t) => t.text === 'Japan 2026')!;
    setText(book, title.id, 'Our trip to Japan');
    setBookTitle(book, 'title', 'Kyoto');
    expect(book.cover.texts.map((t) => t.text)).toContain('Our trip to Japan');
  });

  it('a book saved before titles were tied to the cover adopts the boxes that show its title', () => {
    const book = withPages(80);
    addSpineTitle(book);
    const old = JSON.parse(JSON.stringify(book, (k, v: unknown) => (k === 'binds' ? undefined : v))) as Book;
    expect(JSON.stringify(old)).not.toContain('binds');
    setBookTitle(old, 'title', 'K');
    setBookTitle(old, 'title', '');
    setBookTitle(old, 'title', 'Kyoto');
    expect(old.cover.texts.filter((t) => t.text === 'Kyoto')).toHaveLength(2);
  });
});
