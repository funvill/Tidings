import { produce } from 'immer';
import { describe, expect, it } from 'vitest';
import {
  boundsFor,
  addFrame, addSpread, addTextBox, clearFrame, coverCrop, deleteItems, deleteSpread, duplicateSpread,
  insertPhoto, keepOnSpread, moveItems, moveSpread, panZoomCrop, placePhoto, removePhotoEverywhere,
  bringToFront, resizeItem, sendToBack, setCaption, setCrop, setFrameBorder, setLocked, setPagePaper, setText, setTextStyle,
  swapPhotos, tidyPage,
  chooseLayout, fillFrame, layoutOn, setCaptionStyle, setEdgeToEdge, setSpacing, shufflePage, spacingPlan,
} from './edit';
import { applyLayout, BUILT_IN_LAYOUTS, layoutBox, type LayoutDef } from './layouts';
import { newBook, type Book, type Frame } from './model';

const photo = (id: string, width = 4000, height = 3000) => ({ id, width, height });
const R = (x: number, y: number, w = 100, h = 100) => ({ x, y, w, h });

/** A 12-spread book (22 pages). */
function bookOf12(): Book {
  const b = newBook('t', 'premium-matte');
  addSpread(b, 5);
  for (const s of b.spreads) s.editedByHand = false;
  return b;
}

function spreadId(b: Book, i = 3): string {
  return b.spreads[i]?.id ?? '';
}

/** Four frames on the left page of spread 3, with photos a b c d. */
function fourUp(b: Book, ids = ['a', 'b', 'c', 'd']): string[] {
  const out = ids.map((id, i) => addFrame(b, spreadId(b), R(40 + 200 * i, 100), id === '' ? null : photo(id)));
  b.spreads[3]!.editedByHand = false;
  return out;
}

const frameOf = (b: Book, id: string) => {
  for (const s of [...b.spreads, b.cover]) for (const f of s.frames) if (f.id === id) return f;
  throw new Error('no frame');
};

describe('coverCrop and setCrop', () => {
  it('covers a square frame from a 4:3 photo, centred', () => {
    expect(coverCrop(4000, 3000, 100, 100)).toEqual({ x: 0.125, y: 0, w: 0.75, h: 1 });
  });

  it('clamps a crop wider than the photo and keeps the frame aspect', () => {
    const b = bookOf12();
    const [f] = fourUp(b);
    setCrop(b, f!, { x: -0.2, y: 0, w: 1.4, h: 1 }, 4 / 3);
    const c = frameOf(b, f!).crop!;
    expect(c.x).toBeGreaterThanOrEqual(0);
    expect(c.y).toBeGreaterThanOrEqual(0);
    expect(c.x + c.w).toBeLessThanOrEqual(1 + 1e-9);
    expect(c.y + c.h).toBeLessThanOrEqual(1 + 1e-9);
    expect((c.w * 4) / (c.h * 3)).toBeCloseTo(1, 6);
  });

  it('keeps a crop inside the photo when it is panned out', () => {
    const b = bookOf12();
    const [f] = fourUp(b);
    setCrop(b, f!, { x: 0.9, y: 0.5, w: 0.5, h: 0.5 }, 1);
    const c = frameOf(b, f!).crop!;
    expect(c.x + c.w).toBeLessThanOrEqual(1 + 1e-9);
    expect(c.y + c.h).toBeLessThanOrEqual(1 + 1e-9);
  });
});

describe('panZoomCrop', () => {
  const full = { x: 0, y: 0, w: 1, h: 1 };
  it('cannot zoom out past the cover fit', () => {
    expect(panZoomCrop(full, 1, 1, { dx: 0, dy: 0 }, 0.5)).toEqual(full);
  });
  it('zooms in about the centre', () => {
    const c = panZoomCrop(full, 1, 1, { dx: 0, dy: 0 }, 2);
    expect(c.w).toBeCloseTo(0.5, 9);
    expect(c.x).toBeCloseTo(0.25, 9);
  });
  it('pans and stays inside', () => {
    const c = panZoomCrop({ x: 0.25, y: 0.25, w: 0.5, h: 0.5 }, 1, 1, { dx: 5, dy: -5 }, 1);
    expect(c).toEqual({ x: 0.5, y: 0, w: 0.5, h: 0.5 });
  });
});

