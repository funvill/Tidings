// The draft after the person has worked on the pages: Update draft, Another
// variation and Start the draft again. Pure functions of the book, the
// photos and the layouts; no React, DOM or Tauri, no clock, no Math.random.
//
// Spreads the person locked, and (for Update draft and Another variation)
// spreads they edited by hand, come back as the very same objects, in the
// same order. New spreads, frames and text boxes get ids from a counter on
// the draft's seed that skips every id already in the book, so the same book
// and photos always give the same result and no id is used twice.

import { BLURB_12, maxPages } from './blurb';
import { DEFAULT_DRAFT, footerFor, groupPhotos, makeDraft, orderPhotos, resolveGroupBy, type DraftOptions, type DraftPhoto } from './draft';
import { coverCrop } from './edit';
import { applyLayout, inReadingOrder, onSide, textOnSide, type LayoutDef } from './layouts';
import { pageCount, usedPhotoIds, type Book, type BookSettings, type Frame, type Rect, type Spread } from './model';

/** What an action did, for the summary the person sees. */
export interface UpdateSummary {
  /** Photos put on pages. */
  added: number;
  /** Pages the book grew by. */
  pagesAdded: number;
  /** Pages that were in the book before and now hold a photo just added, by their number in the new book. */
  pagesChanged: number[];
  /** Photos in no frame afterwards: the library's Not placed. */
  notPlaced: number;
}

const FOLD = BLURB_12.trim;
const MIN_PAGES = BLURB_12.minPages;
/** A photo whose shape differs from its frame's by more than this (as |ln ratio|) loses over half of itself. */
const BAD_FIT = Math.log(2);

// ----------------------------------------------------------------- settings

const GROUPINGS: ReadonlyArray<DraftOptions['groupBy']> = ['day', 'month', 'none', 'auto'];

/**
 * The draft settings a book keeps, with any it lacks (a book saved before
 * they existed, or by an older version) or holds in the wrong form taken
 * from the defaults.
 */
export function draftOptionsOf(book: Pick<Book, 'draft'>): DraftOptions {
  const d: Record<string, unknown> = book.draft ?? {};
  const bool = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback);
  const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
  return {
    seed: typeof d.seed === 'number' && Number.isSafeInteger(d.seed) ? d.seed : DEFAULT_DRAFT.seed,
    density: positive(d.density) ? d.density : DEFAULT_DRAFT.density,
    groupBy: GROUPINGS.includes(d.groupBy as DraftOptions['groupBy']) ? (d.groupBy as DraftOptions['groupBy']) : DEFAULT_DRAFT.groupBy,
    targetPages: positive(d.targetPages) ? Math.round(d.targetPages) : DEFAULT_DRAFT.targetPages,
    titlePage: bool(d.titlePage, DEFAULT_DRAFT.titlePage),
    captionsFromTitles: bool(d.captionsFromTitles, DEFAULT_DRAFT.captionsFromTitles),
    footerFromPhotos: bool(d.footerFromPhotos, DEFAULT_DRAFT.footerFromPhotos),
  };
}

// ------------------------------------------------------------------ helpers

type Page = 'left' | 'right';

function blankSpread(): Spread {
  return { id: '', frames: [], texts: [], layoutId: null, editedByHand: false, locked: false, paper: { left: null, right: null } };
}

/** A copy that can be changed; the book given is never changed. */
function copyOf(spread: Spread): Spread {
  return JSON.parse(JSON.stringify(spread)) as Spread;
}

/** The photos that count: in the library, not removed from the book, once each. */
function visiblePhotos(book: Book, photos: readonly DraftPhoto[]): DraftPhoto[] {
  const removed = new Set(book.removed ?? []);
  const seen = new Set<string>();
  return photos.filter((p) => {
    if (removed.has(p.id) || seen.has(p.id)) return false;
    seen.add(p.id);
    return true;
  });
}

function photosOn(spreads: readonly Spread[]): Set<string> {
  const ids = new Set<string>();
  for (const s of spreads) for (const f of s.frames) if (f.photoId !== null) ids.add(f.photoId);
  return ids;
}

function notPlacedIn(book: Book, visible: readonly DraftPhoto[]): number {
  const used = usedPhotoIds(book);
  return visible.filter((p) => !used.has(p.id)).length;
}

/** Does a spread hold nothing: no photo and no written text? */
function isEmpty(spread: Spread): boolean {
  return spread.frames.every((f) => f.photoId === null) && spread.texts.every((t) => t.text.trim() === '');
}

