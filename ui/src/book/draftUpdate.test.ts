import { describe, expect, it } from 'vitest';
import { maxPages } from './blurb';
import { DEFAULT_DRAFT, makeDraft, type DraftOptions, type DraftPhoto } from './draft';
import { anotherVariation, draftOptionsOf, makeTheDraft, startAgain, updateDraft, type UpdateSummary } from './draftUpdate';
import { addSpread, setFrameBorder, setPagePaper } from './edit';
import { BUILT_IN_LAYOUTS, inReadingOrder } from './layouts';
import { newBook, pageCount, readBook, usedPhotoIds, type Book, type Spread } from './model';

const LAYOUTS = BUILT_IN_LAYOUTS;
const MAX = maxPages('premium-matte');

function photo(id: string, patch: Partial<DraftPhoto> = {}): DraftPhoto {
  return { id, width: 3000, height: 2000, taken: null, favourite: false, title: `Title ${id}`, place: '', ...patch };
}

const SHAPES: Array<[number, number]> = [
  [3000, 2000],
  [2000, 3000],
  [4000, 3000],
  [3000, 3000],
  [1920, 1080],
  [3000, 4000],
];

/** `count` photos of mixed shapes on `days` days in April 2026, a few hours apart; ids from `prefix`. */
function photos(count: number, { days = 3, prefix = 'p', from = 0 }: { days?: number; prefix?: string; from?: number } = {}): DraftPhoto[] {
  return Array.from({ length: count }, (_, i) => {
    const day = 10 + ((from + i) % days);
    const hour = 8 + (Math.floor((from + i) / days) % 12);
    const [width, height] = SHAPES[((from + i) * 7) % SHAPES.length]!;
    return photo(`${prefix}${from + i}`, { taken: `2026-04-${day}T${String(hour).padStart(2, '0')}:00:00`, width, height });
  });
}

/** `count` photos of mixed shapes on these days of April 2026, in turn, a few hours apart. */
function onDays(count: number, days: number[], prefix: string): DraftPhoto[] {
  return Array.from({ length: count }, (_, i) => {
    const day = days[i % days.length]!;
    const hour = 8 + (Math.floor(i / days.length) % 12);
    const [width, height] = SHAPES[(i * 7) % SHAPES.length]!;
    return photo(`${prefix}${i}`, { taken: `2026-04-${day}T${String(hour).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}:00`, width, height });
  });
}

/** Does a page hold nothing: no photo and no written text? */
function pageBlank(spread: Spread, side: 'left' | 'right'): boolean {
  const on = (x: number, w: number) => (side === 'left' ? x + w / 2 < 846 : x + w / 2 >= 846);
  return !spread.frames.some((f) => f.photoId !== null && on(f.rect.x, f.rect.w)) && !spread.texts.some((t) => t.text.trim() !== '' && on(t.rect.x, t.rect.w));
}

/**
 * Blank pages only at the end, before the last spread, in whole spreads:
 * no spread in the middle of the book is blank, and none has one blank page
 * facing a page with something on it.
 */
function expectNoGaps(book: Book): void {
  const middle = book.spreads.slice(1, -1);
  const blank = middle.map((s) => [pageBlank(s, 'left'), pageBlank(s, 'right')] as const);
  const lastFull = blank.reduce((at, [l, r], i) => (l && r ? at : i), -1);
  blank.forEach(([l, r], i) => {
    if (i < lastFull) expect({ spread: i + 1, left: l, right: r }).toEqual({ spread: i + 1, left: false, right: false });
  });
}

/** The pages of spreads the old book had, on pages it had, that now hold one of `fresh`: what pagesChanged should be. */
function changedPages(before: Book, after: Book, fresh: ReadonlySet<string>): number[] {
  const old = new Map(before.spreads.map((s, i) => [s.id, i]));
  const lastOld = before.spreads[before.spreads.length - 1]?.id;
  const out: number[] = [];
  after.spreads.forEach((s, i) => {
    if (!old.has(s.id)) return;
    const sides: Array<'left' | 'right'> = i === 0 ? ['right'] : i === after.spreads.length - 1 ? ['left'] : ['left', 'right'];
    for (const side of sides) {
      // The old last spread's right-hand page is new.
      if (s.id === lastOld && side === 'right') continue;
      const holds = s.frames.some((f) => f.photoId !== null && fresh.has(f.photoId) && (side === 'left' ? f.rect.x + f.rect.w / 2 < 846 : f.rect.x + f.rect.w / 2 >= 846));
      if (holds) out.push(side === 'left' ? 2 * i : 2 * i + 1);
    }
  });
  return out;
}