describe('placing and moving photos', () => {
  it('placePhoto fills a frame with a cover crop and marks the spread', () => {
    const b = bookOf12();
    const [f] = fourUp(b, ['']);
    placePhoto(b, f!, photo('z'));
    expect(frameOf(b, f!).photoId).toBe('z');
    expect(frameOf(b, f!).crop).toEqual(coverCrop(4000, 3000, 100, 100));
    expect(b.spreads[3]!.editedByHand).toBe(true);
  });

  it('swapPhotos exchanges photos and captions and resets crops', () => {
    const b = bookOf12();
    const ids = fourUp(b);
    const a = ids[0];
    const c = ids[2];
    setCaption(b, a!, 'cap a');
    setCaption(b, c!, 'cap c');
    setCrop(b, a!, { x: 0, y: 0, w: 0.5, h: 0.5 * (4 / 3) }, 4 / 3);
    b.spreads[3]!.editedByHand = false;
    swapPhotos(b, a!, c!);
    expect(frameOf(b, a!)).toMatchObject({ photoId: 'c', caption: 'cap c', crop: null });
    expect(frameOf(b, c!)).toMatchObject({ photoId: 'a', caption: 'cap a', crop: null });
    expect(b.spreads[3]!.editedByHand).toBe(true);
  });

  it('swapPhotos works between two spreads and marks both', () => {
    const b = bookOf12();
    const f1 = addFrame(b, spreadId(b, 2), R(10, 10), photo('p'));
    const f2 = addFrame(b, spreadId(b, 4), R(10, 10), photo('q'));
    for (const s of b.spreads) s.editedByHand = false;
    swapPhotos(b, f1, f2);
    expect(b.spreads[2]!.editedByHand && b.spreads[4]!.editedByHand).toBe(true);
    expect(frameOf(b, f1).photoId).toBe('q');
  });

  it('insertPhoto into a full page shifts photos and pushes the last out', () => {
    const b = bookOf12();
    const ids = fourUp(b);
    const r = insertPhoto(b, spreadId(b), 'left', 1, photo('n'));
    expect(r).toEqual({ pushedOut: 'd' });
    expect(ids.map((i) => frameOf(b, i).photoId)).toEqual(['a', 'n', 'b', 'c']);
    expect(b.spreads[3]!.editedByHand).toBe(true);
  });

  it('insertPhoto past the last frame changes nothing and does not mark the page edited (Minor 5)', () => {
    const b = bookOf12();
    fourUp(b);
    b.spreads[3]!.editedByHand = false;
    const r = insertPhoto(b, spreadId(b), 'left', 9, photo('n'));
    expect(r).toEqual({ pushedOut: 'n' });
    expect(b.spreads[3]!.editedByHand).toBe(false);
  });

  it('insertPhoto stops at an empty frame, so nothing falls out', () => {
    const b = bookOf12();
    const ids = fourUp(b, ['a', 'b', '', 'd']);
    const r = insertPhoto(b, spreadId(b), 'left', 0, photo('n'));
    expect(r).toEqual({ pushedOut: null });
    expect(ids.map((i) => frameOf(b, i).photoId)).toEqual(['n', 'a', 'b', 'd']);
  });

  it('insertPhoto carries captions with the photos it shifts', () => {
    const b = bookOf12();
    const ids = fourUp(b);
    setCaption(b, ids[0]!, 'first');
    insertPhoto(b, spreadId(b), 'left', 0, photo('n'));
    expect(frameOf(b, ids[0]!).caption).toBe('');
    expect(frameOf(b, ids[1]!)).toMatchObject({ photoId: 'a', caption: 'first' });
  });

  it('insertPhoto into a page with no frames pushes the photo itself out', () => {
    const b = bookOf12();
    expect(insertPhoto(b, spreadId(b), 'right', 0, photo('n'))).toEqual({ pushedOut: 'n' });
  });

  it('treats a removed photo as an empty frame', () => {
    const b = bookOf12();
    const ids = fourUp(b);
    b.removed.push('b');
    const r = insertPhoto(b, spreadId(b), 'left', 0, photo('n'));
    expect(r).toEqual({ pushedOut: null });
    expect(ids.map((i) => frameOf(b, i).photoId)).toEqual(['n', 'a', 'c', 'd']);
  });

  it('clearFrame empties the frame but keeps it', () => {
    const b = bookOf12();
    const [f] = fourUp(b);
    clearFrame(b, f!);
    expect(frameOf(b, f!)).toMatchObject({ photoId: null, crop: null });
    expect(b.spreads[3]!.editedByHand).toBe(true);
  });

  it('removePhotoEverywhere empties every frame holding it, cover included', () => {
    const b = bookOf12();
    const [f] = fourUp(b, ['a', 'b', 'c', 'd']);
    const g = addFrame(b, spreadId(b, 5), R(10, 10), photo('a'));
    const h = addFrame(b, b.cover.id, R(10, 10), photo('a'));
    for (const s of [...b.spreads, b.cover]) s.editedByHand = false;
    removePhotoEverywhere(b, 'a');
    for (const id of [f!, g, h]) expect(frameOf(b, id).photoId).toBeNull();
    expect(b.spreads[3]!.editedByHand && b.spreads[5]!.editedByHand && b.cover.editedByHand).toBe(true);
    expect(b.spreads[4]!.editedByHand).toBe(false);
  });
});

describe('adding, moving, resizing, deleting', () => {
  it('addFrame and addTextBox return ids and mark the spread', () => {
    const b = bookOf12();
    const f = addFrame(b, spreadId(b), R(50, 50), null);
    const t = addTextBox(b, spreadId(b), R(50, 300, 200, 40));
    expect(frameOf(b, f).photoId).toBeNull();
    expect(b.spreads[3]!.texts[0]).toMatchObject({ id: t, role: 'free', text: '' });
    expect(b.spreads[3]!.editedByHand).toBe(true);
  });

  it('addFrame keeps a rect dragged off the spread on it', () => {
    const b = bookOf12();
    const f = addFrame(b, spreadId(b), R(5000, 5000), null);
    const r = frameOf(b, f).rect;
    expect(r.x).toBeLessThanOrEqual(1701 - 18);
    expect(r.y).toBeLessThanOrEqual(855 - 18);
  });

  it('moveItems moves frames and text together', () => {
    const b = bookOf12();
    const [f] = fourUp(b);
    const t = addTextBox(b, spreadId(b), R(50, 300));
    moveItems(b, [f!, t], 10, -20);
    expect(frameOf(b, f!).rect).toMatchObject({ x: 50, y: 80 });
    expect(b.spreads[3]!.texts[0]!.rect).toMatchObject({ x: 60, y: 280 });
  });

  it('moveItems keeps at least 18 pt on the spread and the group together', () => {
    const b = bookOf12();
    const f1 = addFrame(b, spreadId(b), R(100, 100), null);
    const f2 = addFrame(b, spreadId(b), R(300, 100), null);
    moveItems(b, [f1, f2], 99999, 0);
    const a = frameOf(b, f1).rect;
    const c = frameOf(b, f2).rect;
    expect(c.x - a.x).toBe(200);
    expect(c.x).toBeLessThanOrEqual(1701 - 18);
  });

  it('resizeItem never goes below 18 x 18', () => {
    const b = bookOf12();
    const [f] = fourUp(b);
    resizeItem(b, f!, 'se', -500, -500);
    expect(frameOf(b, f!).rect).toMatchObject({ w: 18, h: 18, x: 40, y: 100 });
    resizeItem(b, f!, 'nw', 500, 500);
    const r = frameOf(b, f!).rect;
    expect(r.w).toBe(18);
    expect(r.h).toBe(18);
  });

  it('the w handle moves x and w together', () => {
    const b = bookOf12();
    const [f] = fourUp(b);
    resizeItem(b, f!, 'w', -30, 0);
    expect(frameOf(b, f!).rect).toEqual({ x: 10, y: 100, w: 130, h: 100 });
    resizeItem(b, f!, 'w', 400, 0);
    expect(frameOf(b, f!).rect).toEqual({ x: 122, y: 100, w: 18, h: 100 });
  });

  it('the n handle moves y and h; e and s change only w and h', () => {
    const b = bookOf12();
    const [f] = fourUp(b);
    resizeItem(b, f!, 'n', 0, 20);
    expect(frameOf(b, f!).rect).toEqual({ x: 40, y: 120, w: 100, h: 80 });
    resizeItem(b, f!, 'e', 10, 0);
    resizeItem(b, f!, 's', 0, 10);
    expect(frameOf(b, f!).rect).toEqual({ x: 40, y: 120, w: 110, h: 90 });
  });

  it('resizeItem refits the crop to cover and keeps the zoom', () => {
    const b = bookOf12();
    const [f] = fourUp(b);
    placePhoto(b, f!, photo('a'));
    resizeItem(b, f!, 'e', 100, 0); // 200 x 100, a 2:1 frame on a 4:3 photo
    const c = frameOf(b, f!).crop!;
    expect(c.w).toBeCloseTo(1, 6);
    expect((c.w * 4000) / (c.h * 3000)).toBeCloseTo(2, 6);
    expect(c.y + c.h).toBeLessThanOrEqual(1 + 1e-9);
  });

  it('resizeItem works on text boxes', () => {
    const b = bookOf12();
    const t = addTextBox(b, spreadId(b), R(50, 300, 200, 40));
    resizeItem(b, t, 'e', 50, 0);
    expect(b.spreads[3]!.texts[0]!.rect.w).toBe(250);
  });

  it('deleteItems removes frames and text', () => {
    const b = bookOf12();
    const [f, g] = fourUp(b);
    const t = addTextBox(b, spreadId(b), R(50, 300));
    deleteItems(b, [f!, t]);
    expect(b.spreads[3]!.frames.map((x) => x.id)).not.toContain(f);
    expect(b.spreads[3]!.frames.map((x) => x.id)).toContain(g);
    expect(b.spreads[3]!.texts).toHaveLength(0);
    expect(b.spreads[3]!.editedByHand).toBe(true);
  });
});

