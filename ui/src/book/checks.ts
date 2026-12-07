// The print checks: what is wrong or risky in the book before it is printed.
// Pure: no React, DOM, Tauri or clock in here. All lengths are points.
//
// checkBook finds the problems and gives each one its facts (the page, the
// DPI, the file name...), not a sentence: interface text lives in
// ../text/checks.ts, and the book layer does not import it. `withText` there
// turns the findings into `Check`s with their sentence.
//
// Only what prints is checked, the way printList.ts builds the pages: an item
// wholly on the first spread's left (inside the cover) or the last spread's
// right is not checked, and a frame whose photo the book removed or has no
// record of prints as an empty frame. Photo geometry is printedFrame's (the
// rect and crop that actually print) and the DPI is printedDpi rounded down,
// the same number the stage and the Photo panel show.

import { BLURB_12, pageCountProblem, maxPages, SPINE_TABLE_DATE, type Paper, type Rect } from './blurb';
import { bookSpine, COVER_INDEX, COVER_SAFE, coverGeometry, isSpineText, SPINE_TEXT_INSET, spineLayoutRect, spineTextFits, turnRectClockwise } from './cover';
import { LOW_DPI_ERROR, LOW_DPI_WARN, printedDpi } from './dpi';
import { pageCount, spreadPages, type Book, type Frame, type TextStyle } from './model';
import { frameParts, printedFrame, type PrintedFrame } from './printList';
import { ASCENT, cleanText, layoutText, LINE_HEIGHT, unsupportedChars, type Measure, type PlacedLine } from './textLayout';

export type CheckLevel = 'error' | 'warning' | 'note';

/** A spread's index, the cover, or null for the book as a whole. */
export type CheckWhere = number | 'cover' | null;

export interface Check {
  level: CheckLevel;
  code: string;
  spreadIndex: CheckWhere;
  /** The frame or text box to select, or null. */
  itemId: string | null;
  text: string;
}

/** Where an item is: a page number, or the cover. */
export type Place = number | 'cover';

interface Base {
  level: CheckLevel;
  spreadIndex: CheckWhere;
  itemId: string | null;
}

/** One problem, with the facts its sentence needs. */
export type Finding = Base &
  (
    | { code: 'missing-photo'; place: Place; fileName: string }
    | { code: 'page-count-odd' | 'page-count-too-few' | 'page-count-too-many'; pages: number; paper: Paper; min: number; max: number }
    | { code: 'very-low-dpi' | 'low-dpi'; place: Place; dpi: number }
    | { code: 'bleed-gap'; place: Place }
    | { code: 'text-near-edge' | 'text-overflow'; place: Place }
    | { code: 'unsupported-character'; place: Place; chars: string[]; family: string }
    | { code: 'empty-frame'; place: Place; count: number }
    | { code: 'across-fold'; left: number; right: number }
    | { code: 'spine-text' }
    | { code: 'spine-override'; spine: number }
    | { code: 'spine-table-old'; date: string }
    | { code: 'not-placed'; count: number }
    | { code: 'cover-empty' }
  );

export type CheckCode = Finding['code'];

/** A library photo as the checks read it: its upright size, whether its file is missing, and its file name. */
export interface CheckPhoto {
  id: string;
  width: number;
  height: number;
  missing: boolean;
  fileName: string;
}

/** The characters each font family can draw (inclusive, sorted code point ranges). A family not here is unknown and not checked. */
export type FontCoverage = Readonly<Record<string, Array<[number, number]>>>;

/** Text keeps BLURB_12.fold (36 pt) from the fold and BLURB_12.safe (18 pt) inside the other trim edges, as the stage's guides show. */
const { trim: TRIM, safe: SAFE, fold: BINDING_SAFE, minPages: MIN_PAGES } = BLURB_12;
/** A printed photo edge this close inside an outer trim edge (but not on it) leaves a sliver of paper. */
export const TRIM_GAP = 9;
const FOLD = TRIM;
/** Within this of an edge counts as on it (points), as in printList.ts. */
const EDGE = 1e-3;