/** The spread `kept` comes after every spread of photos dated before its earliest photo, and before every spread of photos dated after it. */
function expectInDatePlace(book: Book, kept: Spread, list: readonly DraftPhoto[]): void {
  const taken = new Map(list.map((p) => [p.id, p.taken]));
  const dates = (s: Spread) => s.frames.flatMap((f) => (f.photoId === null ? [] : [taken.get(f.photoId) ?? null])).filter((t): t is string => t !== null).sort();
  const at = book.spreads.indexOf(kept);
  const own = dates(kept)[0]!;
  book.spreads.forEach((s, i) => {
    const d = dates(s);
    if (s === kept || d.length === 0) return;
    if (d[d.length - 1]! < own) expect(i).toBeLessThan(at);
    if (d[0]! > own) expect(i).toBeGreaterThan(at);
  });
}

function opts(patch: Partial<DraftOptions> = {}): DraftOptions {
  return { ...DEFAULT_DRAFT, ...patch };
}

/** A book drafted from `list`, as Make the draft leaves it. */
function drafted(list: DraftPhoto[], options: DraftOptions = opts(), layouts = LAYOUTS): Book {
  const book = newBook('Kyoto', 'premium-matte');
  const result = makeDraft(list, book.settings, layouts, options, { title: book.title, subtitle: book.subtitle });
  return { ...book, spreads: result.spreads, draft: { ...options } };
}

/** Freezes a value and everything in it, as the store's book is. */
function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

/** Spreads with a photo on them, by index, after the title. */
function withPhotos(book: Book): number[] {
  return book.spreads.flatMap((s, i) => (i > 0 && s.frames.some((f) => f.photoId !== null) ? [i] : []));
}

/** Marks spread `i` as edited by hand or locked, as a copy. */
function mark(book: Book, i: number, flag: 'editedByHand' | 'locked'): Book {
  const spreads = book.spreads.map((s, n) => (n === i ? { ...s, [flag]: true } : s));
  return { ...book, spreads };
}

function placedIds(book: Book): string[] {
  return book.spreads.flatMap((s) => s.frames.flatMap((f) => (f.photoId === null ? [] : [f.photoId])));
}

function allIds(book: Book): string[] {
  return [...book.spreads, book.cover].flatMap((s) => [s.id, ...s.frames.map((f) => f.id), ...s.texts.map((t) => t.id)]);
}

function expectSound(book: Book): void {
  const pages = pageCount(book);
  expect(pages % 2).toBe(0);
  expect(pages).toBeGreaterThanOrEqual(20);
  expect(pages).toBeLessThanOrEqual(MAX);
  const ids = allIds(book);
  expect(new Set(ids).size).toBe(ids.length);
  // Only the first spread is right-only and the last left-only: no frame or
  // text sits on a page that isn't there.
  const first = book.spreads[0] as Spread;
  const last = book.spreads[book.spreads.length - 1] as Spread;
  for (const f of first.frames) expect(f.rect.x).toBeGreaterThanOrEqual(846 - 1e-6);
  for (const f of last.frames) expect(f.rect.x + f.rect.w).toBeLessThanOrEqual(846 + 1e-6);
  // Padding is a blank page, as the draft leaves it: an empty frame would warn at export.
  const empty = book.spreads.flatMap((s, i) => s.frames.filter((f) => f.photoId === null).map(() => i));
  expect(empty).toEqual([]);
}

const ZERO: UpdateSummary = { added: 0, pagesAdded: 0, pagesChanged: [], notPlaced: 0 };

