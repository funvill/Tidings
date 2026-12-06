// The automatic first draft: deals a library of photos onto pages. A pure
// function of the photos, the settings, the layouts and the options; the same
// seed and the same photos always give the same book. No React, DOM or Tauri
// in here, no clock and no Math.random.
//
// It works in two stages. First a plan, in whole numbers: which photos go on
// which page, and which pages are feature pages. Then the spreads are made
// from the plan with applyLayout, and every id is set from a counter.

import { BLURB_12, maxPages, type Paper } from './blurb';
import { coverCrop } from './edit';
import { applyLayout, inReadingOrder, type LayoutDef } from './layouts';
import type { BookSettings, Rect, Spread, TextBox } from './model';
import { mulberry32 } from './random';

export interface DraftOptions {
  seed: number;
  /** Photos per page aimed for: 2.5 roomy … 6 default … 12 dense. */
  density: number;
  groupBy: 'day' | 'month' | 'none' | 'auto';
  targetPages: number | null;
  titlePage: boolean;
  captionsFromTitles: boolean;
  footerFromPhotos: boolean;
}

export const DEFAULT_DRAFT: DraftOptions = {
  seed: 1,
  density: 6,
  groupBy: 'auto',
  targetPages: null,
  titlePage: true,
  captionsFromTitles: false,
  footerFromPhotos: false,
};

export interface DraftPhoto {
  id: string;
  /** Upright: EXIF orientation already applied. */
  width: number;
  height: number;
  /** Local time with no zone, e.g. "2026-04-14T23:30:00". */
  taken: string | null;
  favourite: boolean;
  title: string;
  place: string;
}

export interface DraftResult {
  spreads: Spread[];
  /** Photos that did not fit, in the order they were given. */
  notPlaced: string[];
  pageCount: number;
}

// ------------------------------------------------------------------ numbers

const MIN_PAGES = BLURB_12.minPages;
/** At least this many times as wide as tall: a page to itself. */
const WIDE = 2;
/** At least this many times as wide as tall: a whole spread when the page allows. */
const PANORAMA = 2.5;
/** Feature pages are at most this share of the book. */
const FEATURE_SHARE = 1 / 4;
/** 'auto' groups by day when the dated photos span this many days or fewer. */
const AUTO_DAY_SPAN = 62;
/** A photo whose shape differs from its frame's by more than this (as |ln ratio|) loses over half of itself to the crop. */
const BAD_FIT = Math.log(2);
/** Layouts that fit within this much per photo of the best are equally good; the seed picks among them. */
const NEAR_TIE = 0.1;
/** A swap that puts photos back in date order may cost this much shape mismatch (as |ln ratio|): about the gap's effect on a frame. */
const SWAP_SLACK = 0.05;
/** A footer names the days when they span at most this many; otherwise the months. */
const RUN_DAYS = 7;
const LINE = 1.3;
const TITLE_LAYOUT = 'title-page';

// -------------------------------------------------------------------- dates

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

interface Day {
  y: number;
  m: number;
  d: number;
  /** Days since 1970-01-01, for spans. */
  n: number;
  /** "2026-04-14". */
  key: string;
}

function daysInMonth(y: number, m: number): number {
  if (m === 2) return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28;
  return [4, 6, 9, 11].includes(m) ? 30 : 31;
}

/** The calendar day a photo was taken, read from the string itself so no time zone can move it; null when there is none. */
function dayOf(taken: string | null): Day | null {
  const match = taken === null ? null : /^(\d{4})-(\d{2})-(\d{2})/.exec(taken);
  if (match === null) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) return null;
  return { y, m, d, n: Date.UTC(y, m - 1, d) / 86_400_000, key: `${match[1]}-${match[2]}-${match[3]}` };
}

function monthName(day: Day): string {
  return MONTHS[day.m - 1] as string;
}