const finite = (...vs: number[]): boolean => vs.every((v) => Number.isFinite(v));
const usable = (r: Rect): boolean => finite(r.x, r.y, r.w, r.h) && r.w > 0 && r.h > 0;

/** A rect by its edges. */
interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const inside = (r: Box, area: Box): boolean =>
  r.x0 >= area.x0 - EDGE && r.y0 >= area.y0 - EDGE && r.x1 <= area.x1 + EDGE && r.y1 <= area.y1 + EDGE;

/** The outer trim edges (top, bottom, outside); null where there is none (the fold, a missing page). */
interface Outer {
  top: number;
  bottom: number;
  left: number | null;
  right: number | null;
}

/**
 * Whether what a frame prints leaves a sliver of paper at an outer trim edge:
 * its border fill when it has one (that is its outer edge), else its photo.
 * The edge facing a caption line is not tested: the caption sits on the
 * paper on purpose.
 */
function leavesSliver(printed: PrintedFrame, outer: Outer): boolean {
  const rect = printed.border?.rect ?? printed.photo?.rect;
  return rect !== undefined && stopsShortOfTrim(rect, outer, printed.caption !== null);
}

/**
 * Whether a printed photo rect has an edge just inside an outer trim edge:
 * more than a hair and up to TRIM_GAP inside it. The print builder runs an
 * edge on or past the trim out into the bleed, but leaves one just inside
 * it, so a sliver of paper prints there and trim drift makes it uneven.
 */
export function stopsShortOfTrim(r: Rect, outer: Outer, skipBottom = false): boolean {
  const short = (d: number) => d > EDGE && d <= TRIM_GAP + EDGE;
  return (
    short(r.y - outer.top) ||
    (!skipBottom && short(outer.bottom - (r.y + r.h))) ||
    (outer.left !== null && short(r.x - outer.left)) ||
    (outer.right !== null && short(outer.right - (r.x + r.w)))
  );
}

/** One line of laid-out text as it prints, by its edges (the same extent printList.ts uses). */
function lineBoxes(lines: readonly PlacedLine[], style: TextStyle, measure: Measure): Box[] {
  const ascent = ASCENT[style.family] ?? 1;
  const out: Box[] = [];
  for (const line of lines) {
    if (line.text.trim() === '' || !finite(line.x, line.baseline)) continue;
    const width = measure(line.text, style);
    const x0 = line.align === 'left' ? line.x : line.align === 'centre' ? line.x - width / 2 : line.x - width;
    const y0 = line.baseline - style.size * ascent;
    out.push({ x0, y0, x1: x0 + Math.max(width, EDGE), y1: y0 + style.size * LINE_HEIGHT });
  }
  return out;
}

interface Context {
  book: Book;
  photos: Map<string, CheckPhoto>;
  removed: ReadonlySet<string>;
  measure: Measure | null;
  coverage: FontCoverage | null;
  /** Photos in frames that print, filled in as the spreads and the cover are checked. */
  printed: Set<string>;
}

/** What a frame shows: a photo the library has, or nothing (empty, removed, or no record). */
function photoOf(ctx: Context, frame: Frame): CheckPhoto | undefined {
  if (frame.photoId === null || ctx.removed.has(frame.photoId)) return undefined;
  return ctx.photos.get(frame.photoId);
}

/** Missing file, then resolution, for a frame showing a photo. */
function photoFindings(ctx: Context, frame: Frame, photo: CheckPhoto, spreadIndex: number | 'cover', place: Place, out: Finding[]): void {
  const at = { spreadIndex, itemId: frame.id };
  if (photo.missing) {
    out.push({ level: 'error', code: 'missing-photo', ...at, place, fileName: photo.fileName });
    return;
  }
  if (!(finite(photo.width, photo.height) && photo.width > 0 && photo.height > 0)) return;
  const printed = printedFrame(ctx.book, spreadIndex === 'cover' ? COVER_INDEX : spreadIndex, frame, photo).photo;
  if (printed === null) return;
  const dpi = Math.floor(printedDpi(photo, printed.crop, printed.rect));
  if (dpi < LOW_DPI_ERROR) out.push({ level: 'error', code: 'very-low-dpi', ...at, place, dpi });
  else if (dpi < LOW_DPI_WARN) out.push({ level: 'warning', code: 'low-dpi', ...at, place, dpi });
}

