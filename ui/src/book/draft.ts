// The automatic first draft: deals a library of photos onto pages. A pure
// function of the photos, the settings, the layouts and the options; the same
// seed and the same photos always give the same book. No React, DOM or Tauri
// in here, no clock and no Math.random.
//
// It works in two stages. First a plan, in whole numbers: which photos go on
// which page, and which pages are feature pages. Then the spreads are made
// from the plan with applyLayout, and every id is set from a counter.

import { BLURB_12, maxPages, type Paper } from './blurb';
import { LOW_DPI_ERROR, LOW_DPI_WARN, printedDpi } from './dpi';
import { coverCrop } from './edit';
import { applyLayout, BLANK_LAYOUT, inReadingOrder, type LayoutDef } from './layouts';
import type { BookSettings, Rect, Spread, TextBox } from './model';
import { mulberry32 } from './random';

// ---------------------------------------------------------------- resolution

/** The DPI a photo prints at, cropped to fill a frame of this size; Infinity when its size is not known. */
export function dpiIn(photo: { width: number; height: number }, rect: Rect): number {
  if (!(photo.width > 0 && photo.height > 0 && rect.w > 0 && rect.h > 0)) return Infinity;
  return printedDpi(photo, coverCrop(photo.width, photo.height, rect.w, rect.h), rect);
}

/**
 * The frame a photo goes in. A photo that would print below the export's
 * blocking DPI there (LOW_DPI_ERROR) gets the frame shrunk about its centre
 * to the size it prints well at (just over LOW_DPI_WARN): the draft never makes a page
 * that stops the export. Any other frame is returned as it is.
 */
export function rectThatPrints(photo: { width: number; height: number }, rect: Rect): Rect {
  const dpi = dpiIn(photo, rect);
  if (dpi >= LOW_DPI_ERROR) return rect;
  // A point over, so the checks' whole-number DPI does not round it under.
  const k = dpi / (LOW_DPI_WARN + 1);
  const w = rect.w * k;
  const h = rect.h * k;
  return { x: rect.x + (rect.w - w) / 2, y: rect.y + (rect.h - h) / 2, w, h };
}