function idsIn(spreads: readonly Spread[]): Set<string> {
  const ids = new Set<string>();
  for (const s of spreads) {
    ids.add(s.id);
    for (const f of s.frames) ids.add(f.id);
    for (const t of s.texts) ids.add(t.id);
  }
  return ids;
}

/** Ids from a counter on the seed, skipping every id in use. */
class Ids {
  private n = 0;
  private readonly prefix: string;

  constructor(
    seed: number,
    private readonly used: Set<string>,
  ) {
    this.prefix = `draft-${(seed >>> 0).toString(36)}`;
  }

  next(kind: 's' | 'f' | 't'): string {
    for (;;) {
      const id = `${this.prefix}-${kind}${(this.n++).toString(36)}`;
      if (!this.used.has(id)) {
        this.used.add(id);
        return id;
      }
    }
  }

  spread(spread: Spread): void {
    spread.id = this.next('s');
    for (const f of spread.frames) f.id = this.next('f');
    for (const t of spread.texts) t.id = this.next('t');
  }
}

/** The layouts an ordinary page of photos uses: page layouts with frames, no bleed. */
function regularOf(layouts: readonly LayoutDef[]): LayoutDef[] {
  return layouts.filter((d) => d.scope === 'page' && !d.bleed && d.frames.length > 0);
}

/** The layout an empty page gets, as the draft gives it: one large photo, else the fewest frames. */
function padOf(layouts: readonly LayoutDef[]): LayoutDef | null {
  const regular = regularOf(layouts);
  return layouts.find((d) => d.id === 'large') ?? [...regular].sort((a, b) => a.frames.length - b.frames.length)[0] ?? null;
}

/** An empty spread laid out as the draft leaves empty pages. */
function padSpread(layouts: readonly LayoutDef[], settings: BookSettings, only: Page | null): Spread {
  const spread = blankSpread();
  const pad = padOf(layouts);
  if (pad !== null) for (const side of sidesOf(only)) applyLayout(spread, side, pad, settings, only);
  return spread;
}

function sidesOf(only: Page | null): Page[] {
  return only === null ? ['left', 'right'] : [only];
}

function aspect(p: DraftPhoto): number {
  return p.width > 0 && p.height > 0 && Number.isFinite(p.width / p.height) ? p.width / p.height : 1;
}

// ------------------------------------------------- redrafting around spreads

/**
 * A new draft of the photos not on kept spreads, fitted round them. Kept
 * spreads stay the same objects at the same index; a kept first spread stays
 * first and a kept last spread last. The draft's own padding at its end is
 * dropped and made again only as far as the book needs it.
 */
function redraft(book: Book, photos: readonly DraftPhoto[], layouts: LayoutDef[], options: DraftOptions, kept: (s: Spread) => boolean): Book {
  const { spreads, settings } = book;
  const last = spreads.length - 1;
  const keptFirst = spreads.length > 0 && kept(spreads[0] as Spread);
  const keptLast = last > 0 && kept(spreads[last] as Spread);
  const keptMiddle = new Map<number, Spread>();
  for (let i = 1; i < last; i++) if (kept(spreads[i] as Spread)) keptMiddle.set(i, spreads[i] as Spread);
  const keptAll = spreads.filter(kept);
  const onKept = photosOn(keptAll);
  const free = visiblePhotos(book, photos).filter((p) => !onKept.has(p.id));
  const keptPages = 2 * keptMiddle.size + (keptFirst ? 1 : 0) + (keptLast ? 1 : 0);
  const most = maxPages(settings.paper) / 2 + 1;
  const furthest = Math.max(0, ...keptMiddle.keys());
  // The fewest pages: the paper's minimum, or the page count the person set.
  const wanted = options.targetPages === null ? MIN_PAGES : Math.ceil(options.targetPages / 2) * 2;
  const fewest = Math.min(maxPages(settings.paper), Math.max(MIN_PAGES, wanted));

  // With page 1 kept the draft still makes a title page, so its first page
  // holds no photo and can be left out.
  const run = (target: number | null) =>
    makeDraft(free, settings, layouts, { ...options, titlePage: keptFirst || options.titlePage, targetPages: target }, { title: book.title, subtitle: book.subtitle })
      .spreads;
  const freeTarget = (pages: number) => Math.max(MIN_PAGES, pages - keptPages + (keptFirst ? 1 : 0));

  const assemble = (drafted: Spread[], cut: boolean): Spread[] => {
    const first = drafted[0] as Spread;
    const end = drafted[drafted.length - 1] as Spread;
    const middle = drafted.slice(1, -1);
    while (middle.length > 0 && isEmpty(middle[middle.length - 1] as Spread)) middle.pop();
    const queue = [...middle];
    if (keptLast && !isEmpty(end)) {
      // The draft's last page goes on a spread of two, beside an empty page.
      const pad = padOf(layouts);
      if (pad !== null) applyLayout(end, 'right', pad, settings, null);
      queue.push(end);
    }
    const out: Spread[] = [keptFirst ? (spreads[0] as Spread) : first];
    while (queue.length > 0 || out.length <= furthest) {
      const here = keptMiddle.get(out.length);
      out.push(here ?? queue.shift() ?? padSpread(layouts, settings, null));
    }
    while (2 * (out.length + 1) - 2 < fewest) out.push(padSpread(layouts, settings, null));
    if (cut) {
      for (let i = out.length - 1; out.length + 1 > most && i > 0; i--) if (!kept(out[i] as Spread)) out.splice(i, 1);
    }
    out.push(keptLast ? (spreads[last] as Spread) : end);
    return out;
  };

  const target = options.targetPages === null ? null : freeTarget(options.targetPages);
  let out = assemble(run(target), false);
  if (out.length > most) out = assemble(run(freeTarget(maxPages(settings.paper))), true);

  const ids = new Ids(options.seed, idsIn([...keptAll, book.cover]));
  for (const s of out) if (!kept(s)) ids.spread(s);
  return { ...book, spreads: out, draft: { ...options } };
}