function dateRange(first: Day, last: Day): string {
  const span = last.n - first.n;
  const sameYear = first.y === last.y;
  const sameMonth = sameYear && first.m === last.m;
  if (span === 0) return `${first.d} ${monthName(first)} ${first.y}`;
  if (span <= RUN_DAYS) {
    if (sameMonth) return `${first.d} to ${last.d} ${monthName(first)} ${first.y}`;
    if (sameYear) return `${first.d} ${monthName(first)} to ${last.d} ${monthName(last)} ${first.y}`;
    return `${first.d} ${monthName(first)} ${first.y} to ${last.d} ${monthName(last)} ${last.y}`;
  }
  if (sameMonth) return `${monthName(first)} ${first.y}`;
  if (sameYear) return `${monthName(first)} to ${monthName(last)} ${first.y}`;
  return `${monthName(first)} ${first.y} to ${monthName(last)} ${last.y}`;
}

/**
 * The caption line for a page: its dates, then its place when every photo
 * shares one. "14 April 2026 · Kyoto", "14 to 16 April 2026 · Kyoto", and
 * "April 2026" for days spread over a month. Empty when there is neither.
 */
export function footerFor(photos: DraftPhoto[]): string {
  const days = photos.map((p) => dayOf(p.taken)).filter((d): d is Day => d !== null);
  const places = photos.map((p) => p.place.trim());
  const place = places.length > 0 && places[0] !== '' && places.every((p) => p === places[0]) ? (places[0] as string) : '';
  let date = '';
  if (days.length > 0) {
    const first = days.reduce((a, b) => (b.n < a.n ? b : a));
    const last = days.reduce((a, b) => (b.n > a.n ? b : a));
    date = dateRange(first, last);
  }
  return [date, place].filter((s) => s !== '').join(' · ');
}

// ---------------------------------------------------------- order and groups

/** Dated photos by when they were taken, then undated ones as given. The sort is stable. */
export function orderPhotos(photos: readonly DraftPhoto[]): DraftPhoto[] {
  const dated = photos.filter((p) => dayOf(p.taken) !== null);
  const undated = photos.filter((p) => dayOf(p.taken) === null);
  dated.sort((a, b) => {
    const x = a.taken as string;
    const y = b.taken as string;
    return x < y ? -1 : x > y ? 1 : 0;
  });
  return [...dated, ...undated];
}

/** What 'auto' means for these photos: day when the dated ones span 62 days or fewer, else month. */
export function resolveGroupBy(photos: readonly DraftPhoto[], groupBy: DraftOptions['groupBy']): 'day' | 'month' | 'none' {
  if (groupBy !== 'auto') return groupBy;
  const days = photos.map((p) => dayOf(p.taken)).filter((d): d is Day => d !== null);
  if (days.length === 0) return 'day';
  const ns = days.map((d) => d.n);
  return Math.max(...ns) - Math.min(...ns) <= AUTO_DAY_SPAN ? 'day' : 'month';
}

/** Ordered photos in runs that share a day or a month. Undated photos are one group, at the end. */
export function groupPhotos(ordered: readonly DraftPhoto[], mode: 'day' | 'month' | 'none'): DraftPhoto[][] {
  if (ordered.length === 0) return [];
  if (mode === 'none') return [[...ordered]];
  const keyOf = (p: DraftPhoto): string => {
    const day = dayOf(p.taken);
    if (day === null) return 'undated';
    return mode === 'day' ? day.key : day.key.slice(0, 7);
  };
  const groups: DraftPhoto[][] = [];
  let key: string | null = null;
  for (const p of ordered) {
    const k = keyOf(p);
    if (k !== key || groups.length === 0) {
      groups.push([]);
      key = k;
    }
    (groups[groups.length - 1] as DraftPhoto[]).push(p);
  }
  return groups;
}

// -------------------------------------------------------------- page counts

function cleanDensity(density: number): number {
  return Number.isFinite(density) && density > 0 ? density : DEFAULT_DRAFT.density;
}

/** Even, at least 20 and at most the paper's maximum. */
function clampPages(pages: number, paper: Paper): number {
  if (!Number.isFinite(pages)) return MIN_PAGES;
  const whole = Math.ceil(pages);
  const even = whole + (whole % 2 === 0 ? 0 : 1);
  return Math.min(maxPages(paper), Math.max(MIN_PAGES, even));
}

