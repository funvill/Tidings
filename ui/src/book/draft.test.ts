import { describe, expect, it } from 'vitest';
import { maxPages, type Paper } from './blurb';
import { DEFAULT_DRAFT, footerFor, makeDraft, resolveGroupBy, suggestPages, type DraftOptions, type DraftPhoto, type DraftResult } from './draft';
import { layoutOn, setSpacing, spacingPlan } from './edit';
import { BUILT_IN_LAYOUTS, inReadingOrder, onSide, type LayoutDef } from './layouts';
import { newBook, type BookSettings, type Frame, type Spread } from './model';
import { mulberry32 } from './random';

const settingsFor = (paper: Paper): BookSettings => newBook('t', paper).settings;
const SETTINGS = settingsFor('premium-matte');
const TITLE = { title: 'Kyoto in spring', subtitle: 'April 2026' };
const FOLD = 846;

function opts(patch: Partial<DraftOptions> = {}): DraftOptions {
  return { ...DEFAULT_DRAFT, ...patch };
}

function photo(id: string, patch: Partial<DraftPhoto> = {}): DraftPhoto {
  return { id, width: 3000, height: 2000, taken: null, favourite: false, title: '', place: '', ...patch };
}

/** "2026-01-01" plus `day` days, at `hour`. */
function dayStamp(day: number, hour = 12): string {
  const ms = Date.UTC(2026, 0, 1 + day, hour, 0, 0);
  return new Date(ms).toISOString().slice(0, 19);
}

/** Photos of mixed shapes over `days` days, seeded. */
function library(count: number, seed: number, days = 365, extra: { favourites?: number; panoramas?: number } = {}): DraftPhoto[] {
  const rnd = mulberry32(seed);
  const shapes: Array<[number, number]> = [
    [3000, 2000],
    [2000, 3000],
    [4000, 3000],
    [3000, 4000],
    [3000, 3000],
    [1920, 1080],
  ];
  const out: DraftPhoto[] = [];
  for (let i = 0; i < count; i++) {
    const [w, h] = shapes[Math.floor(rnd() * shapes.length)]!;
    const day = Math.floor(rnd() * days);
    out.push(photo(`p${i}`, { width: w, height: h, taken: dayStamp(day, Math.floor(rnd() * 24)), title: `Photo ${i}` }));
  }
  const favs = extra.favourites ?? 0;
  for (let i = 0; i < favs && out.length > 0; i++) out[Math.floor(rnd() * out.length)]!.favourite = true;
  const panos = extra.panoramas ?? 0;
  for (let i = 0; i < panos && out.length > 0; i++) {
    const p = out[Math.floor(rnd() * out.length)]!;
    p.width = 6000 + Math.floor(rnd() * 3000);
    p.height = 2000;
  }
  return out;
}

interface Page {
  number: number;
  spread: Spread;
  spreadIndex: number;
  side: 'left' | 'right';
  frames: Frame[];
  only: 'left' | 'right' | null;
}

function pagesOf(result: DraftResult): Page[] {
  const last = result.spreads.length - 1;
  const out: Page[] = [];
  for (let p = 1; p <= result.pageCount; p++) {
    const spreadIndex = Math.floor(p / 2);
    const spread = result.spreads[spreadIndex]!;
    const side = p % 2 === 1 ? 'right' : 'left';
    const only = spreadIndex === 0 ? 'right' : spreadIndex === last ? 'left' : null;
    out.push({ number: p, spread, spreadIndex, side, frames: inReadingOrder(spread.frames.filter((f) => onSide(f.rect, side))), only });
  }
  return out;
}

function photosOn(page: Page): string[] {
  return page.frames.map((f) => f.photoId).filter((id): id is string => id !== null);
}

function layoutOf(page: Page, settings = SETTINGS, all: LayoutDef[] = BUILT_IN_LAYOUTS): string | null {
  return layoutOn(page.spread, page.side, settings, all, page.only)?.id ?? null;
}

function placedIds(result: DraftResult): string[] {
  return result.spreads.flatMap((s) => s.frames.map((f) => f.photoId).filter((id): id is string => id !== null));
}

const LOG2 = Math.log(2);

/** The share of each placed photo its crop cuts away, summed. */
function lossOf(photos: DraftPhoto[], r: DraftResult): number {
  const byId = new Map(photos.map((p) => [p.id, p]));
  let total = 0;
  for (const s of r.spreads) {
    for (const f of s.frames) {
      if (f.photoId === null) continue;
      const p = byId.get(f.photoId)!;
      total += 1 - Math.exp(-Math.abs(Math.log(p.width / p.height) - Math.log(f.rect.w / f.rect.h)));
    }
  }
  return total;
}

/** Every invariant a draft must hold, whatever the input. */
function checkInvariants(photos: DraftPhoto[], result: DraftResult, paper: Paper, label: string): void {
  const { pageCount, spreads } = result;
  expect(pageCount % 2, `${label}: even`).toBe(0);
  expect(pageCount, `${label}: at least 20`).toBeGreaterThanOrEqual(20);
  expect(pageCount, `${label}: within the paper`).toBeLessThanOrEqual(maxPages(paper));
  expect(spreads.length, `${label}: spreads`).toBe(pageCount / 2 + 1);

  // Each photo exactly once, and nothing that is not a photo.
  const placed = placedIds(result);
  const all = [...placed, ...result.notPlaced].sort();
  expect(all, `${label}: each photo once`).toEqual(photos.map((p) => p.id).sort());
  const order = new Map(photos.map((p, i) => [p.id, i]));
  const np = result.notPlaced.map((id) => order.get(id)!);
  expect(np, `${label}: notPlaced in input order`).toEqual([...np].sort((a, b) => a - b));

  // No spread layout on the first or last spread.
  for (const s of [spreads[0]!, spreads[spreads.length - 1]!]) {
    expect(['spread-full', 'spread-4x4', 'spread-full-with-four']).not.toContain(s.layoutId);
    for (const f of s.frames) expect(f.rect.x < FOLD - 1 && f.rect.x + f.rect.w > FOLD + 1, `${label}: crosses the fold on an end spread`).toBe(false);
  }

  const ids = new Set<string>();
  for (const s of spreads) {
    expect(s.layoutId, `${label}: layoutId`).not.toBeNull();
    expect(s.editedByHand).toBe(false);
    expect(s.locked).toBe(false);
    for (const id of [s.id, ...s.frames.map((f) => f.id), ...s.texts.map((t) => t.id)]) {
      expect(ids.has(id), `${label}: id ${id} unique`).toBe(false);
      ids.add(id);
    }
    for (const f of s.frames) {
      if (f.photoId !== null) expect(f.crop, `${label}: crop set`).not.toBeNull();
    }
  }

  // Pages with photos come first; after the first empty page (title aside) every page is empty.
  const pages = pagesOf(result);
  let emptySeen = false;
  for (const page of pages) {
    // A title page (with or without its heading) holds no frames.
    const isTitle = page.number === 1 && page.frames.length === 0;
    if (isTitle) continue;
    const has = photosOn(page).length > 0;
    if (!has) emptySeen = true;
    else expect(emptySeen, `${label}: page ${page.number} has photos after an empty page`).toBe(false);
  }
}

/** The plain layouts' photo counts: what the draft deals with the caption line off. */
const PLAIN_COUNTS = [...new Set(BUILT_IN_LAYOUTS.filter((d) => d.scope === 'page' && !d.bleed && d.frames.length > 0 && !d.footerLines).map((d) => d.frames.length))].sort((a, b) => a - b);