export interface DraftOptions {
  seed: number;
  /** Photos per page aimed for: 2.5 roomy … 6 default … 12 dense. */
  density: number;
  groupBy: 'day' | 'month' | 'none' | 'auto';
  targetPages: number | null;
  titlePage: boolean;
  captionsFromTitles: boolean;
  footerFromPhotos: boolean;
  /** What every id in the draft starts with, so ids stay unique across drafts. Absent: "draft-" and the seed. */
  idPrefix?: string;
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
  /** The photos the draft gave a page or a spread of their own. */
  features?: string[];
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
/** What one photo a page more or fewer than the even deal costs, against the crops it saves (as share of a photo). */
const UNEVEN = 0.08;
/**
 * The most the seed adds to a page's cost (as share of a photo cropped away).
 * Page breaks that crop within about this much of each other count as alike,
 * so the seed chooses among them, and Another variation (the next seed) moves
 * where a group's fuller and emptier pages fall. It is more than two steps
 * from even, so the seed may also choose aim − 1 / aim + 1 splits that crop
 * about as well.
 */
const TIE_BREAK = 0.35;
/** A swap that puts photos back in date order may cost this much shape mismatch (as |ln ratio|): about the gap's effect on a frame. */
const SWAP_SLACK = 0.05;
/** A footer names the days when they span at most this many; otherwise the months. */
const RUN_DAYS = 7;
const LINE = 1.3;
const TITLE_LAYOUT = 'title-page';
export { BLANK_LAYOUT };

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

/** A feature page: one photo on a page of its own, or one across a spread. */
type Feature = 'single' | 'spread';

export interface Gallery {
  regular: LayoutDef[];
  counts: number[];
  /** Page layouts of one frame, bleeding ones too: where a favourite may go. */
  singles: LayoutDef[];
  large: LayoutDef | null;
  spread: LayoutDef | null;
}

/** The layouts the draft deals with: with no caption line from the photos, none with a strip for one. Update draft uses the same. */
export function galleryOf(all: readonly LayoutDef[], footers: boolean): Gallery {
  // With no caption line from the photos, a layout with a strip for one would leave it blank.
  const plain = all.filter((d) => !d.footerLines && !d.texts.some((t) => t.role === 'footer'));
  const usable = (list: readonly LayoutDef[]) => list.some((d) => d.scope === 'page' && !d.bleed && d.frames.length > 0);
  const layouts = footers || !usable(plain) ? all : plain;
  const regular = layouts.filter((d) => d.scope === 'page' && !d.bleed && d.frames.length > 0);
  if (regular.length === 0) throw new Error('There are no page layouts with photo frames to draft with');
  const counts = [...new Set(regular.map((d) => d.frames.length))].sort((a, b) => a - b);
  const byId = (id: string) => layouts.find((d) => d.id === id);
  const one = (d: LayoutDef) => d.frames.length === 1;
  const singles = layouts.filter((d) => d.scope === 'page' && one(d));
  const large = byId('large') ?? regular.find(one) ?? null;
  const spread = byId('spread-full') ?? layouts.find((d) => d.scope === 'spread' && one(d)) ?? null;
  return { regular, counts, singles, large, spread };
}

/** Width over height; a photo with no usable size is square. */
function aspect(p: DraftPhoto): number {
  return p.width > 0 && p.height > 0 && Number.isFinite(p.width / p.height) ? p.width / p.height : 1;
}

/**
 * What kind of feature page a photo would get, if it were one; null when it
 * is an ordinary photo. A photo twice as wide as tall or more takes a spread,
 * whose shape is 2:1; a favourite of any other shape takes a page. A photo
 * too small to print well (LOW_DPI_WARN) that large is no feature.
 */
function featureKind(p: DraftPhoto, g: Gallery, printsWell: (p: DraftPhoto, kind: Feature) => boolean): Feature | null {
  if (aspect(p) >= WIDE) return g.spread !== null && printsWell(p, 'spread') ? 'spread' : null;
  if (p.favourite && g.singles.length > 0 && printsWell(p, 'single')) return 'single';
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
function chooseFeatures(
  ordered: readonly DraftPhoto[],
  g: Gallery,
  cap: number,
  offset: number,
  printsWell: (p: DraftPhoto, kind: Feature) => boolean,
): Map<string, Feature> {
  const chosen = new Map<string, Feature>();
  const kinds = ordered.map((p) => ({ p, kind: featureKind(p, g, printsWell) })).filter((x) => x.kind !== null);
  const tiers = [
    kinds.filter((x) => aspect(x.p) >= PANORAMA),
    kinds.filter((x) => aspect(x.p) >= WIDE && aspect(x.p) < PANORAMA),
    kinds.filter((x) => aspect(x.p) < WIDE),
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

// ------------------------------------------------------------------- frames

type Side = 'left' | 'right' | 'spread';

/** The frames each layout makes, as applyLayout makes them with these settings. */
class FrameCache {
  private readonly cache = new Map<string, Rect[]>();
  constructor(private readonly settings: BookSettings) {}

  of(def: LayoutDef, side: Side, only: 'left' | 'right' | null): Rect[] {
    const key = `${def.id}\u0000${side}`;
    let rects = this.cache.get(key);
    if (rects === undefined) {
      const trial = blankSpread();
      applyLayout(trial, side, def, this.settings, def.scope === 'spread' ? null : only);
      rects = trial.frames.map((f) => f.rect);
      this.cache.set(key, rects);
    }
    return rects;
  }
}

function blankSpread(): Spread {
  return { id: '', frames: [], texts: [], layoutId: null, editedByHand: false, locked: false, paper: { left: null, right: null } };
}

/** A number in [0, 1) from three integers: the seed's tie-break for a page break. */
function hash3(a: number, b: number, c: number): number {
  let h = (a ^ Math.imul(b, 0x9e3779b1) ^ Math.imul(c, 0x85ebca77)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * How many photos each of a group's pages holds. It starts from the even
 * deal; then, keeping the number of pages, a page may hold one photo more or
 * less (never more than the aim allows) when that lets the pages' photos fit
 * their layouts' frames with less cropped away. Each step from even costs a
 * little, so the deal stays even unless the crops gain more; the seed breaks
 * ties.
 */
function dealByFit(photos: readonly DraftPhoto[], pages: number, g: Gallery, frames: FrameCache, aim: number, seed: number, phase: number): number[] {
  const base = dealCounts(photos.length, pages, g.counts, phase);
  if (base.length <= 1) return base;
  // The even deal's counts, as counts a layout has: across a gap in the
  // gallery (12 to 16) its last page may hold a count none has, and the
  // search below then finds pages that each fill a layout.
  const lo = [...g.counts].reverse().find((c) => c <= Math.min(...base)) ?? (g.counts[0] as number);
  const hi = g.counts.find((c) => c >= Math.max(...base)) ?? Math.max(...base);
  const below = [...g.counts].reverse().find((c) => c < lo) ?? lo;
  const upper = Math.max(hi, Math.min(hi + 1, Math.ceil(aim)));
  const near = g.counts.filter((c) => c >= Math.max(1, Math.min(lo - 1, below)) && c <= upper);
  const p = base.length;
  const m = photos.length;
  const avg = m / p;
  const memo = new Map<number, number>();
  const pageCost = (from: number, n: number): number => {
    const key = from * 1024 + n;
    let v = memo.get(key);
    if (v === undefined) {
      const here = photos.slice(from, from + n);
      let best = Infinity;
      for (const def of g.regular) {
        if (def.frames.length === n) best = Math.min(best, fit(def, frames.of(def, 'right', null), here).loss);
      }
      v = best + UNEVEN * Math.abs(n - avg) + TIE_BREAK * hash3(seed, from, n);
      memo.set(key, v);
    }
    return v;
  };
  const width = m + 1;
  const cost = new Float64Array((p + 1) * width);
  const took = new Int32Array((p + 1) * width);
  const search = (allowed: readonly number[]) => {
    cost.fill(Infinity);
    cost[0] = 0;
    for (let j = 1; j <= p; j++) {
      for (let i = 1; i <= m; i++) {
        let best = Infinity;
        let pick = 0;
        for (const c of allowed) {
          if (c > i) break;
          const before = cost[(j - 1) * width + i - c] as number;
          if (before === Infinity) continue;
          const v = before + pageCost(i - c, c);
          if (v < best) {
            best = v;
            pick = c;
          }
        }
        cost[j * width + i] = best;
        took[j * width + i] = pick;
      }
    }
  };
  // Counts near the even deal first; when no split into them fills every
  // page's layout, any count a layout has up to the fullest page, so no page
  // is left in a layout with more frames than photos.
  search(near);
  if (cost[p * width + m] === Infinity) search(g.counts.filter((c) => c <= upper));
  if (cost[p * width + m] === Infinity) return base;
  const counts: number[] = [];
  for (let j = p, i = m; j > 0; j--) {
    const c = took[j * width + i] as number;
    counts.push(c);
    i -= c;
  }
  return counts.reverse();
}

// --------------------------------------------------------------------- plan

type PageItem =
  | { kind: 'title' }
  | { kind: 'photos'; photos: DraftPhoto[] }
  | { kind: 'single' | 'spread'; photo: DraftPhoto }
  /** The right-hand page of a spread a panorama covers. */
  | { kind: 'covered' }
  | { kind: 'empty' };

/** Can a spread-wide panorama start on page `p` of an `n`-page book? Only on the left page of a spread with both pages. */
function spreadFits(p: number, n: number): boolean {
  return p % 2 === 0 && p >= 2 && p + 1 <= n - 1;
}

/**
 * One group's pages, from page `start`, in at most `budget` pages, of which
 * `wanted` are for its ordinary photos. Features sit among the ordinary pages
 * where their date puts them. A wide photo that cannot start a spread swaps
 * with the ordinary page after it, or else joins the ordinary photos, where
 * it takes the widest frame of its page.
 */
function layGroup(
  photos: readonly DraftPhoto[],
  features: Map<string, Feature>,
  budget: number,
  wanted: number,
  start: number,
  bookPages: number,
  aim: number,
  deal: (regular: DraftPhoto[], pages: number) => number[],
): { items: PageItem[]; used: number; fallback: Set<string> } {
  const fallback = new Set<string>();
  for (;;) {
    const kindOf = (p: DraftPhoto): Feature | undefined => (fallback.has(p.id) ? undefined : features.get(p.id));
    let featPages = 0;
    for (const p of photos) {
      const kind = kindOf(p);
      if (kind !== undefined) featPages += cost(kind);
    }
    const regular = photos.filter((p) => kindOf(p) === undefined);
    const regularPages = Math.min(
      regular.length,
      Math.max(regular.length > 0 ? 1 : 0, Math.min(budget - featPages, Math.max(wanted, Math.ceil(regular.length / aim)))),
    );
    const perPage = deal(regular, regularPages);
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

    // A page swapped past a panorama is out of date order by one; it is never moved twice.
    let page = start;
    let again = false;
    const moved = new Set<PageItem>();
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
        moved.add(after);
        page += 3;
        i++;
        continue;
      }
      const prior = seq[i - 1];
      if (prior !== undefined && prior.kind === 'photos' && !moved.has(prior) && spreadFits(page - 1, bookPages)) {
        seq[i - 1] = item;
        seq[i] = prior;
        moved.add(prior);
        page += 2;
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
    return { items, used: page - start, fallback };
  }
}

interface Plan {
  pages: PageItem[];
  notPlaced: string[];
  /** The photos on feature pages. */
  features: string[];
}

function plan(photos: readonly DraftPhoto[], g: Gallery, options: DraftOptions, paper: Paper, frames: FrameCache): Plan {
  // Pages a panorama gave back while groups were sharing pages: plan again
  // without those panoramas as features, so the pages go to the groups.
  const exclude = new Set<string>();
  let planned = planOnce(photos, g, options, paper, frames, exclude);
  for (let i = 0; i < 8 && planned.merged && planned.fallback.size > 0; i++) {
    for (const id of planned.fallback) exclude.add(id);
    planned = planOnce(photos, g, options, paper, frames, exclude);
  }
  return planned;
}

function planOnce(
  photos: readonly DraftPhoto[],
  g: Gallery,
  options: DraftOptions,
  paper: Paper,
  frames: FrameCache,
  exclude: ReadonlySet<string>,
): Plan & { merged: boolean; fallback: Set<string> } {
  const ordered = orderPhotos(photos);
  const mode = resolveGroupBy(photos, options.groupBy);
  const title = options.titlePage ? 1 : 0;
  const most = g.counts[g.counts.length - 1] as number;
  // Photos a page aims for: the density, when layouts hold the counts either
  // side of it; otherwise the fullest count a layout has that is not over it.
  const density = cleanDensity(options.density);
  const aim =
    g.counts.includes(Math.floor(density)) && g.counts.includes(Math.ceil(density))
      ? density
      : ([...g.counts].reverse().find((c) => c <= density) ?? (g.counts[0] as number));
  const target = options.targetPages;
  const rng = mulberry32(options.seed);
  const offset = rng();
  const largeRect = g.large === null ? undefined : frames.of(g.large, 'right', null)[0];
  const spreadRect = g.spread === null ? undefined : frames.of(g.spread, 'spread', null)[0];
  const printsWell = (p: DraftPhoto, kind: Feature) => {
    const rect = kind === 'spread' ? spreadRect : largeRect;
    return rect === undefined || dpiIn(p, rect) >= LOW_DPI_WARN;
  };
  const pick = (cap: number) => {
    const chosen = chooseFeatures(ordered, g, cap, offset, printsWell);
    for (const id of exclude) chosen.delete(id);
    return chosen;
  };

  let groups = groupPhotos(ordered, mode);
  let features = new Map<string, Feature>();
  const regularOf = (group: readonly DraftPhoto[]) => group.filter((p) => !features.has(p.id)).length;
  const byAim = () => groups.reduce((sum, group) => sum + Math.ceil(regularOf(group) / aim), 0);

  // The page count, and the features within a quarter of it.
  let bookPages: number;
  let usable: number;
  if (target !== null && Number.isFinite(target)) {
    bookPages = clampPages(target, paper);
    features = pick(Math.floor(bookPages * FEATURE_SHARE));
    usable = bookPages - title;
  } else {
    // Each group is sized on its own, so a busy day is not pushed over the aim.
    bookPages = suggestPages(ordered.length, aim, paper);
    features = pick(Math.floor(bookPages * FEATURE_SHARE));
    for (let i = 0; i < 8; i++) {
      const wanted = clampPages(title + featureCost(features) + byAim(), paper);
      if (wanted === bookPages) break;
      bookPages = wanted;
      features = pick(Math.floor(bookPages * FEATURE_SHARE));
    }
    // Just the pages the groups need at the aim; the rest of an even book of
    // at least 20 is padding at the end, so no photos are spread thinner.
    usable = Math.min(bookPages - title, featureCost(features) + byAim());
  }

  const needed = () => groups.reduce((sum, group) => sum + Math.ceil(regularOf(group) / most), 0);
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

  // Each group needs a page of its own, and every photo a frame even at the
  // densest layouts: when they do not have them, the book grows.
  if (needed() > regularPages()) {
    const wanted = title + featureCost(features) + needed();
    bookPages = clampPages(Math.max(bookPages, wanted), paper);
    usable = Math.min(bookPages - title, wanted >= MIN_PAGES - 1 ? bookPages - title : wanted - title);
  }
  // At the paper's maximum: neighbouring small groups share pages, then there
  // are no feature pages, and then the rest is left out.
  const groupCount = groups.length;
  while (groups.length > 1 && needed() > regularPages()) mergeSmallest();
  const merged = groups.length < groupCount;
  const notPlaced: string[] = [];
  if (needed() > regularPages()) {
    features = new Map();
    if (needed() > regularPages()) {
      const room = regularPages() * most;
      const all = groups.flat();
      groups = room > 0 ? [all.slice(0, room)] : [];
      const left = new Set(all.slice(room).map((p) => p.id));
      for (const p of photos) if (left.has(p.id)) notPlaced.push(p.id);
    }
  }

  // Pages to each group in proportion to its size: each group starts with
  // the pages its photos need at the aim (or, when the book is too small for
  // that, at the densest layouts), and each further page goes to the group
  // most crowded now.
  const regular = groups.map(regularOf);
  const atAim = regular.map((r) => Math.ceil(r / aim));
  const share = atAim.reduce((a, b) => a + b, 0) <= regularPages() ? atAim : regular.map((r) => Math.ceil(r / most));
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

  // Pages a group does not use (a panorama that could not take its spread)
  // go to the padding at the end, never to the next group.
  const phases = groups.map(() => rng());
  const featPagesOf = (group: readonly DraftPhoto[]) => {
    let n = 0;
    for (const p of group) {
      const kind = features.get(p.id);
      if (kind !== undefined) n += cost(kind);
    }
    return n;
  };
  const layAll = (pagesFor: readonly number[], bookSize: number) => {
    const laidPages: PageItem[] = title ? [{ kind: 'title' }] : [];
    const fallback = new Set<string>();
    groups.forEach((group, i) => {
      const n = pagesFor[i] as number;
      const deal = (list: DraftPhoto[], k: number) => dealByFit(list, k, g, frames, aim, options.seed, phases[i] as number);
      const laid = layGroup(group, features, n + featPagesOf(group), n, laidPages.length + 1, bookSize, aim, deal);
      laidPages.push(...laid.items);
      for (const id of laid.fallback) fallback.add(id);
    });
    return { laidPages, fallback };
  };
  /** An even book of at least 20 pages, with no spread on its last page. */
  const fewestFor = (laidPages: readonly PageItem[]) => {
    let fewest = clampPages(laidPages.length, paper);
    const lastSpread = laidPages.reduce((at, item, k) => (item.kind === 'spread' ? k + 1 : at), 0);
    while (lastSpread > 0 && lastSpread + 1 > fewest - 1) fewest += 2;
    return fewest;
  };

  let { laidPages: pages, fallback } = layAll(share, bookPages);
  if (target === null || !Number.isFinite(target)) {
    // Without a target, no more padding than an even book of at least 20
    // needs. Past 20 pages the page or two that round the book up go to the
    // photos, the last group first, so the book does not end on a blank page.
    let fewest = Math.min(bookPages, fewestFor(pages));
    const extra = [...share];
    let from = groups.length - 1;
    for (let tries = 0; tries < 2 * groups.length + 4 && pages.length < fewest && fewest > MIN_PAGES && from >= 0; tries++) {
      while (from >= 0 && (extra[from] as number) >= (regular[from] as number)) from--;
      if (from < 0) break;
      extra[from] = (extra[from] as number) + 1;
      const again = layAll(extra, fewest);
      if (again.laidPages.length > fewest) {
        // That page pushed a spread too far; give it to an earlier group instead.
        extra[from] = (extra[from] as number) - 1;
        from--;
        continue;
      }
      pages = again.laidPages;
      fallback = again.fallback;
      fewest = Math.min(bookPages, fewestFor(pages));
    }
    bookPages = fewest;
  }
  while (pages.length < bookPages) pages.push({ kind: 'empty' });
  const featureIds: string[] = [];
  for (const item of pages) if (item.kind === 'single' || item.kind === 'spread') featureIds.push(item.photo.id);
  return { pages, notPlaced, features: featureIds, merged, fallback };
}

// ------------------------------------------------------------------- layout

interface Fit {
  def: LayoutDef;
  /** The photo for each of the layout's frames, in the layout's order; null leaves it empty. */
  photos: Array<DraftPhoto | null>;
  /** The sum of the photos' shape differences from their frames (|ln ratio|). */
  score: number;
  worst: number;
  /** The share of each photo cut away, summed, with a photo cut by over half counted as one more. */
  loss: number;
  /** Photos that would print below the export's blocking DPI in their frame. */
  low: number;
}

/** The share of a photo a crop cuts away, for a shape difference of `miss` (|ln ratio|), plus one when it is over half. */
function cropLoss(miss: number): number {
  return 1 - Math.exp(-miss) + (miss > BAD_FIT ? 1 : 0);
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

  // A wide favourite is better served by the widest frame, which the matching by shape gives it.
  // A favourite takes the largest free frame unless it would lose over half
  // there; then it is matched by shape with the rest.
  const missIn = (p: DraftPhoto, f: number) => Math.abs(Math.log(aspect(p)) - shape(f));
  const bySize = [...frames].sort((a, b) => area(b) - area(a) || frames.indexOf(a) - frames.indexOf(b));
  const favFrames: number[] = [];
  const favourites: DraftPhoto[] = [];
  for (const p of photos) {
    if (!p.favourite || aspect(p) >= WIDE) continue;
    const f = bySize.find((i) => !favFrames.includes(i));
    // Nor when it is too small to print well there.
    if (f === undefined || missIn(p, f) > BAD_FIT || dpiIn(p, rects[f] as Rect) < LOW_DPI_WARN) continue;
    favFrames.push(f);
    favourites.push(p);
    out[f] = p;
  }
  const others = photos.filter((p) => !favourites.includes(p));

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
        if (aspect(pa) >= WIDE || aspect(pb) >= WIDE) continue;
        if (miss(pa, fb) + miss(pb, fa) - miss(pa, fa) - miss(pb, fb) > SWAP_SLACK) continue;
        out[fa] = pb;
        out[fb] = pa;
        swapped = true;
      }
    }
  }

  let score = 0;
  let worst = 0;
  let loss = 0;
  let low = 0;
  out.forEach((p, i) => {
    if (p === null) return;
    const miss = Math.abs(Math.log(aspect(p)) - shape(i));
    score += miss;
    worst = Math.max(worst, miss);
    loss += cropLoss(miss);
    if (dpiIn(p, rects[i] as Rect) < LOW_DPI_ERROR) low++;
  });
  return { def, photos: out, score, worst, loss, low };
}

class Drafter {
  private readonly rng: () => number;

  constructor(
    private readonly g: Gallery,
    private readonly settings: BookSettings,
    private readonly options: DraftOptions,
    private readonly frames: FrameCache,
  ) {
    // A stream of its own, so the plan's draws do not shift the layouts'.
    this.rng = mulberry32(options.seed ^ 0x5bd1e995);
  }

  private rectsOf(def: LayoutDef, side: Side, only: 'left' | 'right' | null): Rect[] {
    return this.frames.of(def, side, only);
  }

  /**
   * The page for a favourite on its own: the large frame when it loses less
   * than half there, otherwise the one-photo layout its shape fits best;
   * only layouts it prints at the blocking DPI or more in. Null when there
   * is none.
   */
  single(photo: DraftPhoto, side: 'left' | 'right', only: 'left' | 'right' | null): LayoutDef | null {
    const rect = (def: LayoutDef) => this.rectsOf(def, side, only)[0] as Rect;
    const miss = (def: LayoutDef) => Math.abs(Math.log(aspect(photo)) - Math.log(rect(def).w / rect(def).h));
    const prints = (def: LayoutDef) => dpiIn(photo, rect(def)) >= LOW_DPI_ERROR;
    if (this.g.large !== null && miss(this.g.large) <= BAD_FIT && prints(this.g.large)) return this.g.large;
    const ok = this.g.singles.filter(prints);
    if (ok.length === 0) return null;
    let best = ok[0] as LayoutDef;
    for (const def of ok) if (miss(def) < miss(best) - 1e-9) best = def;
    return best;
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
    let fits = candidates.map((d) => fit(d, this.rectsOf(d, side, only), photos));
    // No photo below the blocking DPI when a layout avoids it.
    const sharp = fits.filter((f) => f.low === 0);
    if (sharp.length > 0) fits = sharp;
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
      frame.rect = rectThatPrints(p, frame.rect);
      // A photo with no usable size is cropped as a square, never stretched.
      const sized = p.width > 0 && p.height > 0 && Number.isFinite(p.width / p.height);
      frame.crop = coverCrop(sized ? p.width : 1, sized ? p.height : 1, frame.rect.w, frame.rect.h);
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
    const top = trim * 0.4 - headingH;
    // An empty title makes no heading box.
    if (title.title.trim() !== '') {
      const heading: TextBox = {
        id: '',
        rect: { x, y: top, w, h: headingH },
        text: title.title,
        style: { ...textStyle, bold: true, size: headingSize, align: 'centre' },
        role: 'heading',
        // It follows a rename (setBookTitle).
        binds: 'title',
      };
      spread.texts.push(heading);
    }
    if (title.subtitle.trim() !== '') {
      spread.texts.push({
        id: '',
        rect: { x, y: top + headingH + textStyle.size, w, h: textStyle.size * LINE * 2 },
        text: title.subtitle,
        style: { ...textStyle, align: 'centre' },
        role: 'free',
        binds: 'subtitle',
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
  const g = galleryOf(layouts, options.footerFromPhotos);
  const frames = new FrameCache(settings);
  const { pages, notPlaced, features } = plan(photos, g, options, settings.paper, frames);
  const pageCount = pages.length;
  const drafter = new Drafter(g, settings, options, frames);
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
          // A photo alone on its page: the large frame unless it loses over half there.
          const alone = item.photos.length === 1 ? drafter.single(item.photos[0] as DraftPhoto, side, only) : null;
          if (alone !== null) {
            drafter.place(spread, side, alone, only, item.photos);
            facing = alone.id;
            break;
          }
          const chosen = drafter.choose(item.photos, side, only, facing);
          drafter.place(spread, side, chosen.def, only, chosen.photos);
          facing = chosen.def.id;
          break;
        }
        case 'single': {
          // A favourite is a feature only when the gallery has a one-photo layout.
          const def = drafter.single(item.photo, side, only) ?? (g.large ?? g.singles[0]) as LayoutDef;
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
          // Padding is a blank page with no frames, like the title page.
          facing = null;
          break;
      }
    }
    if (spread.layoutId === null) spread.layoutId = BLANK_LAYOUT;
    spreads.push(spread);
  }

  // Ids from a counter, so the same seed gives the same book.
  const prefix = options.idPrefix ?? `draft-${(options.seed >>> 0).toString(36)}`;
  let next = 0;
  spreads.forEach((spread, i) => {
    spread.id = `${prefix}-s${i}`;
    for (const f of spread.frames) f.id = `${prefix}-f${(next++).toString(36)}`;
    for (const t of spread.texts) t.id = `${prefix}-t${(next++).toString(36)}`;
  });
  return { spreads, notPlaced, pageCount, features };
}