function variationSummary(before: Book, after: Book, visible: readonly DraftPhoto[], kept: (s: Spread) => boolean): UpdateSummary {
  const added = new Set<string>();
  const changed: number[] = [];
  const oldPages = pageCount(before);
  after.spreads.forEach((s, i) => {
    if (kept(s)) return;
    for (const f of s.frames) if (f.photoId !== null) added.add(f.photoId);
    for (const n of [2 * i, 2 * i + 1]) if (n >= 1 && n <= oldPages && n <= pageCount(after)) changed.push(n);
  });
  return {
    added: added.size,
    pagesAdded: Math.max(0, pageCount(after) - oldPages),
    pagesChanged: changed,
    notPlaced: notPlacedIn(after, visible),
  };
}

/**
 * The draft again with the next seed, over the photos not on locked spreads
 * or spreads edited by hand. Those spreads keep their places.
 */
export function anotherVariation(book: Book, photos: DraftPhoto[], layouts: LayoutDef[]): { book: Book; summary: UpdateSummary } {
  const options = draftOptionsOf(book);
  const kept = (s: Spread) => s.locked || s.editedByHand;
  const visible = visiblePhotos(book, photos);
  // Many seeds draft a plain library the same way: the seed only breaks near
  // ties. The next seed that gives a different book is taken; when none of
  // the next few does, the book comes back as it was.
  const now = arrangement(book, kept);
  for (let step = 1; step <= VARIATION_TRIES; step++) {
    const next = redraft(book, photos, layouts, { ...options, seed: options.seed + step }, kept);
    if (arrangement(next, kept) !== now) return { book: next, summary: variationSummary(book, next, visible, kept) };
  }
  return { book, summary: { added: 0, pagesAdded: 0, pagesChanged: [], notPlaced: notPlacedIn(book, visible) } };
}

/** How many seeds after the book's Another variation tries for a different book. */
const VARIATION_TRIES = 8;

/** What the pages show, ids aside: each spread's layout, frames, photos and text; kept spreads by identity. */
function arrangement(book: Book, kept: (s: Spread) => boolean): string {
  const r = (n: number) => Math.round(n * 10) / 10;
  return book.spreads
    .map((s) =>
      kept(s)
        ? `kept ${s.id}`
        : `${s.layoutId}|${s.frames.map((f) => `${f.photoId}@${r(f.rect.x)},${r(f.rect.y)},${r(f.rect.w)},${r(f.rect.h)}`).join(';')}|${s.texts.map((t) => t.text).join(';')}`,
    )
    .join('\n');
}

/** The draft made again with these settings over every spread that is not locked. */
export function startAgain(book: Book, photos: DraftPhoto[], layouts: LayoutDef[], options: DraftOptions): Book {
  return redraft(book, photos, layouts, options, (s) => s.locked);
}