/** The photos a page aims for: the density when layouts hold the counts either side of it, else the fullest count not over it. */
const aimFor = (density: number) =>
  PLAIN_COUNTS.includes(Math.floor(density)) && PLAIN_COUNTS.includes(Math.ceil(density)) ? density : ([...PLAIN_COUNTS].reverse().find((c) => c <= density) ?? 1);

/** The aim a page holds, at most: the aim, rounded up. */
const aimOf = (density: number) => Math.ceil(aimFor(density));

/**
 * With no target and room on the paper: no ordinary page holds more than the
 * aim, and no page with photos leaves a frame empty.
 */
function checkUntargeted(
  r: DraftResult,
  density: number,
  paper: Paper,
  label: string,
  group?: { photos: DraftPhoto[]; groupBy: DraftOptions['groupBy'] },
): void {
  if (r.pageCount >= maxPages(paper)) return;
  const pages = pagesOf(r);
  for (const page of pages) {
    const here = photosOn(page);
    if (here.length === 0) continue;
    expect(here.length, `${label}: page ${page.number} over the aim`).toBeLessThanOrEqual(aimOf(density));
    expect(page.frames.length, `${label}: page ${page.number} leaves frames empty`).toBe(here.length);
  }
  // A book past the 20-page minimum ends on photos: its rounding page goes to them.
  if (r.pageCount > 20) expect(photosOn(pages[pages.length - 1]!).length, `${label}: the last page is blank`).toBeGreaterThan(0);
  // Padding up to the minimum is blank, with no frames.
  for (const page of pages) if (photosOn(page).length === 0) expect(page.frames, `${label}: page ${page.number} has empty frames`).toEqual([]);
  if (group === undefined) return;
  // Each group's ordinary pages are just what its ordinary photos need at the aim.
  const byId = new Map(group.photos.map((p) => [p.id, p]));
  const mode = resolveGroupBy(group.photos, group.groupBy);
  const keyOf = (p: DraftPhoto) => (mode === 'none' ? 'all' : p.taken === null ? 'undated' : p.taken.slice(0, mode === 'day' ? 10 : 7));
  const aim = aimFor(density);
  const photosIn = new Map<string, number>();
  const pagesIn = new Map<string, number>();
  const features = new Set(r.features ?? []);
  for (const page of pages) {
    const here = photosOn(page).map((id) => byId.get(id)!);
    if (here.length === 0) continue;
    if (here.length === 1 && features.has(here[0]!.id)) continue;
    const key = keyOf(here[0]!);
    pagesIn.set(key, (pagesIn.get(key) ?? 0) + 1);
    photosIn.set(key, (photosIn.get(key) ?? 0) + here.length);
  }
  // One group may take the book's rounding page or two (so the last page is not blank).
  let extra = 0;
  for (const [key, n] of photosIn) {
    const over = pagesIn.get(key)! - Math.ceil(n / aim);
    expect(over, `${label}: group ${key} of ${n} photos`).toBeGreaterThanOrEqual(0);
    extra += over;
  }
  expect(extra, `${label}: pages over the aim's need`).toBeLessThanOrEqual(2);
}

describe('suggestPages', () => {
  it('stays within 20 and the paper maximum, and is even', () => {
    expect(suggestPages(3, 6, 'standard')).toBe(20);
    expect(suggestPages(5000, 6, 'premium-matte')).toBe(240);
    expect(suggestPages(120, 6, 'premium-matte')).toBe(22);
    expect(suggestPages(0, 6, 'standard')).toBe(20);
    for (let n = 0; n < 2000; n += 37) expect(suggestPages(n, 5, 'standard') % 2).toBe(0);
  });
});

describe('mulberry32', () => {
  it('repeats for a seed and differs between seeds', () => {
    const a = mulberry32(7);
    const b = mulberry32(7);
    const c = mulberry32(8);
    const xs = [a(), a(), a()];
    expect([b(), b(), b()]).toEqual(xs);
    expect(c()).not.toBe(xs[0]);
    for (const x of xs) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });
});

describe('makeDraft: small books', () => {
  it('0 photos gives 20 pages, a title page and empty pages', () => {
    const r = makeDraft([], SETTINGS, BUILT_IN_LAYOUTS, opts(), TITLE);
    expect(r.pageCount).toBe(20);
    expect(r.spreads).toHaveLength(11);
    expect(r.notPlaced).toEqual([]);
    const first = r.spreads[0]!;
    const heading = first.texts.find((t) => t.role === 'heading');
    expect(heading?.text).toBe('Kyoto in spring');
    const sub = first.texts.find((t) => t.text === 'April 2026');
    expect(sub).toBeDefined();
    expect(sub!.rect.y).toBeGreaterThan(heading!.rect.y);
    expect(first.frames).toEqual([]);
    // Padding that must stay blank has no frames at all, like the title page.
    for (const page of pagesOf(r).slice(1)) expect(page.frames).toEqual([]);
    checkInvariants([], r, 'premium-matte', '0 photos');
  });

  it('1 photo gives 20 pages with the photo on page 2', () => {
    const r = makeDraft([photo('a', { taken: '2026-04-14T10:00:00' })], SETTINGS, BUILT_IN_LAYOUTS, opts(), TITLE);
    expect(r.pageCount).toBe(20);
    const pages = pagesOf(r);
    expect(photosOn(pages[1]!)).toEqual(['a']);
    expect(layoutOf(pages[1]!)).toBe('large');
  });

  it('without a title page, photos start on page 1', () => {
    const r = makeDraft([photo('a')], SETTINGS, BUILT_IN_LAYOUTS, opts({ titlePage: false }), TITLE);
    expect(photosOn(pagesOf(r)[0]!)).toEqual(['a']);
    expect(r.spreads[0]!.texts.some((t) => t.role === 'heading')).toBe(false);
  });

  it('5 photos at the defaults share one page and the rest is padding', () => {
    const photos = Array.from({ length: 5 }, (_, i) => photo(`p${i}`, { taken: dayStamp(0, i) }));
    const r = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts(), TITLE);
    const pages = pagesOf(r);
    expect(photosOn(pages[1]!)).toEqual(['p0', 'p1', 'p2', 'p3', 'p4']);
    expect(pages.slice(2).every((p) => photosOn(p).length === 0)).toBe(true);
  });

  it('rounds an odd target up and clamps one over the maximum', () => {
    const photos = library(30, 3);
    expect(makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts({ targetPages: 31 }), TITLE).pageCount).toBe(32);
    expect(makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts({ targetPages: 900 }), TITLE).pageCount).toBe(240);
    expect(makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts({ targetPages: 4 }), TITLE).pageCount).toBe(20);
  });

  it('deals a roomy density as pages of 2 and 3', () => {
    const photos = Array.from({ length: 25 }, (_, i) => photo(`p${i}`, { taken: dayStamp(0, i % 24) }));
    const r = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts({ density: 2.5, groupBy: 'none' }), TITLE);
    const counts = pagesOf(r).map((p) => photosOn(p).length).filter((n) => n > 0);
    expect(counts).toHaveLength(10);
    for (const n of counts) expect([2, 3]).toContain(n);
  });

  it('an empty title makes no heading box', () => {
    const r = makeDraft([photo('a')], SETTINGS, BUILT_IN_LAYOUTS, opts(), { title: ' ', subtitle: '' });
    expect(r.spreads[0]!.texts).toEqual([]);
    expect(photosOn(pagesOf(r)[1]!)).toEqual(['a']);
  });

  it('treats a photo with no size as square, never stretching it', () => {
    const r = makeDraft([photo('a', { width: 0, height: 0 }), photo('b', { width: 3000, height: 0 })], SETTINGS, BUILT_IN_LAYOUTS, opts(), TITLE);
    for (const f of r.spreads.flatMap((s) => s.frames)) {
      if (f.photoId === null) continue;
      expect((f.crop!.w / f.crop!.h)).toBeCloseTo(f.rect.w / f.rect.h, 6);
    }
  });

  it('takes an id prefix', () => {
    const r = makeDraft(library(20, 5), SETTINGS, BUILT_IN_LAYOUTS, { ...opts(), idPrefix: 'v2' }, TITLE);
    for (const s of r.spreads) for (const id of [s.id, ...s.frames.map((f) => f.id), ...s.texts.map((t) => t.id)]) expect(id.startsWith('v2-')).toBe(true);
  });

  it('spreads the photos over every page of a larger target', () => {
    const photos = library(60, 4);
    const r = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts({ targetPages: 40, groupBy: 'none' }), TITLE);
    expect(r.pageCount).toBe(40);
    const pages = pagesOf(r).slice(1);
    expect(pages.every((p) => photosOn(p).length > 0)).toBe(true);
  });
});