describe('keepOnSpread', () => {
  const bounds = { x: -9, y: -9, w: 1710, h: 864 };
  it('pulls a rect dragged far off back so 18 pt overlaps', () => {
    const r = keepOnSpread({ x: 5000, y: -4000, w: 100, h: 100 }, bounds);
    expect(r.x).toBe(1701 - 18);
    expect(r.y).toBe(-9 + 18 - 100);
    expect(r.w).toBe(100);
  });
  it('pulls a rect off the far left back', () => {
    expect(keepOnSpread({ x: -900, y: 0, w: 100, h: 100 }, bounds).x).toBe(-9 + 18 - 100);
  });
  it('gives a rect of nothing the 18 pt minimum', () => {
    const r = keepOnSpread({ x: 10, y: 10, w: 0, h: -5 }, bounds);
    expect(r).toMatchObject({ w: 18, h: 18 });
  });
  it('leaves a good rect alone', () => {
    const r = R(10, 10);
    expect(keepOnSpread(r, bounds)).toEqual(r);
  });
});

describe('text, paper, border, lock', () => {
  it('sets caption, text, style, paper and border', () => {
    const b = bookOf12();
    const [f] = fourUp(b);
    const t = addTextBox(b, spreadId(b), R(50, 300));
    b.spreads[3]!.editedByHand = false;
    setCaption(b, f!, 'hi');
    setText(b, t, 'words');
    setTextStyle(b, t, { bold: true, size: 20 });
    setPagePaper(b, spreadId(b), 'right', { kind: 'black' });
    setFrameBorder(b, f!, false);
    const s = b.spreads[3]!;
    expect(frameOf(b, f!)).toMatchObject({ caption: 'hi', border: false });
    expect(s.texts[0]).toMatchObject({ text: 'words', style: { bold: true, size: 20, family: 'Inter' } });
    expect(s.paper).toEqual({ left: null, right: { kind: 'black' } });
  });

  it.each([
    ['setCaption', (b: Book, f: string) => setCaption(b, f, 'x')],
    ['setText', (b: Book) => setText(b, addTextBox(b, spreadId(b), R(1, 1)), 'x')],
    ['clearFrame', (b: Book, f: string) => clearFrame(b, f)],
    ['setCrop', (b: Book, f: string) => setCrop(b, f, { x: 0, y: 0, w: 1, h: 1 }, 1.5)],
    ['moveItems', (b: Book, f: string) => moveItems(b, [f], 1, 1)],
    ['resizeItem', (b: Book, f: string) => resizeItem(b, f, 'e', 1, 0)],
  ])('%s sets editedByHand', (_n, run) => {
    const b = bookOf12();
    const [f] = fourUp(b);
    run(b, f!);
    expect(b.spreads[3]!.editedByHand).toBe(true);
  });

  // The design (section 6) does not count a page's paper or a frame's border as an edit by hand.
  it.each([
    ['setPagePaper', (b: Book) => setPagePaper(b, spreadId(b), 'left', { kind: 'black' })],
    ['setFrameBorder', (b: Book, f: string) => setFrameBorder(b, f, false)],
  ])('%s leaves editedByHand alone', (_n, run) => {
    const b = bookOf12();
    const [f] = fourUp(b);
    b.spreads[3]!.editedByHand = false;
    run(b, f!);
    expect(b.spreads[3]!.editedByHand).toBe(false);
  });

  it('setLocked does not set editedByHand', () => {
    const b = bookOf12();
    setLocked(b, spreadId(b), true);
    expect(b.spreads[3]!.locked).toBe(true);
    expect(b.spreads[3]!.editedByHand).toBe(false);
  });

  it('works on an immer draft', () => {
    const b = bookOf12();
    const next = produce(b, (d) => {
      addFrame(d, spreadId(d), R(10, 10), photo('x'));
    });
    expect(next.spreads[3]!.frames).toHaveLength(1);
    expect(b.spreads[3]!.frames).toHaveLength(0);
  });
});

describe('spreads', () => {
  it('addSpread inserts after an index a blank spread the draft may fill: not edited by hand, the blank-page layout (I4)', () => {
    const b = bookOf12();
    const before = b.spreads.length;
    const id = addSpread(b, 2);
    expect(b.spreads).toHaveLength(before + 1);
    expect(b.spreads[3]!.id).toBe(id);
    expect(b.spreads[3]!.editedByHand).toBe(false);
    expect(b.spreads[3]!.layoutId).toBe('blank-page');
    expect(b.spreads[3]!.frames).toEqual([]);
  });

  it('addSpread refuses to pass the paper maximum', () => {
    const b = newBook('t', 'premium-matte');
    while (b.spreads.length < 121) addSpread(b, 1);
    expect(() => addSpread(b, 1)).toThrow();
  });

  it('duplicateSpread copies with new ids', () => {
    const b = bookOf12();
    const ids = fourUp(b);
    setText(b, addTextBox(b, spreadId(b), R(1, 1)), 'keep');
    const id = duplicateSpread(b, 3);
    const copy = b.spreads[4]!;
    expect(copy.id).toBe(id);
    expect(copy.frames.map((f) => f.photoId)).toEqual(['a', 'b', 'c', 'd']);
    expect(copy.frames.some((f) => ids.includes(f.id))).toBe(false);
    expect(copy.texts[0]!.text).toBe('keep');
    expect(copy.texts[0]!.id).not.toBe(b.spreads[3]!.texts[0]!.id);
    expect(copy.editedByHand).toBe(true);
  });

  it('deleteSpread on a 20-page book throws', () => {
    const b = newBook('t', 'premium-matte');
    expect(() => deleteSpread(b, 3)).toThrow();
    expect(b.spreads).toHaveLength(11);
  });

  it('deleteSpread returns the photos it freed, not ones still placed elsewhere', () => {
    const b = bookOf12();
    fourUp(b);
    addFrame(b, spreadId(b, 6), R(10, 10), photo('a'));
    const r = deleteSpread(b, 3);
    expect(r.freed.sort()).toEqual(['b', 'c', 'd']);
    expect(b.spreads).toHaveLength(11);
  });

  it('cannot delete the first or last spread', () => {
    const b = bookOf12();
    expect(() => deleteSpread(b, 0)).toThrow();
    expect(() => deleteSpread(b, b.spreads.length - 1)).toThrow();
  });

  it('moveSpread reorders and refuses the ends', () => {
    const b = bookOf12();
    const id = b.spreads[2]!.id;
    moveSpread(b, 2, 5);
    expect(b.spreads[5]!.id).toBe(id);
    expect(b.spreads[5]!.editedByHand).toBe(true);
    expect(() => moveSpread(b, 0, 3)).toThrow();
    expect(() => moveSpread(b, 3, 0)).toThrow();
    expect(() => moveSpread(b, 3, b.spreads.length - 1)).toThrow();
    expect(() => moveSpread(b, b.spreads.length - 1, 3)).toThrow();
  });
});