// ------------------------------------------------------------- update draft

interface PageRef {
  index: number;
  side: Page;
  spread: Spread;
}

interface Fit {
  def: LayoutDef;
  /** The photo for each of the layout's frames, in its order; null leaves it empty. */
  photos: Array<DraftPhoto | null>;
  score: number;
  worst: number;
}

/** The work of one Update draft: the spreads as they change, copied when first changed. */
class Updater {
  readonly list: Spread[];
  private readonly own = new Set<Spread>();
  readonly fresh = new Set<Spread>();
  /** Pages added to spreads the book had (its last spread's new right-hand page), by spread id and side. */
  readonly added = new Set<string>();
  pagesAdded = 0;
  /** Pages that took a new photo: the spread (as it is now) and its side. */
  readonly touched: Array<{ spread: Spread; side: Page }> = [];
  private readonly regular: LayoutDef[];
  private readonly counts: number[];
  private readonly rects = new Map<string, Rect[]>();
  private readonly removed: Set<string>;
  /** Each photo's caption and border where the book had it, so a photo laid out again keeps them. */
  private readonly before = new Map<string, Pick<Frame, 'caption' | 'border'>>();
  readonly ids: Ids;

  constructor(
    private readonly book: Book,
    private readonly layouts: LayoutDef[],
    private readonly options: DraftOptions,
    private readonly photos: Map<string, DraftPhoto>,
    private readonly rank: Map<string, number>,
  ) {
    this.list = [...book.spreads];
    this.regular = regularOf(layouts);
    this.counts = [...new Set(this.regular.map((d) => d.frames.length))].sort((a, b) => a - b);
    this.removed = new Set(book.removed ?? []);
    this.ids = new Ids(options.seed, idsIn([...book.spreads, book.cover]));
    for (const s of book.spreads) {
      for (const f of s.frames) {
        if (f.photoId !== null && !this.before.has(f.photoId)) this.before.set(f.photoId, { caption: f.caption, border: f.border });
      }
    }
  }

  get changed(): boolean {
    return this.own.size > 0;
  }

  /** The fullest count a layout has that is not over the density: what a page aims for. */
  get aim(): number {
    return [...this.counts].reverse().find((c) => c <= this.options.density) ?? this.counts[0] ?? 1;
  }

  get most(): number {
    return this.counts[this.counts.length - 1] ?? 0;
  }

  nextCount(over: number): number | undefined {
    return this.counts.find((c) => c > over);
  }

  only(index: number): Page | null {
    return index === 0 ? 'right' : index === this.list.length - 1 ? 'left' : null;
  }

  pages(): PageRef[] {
    const out: PageRef[] = [];
    this.list.forEach((spread, index) => {
      for (const side of sidesOf(this.only(index))) out.push({ index, side, spread });
    });
    return out;
  }

  isFree(page: PageRef): boolean {
    return !page.spread.locked && !page.spread.editedByHand;
  }

  frames(page: PageRef): Frame[] {
    return page.spread.frames.filter((f) => onSide(f.rect, page.side));
  }

  /** The photos the library has on a page, in its frames' reading order. */
  photosOn(page: PageRef): DraftPhoto[] {
    return inReadingOrder(this.frames(page)).flatMap((f) => {
      const p = f.photoId === null ? undefined : this.photos.get(f.photoId);
      return p === undefined ? [] : [p];
    });
  }

  emptyFrames(page: PageRef): Frame[] {
    return inReadingOrder(this.frames(page)).filter((f) => f.photoId === null || this.removed.has(f.photoId));
  }

  crossesFold(page: PageRef): boolean {
    return this.frames(page).some((f) => f.rect.x < FOLD - 1 && f.rect.x + f.rect.w > FOLD + 1);
  }

  /** Nothing on the page: no photo, no written text, nothing across the fold. */
  isBlank(page: PageRef): boolean {
    if (this.crossesFold(page)) return false;
    const holds = this.frames(page).some((f) => f.photoId !== null && !this.removed.has(f.photoId));
    const written = page.spread.texts.some((t) => textOnSide(t.rect, page.side) && t.text.trim() !== '');
    return !holds && !written;
  }

  /** The spread at `index`, as a copy this update may change. */
  mutable(index: number): Spread {
    const now = this.list[index] as Spread;
    if (this.own.has(now)) return now;
    const copy = copyOf(now);
    this.list[index] = copy;
    this.own.add(copy);
    return copy;
  }