describe('updateDraft', () => {
  it('places five new photos and leaves an edited and a locked spread the same objects, in the same order', () => {
    const old = photos(60);
    const extra = photos(5, { from: 60 });
    let book = drafted(old);
    const [a, , b] = withPhotos(book);
    book = mark(mark(book, a!, 'editedByHand'), b!, 'locked');
    const edited = book.spreads[a!]!;
    const locked = book.spreads[b!]!;
    deepFreeze(book);

    const { book: next, summary } = updateDraft(book, [...old, ...extra], LAYOUTS);

    const placed = placedIds(next);
    for (const p of extra) expect(placed.filter((id) => id === p.id)).toHaveLength(1);
    for (const p of old) expect(placed.filter((id) => id === p.id)).toHaveLength(1);
    const ia = next.spreads.indexOf(edited);
    const ib = next.spreads.indexOf(locked);
    expect(ia).toBeGreaterThan(0);
    expect(ib).toBeGreaterThan(ia);
    expect(summary.added).toBe(5);
    expect(summary.notPlaced).toBe(0);
    expect(summary.pagesChanged.length + summary.pagesAdded).toBeGreaterThan(0);
    expectSound(next);
  });

  it('uses the draft\'s gallery: no empty frame and no blank caption strip, dense or default, for 1 to 12 new photos (I1)', () => {
    for (const density of [6, 12]) {
      const old = photos(160, { days: 1 });
      const book = drafted(old, opts({ density }));
      for (let n = 1; n <= 12; n++) {
        const extra = photos(n, { days: 1, from: 160, prefix: 'n' });
        const { book: next } = updateDraft(book, [...old, ...extra], LAYOUTS);
        const label = `density ${density}, ${n} new`;
        for (const s of next.spreads) {
          expect(s.frames.filter((f) => f.photoId === null), label).toEqual([]);
          expect(s.texts.filter((t) => t.role === 'footer'), label).toEqual([]);
        }
        expect(placedIds(next).filter((id) => id.startsWith('n')), label).toHaveLength(n);
      }
    }
  });

  it('returns the same book and a zero summary when every photo is on a page', () => {
    const list = photos(30);
    const book = deepFreeze(drafted(list));
    const { book: next, summary } = updateDraft(book, list, LAYOUTS);
    expect(next).toBe(book);
    expect(summary).toEqual(ZERO);
  });

  it('never places a removed photo', () => {
    const list = photos(30);
    const extra = photos(2, { from: 30 });
    const book = deepFreeze({ ...drafted(list), removed: [extra[0]!.id] });
    const { book: next, summary } = updateDraft(book, [...list, ...extra], LAYOUTS);
    expect(placedIds(next)).not.toContain(extra[0]!.id);
    expect(placedIds(next)).toContain(extra[1]!.id);
    expect(summary.added).toBe(1);
  });

  it('puts a photo into an empty frame on a free page of its day, keeping the page count', () => {
    const list = photos(40);
    const book = drafted(list);
    // Empty one frame on a page with several photos.
    const i = book.spreads.findIndex((s) => s.frames.filter((f) => f.photoId !== null).length >= 4);
    const spread = book.spreads[i]!;
    const gone = spread.frames.find((f) => f.photoId !== null)!;
    const emptied: Spread = { ...spread, frames: spread.frames.map((f) => (f === gone ? { ...f, photoId: null, crop: null } : f)) };
    const before = deepFreeze({ ...book, spreads: book.spreads.map((s) => (s === spread ? emptied : s)) });

    const { book: next, summary } = updateDraft(before, list, LAYOUTS);

    expect(pageCount(next)).toBe(pageCount(before));
    const frame = next.spreads[i]!.frames.find((f) => f.id === gone.id)!;
    expect(frame.photoId).toBe(gone.photoId);
    expect(frame.crop).not.toBeNull();
    const page = gone.rect.x + gone.rect.w / 2 < 846 ? 2 * i : 2 * i + 1;
    expect(summary).toEqual({ added: 1, pagesAdded: 0, pagesChanged: [page], notPlaced: 0 });
    // The other spreads are the same objects.
    next.spreads.forEach((s, n) => n !== i && expect(s).toBe(before.spreads[n]));
  });

  it('lays the free pages of the day out again with one more photo when no frame is empty', () => {
    const list = photos(36, { days: 3 });
    const book = deepFreeze(drafted(list));
    const extra = photo('x', { taken: '2026-04-11T23:00:00' });
    const { book: next, summary } = updateDraft(book, [...list, extra], LAYOUTS);
    expect(pageCount(next)).toBe(pageCount(book));
    expect(summary.added).toBe(1);
    expect(summary.pagesAdded).toBe(0);
    expect(summary.pagesChanged).toHaveLength(1);
    const page = summary.pagesChanged[0]!;
    const spread = next.spreads[Math.floor(page / 2)]!;
    expect(spread.frames.some((f) => f.photoId === 'x')).toBe(true);
    // Only that day's photos moved; every photo is still placed once.
    const placed = placedIds(next);
    for (const p of [...list, extra]) expect(placed.filter((id) => id === p.id)).toHaveLength(1);
    expect(next.spreads.every((s) => !s.editedByHand)).toBe(true);
    expectSound(next);
  });

  it('adds pages after the last page of a new day, keeping the book even and the old spreads', () => {
    const list = photos(150, { days: 3 });
    const book = deepFreeze(drafted(list));
    const later = Array.from({ length: 30 }, (_, i) => photo(`n${i}`, { taken: `2026-04-20T${String(8 + (i % 12)).padStart(2, '0')}:00:00` }));
    const { book: next, summary } = updateDraft(book, [...list, ...later], LAYOUTS);
    for (const p of later) expect(placedIds(next)).toContain(p.id);
    expect(summary.added).toBe(30);
    expect(summary.pagesAdded).toBeGreaterThan(0);
    // The new day's photos are on pages after every old day's.
    const pageOf = (id: string) => next.spreads.findIndex((s) => s.frames.some((f) => f.photoId === id));
    const lastOld = Math.max(...list.map((p) => pageOf(p.id)));
    expect(Math.min(...later.map((p) => pageOf(p.id)))).toBeGreaterThanOrEqual(lastOld);
    expectSound(next);
    // The old spreads with photos are all still there, in order.
    const kept = book.spreads.filter((s, i) => i > 0 && s.frames.some((f) => f.photoId !== null));
    const at = kept.map((s) => next.spreads.findIndex((n) => n.id === s.id));
    expect(at.every((x) => x >= 0)).toBe(true);
    expect([...at].sort((x, y) => x - y)).toEqual(at);
  });

  it('is the same every time and makes unique ids', () => {
    const list = photos(80);
    const extra = photos(25, { from: 80, days: 5 });
    const book = deepFreeze(drafted(list));
    const one = updateDraft(book, [...list, ...extra], LAYOUTS);
    const two = updateDraft(book, [...list, ...extra], LAYOUTS);
    expect(one).toEqual(two);
    expectSound(one.book);
  });

  it('reports what did not fit at the paper\'s maximum', () => {
    const list = photos(400, { days: 1 });
    // A book at the maximum with every page locked: nothing new can go in.
    const book = drafted(list.slice(0, 100));
    const full: Book = {
      ...book,
      spreads: Array.from({ length: MAX / 2 + 1 }, (_, i) => ({ ...(book.spreads[Math.min(i, 1)] as Spread), id: `s${i}`, frames: [], texts: [], locked: true })),
    };
    full.spreads[1] = { ...book.spreads[1]!, id: 's1', locked: true };
    const { book: next, summary } = updateDraft(deepFreeze(full), list, LAYOUTS);
    expect(pageCount(next)).toBe(MAX);
    expect(summary.added).toBe(0);
    expect(summary.notPlaced).toBe(list.length - placedIds(full).length);
  });

  it('places 500 new photos beside 500 placed ones in good time', () => {
    const old = photos(500, { days: 60 });
    const extra = photos(500, { days: 60, from: 500 });
    const book = deepFreeze(drafted(old));
    const start = performance.now();
    const { book: next, summary } = updateDraft(book, [...old, ...extra], LAYOUTS);
    const ms = performance.now() - start;
    console.log(`updateDraft 500 + 500: ${Math.round(ms)} ms, ${pageCount(book)} to ${pageCount(next)} pages, ${JSON.stringify({ ...summary, pagesChanged: summary.pagesChanged.length })}`);
    expect(ms).toBeLessThan(2000);
    expect(summary.added + summary.notPlaced).toBe(500);
    expectSound(next);
  });

  it('gives a lone photo of a new day a page between its neighbours, with no blank facing page and no more pages', () => {
    // Days 10, 12 and 14 fill fewer than 20 pages: the book ends in blank padding.
    const list = onDays(60, [10, 12, 14], 'a');
    const book = deepFreeze(drafted(list));
    expect(pageCount(book)).toBe(20);
    const extra = photo('x', { taken: '2026-04-11T09:00:00' });
    const { book: next, summary } = updateDraft(book, [...list, extra], LAYOUTS);
    expect(placedIds(next)).toContain('x');
    expect(pageCount(next)).toBe(20);
    // The summary says where it went: new pages, or pages the book had.
    expect(summary.pagesAdded + summary.pagesChanged.length).toBeGreaterThan(0);
    expectNoGaps(next);
    // Its page comes after every day-10 page and before every day-12 page.
    const order = next.spreads.flatMap((s) => inReadingOrder(s.frames).flatMap((f) => (f.photoId === null ? [] : [f.photoId])));
    const at = order.indexOf('x');
    for (const p of list) {
      const day = p.taken!.slice(8, 10);
      if (day === '10') expect(order.indexOf(p.id)).toBeLessThan(at);
      else expect(order.indexOf(p.id)).toBeGreaterThan(at);
    }
    expect(summary.pagesChanged).toEqual(changedPages(book, next, new Set(['x'])));
    expectSound(next);
  });

  it('counts as changed only the pages the book had that now hold a new photo', () => {
    const cases: Array<[DraftPhoto[], DraftPhoto[]]> = [
      [photos(80), photos(25, { from: 80, days: 5 })],
      [photos(150, { days: 3 }), Array.from({ length: 30 }, (_, i) => photo(`n${i}`, { taken: `2026-04-20T${String(8 + (i % 12)).padStart(2, '0')}:00:00` }))],
      [photos(36, { days: 3 }), [photo('x', { taken: '2026-04-11T23:00:00' })]],
      [onDays(60, [10, 12, 14], 'a'), onDays(9, [11, 13], 'b')],
    ];
    for (const [old, extra] of cases) {
      const book = deepFreeze(drafted(old));
      const { book: next, summary } = updateDraft(book, [...old, ...extra], LAYOUTS);
      expect(summary.pagesChanged).toEqual(changedPages(book, next, new Set(extra.map((p) => p.id))));
      expect(summary.pagesAdded).toBeGreaterThanOrEqual(pageCount(next) - pageCount(book));
      if (summary.added > 0) expect(summary.pagesAdded + summary.pagesChanged.length).toBeGreaterThan(0);
      expectNoGaps(next);
      expectSound(next);
    }
  });

  it('leaves a lone photo no neighbour can share with no empty frame, and counts only the new page it is on', () => {
    // Every page of photos is locked: none can share a new page.
    const list = onDays(60, [10, 12, 14], 'a');
    const book = deepFreeze({ ...drafted(list), spreads: drafted(list).spreads.map((s) => ({ ...s, locked: s.frames.some((f) => f.photoId !== null) })) });
    const extra = photo('x', { taken: '2026-04-11T09:00:00' });
    const { book: next, summary } = updateDraft(book, [...list, extra], LAYOUTS);
    expect(placedIds(next)).toContain('x');
    expect(summary.added).toBe(1);
    // One page holds the new photo: the toast names one page, not padding.
    expect(summary.pagesChanged.length + summary.pagesAdded).toBe(1);
    expectSound(next);
  });

  it('gives back a book with no spreads as it is', () => {
    const book = deepFreeze({ ...newBook('K', 'premium-matte'), spreads: [] });
    const { book: next, summary } = updateDraft(book, photos(3), LAYOUTS);
    expect(next).toBe(book);
    expect(summary.added).toBe(0);
  });

  it('opens a book saved without draft settings with the defaults', () => {
    const list = photos(10);
    const book = deepFreeze({ ...drafted(list), draft: null });
    const { book: next } = updateDraft(book, [...list, ...photos(3, { from: 10 })], LAYOUTS);
    expect(placedIds(next)).toHaveLength(13);
  });
});