/** The pages a book of this many photos wants: a title page and the photos at `density` a page; even, 20 … maxPages(paper). */
export function suggestPages(photoCount: number, density: number, paper: Paper): number {
  const count = Number.isFinite(photoCount) && photoCount > 0 ? photoCount : 0;
  return clampPages(Math.ceil(count / cleanDensity(density)) + 1, paper);
}

/**
 * How many photos each of `pages` pages holds, for `count` photos: counts a
 * layout has, as even as they can be. Only the last count may be one no
 * layout has (its page then leaves frames empty). Fewer pages than asked when
 * there are fewer photos than pages.
 */
function dealCounts(count: number, pages: number, available: readonly number[], phase = 0): number[] {
  if (count <= 0 || pages <= 0) return [];
  const p = Math.min(pages, count);
  const avg = count / p;
  const lo = [...available].reverse().find((a) => a <= Math.floor(avg));
  const hi = available.find((a) => a >= Math.ceil(avg));
  const smallest = available[0] as number;
  if (lo === undefined) {
    // Every layout holds more than the average: fewer, fuller pages.
    const fewer = Math.max(1, Math.floor(count / smallest));
    return fewer < p ? dealCounts(count, fewer, available, phase) : [count];
  }
  if (hi === undefined) throw new Error(`${count} photos do not fit on ${p} pages`);
  if (lo === hi) return Array<number>(p).fill(lo);
  const full = Math.ceil((count - p * lo) / (hi - lo));
  const over = full * hi + (p - full) * lo - count;
  // The fuller pages fall evenly through the run; where, the seed's `phase`
  // decides, except that the last page must be a full one when it gives back
  // what is over.
  const shift = over > 0 ? 0 : phase;
  const counts: number[] = [];
  for (let i = 0; i < p; i++) counts.push(Math.floor(((i + 1) * full) / p + shift) > Math.floor((i * full) / p + shift) ? hi : lo);
  counts[p - 1] = (counts[p - 1] as number) - over;
  return counts;
}

// ----------------------------------------------------------------- features

type Feature = 'large' | 'full' | 'spread';

interface Gallery {
  regular: LayoutDef[];
  counts: number[];
  large: LayoutDef | null;
  full: LayoutDef | null;
  spread: LayoutDef | null;
  pad: LayoutDef;
}

function galleryOf(layouts: readonly LayoutDef[]): Gallery {
  const regular = layouts.filter((d) => d.scope === 'page' && !d.bleed && d.frames.length > 0);
  if (regular.length === 0) throw new Error('There are no page layouts with photo frames to draft with');
  const counts = [...new Set(regular.map((d) => d.frames.length))].sort((a, b) => a - b);
  const byId = (id: string) => layouts.find((d) => d.id === id);
  const one = (d: LayoutDef) => d.frames.length === 1;
  const large = byId('large') ?? regular.find(one) ?? null;
  const full = byId('full-page') ?? layouts.find((d) => d.scope === 'page' && d.bleed && one(d)) ?? large;
  const spread = byId('spread-full') ?? layouts.find((d) => d.scope === 'spread' && one(d)) ?? null;
  const pad = large ?? [...regular].sort((a, b) => a.frames.length - b.frames.length)[0]!;
  return { regular, counts, large, full, spread, pad };
}

function aspect(p: DraftPhoto): number {
  return p.width > 0 && p.height > 0 && Number.isFinite(p.width / p.height) ? p.width / p.height : 1;
}

/** What kind of feature page a photo would get, if it were one; null when it is an ordinary photo. */
function featureKind(p: DraftPhoto, g: Gallery): Feature | null {
  const a = aspect(p);
  if (a >= PANORAMA && g.spread !== null) return 'spread';
  if (a >= PANORAMA && g.full !== null) return 'full';
  if ((a >= WIDE || p.favourite) && g.large !== null) return 'large';
  return null;
}

function cost(kind: Feature): number {
  return kind === 'spread' ? 2 : 1;
}