describe('makeDraft: larger books', () => {
  it('120 photos at density 6 give about 22 pages and place each photo once', () => {
    const photos = library(120, 11);
    const r = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts({ groupBy: 'none' }), TITLE);
    expect(r.pageCount).toBe(22);
    expect(r.notPlaced).toEqual([]);
    expect(placedIds(r).sort()).toEqual(photos.map((p) => p.id).sort());
    checkInvariants(photos, r, 'premium-matte', '120');
  });

  it('1,000 photos on premium matte fit in 240 pages, quickly', () => {
    const photos = library(1000, 12, 365, { favourites: 40, panoramas: 10 });
    const t0 = performance.now();
    const r = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts(), TITLE);
    const ms = performance.now() - t0;
    expect(ms).toBeLessThan(2000);
    expect(r.pageCount).toBeLessThanOrEqual(240);
    expect(placedIds(r).length + r.notPlaced.length).toBe(1000);
    checkInvariants(photos, r, 'premium-matte', '1000');
  });

  it('same seed, same book; another seed, another arrangement', () => {
    const photos = library(120, 21, 365, { favourites: 6, panoramas: 2 });
    const a = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts({ seed: 5 }), TITLE);
    const b = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts({ seed: 5 }), TITLE);
    expect(b).toEqual(a);
    const c = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts({ seed: 6 }), TITLE);
    const shape = (r: DraftResult) => pagesOf(r).map((p) => `${layoutOf(p)}:${photosOn(p).join(',')}`);
    expect(shape(c)).not.toEqual(shape(a));
  });

  it('does not change the photos it is given', () => {
    const photos = library(50, 22, 365, { favourites: 3, panoramas: 1 });
    const copy = structuredClone(photos);
    makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts(), TITLE);
    expect(photos).toEqual(copy);
  });
});

describe('makeDraft: order and groups', () => {
  it('undated photos keep their given order, after the dated ones', () => {
    const photos = [
      photo('u1'),
      photo('d2', { taken: '2026-04-15T09:00:00' }),
      photo('u2'),
      photo('d1', { taken: '2026-04-14T09:00:00' }),
      photo('u3'),
    ];
    const r = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts({ groupBy: 'none' }), TITLE);
    expect(placedIds(r).length).toBe(5);
    const flat = pagesOf(r).flatMap(photosOn);
    expect(flat).toEqual(['d1', 'd2', 'u1', 'u2', 'u3']);
  });

  it('a set of identical dates, or of no dates, keeps input order', () => {
    const same = Array.from({ length: 40 }, (_, i) => photo(`s${i}`, { taken: '2026-04-14T12:00:00' }));
    const r1 = makeDraft(same, SETTINGS, BUILT_IN_LAYOUTS, opts(), TITLE);
    expect(pagesOf(r1).flatMap(photosOn)).toEqual(same.map((p) => p.id));
    const none = Array.from({ length: 40 }, (_, i) => photo(`n${i}`));
    const r2 = makeDraft(none, SETTINGS, BUILT_IN_LAYOUTS, opts(), TITLE);
    expect(pagesOf(r2).flatMap(photosOn)).toEqual(none.map((p) => p.id));
  });

  it('pages follow the date order even when shapes mix within a page', () => {
    const photos = library(200, 31);
    const r = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts(), TITLE);
    const byId = new Map(photos.map((p) => [p.id, p]));
    let latest = '';
    for (const page of pagesOf(r)) {
      const ts = photosOn(page).map((id) => byId.get(id)!.taken!).sort();
      if (ts.length === 0) continue;
      expect(ts[0]! >= latest, `page ${page.number}`).toBe(true);
      latest = ts[ts.length - 1]!;
    }
  });

  it("with groupBy 'day' no page holds photos of two days", () => {
    const photos = library(150, 41, 20);
    const r = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts({ groupBy: 'day' }), TITLE);
    const byId = new Map(photos.map((p) => [p.id, p]));
    for (const page of pagesOf(r)) {
      const days = new Set(photosOn(page).map((id) => byId.get(id)!.taken!.slice(0, 10)));
      expect(days.size, `page ${page.number}`).toBeLessThanOrEqual(1);
    }
    checkInvariants(photos, r, 'premium-matte', 'day');
  });

  it("'auto' picks month for a year of photos, day for a short trip", () => {
    const year = library(150, 42, 365);
    expect(resolveGroupBy(year, 'auto')).toBe('month');
    expect(resolveGroupBy(library(50, 43, 30), 'auto')).toBe('day');
    expect(resolveGroupBy(year, 'none')).toBe('none');
    const r = makeDraft(year, SETTINGS, BUILT_IN_LAYOUTS, opts(), TITLE);
    const byId = new Map(year.map((p) => [p.id, p]));
    let multiDay = false;
    for (const page of pagesOf(r)) {
      const taken = photosOn(page).map((id) => byId.get(id)!.taken!);
      expect(new Set(taken.map((t) => t.slice(0, 7))).size, `page ${page.number}`).toBeLessThanOrEqual(1);
      if (new Set(taken.map((t) => t.slice(0, 10))).size > 1) multiDay = true;
    }
    expect(multiDay).toBe(true);
  });

  it('gives each day a page of its own, growing the book for it', () => {
    const photos = Array.from({ length: 40 }, (_, i) => photo(`p${i}`, { taken: dayStamp(i) }));
    for (const targetPages of [null, 20]) {
      const r = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts({ groupBy: 'day', targetPages }), TITLE);
      expect(r.pageCount).toBe(42);
      const pages = pagesOf(r);
      for (let i = 0; i < 40; i++) expect(photosOn(pages[i + 1]!)).toEqual([`p${i}`]);
      checkInvariants(photos, r, 'premium-matte', 'a day a page');
    }
  });

  it('more day groups than the paper has pages: days share pages and every photo is placed', () => {
    const photos = Array.from({ length: 300 }, (_, i) => photo(`p${i}`, { taken: dayStamp(i) }));
    const r = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts({ groupBy: 'day' }), TITLE);
    expect(r.pageCount).toBe(240);
    expect(r.notPlaced).toEqual([]);
    checkInvariants(photos, r, 'premium-matte', 'many days');
  });
});