  private add(at: number, only: Page | null): Spread {
    const spread = padSpread(this.layouts, this.book.settings, only);
    this.ids.spread(spread);
    this.list.splice(at, 0, spread);
    this.own.add(spread);
    this.fresh.add(spread);
    return spread;
  }

  /**
   * Grows the book by `count` spreads' worth of pages straight after the
   * spread at `after`, and returns the new pages in order. After the last
   * spread, when it is free, that spread gains its right-hand page and the new
   * spreads follow it, the last of them a single page; a kept last spread
   * stays last and the pages go before it.
   */
  grow(after: number, count: number): Array<{ index: number; side: Page }> {
    if (count <= 0) return [];
    const last = this.list.length - 1;
    const out: Array<{ index: number; side: Page }> = [];
    if (after >= last && this.isFree({ index: last, side: 'left', spread: this.list[last] as Spread })) {
      const old = this.mutable(last);
      const pad = padOf(this.layouts);
      if (pad !== null) {
        applyLayout(old, 'right', pad, this.book.settings, null);
        for (const f of old.frames.slice(old.frames.length - pad.frames.length)) f.id = this.ids.next('f');
        for (const t of old.texts.slice(old.texts.length - pad.texts.length)) t.id = this.ids.next('t');
      }
      this.added.add(`${old.id}\u0000right`);
      out.push({ index: last, side: 'right' });
      for (let k = 1; k <= count; k++) {
        const final = k === count;
        this.add(last + k, final ? 'left' : null);
        out.push({ index: last + k, side: 'left' });
        if (!final) out.push({ index: last + k, side: 'right' });
      }
    } else {
      const at = Math.max(1, Math.min(after + 1, last));
      for (let k = 0; k < count; k++) {
        this.add(at + k, null);
        out.push({ index: at + k, side: 'left' }, { index: at + k, side: 'right' });
      }
    }
    this.pagesAdded += 2 * count;
    return out;
  }

  private refreshFooter(spread: Spread, side: Page): void {
    if (!this.options.footerFromPhotos) return;
    const photos = this.photosOn({ index: -1, side, spread });
    for (const t of spread.texts) if (t.role === 'footer' && textOnSide(t.rect, side)) t.text = footerFor(photos);
  }

  private caption(p: DraftPhoto): string {
    return this.options.captionsFromTitles ? p.title : '';
  }

  /** Puts a photo in the first empty frame of a page. */
  fill(page: PageRef, photo: DraftPhoto): void {
    const spread = this.mutable(page.index);
    const target = this.emptyFrames({ ...page, spread })[0] as Frame;
    target.photoId = photo.id;
    target.crop = coverCrop(photo.width, photo.height, target.rect.w, target.rect.h);
    target.caption = this.caption(photo);
    this.refreshFooter(spread, page.side);
    this.touched.push({ spread, side: page.side });
  }

  private rectsOf(def: LayoutDef, side: Page, only: Page | null): Rect[] {
    const key = `${def.id}\u0000${side}\u0000${only ?? ''}`;
    let rects = this.rects.get(key);
    if (rects === undefined) {
      const trial = blankSpread();
      applyLayout(trial, side, def, this.book.settings, only);
      rects = trial.frames.map((f) => f.rect);
      this.rects.set(key, rects);
    }
    return rects;
  }

  /** The photos matched to a layout's frames by shape, the narrowest photo to the narrowest frame. */
  private fit(def: LayoutDef, rects: Rect[], photos: readonly DraftPhoto[]): Fit {
    const reading = inReadingOrder(rects.map((rect, i) => ({ rect, i }))).map((f) => f.i);
    const frames = reading.slice(0, photos.length);
    const shape = (i: number) => Math.log((rects[i] as Rect).w / (rects[i] as Rect).h);
    const rankOf = (p: DraftPhoto) => this.rank.get(p.id) ?? 0;
    const byShape = [...photos].sort((a, b) => Math.log(aspect(a)) - Math.log(aspect(b)) || rankOf(a) - rankOf(b));
    const framesByShape = [...frames].sort((a, b) => shape(a) - shape(b) || frames.indexOf(a) - frames.indexOf(b));
    const out: Array<DraftPhoto | null> = rects.map(() => null);
    framesByShape.forEach((f, j) => (out[f] = byShape[j] ?? null));
    let score = 0;
    let worst = 0;
    out.forEach((p, i) => {
      if (p === null) return;
      const miss = Math.abs(Math.log(aspect(p)) - shape(i));
      score += miss;
      worst = Math.max(worst, miss);
    });
    return { def, photos: out, score, worst };
  }

