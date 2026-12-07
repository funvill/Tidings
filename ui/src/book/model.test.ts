import { describe, expect, it } from 'vitest';
import {
  BOOK_FORMAT,
  frameView,
  newBook,
  pageCount,
  photoPlaces,
  readBook,
  spreadPages,
  usedPhotoIds,
  type Frame,
} from './model';

function frame(id: string, photoId: string | null): Frame {
  return { id, rect: { x: 0, y: 0, w: 10, h: 10 }, photoId, crop: null, caption: '', border: null };
}

describe('newBook', () => {
  const book = newBook('A', 'premium-matte');

  it('starts as a 20 page book of 11 spreads', () => {
    expect(book.format).toBe(BOOK_FORMAT);
    expect(book.format).toBe(1);
    expect(book.title).toBe('A');
    expect(book.spreads).toHaveLength(11);
    expect(pageCount(book)).toBe(20);
    expect(book.draft).toBeNull();
  });

  it('has the default settings', () => {
    const s = book.settings;
    expect(s.paper).toBe('premium-matte');
    expect(s.paperColor).toEqual({ kind: 'white' });
    expect(s.margin).toBe(36);
    expect(s.gap).toBe(9);
    expect(s.border).toEqual({ on: true, width: 1, color: { kind: 'white' } });
    expect(s.captionStyle).toMatchObject({ family: 'Inter', bold: false, size: 9, color: { kind: 'black' } });
    expect(s.textStyle).toMatchObject({ family: 'Inter', bold: false, size: 11, color: { kind: 'black' } });
    expect(s.spineOverride).toBeNull();
  });

  it('gives every spread and the cover its own id', () => {
    const ids = [...book.spreads.map((s) => s.id), book.cover.id];
    expect(new Set(ids).size).toBe(12);
  });

  it('survives a JSON round trip', () => {
    expect(JSON.parse(JSON.stringify(book))).toEqual(book);
  });

  it('starts with a cover: a photo frame on the front and the title on the band below it', () => {
    expect(book.cover.frames).toHaveLength(1);
    expect(book.cover.frames[0]!.photoId).toBeNull();
    expect(book.cover.texts.map((t) => t.text)).toEqual(['A']);
    expect(book.cover.editedByHand).toBe(false);
  });
});

describe('spreadPages', () => {
  const book = newBook('A', 'premium-matte');
  it('has only a right page on the first spread', () => {
    expect(spreadPages(book, 0)).toEqual({ left: null, right: 1 });
  });
  it('counts on by two', () => {
    expect(spreadPages(book, 1)).toEqual({ left: 2, right: 3 });
  });
  it('has only a left page on the last spread', () => {
    expect(spreadPages(book, 10)).toEqual({ left: 20, right: null });
  });
});

describe('usedPhotoIds', () => {
  it('counts a photo placed twice as 2, cover included, and skips empty frames', () => {
    const book = newBook('A', 'premium-matte');
    book.spreads[1]!.frames.push(frame('f1', 'p1'), frame('f2', 'p2'), frame('f3', null));
    book.spreads[4]!.frames.push(frame('f4', 'p1'));
    book.cover.frames.push(frame('f5', 'p1'));
    const used = usedPhotoIds(book);
    expect(used.get('p1')).toBe(3);
    expect(used.get('p2')).toBe(1);
    expect(used.size).toBe(2);
  });
});

describe('photoPlaces', () => {
  const at = (id: string, photoId: string, x: number, w = 100): Frame => ({ ...frame(id, photoId), rect: { x, y: 0, w, h: 100 } });

  it('lists the pages a photo is on, in order, once each, and the cover', () => {
    const book = newBook('A', 'premium-matte');
    book.spreads[6]!.frames.push(at('f1', 'p1', 900)); // page 13
    book.spreads[2]!.frames.push(at('f2', 'p1', 10)); // page 4
    book.spreads[2]!.frames.push(at('f3', 'p1', 20)); // page 4 again
    book.cover.frames.push(at('f4', 'p1', 0));
    expect(photoPlaces(book, 'p1')).toEqual({ pages: [4, 13], cover: true });
    expect(photoPlaces(book, 'p2')).toEqual({ pages: [], cover: false });
  });

  it('counts both pages for a frame across the fold, and only the right page on the first spread', () => {
    const book = newBook('A', 'premium-matte');
    book.spreads[3]!.frames.push(at('f1', 'p1', 800, 100)); // pages 6 and 7
    book.spreads[0]!.frames.push(at('f2', 'p2', 800, 100)); // page 1 only
    expect(photoPlaces(book, 'p1').pages).toEqual([6, 7]);
    expect(photoPlaces(book, 'p2').pages).toEqual([1]);
  });
});

describe('removed photos', () => {
  it('starts a new book with none removed', () => {
    expect(newBook('A', 'premium-matte').removed).toEqual([]);
  });

  it('reads a saved book with no removed list as none removed, and refuses what is not a book', () => {
    const { removed: _removed, ...old } = newBook('A', 'premium-matte');
    void _removed;
    const read = readBook(JSON.parse(JSON.stringify(old)));
    expect(read?.removed).toEqual([]);
    expect(read?.title).toBe('A');
    expect(readBook({ title: 3 })).toBeNull();
    expect(readBook(null)).toBeNull();
    expect(readBook('{}')).toBeNull();
  });

  it('does not count a removed photo as used', () => {
    const book = newBook('A', 'premium-matte');
    book.spreads[1]!.frames.push(frame('f1', 'p1'), frame('f2', 'p2'));
    book.removed = ['p1'];
    expect([...usedPhotoIds(book).keys()]).toEqual(['p2']);
  });
});

describe('frameView', () => {
  const known = new Set(['p1', 'p2']);

  it('shows a frame holding a photo the library has', () => {
    expect(frameView(frame('f', 'p1'), known, [])).toEqual({ photoId: 'p1', missing: false });
  });

  it('reads a frame whose photo has no record, or was removed, as empty and missing', () => {
    expect(frameView(frame('f', 'gone'), known, [])).toEqual({ photoId: null, missing: true });
    expect(frameView(frame('f', 'p2'), known, ['p2'])).toEqual({ photoId: null, missing: true });
  });

  it('reads an empty frame as empty, not missing', () => {
    expect(frameView(frame('f', null), known, [])).toEqual({ photoId: null, missing: false });
  });
});
