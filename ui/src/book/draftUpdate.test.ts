import { describe, expect, it } from 'vitest';
import { maxPages } from './blurb';
import { DEFAULT_DRAFT, makeDraft, type DraftOptions, type DraftPhoto } from './draft';
import { anotherVariation, draftOptionsOf, startAgain, updateDraft, type UpdateSummary } from './draftUpdate';
import { BUILT_IN_LAYOUTS } from './layouts';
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

function opts(patch: Partial<DraftOptions> = {}): DraftOptions {
  return { ...DEFAULT_DRAFT, ...patch };
}

/** A book drafted from `list`, as Make the draft leaves it. */
function drafted(list: DraftPhoto[], options: DraftOptions = opts()): Book {
  const book = newBook('Kyoto', 'premium-matte');
  const result = makeDraft(list, book.settings, LAYOUTS, options, { title: book.title, subtitle: book.subtitle });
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

  it('opens a book saved without draft settings with the defaults', () => {
    const list = photos(10);
    const book = deepFreeze({ ...drafted(list), draft: null });
    const { book: next } = updateDraft(book, [...list, ...photos(3, { from: 10 })], LAYOUTS);
    expect(placedIds(next)).toHaveLength(13);
  });
});

describe('anotherVariation', () => {
  it('changes the free spreads, keeps the edited one at its index, and moves to the next seed', () => {
    const list = photos(120, { days: 4 });
    let book = drafted(list, opts({ seed: 7 }));
    const [, e] = withPhotos(book);
    book = deepFreeze(mark(book, e!, 'editedByHand'));
    const edited = book.spreads[e!]!;

    const { book: next } = anotherVariation(book, list, LAYOUTS);

    expect(next.spreads[e!]).toBe(edited);
    expect(next.draft?.seed).toBe(8);
    const layoutsOf = (b: Book) => b.spreads.map((s) => s.frames.map((f) => `${f.photoId}@${Math.round(f.rect.x)},${Math.round(f.rect.y)}`).join(' '));
    expect(layoutsOf(next)).not.toEqual(layoutsOf(book));
    // Every photo is on a page once: the edited spread's photos are not placed again.
    const placed = placedIds(next);
    for (const p of list) expect(placed.filter((id) => id === p.id)).toHaveLength(1);
    expectSound(next);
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
    for (const i of marked) expect(next.spreads[i]).toBe(large.spreads[i]);
    const used = usedPhotoIds(next);
    expect(summary.notPlaced).toBe(big.filter((p) => !used.has(p.id)).length);
  });

  it('tries the next seeds, and gives the book back when none arranges a library of two shapes another way', () => {
    // Landscapes and portraits from one camera: the draft uses its seed only
    // to break near ties, and no seed near this one drafts these differently.
    const list = Array.from({ length: 120 }, (_, i) =>
      photo(`t${i}`, {
        width: i % 3 === 0 ? 2000 : 3000,
        height: i % 3 === 0 ? 3000 : 2000,
        taken: `2026-04-${10 + (i % 4)}T${String(8 + (Math.floor(i / 4) % 12)).padStart(2, '0')}:00:00`,
      }),
    );
    const book = deepFreeze(drafted(list));
    const { book: next, summary } = anotherVariation(book, list, LAYOUTS);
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

describe('startAgain', () => {
  it('replaces an edited spread but not a locked one', () => {
    const list = photos(90);
    let book = drafted(list);
    const [e, l] = withPhotos(book);
    book = deepFreeze(mark(mark(book, e!, 'editedByHand'), l!, 'locked'));
    const options = opts({ seed: 3, density: 4 });

    const next = startAgain(book, list, LAYOUTS, options);

    expect(next.spreads).not.toContain(book.spreads[e!]);
    expect(next.spreads[l!]).toBe(book.spreads[l!]);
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