describe('anotherVariation', () => {
  it('changes the free spreads, keeps the edited one, and moves to the next seed', () => {
    const list = photos(120, { days: 4 });
    let book = drafted(list, opts({ seed: 7 }));
    const [, e] = withPhotos(book);
    book = deepFreeze(mark(book, e!, 'editedByHand'));
    const edited = book.spreads[e!]!;

    const { book: next } = anotherVariation(book, list, LAYOUTS);

    expect(next.spreads.indexOf(edited)).toBeGreaterThan(0);
    expectInDatePlace(next, edited, list);
    expect(next.draft?.seed).toBe(8);
    const layoutsOf = (b: Book) => b.spreads.map((s) => s.frames.map((f) => `${f.photoId}@${Math.round(f.rect.x)},${Math.round(f.rect.y)}`).join(' '));
    expect(layoutsOf(next)).not.toEqual(layoutsOf(book));
    // Every photo is on a page once: the edited spread's photos are not placed again.
    const placed = placedIds(next);
    for (const p of list) expect(placed.filter((id) => id === p.id)).toHaveLength(1);
    expectSound(next);
  });

  it('keeps picked page colours by page number and border choices by photo, on pages it lays out again (I5)', () => {
    const list = photos(120, { days: 4 });
    const book = structuredClone(drafted(list, opts({ seed: 7 })));
    const black = { kind: 'black' } as const;
    for (const i of [2, 3, 5, 8]) setPagePaper(book, book.spreads[i]!.id, 'left', black);
    const frame = book.spreads[4]!.frames.find((f) => f.photoId !== null)!;
    setFrameBorder(book, frame.id, false);
    expect(book.spreads.some((s) => s.editedByHand)).toBe(false);

    const blackPages = (b: Book) => b.spreads.flatMap((s, i) => (s.paper.left?.kind === 'black' ? [2 * i] : []));
    const borderOf = (b: Book, photoId: string) => b.spreads.flatMap((s) => s.frames.filter((f) => f.photoId === photoId).map((f) => f.border));
    for (const next of [anotherVariation(book, list, LAYOUTS).book, startAgain(book, list, LAYOUTS, opts({ seed: 9 })), makeTheDraft(book, list, LAYOUTS, opts({ seed: 3 }))]) {
      expect(blackPages(next)).toEqual([4, 6, 10, 16]);
      expect(borderOf(next, frame.photoId!)).toEqual([false]);
    }
  });

  it('a kept spread takes its own colour with it, and the page it left is not coloured too (I5)', () => {
    const list = photos(120, { days: 4 });
    const book = structuredClone(drafted(list, opts({ seed: 7 })));
    const locked = book.spreads[8]!;
    locked.locked = true;
    setPagePaper(book, locked.id, 'left', { kind: 'black' });
    const onLocked = new Set(locked.frames.map((f) => f.photoId));
    // Fewer photos, so the locked spread moves to an earlier place.
    const fewer = list.filter((p, i) => onLocked.has(p.id) || i % 3 === 0);
    const next = startAgain(book, fewer, LAYOUTS, opts({ seed: 7 }));
    expect(next.spreads.indexOf(locked)).not.toBe(8);
    expect(next.spreads.filter((s) => s.paper.left?.kind === 'black')).toEqual([locked]);
  });

  it('keeps an edited title page first and a locked last page last, with no second title page', () => {
    const list = photos(50);
    let book = drafted(list);
    book = mark(mark(book, 0, 'editedByHand'), book.spreads.length - 1, 'locked');
    deepFreeze(book);
    const { book: next } = anotherVariation(book, list, LAYOUTS);
    expect(next.spreads[0]).toBe(book.spreads[0]);
    expect(next.spreads[next.spreads.length - 1]).toBe(book.spreads[book.spreads.length - 1]);
    expect(next.spreads.filter((s) => s.layoutId === 'title-page')).toHaveLength(1);
    expectSound(next);
  });

  it('keeps the page count within the paper with kept spreads at the minimum and near the maximum', () => {
    const small = photos(8);
    let book = drafted(small);
    book = deepFreeze(mark(mark(book, 1, 'locked'), 3, 'editedByHand'));
    expectSound(anotherVariation(book, small, LAYOUTS).book);

    const big = photos(1000, { days: 200 });
    let large = drafted(big);
    const marked = withPhotos(large).filter((_, n) => n % 9 === 0);
    for (const i of marked) large = mark(large, i, 'locked');
    deepFreeze(large);
    const { book: next, summary } = anotherVariation(large, big, LAYOUTS);
    expectSound(next);
    // The locked spreads are all there, in their order.
    const at = marked.map((i) => next.spreads.indexOf(large.spreads[i]!));
    expect(at.every((x) => x > 0)).toBe(true);
    expect([...at].sort((x, y) => x - y)).toEqual(at);
    const used = usedPhotoIds(next);
    expect(summary.notPlaced).toBe(big.filter((p) => !used.has(p.id)).length);
  });

  it('flows the new pages round a locked spread by date, with no blank spreads, when most photos are gone', () => {
    const list = photos(200, { days: 8 });
    const book = mark(drafted(list), 18, 'locked');
    const locked = book.spreads[18]!;
    const onLocked = new Set(locked.frames.flatMap((f) => (f.photoId === null ? [] : [f.photoId])));
    const removed = list.filter((p) => !onLocked.has(p.id)).slice(0, 150).map((p) => p.id);
    const fewer = deepFreeze({ ...book, removed });
    for (const next of [anotherVariation(fewer, list, LAYOUTS).book, startAgain(fewer, list, LAYOUTS, opts({ seed: 5 }))]) {
      expect(next.spreads).toContain(locked);
      expectNoGaps(next);
      expectInDatePlace(next, locked, list);
      expectSound(next);
    }
  });

  it('puts an edited spread after the pages of photos dated before it', () => {
    const list = onDays(60, [12, 13, 14], 'a');
    const book = deepFreeze(mark(drafted(list), 3, 'editedByHand'));
    const edited = book.spreads[3]!;
    const earlier = onDays(80, [11], 'b');
    const { book: next } = anotherVariation(book, [...list, ...earlier], LAYOUTS);
    const at = next.spreads.indexOf(edited);
    expect(at).toBeGreaterThan(0);
    for (const p of earlier) expect(next.spreads.findIndex((s) => s.frames.some((f) => f.photoId === p.id))).toBeLessThan(at);
    expectInDatePlace(next, edited, [...list, ...earlier]);
    expectNoGaps(next);
    expectSound(next);
  });

  it('tries the next seeds, and gives the book back when no seed arranges the photos another way', () => {
    // With one layout, of one photo, every page holds one photo in the one
    // frame there is: no seed drafts these differently.
    const one = LAYOUTS.filter((d) => d.id === 'large');
    const list = photos(30);
    const book = deepFreeze(drafted(list, opts(), one));
    for (let seed = 2; seed <= 10; seed++) {
      const again = startAgain(book, list, one, opts({ seed }));
      expect(again.spreads.map((s) => s.frames.map((f) => [f.photoId, f.rect]))).toEqual(book.spreads.map((s) => s.frames.map((f) => [f.photoId, f.rect])));
    }
    const { book: next, summary } = anotherVariation(book, list, one);
    expect(next).toBe(book);
    expect(summary).toEqual(ZERO);
    // A library whose seeds do differ takes the next seed that changes the book.
    const mixed = photos(120, { days: 4 });
    const other = deepFreeze(drafted(mixed));
    const moved = anotherVariation(other, mixed, LAYOUTS).book;
    expect(moved).not.toBe(other);
    expect(moved.draft?.seed).toBeGreaterThan(1);
  });

  it('returns the same book when no seed arranges the photos another way', () => {
    const list = photos(1);
    const book = deepFreeze(drafted(list));
    const { book: next, summary } = anotherVariation(book, list, LAYOUTS);
    expect(next).toBe(book);
    expect(summary).toEqual(ZERO);
  });

  it('is the same every time', () => {
    const list = photos(70);
    const book = deepFreeze(mark(drafted(list), 2, 'locked'));
    expect(anotherVariation(book, list, LAYOUTS)).toEqual(anotherVariation(book, list, LAYOUTS));
  });
});