/** `k` of `items`, evenly through them; `offset` (0 to 1) moves the picks along within their stretch. */
function evenly<T>(items: readonly T[], k: number, offset: number): T[] {
  if (k >= items.length) return [...items];
  const out: T[] = [];
  for (let j = 0; j < k; j++) out.push(items[Math.floor(((j + offset) * items.length) / k)] as T);
  return out;
}

/**
 * The photos that get feature pages, within `cap` pages: panoramas first, then
 * other wide photos, then favourites, each kind picked evenly through the
 * book when not all of it fits.
 */
function chooseFeatures(ordered: readonly DraftPhoto[], g: Gallery, cap: number, offset: number): Map<string, Feature> {
  const chosen = new Map<string, Feature>();
  const kinds = ordered.map((p) => ({ p, kind: featureKind(p, g) }));
  const tiers = [
    kinds.filter((x) => aspect(x.p) >= PANORAMA && x.kind !== null),
    kinds.filter((x) => aspect(x.p) >= WIDE && aspect(x.p) < PANORAMA && x.kind !== null),
    kinds.filter((x) => aspect(x.p) < WIDE && x.kind !== null),
  ];
  let budget = Math.max(0, cap);
  for (const tier of tiers) {
    if (tier.length === 0) continue;
    const unit = cost(tier[0]!.kind as Feature);
    const take = evenly(tier, Math.floor(budget / unit), offset);
    for (const x of take) chosen.set(x.p.id, x.kind as Feature);
    budget -= take.length * unit;
  }
  return chosen;
}

function featureCost(features: Map<string, Feature>): number {
  let total = 0;
  for (const kind of features.values()) total += cost(kind);
  return total;
}

// --------------------------------------------------------------------- plan

type PageItem =
  | { kind: 'title' }
  | { kind: 'photos'; photos: DraftPhoto[] }
  | { kind: 'large' | 'full' | 'spread'; photo: DraftPhoto }
  /** The right-hand page of a spread a panorama covers. */
  | { kind: 'covered' }
  | { kind: 'empty' };

/** Can a spread-wide panorama start on page `p` of an `n`-page book? Only on the left page of a spread with both pages. */
function spreadFits(p: number, n: number): boolean {
  return p % 2 === 0 && p >= 2 && p + 1 <= n - 1;
}

/**
 * One group's pages, from page `start`, in at most `budget` pages. Features
 * sit among the ordinary pages where their date puts them. A panorama that
 * cannot start a spread swaps with the ordinary page after it, or else
 * becomes a full page and its other page goes to the ordinary photos.
 */
function layGroup(
  photos: readonly DraftPhoto[],
  features: Map<string, Feature>,
  budget: number,
  start: number,
  bookPages: number,
  counts: readonly number[],
  phase: number,
): { items: PageItem[]; used: number } {
  const fallback = new Set<string>();
  for (;;) {
    const kindOf = (p: DraftPhoto): Feature | undefined => {
      const kind = features.get(p.id);
      return kind === 'spread' && fallback.has(p.id) ? 'full' : kind;
    };
    let featPages = 0;
    for (const p of photos) {
      const kind = kindOf(p);
      if (kind !== undefined) featPages += cost(kind);
    }
    const regular = photos.filter((p) => kindOf(p) === undefined);
    const regularPages = Math.min(regular.length, Math.max(regular.length > 0 ? 1 : 0, budget - featPages));
    const perPage = dealCounts(regular.length, regularPages, counts, phase);
    const pages: Array<{ start: number; photos: DraftPhoto[] }> = [];
    let at = 0;
    for (const n of perPage) {
      pages.push({ start: at, photos: regular.slice(at, at + n) });
      at += n;
    }

    const seq: PageItem[] = [];
    let next = 0;
    let before = 0;
    for (const p of photos) {
      const kind = kindOf(p);
      if (kind === undefined) {
        before++;
        continue;
      }
      while (next < pages.length && (pages[next] as { start: number }).start < before) {
        seq.push({ kind: 'photos', photos: (pages[next] as { photos: DraftPhoto[] }).photos });
        next++;
      }
      seq.push({ kind, photo: p });
    }
    for (; next < pages.length; next++) seq.push({ kind: 'photos', photos: (pages[next] as { photos: DraftPhoto[] }).photos });

    let page = start;
    let again = false;
    for (let i = 0; i < seq.length; i++) {
      const item = seq[i] as PageItem;
      if (item.kind !== 'spread') {
        page += 1;
        continue;
      }
      if (spreadFits(page, bookPages)) {
        page += 2;
        continue;
      }
      const after = seq[i + 1];
      if (after !== undefined && after.kind === 'photos' && spreadFits(page + 1, bookPages)) {
        seq[i] = after;
        seq[i + 1] = item;
        page += 3;
        i++;
        continue;
      }
      fallback.add(item.photo.id);
      again = true;
      break;
    }
    if (again) continue;

    const items: PageItem[] = [];
    for (const item of seq) {
      items.push(item);
      if (item.kind === 'spread') items.push({ kind: 'covered' });
    }
    return { items, used: page - start };
  }
}