  /** The layout for these photos on a page: as many frames (else the next larger count), no photo badly cropped when another avoids it, the best match of shapes. */
  private choose(photos: readonly DraftPhoto[], side: Page, only: Page | null): Fit | null {
    const n = photos.length;
    let candidates = this.regular.filter((d) => d.frames.length === n);
    if (candidates.length === 0) {
      const next = this.nextCount(n) ?? this.most;
      candidates = this.regular.filter((d) => d.frames.length === next);
    }
    const fits = candidates.map((d) => this.fit(d, this.rectsOf(d, side, only), photos));
    let pool = fits.filter((f) => f.worst <= BAD_FIT);
    if (pool.length === 0) pool = fits;
    let best: Fit | null = null;
    for (const f of pool) if (best === null || f.score < best.score - 1e-9) best = f;
    return best;
  }

  /** Lays a page out again for these photos, keeping the captions and borders of photos that were on the spread. */
  lay(index: number, side: Page, photos: readonly DraftPhoto[], fresh: ReadonlySet<string>): void {
    const spread = this.mutable(index);
    const only = this.only(index);
    const was = this.before;
    spread.frames = spread.frames.filter((f) => !onSide(f.rect, side));
    const fit = photos.length === 0 ? null : this.choose(photos, side, only);
    const def = fit?.def ?? padOf(this.layouts);
    if (def === null) return;
    applyLayout(spread, side, def, this.book.settings, only);
    const frames = spread.frames.slice(spread.frames.length - def.frames.length);
    const texts = spread.texts.slice(spread.texts.length - def.texts.length);
    frames.forEach((frame, i) => {
      frame.id = this.ids.next('f');
      const p = fit?.photos[i] ?? null;
      if (p === null) return;
      const before = was.get(p.id);
      frame.photoId = p.id;
      frame.crop = coverCrop(p.width, p.height, frame.rect.w, frame.rect.h);
      frame.caption = before !== undefined ? before.caption : this.caption(p);
      frame.border = before?.border ?? null;
    });
    for (const t of texts) t.id = this.ids.next('t');
    this.refreshFooter(spread, side);
    if (photos.some((p) => fresh.has(p.id))) this.touched.push({ spread, side });
  }
}

/** `count` items over `pages` pages, as evenly as they go, the fuller pages spread through. */
function evenCounts(count: number, pages: number): number[] {
  const base = Math.floor(count / pages);
  const extra = count % pages;
  return Array.from({ length: pages }, (_, i) => base + (Math.floor(((i + 1) * extra) / pages) > Math.floor((i * extra) / pages) ? 1 : 0));
}

/**
 * Places the photos that are on no page. Each goes, in date order, into an
 * empty frame on a free page (neither locked nor edited by hand) of its group
 * (its day or month, as the draft groups); failing that, the group's free
 * pages of photos are laid out again with one more photo a page; failing
 * that, the photos go on empty pages straight after the group's last page,
 * and on new spreads added there. Spreads not changed come back as the same
 * objects; the book given is never changed.
 */