describe('a kept last spread', () => {
  it('stays last through Another variation, Start again and Make the draft, with no empty frame and no pages added', () => {
    // A library whose draft ends on a page of photos.
    const list = photos(133);
    const base = drafted(list);
    expect(base.spreads[base.spreads.length - 1]!.frames.length).toBeGreaterThan(0);
    const book = deepFreeze(mark(base, base.spreads.length - 1, 'locked'));
    const last = book.spreads[book.spreads.length - 1]!;
    const results = [
      anotherVariation(book, list, LAYOUTS).book,
      startAgain(book, list, LAYOUTS, opts({ seed: 4 })),
      makeTheDraft(book, list, LAYOUTS, opts({ seed: 4 })),
    ];
    for (const next of results) {
      expect(next.spreads[next.spreads.length - 1]).toBe(last);
      expect(pageCount(next)).toBe(pageCount(book));
      expect(placedIds(next).sort()).toEqual(list.map((p) => p.id).sort());
      expectSound(next);
    }
  });
});

describe('startAgain', () => {
  it('gives no new frame or text the id an old one had, even with the same seed (Minor 4)', () => {
    const list = photos(90);
    const book = drafted(list);
    const next = startAgain(book, [...list].reverse().slice(5), LAYOUTS, opts());
    const pagesIds = (b: Book) => b.spreads.flatMap((s) => [s.id, ...s.frames.map((f) => f.id), ...s.texts.map((t) => t.id)]);
    const old = new Set(pagesIds(book));
    expect(pagesIds(next).filter((id) => old.has(id))).toEqual([]);
  });

  it('replaces an edited spread but not a locked one', () => {
    const list = photos(90);
    let book = drafted(list);
    const [e, l] = withPhotos(book);
    book = deepFreeze(mark(mark(book, e!, 'editedByHand'), l!, 'locked'));
    const options = opts({ seed: 3, density: 4 });

    const next = startAgain(book, list, LAYOUTS, options);

    expect(next.spreads).not.toContain(book.spreads[e!]);
    expect(next.spreads).toContain(book.spreads[l!]);
    expect(next.draft).toEqual(options);
    const placed = placedIds(next);
    for (const p of list) expect(placed.filter((id) => id === p.id)).toHaveLength(1);
    expectSound(next);
  });

  it('on a new book is the draft itself', () => {
    const list = photos(45);
    const book = deepFreeze(newBook('Kyoto', 'premium-matte'));
    const next = startAgain(book, list, LAYOUTS, opts());
    const draft = makeDraft(list, book.settings, LAYOUTS, opts(), { title: 'Kyoto', subtitle: '' });
    expect(pageCount(next)).toBe(draft.pageCount);
    expect(next.spreads.map((s) => s.frames.map((f) => f.photoId))).toEqual(draft.spreads.map((s) => s.frames.map((f) => f.photoId)));
    expect(next.cover).toBe(book.cover);
    expectSound(next);
  });

  it('honours an edited page target', () => {
    const list = photos(30);
    const next = startAgain(deepFreeze(newBook('K', 'premium-matte')), list, LAYOUTS, opts({ targetPages: 40 }));
    expect(pageCount(next)).toBe(40);
  });
});