/**
 * The checks on one piece of text (a text box or a caption strip): characters
 * the font lacks (when its coverage is known), and, once text can be
 * measured, whether it fits its box and whether every printed line keeps to
 * `safe` (null: not checked). `printed` says whether a line prints at all.
 */
function textFindings(
  ctx: Context,
  rect: Rect,
  text: string,
  style: TextStyle,
  where: { spreadIndex: number | 'cover'; itemId: string; place: Place },
  safe: ((line: Box) => boolean) | null,
  printed: (line: Box) => boolean,
  out: Finding[],
): void {
  if (!usable(rect) || !finite(style.size) || style.size <= 0) return;
  if (cleanText(text ?? '').trim() === '') return;
  const ranges = ctx.coverage?.[style.family];
  if (ranges !== undefined) {
    const chars = unsupportedChars(text, ranges);
    if (chars.length > 0) out.push({ level: 'error', code: 'unsupported-character', ...where, chars, family: style.family });
  }
  const measure = ctx.measure;
  if (measure === null) return;
  const laid = layoutText(rect, text, style, measure);
  if (laid.overflows) out.push({ level: 'warning', code: 'text-overflow', ...where });
  if (safe !== null) {
    const lines = lineBoxes(laid.lines, style, measure).filter(printed);
    if (lines.some((line) => !safe(line))) out.push({ level: 'warning', code: 'text-near-edge', ...where });
  }
}

function spreadFindings(ctx: Context, spreadIndex: number, out: Finding[]): void {
  const { book } = ctx;
  const spread = book.spreads[spreadIndex];
  if (spread === undefined) return;
  const pages = spreadPages(book, spreadIndex);
  const hasLeft = pages.left !== null;
  const hasRight = pages.right !== null;

  /** The page an item is on: the side its centre is on, or the other when only that one is printed; null when it prints on neither. */
  const pageOf = (x0: number, x1: number): number | null => {
    const onLeft = hasLeft && x0 < FOLD - EDGE;
    const onRight = hasRight && x1 > FOLD + EDGE;
    const centreLeft = (x0 + x1) / 2 < FOLD;
    if (centreLeft) return onLeft ? pages.left : onRight ? pages.right : null;
    return onRight ? pages.right : onLeft ? pages.left : null;
  };
  const printed = (line: Box) => (hasLeft && line.x0 < FOLD - EDGE) || (hasRight && line.x1 > FOLD + EDGE);
  const safeAreas: Box[] = [];
  if (hasLeft) safeAreas.push({ x0: SAFE, y0: SAFE, x1: FOLD - BINDING_SAFE, y1: TRIM - SAFE });
  if (hasRight) safeAreas.push({ x0: FOLD + BINDING_SAFE, y0: SAFE, x1: 2 * TRIM - SAFE, y1: TRIM - SAFE });
  const safe = (line: Box) => safeAreas.some((area) => inside(line, area));
  const outer: Outer = { top: 0, bottom: TRIM, left: hasLeft ? 0 : null, right: hasRight ? 2 * TRIM : null };

  const empty = new Map<number, string[]>();
  for (const frame of spread.frames) {
    const r = frame.rect;
    if (!usable(r)) continue;
    const page = pageOf(r.x, r.x + r.w);
    if (page === null) continue;
    const photo = photoOf(ctx, frame);
    if (photo !== undefined) ctx.printed.add(photo.id);
    if (photo === undefined) {
      empty.set(page, [...(empty.get(page) ?? []), frame.id]);
    } else {
      photoFindings(ctx, frame, photo, spreadIndex, page, out);
      if (!photo.missing && finite(photo.width, photo.height) && photo.width > 0 && photo.height > 0) {
        if (leavesSliver(printedFrame(book, spreadIndex, frame, photo), outer)) {
          out.push({ level: 'warning', code: 'bleed-gap', spreadIndex, itemId: frame.id, place: page });
        }
      }
      if (pages.left !== null && pages.right !== null && r.x < FOLD - EDGE && r.x + r.w > FOLD + EDGE) {
        out.push({ level: 'note', code: 'across-fold', spreadIndex, itemId: frame.id, left: pages.left, right: pages.right });
      }
    }
    const { caption } = frameParts(frame, book.settings.captionStyle);
    if (caption !== null) {
      textFindings(ctx, caption, frame.caption, book.settings.captionStyle, { spreadIndex, itemId: frame.id, place: page }, safe, printed, out);
    }
  }
  for (const [page, ids] of empty) {
    out.push({ level: 'warning', code: 'empty-frame', spreadIndex, itemId: ids[0] ?? null, place: page, count: ids.length });
  }
  for (const text of spread.texts) {
    const r = text.rect;
    if (!usable(r)) continue;
    const page = pageOf(r.x, r.x + r.w);
    if (page === null) continue;
    textFindings(ctx, r, text.text, text.style, { spreadIndex, itemId: text.id, place: page }, safe, printed, out);
  }
}