interface Plan {
  pages: PageItem[];
  notPlaced: string[];
}

function plan(photos: readonly DraftPhoto[], g: Gallery, options: DraftOptions, paper: Paper): Plan {
  const ordered = orderPhotos(photos);
  const mode = resolveGroupBy(photos, options.groupBy);
  const title = options.titlePage ? 1 : 0;
  const density = cleanDensity(options.density);
  const most = g.counts[g.counts.length - 1] as number;
  // The count a page aims for: the fullest a layout has that is not over the density.
  const aim = [...g.counts].reverse().find((c) => c <= density) ?? (g.counts[0] as number);
  const target = options.targetPages;
  const rng = mulberry32(options.seed);
  const offset = rng();

  // The page count, and the features within a quarter of it.
  let bookPages: number;
  let features: Map<string, Feature>;
  let usable: number;
  if (target !== null && Number.isFinite(target)) {
    bookPages = clampPages(target, paper);
    features = chooseFeatures(ordered, g, Math.floor(bookPages * FEATURE_SHARE), offset);
    usable = bookPages - title;
  } else {
    bookPages = suggestPages(ordered.length, aim, paper);
    features = chooseFeatures(ordered, g, Math.floor(bookPages * FEATURE_SHARE), offset);
    for (let i = 0; i < 8; i++) {
      const wanted = clampPages(title + featureCost(features) + Math.ceil((ordered.length - features.size) / aim), paper);
      if (wanted === bookPages) break;
      bookPages = wanted;
      features = chooseFeatures(ordered, g, Math.floor(bookPages * FEATURE_SHARE), offset);
    }
    const natural = featureCost(features) + Math.ceil((ordered.length - features.size) / aim);
    // A small set is not spread thinner than the density just to fill the 20-page minimum.
    usable = title + natural >= MIN_PAGES - 1 ? bookPages - title : natural;
  }

  let groups = groupPhotos(ordered, mode);
  const regularOf = (group: readonly DraftPhoto[]) => group.filter((p) => !features.has(p.id)).length;
  const needed = () => groups.reduce((sum, group) => sum + Math.ceil(regularOf(group) / most), 0);
  const withPhotos = () => groups.filter((group) => regularOf(group) > 0).length;
  const regularPages = () => usable - featureCost(features);
  /** Joins the two neighbouring groups with the fewest ordinary photos between them. */
  const mergeSmallest = () => {
    let best = 0;
    let bestSize = Infinity;
    for (let i = 0; i + 1 < groups.length; i++) {
      const size = regularOf(groups[i] as DraftPhoto[]) + regularOf(groups[i + 1] as DraftPhoto[]);
      if (size < bestSize) {
        bestSize = size;
        best = i;
      }
    }
    groups = [...groups.slice(0, best), [...(groups[best] as DraftPhoto[]), ...(groups[best + 1] as DraftPhoto[])], ...groups.slice(best + 2)];
  };

  // More groups than pages: neighbouring small groups share pages.
  while (groups.length > 1 && withPhotos() > regularPages()) mergeSmallest();
  // Photos that do not fit even at the densest layouts: the book grows.
  if (needed() > regularPages()) {
    bookPages = clampPages(Math.max(bookPages, title + featureCost(features) + needed()), paper);
    usable = bookPages - title;
  }
  // Still too many: no feature pages, fewer groups, and then the rest is left out.
  const notPlaced: string[] = [];
  if (needed() > regularPages()) {
    features = new Map();
    while (groups.length > 1 && needed() > regularPages()) mergeSmallest();
    if (needed() > regularPages()) {
      const room = regularPages() * most;
      const all = groups.flat();
      groups = room > 0 ? [all.slice(0, room)] : [];
      const left = new Set(all.slice(room).map((p) => p.id));
      for (const p of photos) if (left.has(p.id)) notPlaced.push(p.id);
    }
  }

  // Pages to each group in proportion to its size: each group starts with
  // what it needs, and each further page goes to the group most crowded now.
  const regular = groups.map(regularOf);
  const share = regular.map((r) => Math.ceil(r / most));
  let spare = regularPages() - share.reduce((a, b) => a + b, 0);
  while (spare > 0) {
    let best = -1;
    for (let i = 0; i < groups.length; i++) {
      if ((share[i] as number) >= (regular[i] as number)) continue;
      if (best < 0 || (regular[i] as number) / (share[i] as number) > (regular[best] as number) / (share[best] as number)) best = i;
    }
    if (best < 0) break;
    share[best] = (share[best] as number) + 1;
    spare--;
  }

  const pages: PageItem[] = title ? [{ kind: 'title' }] : [];
  let carry = 0;
  groups.forEach((group, i) => {
    let featPages = 0;
    for (const p of group) {
      const kind = features.get(p.id);
      if (kind !== undefined) featPages += cost(kind);
    }
    const budget = (share[i] as number) + featPages + carry;
    const laid = layGroup(group, features, budget, pages.length + 1, bookPages, g.counts, rng());
    pages.push(...laid.items);
    carry = budget - laid.used;
  });
  while (pages.length < bookPages) pages.push({ kind: 'empty' });
  return { pages, notPlaced };
}