describe('tidyPage', () => {
  it('picks the layout with as many frames as there are photos', () => {
    const b = bookOf12();
    for (let i = 0; i < 6; i++) {
      addFrame(b, spreadId(b), R(40 + 100 * (i % 3), 40 + 200 * Math.floor(i / 3)), i < 3 ? photo(`p${i}`) : null);
    }
    b.spreads[3]!.editedByHand = false;
    tidyPage(b, spreadId(b), 'left', BUILT_IN_LAYOUTS);
    const s = b.spreads[3]!;
    expect(s.layoutId).toBe(BUILT_IN_LAYOUTS.find((d) => d.scope === 'page' && d.frames.length === 3)!.id);
    expect(s.layoutId).toBe('three');
    expect(s.frames).toHaveLength(3);
    expect(s.frames.map((f) => f.photoId)).toEqual(['p0', 'p1', 'p2']);
    expect(s.editedByHand).toBe(true);
  });

  it('drops removed photos and does nothing for an empty page', () => {
    const b = bookOf12();
    addFrame(b, spreadId(b), R(40, 40), photo('x'));
    addFrame(b, spreadId(b), R(240, 40), photo('y'));
    addFrame(b, spreadId(b), R(440, 40), photo('z'));
    b.removed.push('y');
    tidyPage(b, spreadId(b), 'left', BUILT_IN_LAYOUTS);
    expect(b.spreads[3]!.frames.map((f) => f.photoId)).toEqual(['x', 'z']);
    const e = bookOf12();
    tidyPage(e, spreadId(e), 'right', BUILT_IN_LAYOUTS);
    expect(e.spreads[3]!.layoutId).toBeNull();
  });
});