describe('makeDraft: features', () => {
  it('a favourite gets a large page to itself', () => {
    const photos = library(40, 51, 1);
    // Big enough to print well that large (a small favourite gets no page of its own).
    photos[17] = { ...photos[17]!, favourite: true, width: 3000, height: 2000 };
    const r = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts(), TITLE);
    const page = pagesOf(r).find((p) => photosOn(p).includes('p17'))!;
    expect(photosOn(page)).toEqual(['p17']);
    expect(layoutOf(page)).toBe('large');
  });

  it('a 3:1 panorama gets a whole spread', () => {
    const photos = library(40, 52, 1);
    photos[10] = photo('pano', { width: 6000, height: 2000, taken: photos[10]!.taken });
    const r = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts(), TITLE);
    const index = r.spreads.findIndex((s) => s.frames.some((f) => f.photoId === 'pano'));
    expect(index).toBeGreaterThan(0);
    expect(index).toBeLessThan(r.spreads.length - 1);
    const spread = r.spreads[index]!;
    expect(spread.layoutId).toBe('spread-full');
    expect(spread.frames).toHaveLength(1);
    checkInvariants(photos, r, 'premium-matte', 'pano');
  });

  it('a panorama that cannot start a spread goes in the widest frame of an ordinary page', () => {
    // Day 1 opens on page 3 with the panorama; a favourite's page follows it, so it has no page to swap with.
    const photos = [
      photo('a0', { taken: '2026-04-14T09:00:00' }),
      photo('pano', { width: 6000, height: 2000, taken: '2026-04-15T09:00:00' }),
      photo('fav', { favourite: true, taken: '2026-04-15T09:30:00' }),
      photo('b1', { taken: '2026-04-15T10:00:00' }),
      photo('b2', { width: 2000, height: 3000, taken: '2026-04-15T11:00:00' }),
      photo('b3', { taken: '2026-04-15T12:00:00' }),
    ];
    const r = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts({ groupBy: 'day' }), TITLE);
    expect(r.spreads.some((s) => s.layoutId === 'spread-full')).toBe(false);
    const page = pagesOf(r).find((p) => photosOn(p).includes('pano'))!;
    expect(photosOn(page).sort()).toEqual(['b1', 'b2', 'b3', 'pano']);
    const aspectOf = (f: Frame) => f.rect.w / f.rect.h;
    expect(aspectOf(page.frames.find((f) => f.photoId === 'pano')!)).toBeCloseTo(Math.max(...page.frames.map(aspectOf)), 6);
    checkInvariants(photos, r, 'premium-matte', 'pano joins');
  });

  it('pages a spread could not use go to the end of the book, not to the next group', () => {
    // Day 1 is a panorama alone that cannot start a spread: it has page 3.
    const photos = [
      photo('a0', { taken: '2026-04-14T09:00:00' }),
      photo('pano', { width: 6000, height: 2000, taken: '2026-04-15T09:00:00' }),
      ...Array.from({ length: 6 }, (_, i) => photo(`c${i}`, { taken: `2026-04-16T0${i}:00:00` })),
    ];
    const r = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts({ groupBy: 'day' }), TITLE);
    const pages = pagesOf(r);
    expect(photosOn(pages[1]!)).toEqual(['a0']);
    expect(photosOn(pages[2]!)).toEqual(['pano']);
    expect(photosOn(pages[3]!)).toEqual(['c0', 'c1', 'c2', 'c3', 'c4', 'c5']);
    // Alone and unable to take a spread, it gets the one-photo layout it fits best: of the
    // gallery's, the square large frame is a little nearer 3:1 than the full page (855 × 864).
    expect(layoutOf(pages[2]!)).toBe('large');
    checkInvariants(photos, r, 'premium-matte', 'pano alone');
  });

  it("the reviewer's case: six photos and a panorama, then six photos", () => {
    const photos = [
      ...Array.from({ length: 6 }, (_, i) => photo(`b${i}`, { taken: `2026-04-14T0${i}:00:00` })),
      photo('pano', { width: 6000, height: 2000, taken: '2026-04-14T09:00:00' }),
      ...Array.from({ length: 6 }, (_, i) => photo(`c${i}`, { taken: `2026-04-15T0${i}:00:00` })),
    ];
    const r = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts({ groupBy: 'day' }), TITLE);
    const pages = pagesOf(r).map(photosOn).filter((p) => p.length > 0);
    // The panorama gains a spread by swapping with the page before it, one page out of date order at most.
    const spread = r.spreads.find((s) => s.frames.some((f) => f.photoId === 'pano'))!;
    expect(spread.layoutId).toBe('spread-full');
    expect(pages.filter((p) => p.some((id) => id.startsWith('c')))).toEqual([['c0', 'c1', 'c2', 'c3', 'c4', 'c5']]);
    expect(pages.filter((p) => p.some((id) => id.startsWith('b')))).toEqual([['b0', 'b1', 'b2', 'b3', 'b4', 'b5']]);
    checkUntargeted(r, 6, 'premium-matte', 'repro', { photos, groupBy: 'day' });
  });

  it('a photo alone on its page that loses over half in the large frame gets the best one-photo layout', () => {
    // Six tall favourites on six days: five can be features, the sixth is an ordinary photo alone on its page.
    const photos = Array.from({ length: 6 }, (_, i) => photo(`t${i}`, { width: 2000, height: 6000, favourite: true, taken: `2026-04-1${i}T09:00:00` }));
    const r = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts({ groupBy: 'day' }), TITLE);
    for (const page of pagesOf(r)) if (photosOn(page).length === 1) expect(layoutOf(page)).toBe('full-page');
  });

  it('a 2:1 photo gets a whole spread', () => {
    const photos = library(30, 54, 1);
    photos[5] = photo('wide', { width: 4400, height: 2000, taken: photos[5]!.taken });
    const r = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts(), TITLE);
    const spread = r.spreads.find((s) => s.frames.some((f) => f.photoId === 'wide'))!;
    expect(spread.layoutId).toBe('spread-full');
    expect(spread.frames).toHaveLength(1);
  });

  it('a favourite too tall for the large frame gets the best single-photo page', () => {
    const photos = library(30, 56, 1);
    photos[8] = photo('tall', { width: 2000, height: 6000, taken: photos[8]!.taken, favourite: true });
    const r = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts(), TITLE);
    const page = pagesOf(r).find((p) => photosOn(p).includes('tall'))!;
    expect(photosOn(page)).toEqual(['tall']);
    expect(layoutOf(page)).toBe('full-page');
  });

  it('caps feature pages at a quarter of the book; the rest take the largest frame on their page', () => {
    const photos = library(60, 55, 1);
    for (const p of photos) p.favourite = true;
    photos[0]!.favourite = true;
    const r = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts({ targetPages: 20 }), TITLE);
    const pages = pagesOf(r);
    const single = pages.filter((p) => photosOn(p).length === 1);
    expect(single.length).toBeLessThanOrEqual(5);
    checkInvariants(photos, r, 'premium-matte', 'all favourites');
  });

  it('a favourite beyond the cap goes in its page’s largest frame', () => {
    // Twelve favourites among 60 photos three to a page: only five can have pages.
    const photos = Array.from({ length: 60 }, (_, i) =>
      photo(`p${i}`, { taken: `2026-01-01T10:${String(i).padStart(2, '0')}:00`, width: 3000, height: 3000, favourite: i % 5 === 2 }),
    );
    const r = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts({ density: 3, groupBy: 'none' }), TITLE);
    const favs = new Set(photos.filter((p) => p.favourite).map((p) => p.id));
    let checked = 0;
    for (const page of pagesOf(r)) {
      const here = page.frames.filter((f) => f.photoId !== null);
      if (here.length < 2) continue;
      const fav = here.filter((f) => favs.has(f.photoId!));
      if (fav.length === 0) continue;
      const areas = here.map((f) => f.rect.w * f.rect.h);
      // The largest frame a square favourite loses at most half in.
      const fits = here.filter((f) => Math.abs(Math.log(f.rect.w / f.rect.h)) <= LOG2);
      const largest = Math.max(...fits.map((f) => f.rect.w * f.rect.h));
      const favLargest = Math.max(...fav.map((f) => f.rect.w * f.rect.h));
      expect(favLargest).toBeCloseTo(largest, 6);
      // Only a page whose frames differ in size proves anything.
      if (Math.min(...areas) < Math.max(...areas) * 0.9) checked++;
    }
    expect(checked).toBeGreaterThan(0);
  });
});