// ------------------------------------------------------------------- layout

type Side = 'left' | 'right' | 'spread';

interface Fit {
  def: LayoutDef;
  /** The photo for each of the layout's frames, in the layout's order; null leaves it empty. */
  photos: Array<DraftPhoto | null>;
  score: number;
  worst: number;
}

function blankSpread(): Spread {
  return { id: '', frames: [], texts: [], layoutId: null, editedByHand: false, locked: false, paper: { left: null, right: null } };
}

/**
 * Puts a page's photos in a layout's frames: favourites first, in the largest
 * frames; the rest matched by shape (the narrowest photo to the narrowest
 * frame), and among frames of one shape in date order, in reading order.
 */
function fit(def: LayoutDef, rects: readonly Rect[], photos: readonly DraftPhoto[]): Fit {
  const reading = inReadingOrder(rects.map((rect, i) => ({ rect, i }))).map((f) => f.i);
  const frames = reading.slice(0, photos.length);
  const shape = (i: number) => Math.log((rects[i] as Rect).w / (rects[i] as Rect).h);
  const area = (i: number) => (rects[i] as Rect).w * (rects[i] as Rect).h;
  const out: Array<DraftPhoto | null> = rects.map(() => null);

  const favourites = photos.filter((p) => p.favourite);
  const others = photos.filter((p) => !p.favourite);
  const bySize = [...frames].sort((a, b) => area(b) - area(a) || frames.indexOf(a) - frames.indexOf(b));
  const favFrames = bySize.slice(0, favourites.length);
  favourites.forEach((p, k) => (out[favFrames[k] as number] = p));

  // Matching the photos and the frames each sorted by shape gives the least
  // total difference of shapes.
  const free = frames.filter((i) => !favFrames.includes(i));
  const order = new Map(photos.map((p, i) => [p, i]));
  const byShape = [...others].sort((a, b) => Math.log(aspect(a)) - Math.log(aspect(b)) || (order.get(a) as number) - (order.get(b) as number));
  const framesByShape = [...free].sort((a, b) => shape(a) - shape(b) || free.indexOf(a) - free.indexOf(b));
  framesByShape.forEach((f, j) => (out[f] = byShape[j] ?? null));
  // Then, where it costs (next to) nothing, the photos go back into date
  // order, read across the page. Each swap undoes an inversion, so it ends.
  const miss = (p: DraftPhoto, f: number) => Math.abs(Math.log(aspect(p)) - shape(f));
  for (let swapped = true; swapped; ) {
    swapped = false;
    for (let a = 0; a < free.length; a++) {
      for (let b = a + 1; b < free.length; b++) {
        const fa = free[a] as number;
        const fb = free[b] as number;
        const pa = out[fa] as DraftPhoto;
        const pb = out[fb] as DraftPhoto;
        if ((order.get(pa) as number) < (order.get(pb) as number)) continue;
        if (miss(pa, fb) + miss(pb, fa) - miss(pa, fa) - miss(pb, fb) > SWAP_SLACK) continue;
        out[fa] = pb;
        out[fb] = pa;
        swapped = true;
      }
    }
  }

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

class Drafter {
  private readonly rng: () => number;
  private readonly rects = new Map<string, Rect[]>();

  constructor(
    private readonly g: Gallery,
    private readonly settings: BookSettings,
    private readonly options: DraftOptions,
  ) {
    // A stream of its own, so the plan's draws do not shift the layouts'.
    this.rng = mulberry32(options.seed ^ 0x5bd1e995);
  }

  /** The frames a layout makes on a side, as applyLayout makes them. */
  private rectsOf(def: LayoutDef, side: Side, only: 'left' | 'right' | null): Rect[] {
    const key = `${def.id}\u0000${side}`;
    let rects = this.rects.get(key);
    if (rects === undefined) {
      const trial = blankSpread();
      applyLayout(trial, side, def, this.settings, def.scope === 'spread' ? null : only);
      rects = trial.frames.map((f) => f.rect);
      this.rects.set(key, rects);
    }
    return rects;
  }

  /**
   * The layout for a page of these photos: one with as many frames (else the
   * next larger), no photo badly cropped when another layout avoids it, not
   * the facing page's when another fits, the best match of shapes, and the
   * seed's pick among layouts about as good.
   */
  choose(photos: DraftPhoto[], side: 'left' | 'right', only: 'left' | 'right' | null, facing: string | null): Fit {
    const n = photos.length;
    let candidates = this.g.regular.filter((d) => d.frames.length === n);
    if (candidates.length === 0) {
      const next = this.g.counts.find((c) => c > n) ?? (this.g.counts[this.g.counts.length - 1] as number);
      candidates = this.g.regular.filter((d) => d.frames.length === next);
    }
    const fits = candidates.map((d) => fit(d, this.rectsOf(d, side, only), photos));
    let pool = fits.filter((f) => f.worst <= BAD_FIT);
    if (pool.length === 0) pool = fits;
    const notFacing = pool.filter((f) => f.def.id !== facing);
    if (notFacing.length > 0) pool = notFacing;
    const best = Math.min(...pool.map((f) => f.score));
    const near = pool.filter((f) => f.score <= best + NEAR_TIE * n + 1e-9);
    return near.length === 1 ? (near[0] as Fit) : (near[Math.floor(this.rng() * near.length)] as Fit);
  }

  /** Lays a layout on a side and fills its frames. */
  place(spread: Spread, side: Side, def: LayoutDef, only: 'left' | 'right' | null, photos: Array<DraftPhoto | null>): void {
    applyLayout(spread, side, def, this.settings, def.scope === 'spread' ? null : only);
    const frames = spread.frames.slice(spread.frames.length - def.frames.length);
    const texts = spread.texts.slice(spread.texts.length - def.texts.length);
    const placed: DraftPhoto[] = [];
    frames.forEach((frame, i) => {
      const p = photos[i] ?? null;
      if (p === null) return;
      placed.push(p);
      frame.photoId = p.id;
      frame.crop = coverCrop(p.width, p.height, frame.rect.w, frame.rect.h);
      frame.caption = this.options.captionsFromTitles ? p.title : '';
    });
    if (this.options.footerFromPhotos && placed.length > 0) {
      for (const t of texts) if (t.role === 'footer') t.text = footerFor(placed);
    }
  }

  titlePage(spread: Spread, title: { title: string; subtitle: string }): void {
    const { margin, textStyle } = this.settings;
    const trim = BLURB_12.trim;
    const x = trim + margin;
    const w = trim - 2 * margin;
    const headingSize = textStyle.size * 2;
    const headingH = headingSize * LINE * 2;
    const heading: TextBox = {
      id: '',
      rect: { x, y: trim * 0.4 - headingH, w, h: headingH },
      text: title.title,
      style: { ...textStyle, bold: true, size: headingSize, align: 'centre' },
      role: 'heading',
    };
    spread.texts.push(heading);
    if (title.subtitle.trim() !== '') {
      spread.texts.push({
        id: '',
        rect: { x, y: heading.rect.y + headingH + textStyle.size, w, h: textStyle.size * LINE * 2 },
        text: title.subtitle,
        style: { ...textStyle, align: 'centre' },
        role: 'free',
      });
    }
    spread.layoutId = TITLE_LAYOUT;
  }
}

/**
 * A first draft of the book: every photo dealt onto pages in date order, in
 * groups by day or month, with favourites and wide photos on pages of their
 * own. Photos that cannot fit even in the paper's maximum at the densest
 * layouts are returned in `notPlaced`.
 */
export function makeDraft(
  photos: DraftPhoto[],
  settings: BookSettings,
  layouts: LayoutDef[],
  options: DraftOptions,
  title: { title: string; subtitle: string },
): DraftResult {
  const g = galleryOf(layouts);
  const { pages, notPlaced } = plan(photos, g, options, settings.paper);
  const pageCount = pages.length;
  const drafter = new Drafter(g, settings, options);
  const last = pageCount / 2;
  const spreads: Spread[] = [];
  for (let s = 0; s <= last; s++) {
    const spread = blankSpread();
    const only = s === 0 ? 'right' : s === last ? 'left' : null;
    let facing: string | null = null;
    for (const side of ['left', 'right'] as const) {
      if ((side === 'left' && s === 0) || (side === 'right' && s === last)) continue;
      const item = pages[2 * s + (side === 'right' ? 1 : 0) - 1] as PageItem;
      switch (item.kind) {
        case 'title':
          drafter.titlePage(spread, title);
          break;
        case 'photos': {
          const chosen = drafter.choose(item.photos, side, only, facing);
          drafter.place(spread, side, chosen.def, only, chosen.photos);
          facing = chosen.def.id;
          break;
        }
        case 'large':
        case 'full': {
          const def = (item.kind === 'large' ? g.large : g.full) as LayoutDef;
          drafter.place(spread, side, def, only, [item.photo]);
          facing = def.id;
          break;
        }
        case 'spread':
          drafter.place(spread, 'spread', g.spread as LayoutDef, null, [item.photo]);
          break;
        case 'covered':
          break;
        case 'empty':
          drafter.place(spread, side, g.pad, only, []);
          facing = g.pad.id;
          break;
      }
    }
    spreads.push(spread);
  }

  // Ids from a counter, so the same seed gives the same book.
  const prefix = `draft-${(options.seed >>> 0).toString(36)}`;
  let next = 0;
  spreads.forEach((spread, i) => {
    spread.id = `${prefix}-s${i}`;
    for (const f of spread.frames) f.id = `${prefix}-f${(next++).toString(36)}`;
    for (const t of spread.texts) t.id = `${prefix}-t${(next++).toString(36)}`;
  });
  return { spreads, notPlaced, pageCount };
}