export function updateDraft(book: Book, photos: DraftPhoto[], layouts: LayoutDef[]): { book: Book; summary: UpdateSummary } {
  const options = draftOptionsOf(book);
  const visible = visiblePhotos(book, photos);
  const onPages = photosOn(book.spreads);
  const waiting = visible.filter((p) => !onPages.has(p.id));
  if (waiting.length === 0) return { book, summary: { added: 0, pagesAdded: 0, pagesChanged: [], notPlaced: notPlacedIn(book, visible) } };

  const ordered = orderPhotos(visible);
  const rank = new Map(ordered.map((p, i) => [p.id, i]));
  const byId = new Map(visible.map((p) => [p.id, p]));
  const groups = groupPhotos(ordered, resolveGroupBy(visible, options.groupBy));
  const groupOf = new Map<string, number>();
  groups.forEach((g, i) => g.forEach((p) => groupOf.set(p.id, i)));
  const waitingIds = new Set(waiting.map((p) => p.id));
  const most = maxPages(book.settings.paper) / 2 + 1;
  const u = new Updater(book, layouts, options, byId, rank);
  const ranks = (page: PageRef) => u.photosOn(page).map((p) => rank.get(p.id) ?? 0);

  groups.forEach((group, g) => {
    let rest = group.filter((p) => waitingIds.has(p.id));
    if (rest.length === 0) return;
    const ofGroup = (page: PageRef) => u.photosOn(page).some((p) => groupOf.get(p.id) === g);

    // An empty frame on a free page of the group, the page nearest in date.
    const left: DraftPhoto[] = [];
    for (const p of rest) {
      const r = rank.get(p.id) ?? 0;
      let best: PageRef | null = null;
      let bestDistance = Infinity;
      for (const page of u.pages()) {
        if (!u.isFree(page) || !ofGroup(page) || u.emptyFrames(page).length === 0) continue;
        const rs = ranks(page);
        const distance = Math.max(0, Math.min(...rs) - r, r - Math.max(...rs));
        if (distance < bestDistance) {
          best = page;
          bestDistance = distance;
        }
      }
      if (best === null) left.push(p);
      else u.fill(best, p);
    }
    rest = left;
    if (rest.length === 0) return;

    // The group's free pages of photos, laid out again with more a page.
    // Pages of one photo are feature pages and stay as they are.
    const pages = u
      .pages()
      .filter((page) => u.isFree(page) && !u.crossesFold(page) && u.frames(page).length >= 2)
      .filter((page) => {
        const on = u.photosOn(page);
        return on.length > 0 && on.every((p) => groupOf.get(p.id) === g);
      });
    if (pages.length > 0) {
      const now = pages.map((page) => u.photosOn(page));
      const base = Math.max(u.aim, ...now.map((n) => n.length));
      const cap = u.nextCount(base) ?? base;
      const all = [...now.flat(), ...rest].sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
      if (all.length <= pages.length * cap) {
        let at = 0;
        evenCounts(all.length, pages.length).forEach((n, k) => {
          const page = pages[k] as PageRef;
          u.lay(page.index, page.side, all.slice(at, at + n), waitingIds);
          at += n;
        });
        return;
      }
    }

    // Empty free pages straight after the group's last page, then new spreads there.
    const all = u.pages();
    let anchor = -1;
    all.forEach((page, k) => {
      if (u.photosOn(page).some((p) => (groupOf.get(p.id) ?? -1) <= g)) anchor = k;
    });
    if (anchor < 0) anchor = 0;
    const need = Math.max(1, Math.ceil(rest.length / u.aim));
    const targets: Array<{ index: number; side: Page }> = [];
    for (let k = anchor + 1; k < all.length && targets.length < need; k++) {
      const page = all[k] as PageRef;
      if (!u.isFree(page) || !u.isBlank(page)) break;
      targets.push({ index: page.index, side: page.side });
    }
    const short = need - targets.length;
    if (short > 0) {
      const after = targets.length > 0 ? (targets[targets.length - 1] as { index: number }).index : (all[anchor] as PageRef).index;
      targets.push(...u.grow(after, Math.min(Math.ceil(short / 2), Math.max(0, most - u.list.length))));
    }
    const fits = rest.slice(0, targets.length * u.most);
    const used = Math.min(targets.length, fits.length);
    let at = 0;
    evenCounts(fits.length, Math.max(1, used)).forEach((n, k) => {
      const target = targets[k];
      if (target === undefined || n === 0) return;
      u.lay(target.index, target.side, fits.slice(at, at + n), waitingIds);
      at += n;
    });
  });

  if (!u.changed) return { book, summary: { added: 0, pagesAdded: 0, pagesChanged: [], notPlaced: notPlacedIn(book, visible) } };
  const next: Book = { ...book, spreads: u.list, draft: { ...options } };
  const nowOn = photosOn(next.spreads);
  const pagesChanged = new Set<number>();
  for (const { spread, side } of u.touched) {
    if (u.fresh.has(spread) || u.added.has(`${spread.id}\u0000${side}`)) continue;
    const i = next.spreads.indexOf(spread);
    if (i >= 0) pagesChanged.add(side === 'left' ? 2 * i : 2 * i + 1);
  }
  return {
    book: next,
    summary: {
      added: waiting.filter((p) => nowOn.has(p.id)).length,
      pagesAdded: u.pagesAdded,
      pagesChanged: [...pagesChanged].sort((a, b) => a - b),
      notPlaced: notPlacedIn(next, visible),
    },
  };
}