describe('makeDraft: layout choice', () => {
  it('a favourite does not take the largest frame when it would lose over half there', () => {
    const three = BUILT_IN_LAYOUTS.filter((d) => d.id === 'large' || d.id === 'three');
    const photos = [
      photo('fav', { width: 2000, height: 3000, favourite: true, taken: '2026-04-14T09:00:00' }),
      photo('l1', { width: 3000, height: 2000, taken: '2026-04-14T10:00:00' }),
      photo('l2', { width: 3000, height: 2000, taken: '2026-04-14T11:00:00' }),
    ];
    // Thirty more favourites, so the cap leaves 'fav' an ordinary photo on its page.
    const many = [...photos, ...Array.from({ length: 30 }, (_, i) => photo(`x${i}`, { favourite: true, width: 3000, height: 3000, taken: `2026-04-13T09:${String(i).padStart(2, '0')}:00` }))];
    const r = makeDraft(many, SETTINGS, three, opts({ density: 3, groupBy: 'day' }), TITLE);
    const page = pagesOf(r).find((p) => photosOn(p).includes('fav'))!;
    expect(photosOn(page)).toHaveLength(3);
    // The top frame of 'three' is the largest and wide: a landscape takes it.
    expect(page.frames[0]!.photoId).not.toBe('fav');
  });

  it('fits page breaks to the layouts, a photo either side of even, when that crops less', () => {
    // Ten photos on two pages: an even deal is 5 + 5; 4 + 6 fits these shapes better.
    const S: Record<string, [number, number]> = { L: [3000, 2000], P: [2000, 3000], S: [3000, 3000] };
    const photos = [...'SSLPPLPLPL'].map((c, i) => photo(`p${i}`, { width: S[c]![0], height: S[c]![1], taken: `2026-04-14T10:${String(i).padStart(2, '0')}:00` }));
    const r = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts({ groupBy: 'none' }), TITLE);
    const pages = pagesOf(r).map(photosOn).filter((p) => p.length > 0);
    expect(pages.map((p) => p.length)).toEqual([4, 6]);
    // And it does crop less than the even deal: the same photos split 5 + 5 by day.
    const even = photos.map((p, i) => ({ ...p, taken: `2026-04-${i < 5 ? 14 : 15}T10:${String(i).padStart(2, '0')}:00` }));
    const r2 = makeDraft(even, SETTINGS, BUILT_IN_LAYOUTS, opts({ groupBy: 'day' }), TITLE);
    expect(pagesOf(r2).map(photosOn).filter((p) => p.length > 0).map((p) => p.length)).toEqual([5, 5]);
    expect(lossOf(photos, r)).toBeLessThan(lossOf(even, r2));
  });

  it('six landscapes use the 2 × 3 grid and six portraits the 3 × 2', () => {
    const land = Array.from({ length: 6 }, (_, i) => photo(`l${i}`, { width: 3000, height: 2000 }));
    const r1 = makeDraft(land, SETTINGS, BUILT_IN_LAYOUTS, opts(), TITLE);
    expect(layoutOf(pagesOf(r1)[1]!)).toBe('grid-2x3');
    const port = Array.from({ length: 6 }, (_, i) => photo(`q${i}`, { width: 2000, height: 3000 }));
    const r2 = makeDraft(port, SETTINGS, BUILT_IN_LAYOUTS, opts({ footerFromPhotos: true }), TITLE);
    expect(layoutOf(pagesOf(r2)[1]!)).toBe('grid-3x2-text');
  });

  it('with the caption line off, uses no layout that has one, and photos reach the margin', () => {
    const footerIds = new Set(BUILT_IN_LAYOUTS.filter((d) => d.footerLines).map((d) => d.id));
    for (const seed of [1, 2, 3]) {
      const photos = library(240, 300 + seed, 365, { favourites: 8, panoramas: 2 });
      const r = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts({ seed }), TITLE);
      for (const s of r.spreads) expect(s.texts.filter((t) => t.role === 'footer'), s.id).toEqual([]);
      for (const page of pagesOf(r)) {
        if (photosOn(page).length < 2) continue;
        const id = layoutOf(page)!;
        expect(footerIds.has(id), `page ${page.number}`).toBe(false);
        const def = BUILT_IN_LAYOUTS.find((d) => d.id === id)!;
        // A layout whose frames reach the foot of its box.
        if (Math.max(...def.frames.map((f) => f.y + f.h)) < 1 - 1e-9) continue;
        const bottom = Math.max(...page.frames.map((f) => f.rect.y + f.rect.h));
        expect(bottom, `page ${page.number} (${id})`).toBeCloseTo(FOLD - SETTINGS.margin, 6);
      }
    }
  });

  it('the dense setting puts 9 or more photos a page, with the caption line off and no strip left blank (I7)', () => {
    const photos = library(160, 41, 1);
    for (const density of [9, 12]) {
      const r = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts({ density, groupBy: 'none' }), TITLE);
      const counts = pagesOf(r).map((p) => photosOn(p).length);
      expect(Math.max(...counts), `density ${density}`).toBeGreaterThanOrEqual(9);
      for (const s of r.spreads) expect(s.texts.filter((t) => t.role === 'footer'), `density ${density}`).toEqual([]);
      for (const page of pagesOf(r)) {
        if (photosOn(page).length === 0) continue;
        expect(page.frames.length, `density ${density} page ${page.number}`).toBe(photosOn(page).length);
      }
    }
  });

  it('a page target that packs past 12 a page leaves no frame empty', () => {
    for (const n of [230, 250, 270, 290]) {
      const photos = Array.from({ length: n }, (_, i) => photo(`u${i}`));
      const r = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts({ groupBy: 'none', targetPages: 20 }), TITLE);
      for (const page of pagesOf(r)) {
        if (photosOn(page).length === 0) continue;
        expect(page.frames.length, `${n} photos, page ${page.number}`).toBe(photosOn(page).length);
      }
    }
  });

  it('a page target that packs a dense book leaves no frame empty, grouped by day or not (fix-wave Important 1)', () => {
    let checked = 0;
    for (const groupBy of ['auto', 'day', 'month', 'none'] as const) {
      for (const [n, days] of [[500, 12], [700, 30], [900, 60]] as const) {
        const photos = library(n, n + days, days, { favourites: 6, panoramas: 2 });
        for (const targetPages of [20, 30, 40, 50, 60]) {
          for (const seed of [1, 2]) {
            const r = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts({ seed, groupBy, targetPages }), TITLE);
            checkInvariants(photos, r, 'premium-matte', `${groupBy} ${n} photos, ${targetPages} pages, seed ${seed}`);
            for (const page of pagesOf(r)) {
              if (photosOn(page).length === 0) continue;
              checked++;
              expect(page.frames.length, `${groupBy} ${n} photos, ${targetPages} pages, seed ${seed}, page ${page.number}`).toBe(photosOn(page).length);
            }
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(1000);
  }, 60_000);

  it('facing pages do not share a layout when another fits', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const squares = Array.from({ length: 12 }, (_, i) => photo(`s${i}`, { width: 3000, height: 3000 }));
      const r = makeDraft(squares, SETTINGS, BUILT_IN_LAYOUTS, opts({ seed, groupBy: 'none' }), TITLE);
      const pages = pagesOf(r);
      expect(photosOn(pages[1]!)).toHaveLength(6);
      expect(photosOn(pages[2]!)).toHaveLength(6);
      expect(layoutOf(pages[1]!)).not.toBe(layoutOf(pages[2]!));
    }
  });

  it('three photos put the landscape in the wide frame', () => {
    const photos = [
      photo('a', { width: 2000, height: 3000, taken: '2026-04-14T09:00:00' }),
      photo('b', { width: 3000, height: 2000, taken: '2026-04-14T10:00:00' }),
      photo('c', { width: 2000, height: 3000, taken: '2026-04-14T11:00:00' }),
    ];
    const r = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts(), TITLE);
    const page = pagesOf(r)[1]!;
    expect(layoutOf(page)).toBe('three');
    expect(page.frames[0]!.photoId).toBe('b');
    expect(page.frames.slice(1).map((f) => f.photoId)).toEqual(['a', 'c']);
  });

  it('never squeezes a photo into a badly shaped frame when a better layout with the count exists', () => {
    for (const seed of [1, 2, 3]) {
      const photos = library(240, 60 + seed, 365);
      const r = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts({ seed }), TITLE);
      const byId = new Map(photos.map((p) => [p.id, p]));
      for (const page of pagesOf(r)) {
        const framed = page.frames.filter((f) => f.photoId !== null);
        if (framed.length < 2) continue;
        const worst = Math.max(...framed.map((f) => {
          const p = byId.get(f.photoId!)!;
          return Math.abs(Math.log(p.width / p.height) - Math.log(f.rect.w / f.rect.h));
        }));
        if (worst <= LOG2) continue;
        // A bad fit is allowed only when every other layout with this count is as bad.
        const id = layoutOf(page);
        const others = BUILT_IN_LAYOUTS.filter((d) => d.scope === 'page' && !d.bleed && d.frames.length === framed.length && d.id !== id && !d.footerLines);
        for (const other of others) {
          const trial = makeDraft(
            framed.map((f) => byId.get(f.photoId!)!),
            SETTINGS,
            [BUILT_IN_LAYOUTS.find((d) => d.id === 'large')!, other],
            opts({ groupBy: 'none' }),
            TITLE,
          );
          const tp = pagesOf(trial)[1]!;
          const tWorst = Math.max(...tp.frames.filter((f) => f.photoId !== null).map((f) => {
            const p = byId.get(f.photoId!)!;
            return Math.abs(Math.log(p.width / p.height) - Math.log(f.rect.w / f.rect.h));
          }));
          expect(tWorst, `page ${page.number} (${id}) could use ${other.id}`).toBeGreaterThan(LOG2);
        }
      }
    }
  });

  it('never uses the full-page bleed layout for an ordinary page', () => {
    const photos = library(80, 71, 365);
    const r = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts({ density: 2.5 }), TITLE);
    for (const page of pagesOf(r)) {
      if (layoutOf(page) === 'full-page') {
        const id = photosOn(page)[0]!;
        const p = photos.find((x) => x.id === id)!;
        expect(p.width / p.height).toBeGreaterThanOrEqual(2.5);
      }
    }
  });
});