describe('makeTheDraft', () => {
  it('keeps a page edited by hand before any photo was placed, and a locked one', () => {
    const base = newBook('Kyoto', 'premium-matte');
    const typed: Spread = {
      ...base.spreads[1]!,
      id: 'typed',
      editedByHand: true,
      texts: [{ id: 'note', rect: { x: 100, y: 100, w: 500, h: 100 }, text: 'Our trip', style: base.settings.textStyle, role: 'free' }],
    };
    const lockedEmpty: Spread = { ...base.spreads[1]!, id: 'shut', locked: true };
    const spreads = [...base.spreads];
    spreads[1] = typed;
    spreads[2] = lockedEmpty;
    const book = deepFreeze({ ...base, spreads });
    const list = photos(30);
    const next = makeTheDraft(book, list, LAYOUTS, opts());
    expect(next.spreads).toContain(typed);
    expect(next.spreads).toContain(lockedEmpty);
    expect(placedIds(next).sort()).toEqual(list.map((p) => p.id).sort());
    expectSound(next);
    // Start again keeps only the locked one.
    expect(startAgain(book, list, LAYOUTS, opts()).spreads).not.toContain(typed);
  });

  it('fills a spread added with the strip\'s + rather than keeping it blank among the photos (I4)', () => {
    const base = structuredClone(newBook('Kyoto', 'premium-matte'));
    const added = addSpread(base, 3);
    const book = deepFreeze(base);
    const next = makeTheDraft(book, photos(30), LAYOUTS, opts());
    expect(next.spreads.map((s) => s.id)).not.toContain(added);
    expectNoGaps(next);
  });

  it('Update draft fills a spread added after a day’s pages instead of growing the book round it (I4)', () => {
    // Sixty photos of each of two days: day 10 fills pages 2 to 11, so it ends on a right-hand page.
    const old = [...onDays(60, [10], 'a'), ...onDays(60, [11], 'b')];
    const book = structuredClone(drafted(old));
    const ofDay = (s: Spread, prefix: string) => s.frames.some((f) => f.photoId?.startsWith(prefix) === true);
    const end10 = book.spreads.findIndex((s) => ofDay(s, 'a') && !ofDay(book.spreads[book.spreads.indexOf(s) + 1]!, 'a'));
    expect(ofDay(book.spreads[end10]!, 'b')).toBe(false);
    const added = addSpread(book, end10);
    const pagesBefore = pageCount(book);
    // Twenty more photos of day 10, late in the day: more than its pages can take one more each.
    const late = Array.from({ length: 20 }, (_, i) => photo(`n${i}`, { taken: `2026-04-10T21:${String(i).padStart(2, '0')}:00` }));
    const { book: next } = updateDraft(book, [...old, ...late], LAYOUTS);
    const spread = next.spreads.find((s) => s.id === added)!;
    expect(spread.frames.filter((f) => f.photoId !== null).length).toBeGreaterThan(0);
    expect(pageCount(next) - pagesBefore).toBeLessThanOrEqual(2);
    expectNoGaps(next);
    expectSound(next);
  });
});

describe('the stored draft settings', () => {
  it('reads a book saved without them, with an older shape, or with nonsense', () => {
    const base = newBook('K', 'premium-matte');
    const json = (draft: unknown) => JSON.parse(JSON.stringify({ ...base, draft })) as unknown;
    const { draft: _drop, ...without } = base;
    void _drop;
    expect(readBook(JSON.parse(JSON.stringify(without)))?.draft).toBeNull();
    expect(readBook(json('nonsense'))?.draft).toBeNull();
    const old = readBook(json({ seed: 4, density: 3, groupBy: 'month' }))!;
    expect(draftOptionsOf(old)).toEqual({ ...DEFAULT_DRAFT, seed: 4, density: 3, groupBy: 'month' });
    const bad = readBook(json({ seed: 'x', density: -1, groupBy: 'week', targetPages: 'many', titlePage: 1 }))!;
    expect(draftOptionsOf(bad)).toEqual(DEFAULT_DRAFT);
    expect(draftOptionsOf(base)).toEqual(DEFAULT_DRAFT);
  });
});