function coverFindings(ctx: Context, out: Finding[]): void {
  const { book } = ctx;
  const cover = book.cover;
  const spine = bookSpine(book).pt;
  const g = coverGeometry(spine);
  const outer: Outer = { top: g.trim.y, bottom: g.trim.y + g.trim.h, left: g.trim.x, right: g.trim.x + g.trim.w };
  const at = { spreadIndex: 'cover' as const, place: 'cover' as const };
  // Text keeps inside the back or the front panel by the cover's safe line: never near the trim, never across a spine fold.
  const areas: Box[] = [g.back, g.front].map((r) => ({ x0: r.x + COVER_SAFE, y0: r.y + COVER_SAFE, x1: r.x + r.w - COVER_SAFE, y1: r.y + r.h - COVER_SAFE }));
  const safe = (line: Box) => areas.some((area) => inside(line, area));
  // Spine text keeps 9 pt inside the spine on every side (the spine itself when narrower than 18 pt).
  const inset = g.spine.w < 2 * SPINE_TEXT_INSET ? 0 : SPINE_TEXT_INSET;
  const spineArea: Box = { x0: g.spine.x + inset, y0: g.spine.y + inset, x1: g.spine.x + g.spine.w - inset, y1: g.spine.y + g.spine.h - inset };
  /** Whether a line laid out along the spine keeps to it once turned with its box. */
  const spineSafe = (box: Rect) => (line: Box) => {
    const r = turnRectClockwise({ x: line.x0, y: line.y0, w: line.x1 - line.x0, h: line.y1 - line.y0 }, box);
    return inside({ x0: r.x, y0: r.y, x1: r.x + r.w, y1: r.y + r.h }, spineArea);
  };
  const all = () => true;
  const found: Finding[] = [];
  let filled = false;
  const empty: string[] = [];
  for (const frame of cover.frames) {
    if (!usable(frame.rect)) continue;
    const photo = photoOf(ctx, frame);
    if (photo === undefined) empty.push(frame.id);
    else {
      filled = true;
      ctx.printed.add(photo.id);
      photoFindings(ctx, frame, photo, 'cover', 'cover', found);
      if (!photo.missing && leavesSliver(printedFrame(book, COVER_INDEX, frame, photo), outer)) found.push({ level: 'warning', code: 'bleed-gap', ...at, itemId: frame.id });
    }
    const { caption } = frameParts(frame, book.settings.captionStyle);
    if (caption !== null) textFindings(ctx, caption, frame.caption, book.settings.captionStyle, { ...at, itemId: frame.id }, safe, all, found);
  }
  for (const text of cover.texts) {
    if (!usable(text.rect) || cleanText(text.text ?? '').trim() === '') continue;
    const where = { ...at, itemId: text.id };
    if (isSpineText(text, spine)) {
      // Spine text that won't fit is left out of the export: say so, and nothing else, so it never stops one.
      // It does not count as the cover's title either.
      if (!spineTextFits(spine, text.style)) {
        found.push({ level: 'warning', code: 'spine-text', spreadIndex: 'cover', itemId: text.id });
        continue;
      }
      // It prints laid out along the spine and turned: each line, turned, keeps inside the spine.
      filled = true;
      textFindings(ctx, spineLayoutRect(text.rect), text.text, text.style, where, spineSafe(text.rect), all, found);
      continue;
    }
    filled = true;
    textFindings(ctx, text.rect, text.text, text.style, where, safe, all, found);
  }
  if (!filled) out.push({ level: 'warning', code: 'cover-empty', spreadIndex: 'cover', itemId: null });
  else if (empty.length > 0) out.push({ level: 'warning', code: 'empty-frame', ...at, itemId: empty[0] ?? null, count: empty.length });
  out.push(...found);
}