describe('makeDraft: text', () => {
  it('captionsFromTitles fills captions from the titles; off leaves them empty', () => {
    const photos = library(20, 81);
    const on = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts({ captionsFromTitles: true }), TITLE);
    const titles = new Map(photos.map((p) => [p.id, p.title]));
    for (const s of on.spreads) for (const f of s.frames) if (f.photoId) expect(f.caption).toBe(titles.get(f.photoId));
    const off = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts(), TITLE);
    for (const s of off.spreads) for (const f of s.frames) expect(f.caption).toBe('');
  });

  it('footerFromPhotos fills a layout’s caption line with the page’s dates and place', () => {
    const photos = Array.from({ length: 6 }, (_, i) =>
      photo(`q${i}`, { width: 2000, height: 3000, taken: `2026-04-14T1${i}:00:00`, place: 'Kyoto' }),
    );
    const r = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts({ footerFromPhotos: true }), TITLE);
    const page = pagesOf(r)[1]!;
    expect(layoutOf(page)).toBe('grid-3x2-text');
    const footer = page.spread.texts.find((t) => t.role === 'footer');
    expect(footer?.text).toBe('14 April 2026 · Kyoto');
    // Off, no layout with a caption line is used, so none is left blank.
    const off = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts(), TITLE);
    expect(off.spreads[1]!.texts.find((t) => t.role === 'footer')).toBeUndefined();
  });
});

describe('footerFor', () => {
  const at = (taken: string | null, place = 'Kyoto') => photo('x', { taken, place });
  it('one day, a run of days, and a month', () => {
    expect(footerFor([at('2026-04-14T09:00:00'), at('2026-04-14T23:30:00')])).toBe('14 April 2026 · Kyoto');
    expect(footerFor([at('2026-04-14T09:00:00'), at('2026-04-16T09:00:00')])).toBe('14 to 16 April 2026 · Kyoto');
    expect(footerFor([at('2026-04-02T09:00:00', 'Kyoto'), at('2026-04-28T09:00:00', 'Osaka')])).toBe('April 2026');
  });
  it('the place only when every photo shares it', () => {
    expect(footerFor([at('2026-04-14T09:00:00', 'Kyoto'), at('2026-04-14T10:00:00', '')])).toBe('14 April 2026');
  });
  it('never shifts the day through a time zone', () => {
    expect(footerFor([at('2026-04-14T23:59:59', '')])).toBe('14 April 2026');
    expect(footerFor([at('2026-04-14T00:00:00', '')])).toBe('14 April 2026');
  });
  it('across months and years', () => {
    expect(footerFor([at('2026-04-29T09:00:00', ''), at('2026-05-02T09:00:00', '')])).toBe('29 April to 2 May 2026');
    expect(footerFor([at('2026-04-02T09:00:00', ''), at('2026-06-20T09:00:00', '')])).toBe('April to June 2026');
    expect(footerFor([at('2025-12-30T09:00:00', ''), at('2026-01-02T09:00:00', '')])).toBe('30 December 2025 to 2 January 2026');
    expect(footerFor([at('2025-11-30T09:00:00', ''), at('2026-02-02T09:00:00', '')])).toBe('November 2025 to February 2026');
  });
  it('no dates: the shared place or nothing', () => {
    expect(footerFor([])).toBe('');
    expect(footerFor([at(null, 'Kyoto'), at(null, 'Kyoto')])).toBe('Kyoto');
    expect(footerFor([at(null, 'Kyoto'), at('2026-04-14T09:00:00', 'Kyoto')])).toBe('14 April 2026 · Kyoto');
    expect(footerFor([at('not a date', '')])).toBe('');
  });
});