describe('inside an immer draft (what the store passes)', () => {
  // Every edit function, run in `produce`, as useBook.change does.
  const cases: [string, (d: Book) => unknown][] = [
    ['coverCrop', () => coverCrop(4000, 3000, 100, 100)],
    ['panZoomCrop', () => panZoomCrop({ x: 0, y: 0, w: 1, h: 1 }, 1, 1, { dx: 0, dy: 0 }, 2)],
    ['keepOnSpread', () => keepOnSpread(R(0, 0), { x: 0, y: 0, w: 100, h: 100 })],
    ['placePhoto', (d) => placePhoto(d, frameIds(d)[0]!, photo('z'))],
    ['swapPhotos', (d) => swapPhotos(d, frameIds(d)[0]!, frameIds(d)[1]!)],
    ['insertPhoto', (d) => insertPhoto(d, spreadId(d), 'left', 1, photo('n'))],
    ['clearFrame', (d) => clearFrame(d, frameIds(d)[0]!)],
    ['removePhotoEverywhere', (d) => removePhotoEverywhere(d, 'a')],
    ['addFrame', (d) => addFrame(d, spreadId(d), R(10, 10), photo('q'))],
    ['addTextBox', (d) => addTextBox(d, spreadId(d), R(10, 10))],
    ['moveItems', (d) => moveItems(d, frameIds(d), 5, 5)],
    ['resizeItem', (d) => resizeItem(d, frameIds(d)[0]!, 'se', 5, 5)],
    ['deleteItems', (d) => deleteItems(d, frameIds(d))],
    ['setCrop', (d) => setCrop(d, frameIds(d)[0]!, { x: 0, y: 0, w: 1, h: 1 }, 1.3)],
    ['setCaption', (d) => setCaption(d, frameIds(d)[0]!, 'c')],
    ['setText', (d) => setText(d, d.spreads[3]!.texts[0]!.id, 't')],
    ['setTextStyle', (d) => setTextStyle(d, d.spreads[3]!.texts[0]!.id, { bold: true })],
    ['setPagePaper', (d) => setPagePaper(d, spreadId(d), 'left', { kind: 'black' })],
    ['setFrameBorder', (d) => setFrameBorder(d, frameIds(d)[0]!, true)],
    ['setLocked', (d) => setLocked(d, spreadId(d), true)],
    ['addSpread', (d) => addSpread(d, 2)],
    ['duplicateSpread', (d) => duplicateSpread(d, 3)],
    ['deleteSpread', (d) => deleteSpread(d, 4)],
    ['moveSpread', (d) => moveSpread(d, 2, 5)],
    ['tidyPage', (d) => tidyPage(d, spreadId(d), 'left', BUILT_IN_LAYOUTS)],
  ];
  const frameIds = (d: Book) => d.spreads[3]!.frames.map((f) => f.id);

  it.each(cases)('%s', (_name, run) => {
    const b = bookOf12();
    fourUp(b);
    addTextBox(b, spreadId(b), R(50, 300));
    expect(() => produce(b, (d) => void run(d))).not.toThrow();
  });

  it('duplicateSpread in a draft copies the spread', () => {
    const b = bookOf12();
    fourUp(b);
    const next = produce(b, (d) => void duplicateSpread(d, 3));
    expect(next.spreads[4]!.frames.map((f) => f.photoId)).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('bounds', () => {
  it('the first spread has only its right page, the last only its left', () => {
    const b = bookOf12();
    expect(boundsFor(b, 0)).toEqual({ x: 846, y: -9, w: 855, h: 864 });
    expect(boundsFor(b, b.spreads.length - 1)).toEqual({ x: -9, y: -9, w: 855, h: 864 });
    expect(boundsFor(b, 3)).toEqual({ x: -9, y: -9, w: 1710, h: 864 });
  });

  it('a frame cannot be parked on the missing left page of the first spread', () => {
    const b = bookOf12();
    const id = addFrame(b, spreadId(b, 0), R(100, 100), null);
    expect(frameOf(b, id).rect.x).toBeGreaterThanOrEqual(846 + 18 - 100);
    moveItems(b, [id], -5000, 0);
    expect(frameOf(b, id).rect.x + 100).toBeGreaterThanOrEqual(846 + 18);
    resizeItem(b, id, 'e', -5000, 0);
    expect(frameOf(b, id).rect.x + frameOf(b, id).rect.w).toBeGreaterThanOrEqual(846 + 18);
  });

  it('a frame cannot be parked on the missing right page of the last spread', () => {
    const b = bookOf12();
    const last = b.spreads.length - 1;
    const id = addFrame(b, spreadId(b, last), R(100, 100), null);
    moveItems(b, [id], 5000, 0);
    expect(frameOf(b, id).rect.x).toBeLessThanOrEqual(846 - 18);
  });

  it('the cover has its own, larger space and an item does not jump', () => {
    const b = bookOf12();
    // cover space: the origin at the trim's top-left, the 22 pt wrap beyond every edge
    const bounds = boundsFor(b, -1);
    expect([bounds.x, bounds.y, bounds.h]).toEqual([-22, -22, 918]);
    const w = bounds.w;
    expect(w).toBeGreaterThan(1760);
    const id = addFrame(b, b.cover.id, R(1750, 400), null);
    expect(frameOf(b, id).rect.x).toBe(1750);
    moveItems(b, [id], 0, 0);
    expect(frameOf(b, id).rect).toEqual(R(1750, 400));
    resizeItem(b, id, 'e', 0, 0);
    expect(frameOf(b, id).rect).toEqual(R(1750, 400));
    const t = addTextBox(b, b.cover.id, R(1740, 100));
    expect(b.cover.texts.find((x) => x.id === t)!.rect.x).toBe(1740);
  });
});

describe('spread insertion points', () => {
  it('addSpread after the last index goes before the last spread', () => {
    const b = bookOf12();
    const last = b.spreads[b.spreads.length - 1]!.id;
    const n = b.spreads.length;
    const id = addSpread(b, n - 1);
    expect(b.spreads).toHaveLength(n + 1);
    expect(b.spreads[n]!.id).toBe(last);
    expect(b.spreads[n - 1]!.id).toBe(id);
  });
  it('addSpread after index 0 goes after the first', () => {
    const b = bookOf12();
    const first = b.spreads[0]!.id;
    const id = addSpread(b, 0);
    expect(b.spreads[0]!.id).toBe(first);
    expect(b.spreads[1]!.id).toBe(id);
  });
  it('duplicateSpread of the last keeps the original last', () => {
    const b = bookOf12();
    const n = b.spreads.length;
    const last = b.spreads[n - 1]!.id;
    duplicateSpread(b, n - 1);
    expect(b.spreads[n]!.id).toBe(last);
  });
});

describe('non-finite input is ignored', () => {
  it('leaves frames alone', () => {
    const b = bookOf12();
    const [f] = fourUp(b);
    const before = structuredClone(frameOf(b, f!));
    moveItems(b, [f!], NaN, 0);
    resizeItem(b, f!, 'e', Infinity, 0);
    setCrop(b, f!, { x: NaN, y: 0, w: 1, h: 1 }, 1);
    setCrop(b, f!, { x: 0, y: 0, w: 1, h: 1 }, 0);
    expect(frameOf(b, f!)).toEqual(before);
  });
  it('coverCrop and panZoomCrop give back something finite', () => {
    expect(coverCrop(0, 0, 100, 100)).toEqual({ x: 0, y: 0, w: 1, h: 1 });
    const c = { x: 0.1, y: 0.1, w: 0.5, h: 0.5 };
    expect(panZoomCrop(c, 1, 1, { dx: NaN, dy: 0 }, 1)).toEqual(c);
    expect(panZoomCrop(c, 1, 1, { dx: 0, dy: 0 }, 0)).toEqual(c);
  });
});

describe('tidyPage on a one-page spread', () => {
  it('does nothing for side spread on the first spread rather than throwing', () => {
    const b = bookOf12();
    addFrame(b, spreadId(b, 0), R(900, 100), photo('x'));
    addFrame(b, spreadId(b, 0), R(1100, 100), photo('y'));
    b.spreads[0]!.editedByHand = false;
    expect(() => tidyPage(b, spreadId(b, 0), 'spread', BUILT_IN_LAYOUTS)).not.toThrow();
    expect(b.spreads[0]!.frames).toHaveLength(2);
    expect(b.spreads[0]!.editedByHand).toBe(false);
  });
  it('still tidies the right page of the first spread', () => {
    const b = bookOf12();
    addFrame(b, spreadId(b, 0), R(900, 100), photo('x'));
    addFrame(b, spreadId(b, 0), R(1100, 100), photo('y'));
    tidyPage(b, spreadId(b, 0), 'right', BUILT_IN_LAYOUTS);
    expect(b.spreads[0]!.layoutId).toBe('side-by-side');
  });
});

describe('bringToFront and sendToBack', () => {
  it('moves frames and text boxes to the end or the start of their list, keeping their own order', () => {
    const b = bookOf12();
    const [f1, f2, f3] = fourUp(b);
    const t1 = addTextBox(b, spreadId(b), R(10, 10));
    const t2 = addTextBox(b, spreadId(b), R(30, 30));
    bringToFront(b, [f1!, t1]);
    expect(b.spreads[3]!.frames.map((f) => f.id).slice(-1)).toEqual([f1]);
    expect(b.spreads[3]!.texts.map((t) => t.id)).toEqual([t2, t1]);
    sendToBack(b, [f3!, f2!]);
    expect(b.spreads[3]!.frames.map((f) => f.id).slice(0, 2)).toEqual([f2, f3]);
    expect(b.spreads[3]!.editedByHand).toBe(true);
  });

  it('leaves a spread untouched when nothing on it moves', () => {
    const b = bookOf12();
    fourUp(b);
    bringToFront(b, ['nothing']);
    expect(b.spreads[3]!.editedByHand).toBe(false);
  });
});

// ------------------------------------------------------- the side panel's ops

const def = (id: string) => BUILT_IN_LAYOUTS.find((d) => d.id === id) as LayoutDef;

/** Spread 3 with grid-2x2 on the left page holding a b c d, as the draft leaves it (not edited by hand). */
function laidOut(b: Book, i = 3, side: 'left' | 'right' = 'left', id = 'grid-2x2', photos = ['a', 'b', 'c', 'd']): void {
  const s = b.spreads[i]!;
  const x = side === 'right' ? 846 + 300 : 300;
  s.frames.push(...photos.map((p, n) => ({ id: `${p}-${n}`, rect: R(x + n, 300), photoId: p, crop: null, caption: '', border: null })));
  applyLayout(s, side, def(id), b.settings);
  s.editedByHand = false;
}

describe('layoutOn', () => {
  it('names the layout a side has now, and none once a frame is moved', () => {
    const b = bookOf12();
    laidOut(b);
    const s = b.spreads[3]!;
    expect(layoutOn(s, 'left', b.settings, BUILT_IN_LAYOUTS, null)?.id).toBe('grid-2x2');
    expect(layoutOn(s, 'right', b.settings, BUILT_IN_LAYOUTS, null)).toBeNull();
    s.frames[0]!.rect.x += 5;
    expect(layoutOn(s, 'left', b.settings, BUILT_IN_LAYOUTS, null)).toBeNull();
  });

  it('finds each page its own layout, whatever the spread\'s layoutId says', () => {
    const b = bookOf12();
    laidOut(b, 3, 'left', 'grid-2x2');
    laidOut(b, 3, 'right', 'side-by-side', ['e', 'f']);
    const s = b.spreads[3]!;
    expect(s.layoutId).toBe('side-by-side');
    expect(layoutOn(s, 'left', b.settings, BUILT_IN_LAYOUTS, null)?.id).toBe('grid-2x2');
    expect(layoutOn(s, 'right', b.settings, BUILT_IN_LAYOUTS, null)?.id).toBe('side-by-side');
  });
});

describe('setSpacing', () => {
  it('lays out again the pages that follow a layout, and leaves pages edited by hand or locked alone', () => {
    const b = bookOf12();
    laidOut(b, 3);
    laidOut(b, 4);
    laidOut(b, 5);
    b.spreads[4]!.editedByHand = true;
    b.spreads[5]!.locked = true;
    const handRects = b.spreads[4]!.frames.map((f) => ({ ...f.rect }));
    const lockedRects = b.spreads[5]!.frames.map((f) => ({ ...f.rect }));
    setSpacing(b, { margin: 54 }, BUILT_IN_LAYOUTS);
    expect(b.settings.margin).toBe(54);
    const first = b.spreads[3]!.frames.map((f) => f.rect).sort((p, q) => p.y - q.y || p.x - q.x)[0]!;
    expect(first.x).toBeCloseTo(54);
    expect(first.y).toBeCloseTo(54);
    expect(first.w).toBeCloseTo((846 - 108 - 9) / 2);
    expect(b.spreads[3]!.frames.map((f) => f.photoId).sort()).toEqual(['a', 'b', 'c', 'd']);
    expect(b.spreads[3]!.editedByHand).toBe(false);
    expect(b.spreads[4]!.frames.map((f) => f.rect)).toEqual(handRects);
    expect(b.spreads[5]!.frames.map((f) => f.rect)).toEqual(lockedRects);
  });

  it('changes the gap the same way, and keeps a page whose frames no layout made', () => {
    const b = bookOf12();
    laidOut(b, 3);
    const s4 = b.spreads[4]!;
    s4.frames.push({ id: 'odd', rect: R(100, 100, 300, 300), photoId: 'q', crop: null, caption: '', border: null });
    s4.layoutId = 'large';
    s4.editedByHand = false;
    setSpacing(b, { gap: 18 }, BUILT_IN_LAYOUTS);
    const left = b.spreads[3]!.frames.map((f) => f.rect).sort((p, q) => p.y - q.y || p.x - q.x);
    expect(left[1]!.x - (left[0]!.x + left[0]!.w)).toBeCloseTo(18);
    expect(s4.frames[0]!.rect).toEqual(R(100, 100, 300, 300));
  });
});

describe('setSpacing after paper and border', () => {
  it('still lays out again a page given a paper colour or a frame border', () => {
    const b = bookOf12();
    laidOut(b, 3);
    setPagePaper(b, b.spreads[3]!.id, 'left', { kind: 'black' });
    setFrameBorder(b, b.spreads[3]!.frames[0]!.id, false);
    setSpacing(b, { margin: 54 }, BUILT_IN_LAYOUTS);
    const first = b.spreads[3]!.frames.map((f) => f.rect).sort((p, q) => p.y - q.y || p.x - q.x)[0]!;
    expect(first.x).toBeCloseTo(54);
    expect(b.spreads[3]!.paper.left).toEqual({ kind: 'black' });
  });
});

describe('setSpacing on a text page', () => {
  it('lays out again a page of text places with no frames', () => {
    const b = bookOf12();
    const s = b.spreads[3]!;
    applyLayout(s, 'left', def('text-two-columns'), b.settings);
    s.editedByHand = false;
    expect(layoutOn(s, 'left', b.settings, BUILT_IN_LAYOUTS, null)?.id).toBe('text-two-columns');
    setSpacing(b, { margin: 54 }, BUILT_IN_LAYOUTS);
    expect(Math.min(...s.texts.map((t) => t.rect.x))).toBeCloseTo(54);
    expect(layoutOn(s, 'right', b.settings, BUILT_IN_LAYOUTS, null)).toBeNull();
  });
});

describe('chooseLayout and shufflePage', () => {
  it('applies a layout, marks the page edited by hand and returns the photos still in the book it could not place', () => {
    const b = bookOf12();
    laidOut(b, 3, 'left', 'grid-2x3', ['a', 'b', 'c', 'd', 'e', 'f']);
    b.removed.push('f');
    const out = chooseLayout(b, spreadId(b), 'left', def('grid-2x2'));
    expect(out).toEqual(['e']);
    expect(b.spreads[3]!.frames.map((f) => f.photoId)).toEqual(['a', 'b', 'c', 'd']);
    expect(b.spreads[3]!.editedByHand).toBe(true);
  });

  it('applies a spread layout across both pages', () => {
    const b = bookOf12();
    laidOut(b, 3, 'left', 'large', ['a']);
    chooseLayout(b, spreadId(b), 'left', def('spread-full'));
    expect(b.spreads[3]!.frames).toHaveLength(1);
    expect(b.spreads[3]!.frames[0]!.rect.w).toBeCloseTo(1710);
  });

  it('shuffles to the next layout with as many frames, or says there is none', () => {
    const b = bookOf12();
    laidOut(b, 3, 'left', 'grid-2x3', ['a', 'b', 'c', 'd', 'e', 'f']);
    expect(shufflePage(b, spreadId(b), 'left', BUILT_IN_LAYOUTS)).toBe(true);
    expect(layoutOn(b.spreads[3]!, 'left', b.settings, BUILT_IN_LAYOUTS, null)?.id).toBe('grid-3x2-text');
    const c = bookOf12();
    // Twenty photos have one layout only.
    laidOut(c, 3, 'left', 'captions-5x4', Array.from({ length: 20 }, (_, i) => `p${i}`));
    expect(shufflePage(c, spreadId(c), 'left', BUILT_IN_LAYOUTS)).toBe(false);
    expect(c.spreads[3]!.editedByHand).toBe(false);
  });
});

describe('setEdgeToEdge', () => {
  it('lays the page out with no margin, and back with the book\'s', () => {
    const b = bookOf12();
    laidOut(b, 3, 'right', 'side-by-side', ['a', 'b']);
    setEdgeToEdge(b, spreadId(b), 'right', true, BUILT_IN_LAYOUTS);
    const rects = b.spreads[3]!.frames.map((f) => f.rect).sort((p, q) => p.x - q.x);
    const box = layoutBox('right', def('side-by-side'), { ...b.settings, margin: 0 }, null);
    expect(rects[0]!.x).toBeCloseTo(box.x);
    expect(rects[0]!.y).toBeCloseTo(0);
    expect(rects[1]!.x + rects[1]!.w).toBeCloseTo(1692);
    expect(b.spreads[3]!.editedByHand).toBe(true);
    expect(layoutOn(b.spreads[3]!, 'right', { ...b.settings, margin: 0 }, BUILT_IN_LAYOUTS, null)?.id).toBe('side-by-side');
    setEdgeToEdge(b, spreadId(b), 'right', false, BUILT_IN_LAYOUTS);
    expect(layoutOn(b.spreads[3]!, 'right', b.settings, BUILT_IN_LAYOUTS, null)?.id).toBe('side-by-side');
  });

  it('changes nothing on a page that follows no layout, or whose layout already runs to the edge', () => {
    const b = bookOf12();
    addFrame(b, spreadId(b), R(100, 100), photo('a'));
    b.spreads[3]!.editedByHand = false;
    expect(setEdgeToEdge(b, spreadId(b), 'left', true, BUILT_IN_LAYOUTS)).toBe(false);
    expect(b.spreads[3]!.frames[0]!.rect).toEqual(R(100, 100));
    expect(b.spreads[3]!.editedByHand).toBe(false);
    const c = bookOf12();
    laidOut(c, 3, 'left', 'full-page', ['a']);
    const before = c.spreads[3]!.frames.map((f) => ({ ...f.rect }));
    expect(setEdgeToEdge(c, spreadId(c), 'left', true, BUILT_IN_LAYOUTS)).toBe(false);
    expect(c.spreads[3]!.frames.map((f) => f.rect)).toEqual(before);
  });

  it('keeps each photo\'s crop, refitted to its new frame, on and off', () => {
    const b = bookOf12();
    laidOut(b, 3, 'right', 'side-by-side', ['a', 'b']);
    const s = b.spreads[3]!;
    const a = () => s.frames.find((f) => f.photoId === 'a')!;
    setCrop(b, a().id, { x: 0.3, y: 0.2, w: 0.2, h: 0.4 }, 4 / 3);
    s.editedByHand = false;
    const zoomOf = (f: Frame) => f.crop!.w / maxCropW(4 / 3, f.rect.w / f.rect.h);
    const zoom = zoomOf(a());
    const centre = { x: a().crop!.x + a().crop!.w / 2, y: a().crop!.y + a().crop!.h / 2 };
    for (const on of [true, false]) {
      expect(setEdgeToEdge(b, spreadId(b), 'right', on, BUILT_IN_LAYOUTS)).toBe(true);
      const c = a().crop!;
      expect(c).not.toBeNull();
      expect(((c.w / c.h) * 4) / 3).toBeCloseTo(a().rect.w / a().rect.h, 6);
      expect(zoomOf(a())).toBeCloseTo(zoom, 6);
      expect(c.x + c.w / 2).toBeCloseTo(centre.x, 6);
      expect(c.y + c.h / 2).toBeCloseTo(centre.y, 6);
    }
  });
});

/** The width of the cover-fit crop, as a share of the photo's width. */
function maxCropW(photoAspect: number, frameAspect: number): number {
  const ratio = frameAspect / photoAspect;
  return ratio >= 1 ? 1 : ratio;
}

describe('chooseLayout keeps crops', () => {
  it('refits the crop of a photo that stays placed', () => {
    const b = bookOf12();
    laidOut(b, 3, 'left', 'grid-2x2');
    const s = b.spreads[3]!;
    const a = () => s.frames.find((f) => f.photoId === 'a')!;
    setCrop(b, a().id, { x: 0.1, y: 0.1, w: 0.3, h: 0.3 }, 4 / 3);
    const centre = a().crop!.x + a().crop!.w / 2;
    chooseLayout(b, spreadId(b), 'left', def('mixed-2x2-text'));
    const c = a().crop!;
    expect(c).not.toBeNull();
    expect(((c.w / c.h) * 4) / 3).toBeCloseTo(a().rect.w / a().rect.h, 6);
    expect(c.x + c.w / 2).toBeCloseTo(centre, 6);
  });
});

describe('the same photo twice on a page', () => {
  it('keeps each copy its own crop when the page is laid out again', () => {
    const b = bookOf12();
    laidOut(b, 3, 'right', 'side-by-side', ['a', 'a']);
    const s = b.spreads[3]!;
    const [first, second] = [...s.frames].sort((p, q) => p.rect.x - q.rect.x);
    setCrop(b, first!.id, { x: 0.1, y: 0.1, w: 0.2, h: 0.4 }, 4 / 3);
    setCrop(b, second!.id, { x: 0.6, y: 0.5, w: 0.2, h: 0.4 }, 4 / 3);
    s.editedByHand = false;
    setEdgeToEdge(b, spreadId(b), 'right', true, BUILT_IN_LAYOUTS);
    const [l, r] = [...s.frames].sort((p, q) => p.rect.x - q.rect.x);
    expect(l!.crop!.x + l!.crop!.w / 2).toBeCloseTo(0.2, 6);
    expect(r!.crop!.x + r!.crop!.w / 2).toBeCloseTo(0.7, 6);
    expect([l!.id, r!.id]).toEqual([first!.id, second!.id]);
  });

  it('keeps each copy its own id when the copies come in reading order unlike the stacking order', () => {
    const b = bookOf12();
    laidOut(b, 3, 'right', 'side-by-side', ['a', 'a']);
    const s = b.spreads[3]!;
    s.frames.reverse();
    const [first, second] = [...s.frames].sort((p, q) => p.rect.x - q.rect.x);
    setSpacing(b, { margin: 60 }, BUILT_IN_LAYOUTS);
    const [l, r] = [...s.frames].sort((p, q) => p.rect.x - q.rect.x);
    expect([l!.id, r!.id]).toEqual([first!.id, second!.id]);
  });
});

describe('a caption size change', () => {
  it('lays out again the pages whose layouts have caption room or a caption line, with the plan from before', () => {
    const b = bookOf12();
    laidOut(b, 3, 'left', 'grid-3x2-text', ['a', 'b', 'c', 'd', 'e', 'f']);
    laidOut(b, 4, 'left', 'captions-5x4', Array.from({ length: 20 }, (_, i) => `p${i}`));
    const size = b.settings.captionStyle.size * 2;
    setCaptionStyle(b, { size }, BUILT_IN_LAYOUTS);
    expect(b.settings.captionStyle.size).toBe(size);
    expect(layoutOn(b.spreads[3]!, 'left', b.settings, BUILT_IN_LAYOUTS, null)?.id).toBe('grid-3x2-text');
    expect(layoutOn(b.spreads[4]!, 'left', b.settings, BUILT_IN_LAYOUTS, null)?.id).toBe('captions-5x4');
    const footer = b.spreads[3]!.texts.find((t) => t.role === 'footer')!;
    expect(footer.rect.h).toBeCloseTo(size * 1.6);
    expect(b.spreads[4]!.frames[0]!.captionSpace).toBeCloseTo(size * 1.6);
    expect(b.spreads[3]!.editedByHand).toBe(false);
  });

  it('restyles every layout caption line in the book, and leaves free text boxes', () => {
    const b = bookOf12();
    laidOut(b, 3, 'left', 'grid-3x2-text', ['a', 'b', 'c', 'd', 'e', 'f']);
    laidOut(b, 5, 'left', 'grid-3x2-text', ['g', 'h', 'i', 'j', 'k', 'l']);
    b.spreads[5]!.editedByHand = true;
    const free = addTextBox(b, spreadId(b, 4), R(100, 100));
    const freeStyle = { ...b.spreads[4]!.texts[0]!.style };
    setCaptionStyle(b, { bold: true, family: 'Caveat' }, BUILT_IN_LAYOUTS);
    for (const i of [3, 5]) {
      expect(b.spreads[i]!.texts.find((t) => t.role === 'footer')!.style).toMatchObject({ bold: true, family: 'Caveat' });
    }
    expect(b.spreads[4]!.texts.find((t) => t.id === free)!.style).toEqual(freeStyle);
  });
});

describe('a plan gone stale', () => {
  it('skips a page that no longer exists and a spread layout on what is now an end spread, without throwing', () => {
    const b = bookOf12();
    laidOut(b, 1, 'left', 'grid-2x2');
    laidOut(b, 2, 'left', 'large', ['q']);
    chooseLayout(b, spreadId(b, 2), 'left', def('spread-full'));
    b.spreads[2]!.editedByHand = false;
    const plan = spacingPlan(b, BUILT_IN_LAYOUTS);
    expect(plan.map((p) => p.layoutId)).toEqual(['grid-2x2', 'spread-full']);
    b.spreads.splice(0, 1);
    const last = b.spreads.length - 1;
    b.spreads.splice(2, last - 1);
    // Spread 1 is now the first (no left page) and the old spread 2 the last.
    const before = JSON.stringify(b.spreads);
    expect(() => setSpacing(b, { margin: 50 }, BUILT_IN_LAYOUTS, plan)).not.toThrow();
    expect(JSON.stringify(b.spreads)).toBe(before);
  });
});

describe('a Captions style change on locked and hand-edited spreads', () => {
  it('leaves a locked spread entirely alone', () => {
    const b = bookOf12();
    laidOut(b, 5, 'left', 'grid-3x2-text', ['g', 'h', 'i', 'j', 'k', 'l']);
    b.spreads[5]!.locked = true;
    const before = JSON.stringify(b.spreads[5]);
    setCaptionStyle(b, { size: 18, bold: true, family: 'Caveat' }, BUILT_IN_LAYOUTS);
    expect(JSON.stringify(b.spreads[5])).toBe(before);
  });

  it('gives a hand-edited spread its caption line font, weight, colour and alignment, but not the size', () => {
    const b = bookOf12();
    laidOut(b, 5, 'left', 'grid-3x2-text', ['g', 'h', 'i', 'j', 'k', 'l']);
    b.spreads[5]!.editedByHand = true;
    const footer = () => b.spreads[5]!.texts.find((t) => t.role === 'footer')!;
    const rect = { ...footer().rect };
    setCaptionStyle(b, { size: 18, bold: true, family: 'Caveat', align: 'centre', color: { kind: 'white' } }, BUILT_IN_LAYOUTS);
    expect(footer().style).toEqual({ family: 'Caveat', bold: true, size: 9, color: { kind: 'white' }, align: 'centre' });
    expect(footer().rect).toEqual(rect);
  });
});

describe('laying out again keeps ids', () => {
  it('keeps frame and text ids, and their order, when the frame count is the same', () => {
    const b = bookOf12();
    laidOut(b, 3, 'left', 'grid-3x2-text', ['a', 'b', 'c', 'd', 'e', 'f']);
    const s = b.spreads[3]!;
    const frames = s.frames.map((f) => f.id);
    const texts = s.texts.map((t) => t.id);
    setSpacing(b, { margin: 60 }, BUILT_IN_LAYOUTS);
    expect(s.frames.map((f) => f.id)).toEqual(frames);
    expect(s.texts.map((t) => t.id)).toEqual(texts);
    expect(s.frames[0]!.rect.x).not.toBeCloseTo(36);
  });

  it('takes the plan once and applies it again on each step of a run', () => {
    const b = bookOf12();
    laidOut(b, 3);
    laidOut(b, 4, 'right', 'side-by-side', ['e', 'f']);
    const plan = spacingPlan(b, BUILT_IN_LAYOUTS);
    expect(plan).toEqual([
      { spreadId: spreadId(b, 3), side: 'left', layoutId: 'grid-2x2' },
      { spreadId: spreadId(b, 4), side: 'right', layoutId: 'side-by-side' },
    ]);
    let d = b;
    for (const margin of [40, 50, 60]) d = produce(d, (x) => setSpacing(x, { margin }, BUILT_IN_LAYOUTS, plan));
    expect(layoutOn(d.spreads[3]!, 'left', d.settings, BUILT_IN_LAYOUTS, null)?.id).toBe('grid-2x2');
    expect(layoutOn(d.spreads[4]!, 'right', d.settings, BUILT_IN_LAYOUTS, null)?.id).toBe('side-by-side');
  });
});

describe('fillFrame', () => {
  it('zooms the crop out to fill the frame about its centre, in one edit', () => {
    const b = bookOf12();
    const [f] = fourUp(b);
    setCrop(b, f!, { x: 0.3, y: 0.3, w: 0.2, h: 0.2 }, 4 / 3);
    b.spreads[3]!.editedByHand = false;
    fillFrame(b, f!, 4 / 3);
    const c = frameOf(b, f!).crop!;
    expect(c.w).toBeCloseTo(0.75);
    expect(c.h).toBeCloseTo(1);
    expect(c.x + c.w / 2).toBeCloseTo(0.4);
    expect(b.spreads[3]!.editedByHand).toBe(true);
  });
});