/** The day a year after an ISO date (YYYY-MM-DD). */
function yearAfter(date: string): string {
  const [y, rest] = [date.slice(0, 4), date.slice(4)];
  return `${String(Number(y) + 1).padStart(4, '0')}${rest}`;
}

function bookFindings(book: Book, library: readonly CheckPhoto[], ctx: Context, today: string | undefined, out: Finding[]): void {
  const pages = pageCount(book);
  const paper = book.settings.paper;
  const problem = pageCountProblem(paper, pages);
  if (problem !== null) {
    out.push({ level: 'error', code: `page-count-${problem}`, spreadIndex: null, itemId: null, pages, paper, min: MIN_PAGES, max: maxPages(paper) });
  }
  const spine = bookSpine(book);
  if (spine.overridden) out.push({ level: 'note', code: 'spine-override', spreadIndex: 'cover', itemId: null, spine: spine.pt });
  if (today !== undefined && /^\d{4}-\d{2}-\d{2}/.test(today) && today.slice(0, 10) > yearAfter(SPINE_TABLE_DATE)) {
    out.push({ level: 'note', code: 'spine-table-old', spreadIndex: 'cover', itemId: null, date: SPINE_TABLE_DATE });
  }
  // A photo only in frames that don't print (inside the cover, off the last page) is on no page.
  const notPlaced = library.filter((p) => !ctx.removed.has(p.id) && !ctx.printed.has(p.id)).length;
  if (notPlaced > 0) out.push({ level: 'note', code: 'not-placed', spreadIndex: null, itemId: null, count: notPlaced });
}

/**
 * Everything wrong or risky in the book, in the order: the book as a whole,
 * the cover, then each spread. `measure` null (the fonts are not ready) skips
 * the checks that lay text out (overflow, near the edge) rather than guess;
 * a family missing from `coverage` (or coverage null) is not checked for
 * characters. `today` (YYYY-MM-DD, from the caller's clock) turns on the
 * check that the built-in spine table is more than a year old.
 */
export function checkBook(
  book: Book,
  library: readonly CheckPhoto[],
  measure: Measure | null,
  coverage: FontCoverage | null,
  today?: string,
): Finding[] {
  const removed = new Set((book.removed ?? []).filter((id): id is string => typeof id === 'string'));
  const photos = new Map(library.filter((p) => !removed.has(p.id)).map((p) => [p.id, p]));
  const ctx: Context = { book, photos, removed, measure, coverage, printed: new Set() };
  const items: Finding[] = [];
  coverFindings(ctx, items);
  for (let i = 0; i < book.spreads.length; i++) spreadFindings(ctx, i, items);
  const out: Finding[] = [];
  bookFindings(book, library, ctx, today, out);
  return [...out, ...items];
}