describe('makeDraft: the last page', () => {
  it('an untargeted book past 20 pages ends on photos; padding to 20 has no frames', () => {
    for (let n = 21; n <= 200; n += 3) {
      for (const groupBy of ['auto', 'none', 'day'] as const) {
        const photos = library(n, n * 3 + 1, groupBy === 'day' ? 20 : 365, { favourites: n % 4, panoramas: n % 3 });
        const r = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts({ groupBy, seed: n }), TITLE);
        checkInvariants(photos, r, 'premium-matte', `n=${n} ${groupBy}`);
        checkUntargeted(r, 6, 'premium-matte', `n=${n} ${groupBy}`, { photos, groupBy });
      }
    }
  });

  it("a 5-photo book's padding pages have no frames", () => {
    const photos = Array.from({ length: 5 }, (_, i) => photo(`p${i}`, { taken: dayStamp(0, i) }));
    const r = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts(), TITLE);
    const pages = pagesOf(r);
    expect(photosOn(pages[1]!)).toHaveLength(5);
    for (const page of pages.slice(2)) expect(page.frames).toEqual([]);
  });

  it("near the paper's maximum, pages a panorama gives back relieve the days sharing pages", () => {
    // Days of one photo, with panoramas on two days running: the second cannot
    // start a spread, so it gives its pages back.
    for (const [days, every] of [[236, 10], [230, 10], [238, 12]] as const) {
      const photos = Array.from({ length: days }, (_, i) =>
        photo(`d${i}`, { taken: dayStamp(i), ...(i % every === 1 || i % every === 2 ? { width: 6000, height: 2000 } : {}) }),
      );
      const r = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts({ groupBy: 'day' }), TITLE);
      const label = `${days} days, panoramas every ${every}`;
      checkInvariants(photos, r, 'premium-matte', label);
      expect(r.notPlaced).toEqual([]);
      const dayOf = new Map(photos.map((p) => [p.id, p.taken!.slice(0, 10)]));
      const sharing = pagesOf(r).filter((p) => new Set(photosOn(p).map((id) => dayOf.get(id))).size > 1).length;
      // While days share pages, the book is as long as the paper allows.
      if (sharing > 0) expect(r.pageCount, `${label}: ${sharing} pages shared`).toBe(maxPages('premium-matte'));
    }
  });
});

describe('makeDraft: properties', () => {
  const densities = [2.5, 6, 12];
  const groups: DraftOptions['groupBy'][] = ['auto', 'day', 'month', 'none'];
  const targets: Array<number | null> = [null, 20, 33, 999];

  it('holds every invariant over many seeds, counts and options', () => {
    for (let n = 0; n <= 60; n++) {
      for (let k = 0; k < 3; k++) {
        const seed = n * 7 + k + 1;
        const o = opts({
          seed,
          density: densities[(n + k) % 3]!,
          groupBy: groups[(n + 2 * k) % 4]!,
          targetPages: targets[(n + k) % 4]!,
          titlePage: (n + k) % 2 === 0,
          captionsFromTitles: k === 1,
          footerFromPhotos: k === 2,
        });
        const photos = library(n, seed, [3, 30, 365][k]!, { favourites: n % 5, panoramas: n % 3 });
        // A few undated photos too.
        if (n % 4 === 0) for (const p of photos.slice(0, 3)) p.taken = null;
        const paper: Paper = k === 0 ? 'standard' : 'premium-matte';
        const settings = settingsFor(paper);
        const r = makeDraft(photos, settings, BUILT_IN_LAYOUTS, o, TITLE);
        checkInvariants(photos, r, paper, `n=${n} k=${k}`);
        if (o.targetPages === null) checkUntargeted(r, o.density, paper, `n=${n} k=${k}`, { photos, groupBy: o.groupBy });
        if (n % 10 === 0) expect(makeDraft(photos, settings, BUILT_IN_LAYOUTS, o, TITLE)).toEqual(r);
      }
    }
  });

  it('holds for 403 and 1,000 photos with each grouping', () => {
    for (const n of [403, 1000]) {
      for (const groupBy of groups) {
        const photos = library(n, n, 365, { favourites: 30, panoramas: 5 });
        const r = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts({ groupBy }), TITLE);
        checkInvariants(photos, r, 'premium-matte', `${n} ${groupBy}`);
        expect(r.notPlaced).toEqual([]);
      }
    }
  });

  it('grows the book past the target when the photos do not fit, then leaves the rest in notPlaced', () => {
    const small = BUILT_IN_LAYOUTS.filter((d) => d.id === 'large' || d.id === 'side-by-side');
    const photos = library(100, 91, 1);
    const grown = makeDraft(photos, SETTINGS, small, opts({ targetPages: 20, groupBy: 'none' }), TITLE);
    expect(grown.notPlaced).toEqual([]);
    expect(grown.pageCount).toBeGreaterThan(20);
    checkInvariants(photos, grown, 'premium-matte', 'grown');

    const many = library(600, 92, 1);
    const full = makeDraft(many, SETTINGS, small, opts({ groupBy: 'none' }), TITLE);
    expect(full.pageCount).toBe(240);
    expect(full.notPlaced.length).toBe(600 - 239 * 2);
    checkInvariants(many, full, 'premium-matte', 'overflow');
  });

  it('copes with a gallery that lacks the feature layouts', () => {
    const plain = BUILT_IN_LAYOUTS.filter((d) => d.scope === 'page' && !d.bleed && d.id !== 'large' && d.frames.length > 0);
    const photos = library(50, 93, 30, { favourites: 4, panoramas: 2 });
    const r = makeDraft(photos, SETTINGS, plain, opts(), TITLE);
    checkInvariants(photos, r, 'premium-matte', 'plain gallery');
  });

  it('leaves a drafted book that Spacing can lay out again', () => {
    const photos = library(120, 94, 365, { favourites: 5, panoramas: 2 });
    const r = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts({ footerFromPhotos: true }), TITLE);
    const book = newBook('t', 'premium-matte');
    book.spreads = structuredClone(r.spreads);
    const plan = spacingPlan(book, BUILT_IN_LAYOUTS);
    expect(plan.length).toBeGreaterThan(r.pageCount / 2);
    expect(() => setSpacing(book, { margin: 18, gap: 4 }, BUILT_IN_LAYOUTS)).not.toThrow();
    expect(placedIds({ ...r, spreads: book.spreads }).sort()).toEqual(placedIds(r).sort());
  });
});

describe('makeDraft: the 403-photo book', () => {
  it('makes a sensible book of a year of photos', () => {
    const photos = library(403, 2026, 365, { favourites: 25, panoramas: 4 });
    const r = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts(), TITLE);
    checkInvariants(photos, r, 'premium-matte', '403');
    expect(r.notPlaced).toEqual([]);
    expect(r.pageCount).toBeGreaterThanOrEqual(70);
    expect(r.pageCount).toBeLessThanOrEqual(110);

    const pages = pagesOf(r);
    const counts = new Map<number, number>();
    const layouts = new Map<string, number>();
    let features = 0;
    let empty = 0;
    const byId = new Map(photos.map((p) => [p.id, p]));
    const halfCropped = new Map<string, number>();
    let placedCount = 0;
    for (const page of pages.slice(1)) {
      const n = photosOn(page).length;
      if (n === 0) empty++;
      counts.set(n, (counts.get(n) ?? 0) + 1);
      const id = layoutOf(page) ?? 'none';
      layouts.set(id, (layouts.get(id) ?? 0) + 1);
      if (['large', 'full-page', 'spread-full'].includes(id) && n === 1) features++;
      for (const f of page.frames) {
        if (f.photoId === null) continue;
        placedCount++;
        const p = byId.get(f.photoId)!;
        if (Math.abs(Math.log(p.width / p.height) - Math.log(f.rect.w / f.rect.h)) > LOG2) halfCropped.set(id, (halfCropped.get(id) ?? 0) + 1);
      }
    }
    const months = new Set(photos.map((p) => p.taken!.slice(0, 7))).size;
    const summary = {
      pages: r.pageCount,
      spreads: r.spreads.length,
      photosPerPage: Object.fromEntries([...counts].sort((a, b) => a[0] - b[0])),
      layouts: Object.fromEntries([...layouts].sort()),
      featurePages: features,
      emptyPages: empty,
      photosPlaced: placedCount,
      croppedByOverHalf: Object.fromEntries([...halfCropped].sort()),
      groups: `${resolveGroupBy(photos, 'auto')} (${months})`,
    };
    console.log(`403-photo draft: ${JSON.stringify(summary)}`);
    expect(empty).toBeLessThanOrEqual(2);
  });
});

/** How much of the photos the crops cut away, on ordinary pages and on feature pages. */
function quality(photos: DraftPhoto[], r: DraftResult) {
  const byId = new Map(photos.map((p) => [p.id, p]));
  const seen = new Set<string>();
  const perPage = new Map<number, number>();
  const o = { photos: 0, half: 0, quarter: 0 };
  // `wider`: panoramas more than twice as wide as the spread's frame, which lose over half even across it.
  const f = { pages: 0, half: 0, wider: 0 };
  for (const page of pagesOf(r)) {
    const framed = page.frames.filter((fr) => fr.photoId !== null && !seen.has(fr.id));
    for (const fr of framed) seen.add(fr.id);
    if (framed.length === 0) continue;
    perPage.set(framed.length, (perPage.get(framed.length) ?? 0) + 1);
    const miss = (fr: Frame) => {
      const p = byId.get(fr.photoId!)!;
      const a = p.width > 0 && p.height > 0 ? p.width / p.height : 1;
      return Math.abs(Math.log(a) - Math.log(fr.rect.w / fr.rect.h));
    };
    const only = framed.length === 1 ? byId.get(framed[0]!.photoId!)! : null;
    if (only !== null && (only.favourite || only.width / only.height >= 2)) {
      f.pages++;
      if (miss(framed[0]!) > LOG2) {
        f.half++;
        const fr = framed[0]!;
        if (fr.rect.w > FOLD && only.width / only.height > 2 * (fr.rect.w / fr.rect.h)) f.wider++;
      }
      continue;
    }
    for (const fr of framed) {
      o.photos++;
      if (miss(fr) > LOG2) o.half++;
      if (miss(fr) > Math.log(4 / 3)) o.quarter++;
    }
  }
  return {
    pages: r.pageCount,
    photosPerPage: Object.fromEntries([...perPage].sort((a, b) => a[0] - b[0])),
    ordinaryPhotos: o.photos,
    ordinaryOverHalf: `${o.half} (${((100 * o.half) / Math.max(1, o.photos)).toFixed(1)}%)`,
    ordinaryOverQuarter: `${o.quarter} (${((100 * o.quarter) / Math.max(1, o.photos)).toFixed(1)}%)`,
    featurePages: f.pages,
    featureOverHalf: f.half,
    featureOverHalfTooWide: f.wider,
    halfShare: o.half / Math.max(1, o.photos),
  };
}

describe('makeDraft: crop quality', () => {
  const year = () => library(403, 2026, 365, { favourites: 25, panoramas: 4 });
  const trip = () => library(403, 2027, 45, { favourites: 25, panoramas: 4 });
  /** The reviewer's mix: 56% 3:2, 30% 2:3, 7% 4:3, 5% square, 2% panoramas, 25 favourites. */
  const mix = (seed: number, days: number): DraftPhoto[] => {
    const rnd = mulberry32(seed);
    return Array.from({ length: 403 }, (_, i) => {
      const u = rnd();
      const [w, h] = u < 0.56 ? [3000, 2000] : u < 0.86 ? [2000, 3000] : u < 0.93 ? [4000, 3000] : u < 0.98 ? [3000, 3000] : [5000 + Math.floor(rnd() * 4000), 2000];
      const taken = dayStamp(Math.floor(rnd() * days), Math.floor(rnd() * 24));
      return photo(`m${i}`, { width: w, height: h, taken, favourite: rnd() < 25 / 403 });
    });
  };

  it('measures the year mix and the 45-day trip', () => {
    for (const [name, photos] of [
      ['year', year()],
      ['trip', trip()],
      ['mix year', mix(3101, 365)],
      ['mix trip', mix(3102, 45)],
    ] as const) {
      const r = makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts(), TITLE);
      checkInvariants(photos, r, 'premium-matte', name);
      checkUntargeted(r, 6, 'premium-matte', name, { photos, groupBy: 'auto' });
      const q = quality(photos, r);
      console.log(`quality ${name}: ${JSON.stringify(q)}`);
      // Pinned loosely, so the crops cannot get worse unnoticed.
      expect(q.halfShare, name).toBeLessThan(0.2);
      // Only a panorama more than twice as wide as the spread's frame may lose over half on its feature page.
      expect(q.featureOverHalf - q.featureOverHalfTooWide, name).toBe(0);
    }
  });
});

describe('makeDraft: another variation', () => {
  it('a new seed gives a different book of an ordinary library, as good as the first', () => {
    const rnd = mulberry32(77);
    const photos = Array.from({ length: 120 }, (_, i) => {
      const tall = rnd() < 0.35;
      return photo(`v${i}`, { width: tall ? 2000 : 3000, height: tall ? 3000 : 2000, taken: dayStamp(Math.floor(rnd() * 365), Math.floor(rnd() * 24)) });
    });
    const shape = (r: DraftResult) => pagesOf(r).map((p) => `${layoutOf(p)}:${photosOn(p).join(',')}`).join('|');
    const books = [1, 2, 3, 4, 5, 6, 7, 8].map((seed) => makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts({ seed }), TITLE));
    const first = shape(books[0]!);
    const differ = books.slice(1).filter((r) => shape(r) !== first).length;
    expect(differ).toBeGreaterThanOrEqual(6);
    books.forEach((r, i) => {
      checkInvariants(photos, r, 'premium-matte', `seed ${i + 1}`);
      checkUntargeted(r, 6, 'premium-matte', `seed ${i + 1}`, { photos, groupBy: 'auto' });
      const q = quality(photos, r);
      expect(q.halfShare, `seed ${i + 1}`).toBeLessThan(0.2);
      expect(q.featureOverHalf - q.featureOverHalfTooWide, `seed ${i + 1}`).toBe(0);
    });
    expect(makeDraft(photos, SETTINGS, BUILT_IN_LAYOUTS, opts({ seed: 3 }), TITLE)).toEqual(books[2]);
  });
});
