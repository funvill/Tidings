// The print list: a book turned into the exact pages the PDF writer draws.
// Pure: no React, DOM or Tauri in here. All lengths are points.
//
// Spread space: the origin is the top-left of the left page's trim, the fold
// is at x = 846, the right page's trim ends at x = 1692, y runs 0 to 846.
// Every page is built by one function from a region of spread (or cover)
// space and an offset; the Blurb pages, the plain PDF's pages and its cover
// panels differ only in those.
//
// How a frame prints:
//  - The photo's crop (or, when it is null, the centred cover fit of the
//    frame's own rect) fixes where the whole picture lies. Every rect the
//    photo is then drawn in (inset by a border, short of a caption line,
//    pushed out to the bleed) takes its crop from that, so the picture is cut
//    or uncovered but never moved, scaled or stretched. The one exception: a
//    frame pushed out to the bleed where the picture has nothing left beyond
//    the frame on that side is slid (up to the 9 pt of bleed) when the photo
//    has room on the other side, or else zoomed in, uniformly and just
//    enough, so the crop stays inside the photo (the writer would stretch it
//    otherwise). Never stretched.
//  - A frame edge on or past the top, bottom or outside trim edge is pushed
//    out to the bleed edge; one already past it stays where it is. The fold is
//    never extended.
//  - A frame that reaches a trim edge (top, bottom, outside) has no border,
//    with or without bleed, so a Blurb page and a plain page agree.
//  - A frame that crosses the fold goes on both pages with its whole rect;
//    the writer keeps the part on each page.

import type { Color as PrintColor } from '../api/bindings/Color';
import type { CropFrac } from '../api/bindings/CropFrac';
import type { PrintItem } from '../api/bindings/PrintItem';
import type { PrintJob } from '../api/bindings/PrintJob';
import type { PrintPage } from '../api/bindings/PrintPage';
import type { RectPt } from '../api/bindings/RectPt';
import { BLURB_12, coverPanels, pageSide, pageTrimBox } from './blurb';
import { boundsFor, coverCrop } from './edit';
import { pageCount, type Book, type Color, type Crop, type Frame, type Rect, type Spread, type TextStyle } from './model';
import { ASCENT, cleanText, layoutText, LINE_HEIGHT, type Measure } from './textLayout';

export interface PrintContext {
  /** The library's photos by id, upright pixel size. A frame whose photo is not here prints as empty. */
  photos: Map<string, { id: string; width: number; height: number }>;
  measure: Measure;
}

/** A page's size and how far frames at its trim edges are pushed out. */
export interface PageShape {
  width: number;
  height: number;
  /** Bleed on the top, bottom and outside edges; frames reaching them are extended by this much. */
  bleed: number;
}

/** A Blurb page: 855 × 864, 9 pt of bleed on all but the binding edge. */
export const BLURB_PAGE: PageShape = { width: BLURB_12.pageW, height: BLURB_12.pageH, bleed: BLURB_12.bleed };

/** A one-line caption strip is this many times the caption size tall, as a layout's caption room is. */
export const CAPTION_LINE = 1.6;

/** Prefix of a photo item's path; the shell swaps `photo:<id>` for the file. */
export const PHOTO_PATH_PREFIX = 'photo:';

const { trim: TRIM, bleed: BLEED } = BLURB_12;
const FOLD = TRIM;
/** Within this of an edge counts as on it (points). */
const EDGE = 1e-3;
/** Trim marks: line width, and the gap left between a mark and the trim corner. */
const MARK_WIDTH = 0.25;
const MARK_GAP = 3;

// ------------------------------------------------------------------ colours

function byte(v: number): number {
  return Number.isFinite(v) ? Math.min(255, Math.max(0, Math.round(v))) : 0;
}

function srgb(c: Extract<Color, { kind: 'srgb' }>): PrintColor {
  return { Srgb: { r: byte(c.r), g: byte(c.g), b: byte(c.b) } };
}

const WHITE: PrintColor = { Srgb: { r: 255, g: 255, b: 255 } };

/** Text and lines: black is black ink only. */
function inkColor(c: Color): PrintColor {
  if (c.kind === 'black') return 'BlackInk';
  if (c.kind === 'white') return WHITE;
  return srgb(c);
}

/** Paper: black is Blurb's rich black. */
function paperColor(c: Color): PrintColor {
  if (c.kind === 'black') return 'RichBlack';
  if (c.kind === 'white') return WHITE;
  return srgb(c);
}

// ----------------------------------------------------------------- geometry

const finite = (...vs: number[]): boolean => vs.every((v) => Number.isFinite(v));
const usable = (r: Rect): boolean => finite(r.x, r.y, r.w, r.h) && r.w > 0 && r.h > 0;
const shift = (r: Rect, d: { x: number; y: number }): RectPt => ({ x: r.x + d.x, y: r.y + d.y, w: r.w, h: r.h });

function overlaps(r: Rect, w: number, h: number): boolean {
  return r.x < w && r.x + r.w > 0 && r.y < h && r.y + r.h > 0;
}

/** The trim edges a frame can bleed off, in its own space; null where there is none (the fold, a missing page). */
interface OuterTrim {
  top: number;
  bottom: number;
  left: number | null;
  right: number | null;
}

function touches(r: Rect, t: OuterTrim): boolean {
  return (
    r.y <= t.top + EDGE ||
    r.y + r.h >= t.bottom - EDGE ||
    (t.left !== null && r.x <= t.left + EDGE) ||
    (t.right !== null && r.x + r.w >= t.right - EDGE)
  );
}

/** The rect with each edge on or past an outer trim edge pushed out to `bleed` beyond it; never pulled in. */
function extend(r: Rect, t: OuterTrim, bleed: number): Rect {
  if (bleed <= 0) return r;
  let x0 = r.x;
  let y0 = r.y;
  let x1 = r.x + r.w;
  let y1 = r.y + r.h;
  if (y0 <= t.top + EDGE) y0 = Math.min(y0, t.top - bleed);
  if (y1 >= t.bottom - EDGE) y1 = Math.max(y1, t.bottom + bleed);
  if (t.left !== null && x0 <= t.left + EDGE) x0 = Math.min(x0, t.left - bleed);
  if (t.right !== null && x1 >= t.right - EDGE) x1 = Math.max(x1, t.right + bleed);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * The crop that shows `shown` of a picture placed by `crop` in `frame`. The
 * picture keeps its place and scale; if `shown` is larger than the photo the
 * crop is shrunk uniformly about its centre, and if it runs past an edge it
 * is slid back inside the photo.
 */
function cropFor(frame: Rect, crop: Crop, shown: Rect): CropFrac {
  const pw = frame.w / crop.w;
  const ph = frame.h / crop.h;
  const px = frame.x - crop.x * pw;
  const py = frame.y - crop.y * ph;
  let w = shown.w / pw;
  let h = shown.h / ph;
  let x = (shown.x - px) / pw;
  let y = (shown.y - py) / ph;
  const fit = Math.min(1, 1 / w, 1 / h);
  if (fit < 1) {
    const cx = x + w / 2;
    const cy = y + h / 2;
    w *= fit;
    h *= fit;
    x = cx - w / 2;
    y = cy - h / 2;
  }
  x = Math.min(Math.max(0, x), 1 - w);
  y = Math.min(Math.max(0, y), 1 - h);
  return { x, y, w, h };
}

function soundCrop(c: Crop | null): c is Crop {
  return c !== null && finite(c.x, c.y, c.w, c.h) && c.w > 0 && c.h > 0;
}

// ----------------------------------------------------------------- captions

/** Does the caption have anything to print? */
function hasCaption(frame: Frame): boolean {
  return cleanText(frame.caption ?? '').trim() !== '';
}

/**
 * Where a frame's photo and caption go, in the frame's own space. A frame's
 * `captionSpace` is room below its rect (layouts leave it); with none, a
 * caption takes one line off the bottom of the rect and the photo the rest.
 * `caption` is null when there is no caption to print. The editor draws the
 * same split.
 */
export function frameParts(frame: Frame, captionStyle: TextStyle): { photo: Rect; caption: Rect | null } {
  const r = frame.rect;
  if (!hasCaption(frame)) return { photo: { ...r }, caption: null };
  const space = frame.captionSpace ?? 0;
  if (Number.isFinite(space) && space > 0) {
    return { photo: { ...r }, caption: { x: r.x, y: r.y + r.h, w: r.w, h: space } };
  }
  const line = captionStyle.size * CAPTION_LINE;
  return {
    photo: { x: r.x, y: r.y, w: r.w, h: r.h - line },
    caption: { x: r.x, y: r.y + r.h - line, w: r.w, h: line },
  };
}

// ------------------------------------------------------------------ regions

/** One PDF page cut from a spread or the cover. */
interface Region {
  spread: Spread;
  paper: Color;
  /** Added to a spread position to give the PDF position. */
  offset: { x: number; y: number };
  width: number;
  height: number;
  outer: OuterTrim;
  /** How far frames at the outer trim are pushed out. */
  bleed: number;
  /** Whether a rect (in spread space) is not wholly on the other side of the fold. */
  onPage: (x0: number, x1: number) => boolean;
}

function frameItems(book: Book, frame: Frame, region: Region, ctx: PrintContext, removed: ReadonlySet<string>): PrintItem[] {
  if (!holdsPhoto(frame, ctx, removed)) return [];
  const id = frame.photoId as string;
  const info = ctx.photos.get(id) as { width: number; height: number };
  const r = frame.rect;
  if (!region.onPage(r.x, r.x + r.w)) return [];

  const { photo: area } = frameParts(frame, book.settings.captionStyle);
  if (!usable(area)) return [];
  const crop = soundCrop(frame.crop) ? frame.crop : coverCrop(info.width, info.height, r.w, r.h);
  const bleeds = touches(r, region.outer);
  const box = extend(area, region.outer, region.bleed);

  const items: PrintItem[] = [];
  let shown = box;
  const border = book.settings.border;
  if ((frame.border ?? border.on) && !bleeds && Number.isFinite(border.width) && border.width > 0) {
    if (overlaps(shift(box, region.offset), region.width, region.height)) {
      items.push({ Fill: { rect: shift(box, region.offset), color: inkColor(border.color) } });
    }
    const b = border.width;
    shown = { x: box.x + b, y: box.y + b, w: box.w - 2 * b, h: box.h - 2 * b };
  }
  if (usable(shown) && overlaps(shift(shown, region.offset), region.width, region.height)) {
    items.push({ Photo: { path: `${PHOTO_PATH_PREFIX}${id}`, crop: cropFor(r, crop, shown), rect: shift(shown, region.offset) } });
  }
  return items;
}

const ALIGN = { left: 'Left', centre: 'Centre', right: 'Right' } as const;

function textItems(rect: Rect, text: string, style: TextStyle, region: Region, ctx: PrintContext): PrintItem[] {
  if (!usable(rect) || !finite(style.size) || style.size <= 0) return [];
  const ascent = ASCENT[style.family] ?? 1;
  const color = inkColor(style.color);
  const font = { family: style.family, bold: style.bold };
  const items: PrintItem[] = [];
  for (const line of layoutText(rect, text, style, ctx.measure).lines) {
    if (line.text.trim() === '' || !finite(line.x, line.baseline)) continue;
    const width = ctx.measure(line.text, style);
    const x0 = line.align === 'left' ? line.x : line.align === 'centre' ? line.x - width / 2 : line.x - width;
    const top = line.baseline - style.size * ascent;
    const extent = { x: x0, y: top, w: Math.max(width, EDGE), h: style.size * LINE_HEIGHT };
    if (!region.onPage(extent.x, extent.x + extent.w)) continue;
    if (!overlaps(shift(extent, region.offset), region.width, region.height)) continue;
    items.push({
      TextLine: {
        text: line.text,
        font,
        size: style.size,
        color,
        x: line.x + region.offset.x,
        baseline: line.baseline + region.offset.y,
        align: ALIGN[line.align],
      },
    });
  }
  return items;
}

/** Paper, then each frame's border and photo, then captions, then text boxes. */
function regionItems(book: Book, region: Region, ctx: PrintContext, removed: ReadonlySet<string>): PrintItem[] {
  const items: PrintItem[] = [{ Fill: { rect: { x: 0, y: 0, w: region.width, h: region.height }, color: paperColor(region.paper) } }];
  const { spread } = region;
  for (const frame of spread.frames) items.push(...frameItems(book, frame, region, ctx, removed));
  for (const frame of spread.frames) {
    // A frame that holds no photo (empty, removed, unknown) prints no caption either.
    if (!holdsPhoto(frame, ctx, removed)) continue;
    const { caption } = frameParts(frame, book.settings.captionStyle);
    if (caption !== null) items.push(...textItems(caption, frame.caption, book.settings.captionStyle, region, ctx));
  }
  for (const text of spread.texts) items.push(...textItems(text.rect, text.text, text.style, region, ctx));
  return items;
}

function holdsPhoto(frame: Frame, ctx: PrintContext, removed: ReadonlySet<string>): boolean {
  return frame.photoId !== null && !removed.has(frame.photoId) && ctx.photos.has(frame.photoId) && usable(frame.rect);
}

function removedSet(book: Book): ReadonlySet<string> {
  return new Set((book.removed ?? []).filter((id): id is string => typeof id === 'string'));
}

// -------------------------------------------------------------------- pages

/** The book pages a spread has. */
function pagesOf(book: Book, spreadIndex: number): { left: boolean; right: boolean } {
  return { left: spreadIndex > 0, right: spreadIndex < book.spreads.length - 1 };
}

function pageRegion(book: Book, spreadIndex: number, side: 'left' | 'right', origin: { x: number; y: number }, shape: PageShape): Region {
  const spread = book.spreads[spreadIndex];
  const has = pagesOf(book, spreadIndex);
  if (spread === undefined || !Number.isInteger(spreadIndex) || !has[side]) {
    throw new RangeError(`Spread ${spreadIndex} has no ${side} page`);
  }
  const trimX = side === 'left' ? 0 : FOLD;
  return {
    spread,
    paper: spread.paper[side] ?? book.settings.paperColor,
    offset: { x: origin.x - trimX, y: origin.y },
    width: shape.width,
    height: shape.height,
    outer: { top: 0, bottom: TRIM, left: has.left ? 0 : null, right: has.right ? 2 * TRIM : null },
    bleed: shape.bleed,
    onPage: side === 'left' ? (x0) => x0 < FOLD - EDGE : (_x0, x1) => x1 > FOLD + EDGE,
  };
}

/**
 * The items of one page of a spread, placed so the page's trim top-left lands
 * at `origin` on a PDF page of `shape` (a Blurb page unless given).
 */
export function pageItems(
  book: Book,
  spreadIndex: number,
  side: 'left' | 'right',
  ctx: PrintContext,
  origin: { x: number; y: number },
  shape: PageShape = BLURB_PAGE,
): PrintItem[] {
  return regionItems(book, pageRegion(book, spreadIndex, side, origin, shape), ctx, removedSet(book));
}

/** Book page `n` (from 1) as its spread and side. */
function locate(n: number): { spreadIndex: number; side: 'left' | 'right' } {
  return { spreadIndex: Math.floor(n / 2), side: pageSide(n) };
}

/** One 855 × 864 PDF page per book page, the trim against the binding edge. */
export function blurbPagesJob(book: Book, ctx: PrintContext): PrintJob {
  const removed = removedSet(book);
  const pages: PrintPage[] = [];
  for (let n = 1; n <= pageCount(book); n++) {
    const { spreadIndex, side } = locate(n);
    const trim = pageTrimBox(n);
    const region = pageRegion(book, spreadIndex, side, { x: trim.x, y: trim.y }, BLURB_PAGE);
    pages.push({ width: BLURB_PAGE.width, height: BLURB_PAGE.height, trim, items: regionItems(book, region, ctx, removed) });
  }
  return { title: book.title, pages };
}

/** Thin black-ink lines along the trim edges, in the bleed margin at each corner. */
function trimMarks(page: { width: number; height: number; trim: Rect }): PrintItem[] {
  const t = page.trim;
  const half = MARK_WIDTH / 2;
  const marks: Rect[] = [];
  for (const y of [t.y, t.y + t.h]) {
    const len = (y === t.y ? t.y : page.height - y) - MARK_GAP;
    const top = y === t.y ? t.y - MARK_GAP - len : y + MARK_GAP;
    for (const x of [t.x, t.x + t.w]) {
      const across = (x === t.x ? t.x : page.width - x) - MARK_GAP;
      const left = x === t.x ? t.x - MARK_GAP - across : x + MARK_GAP;
      // along the horizontal trim edge, then along the vertical one
      marks.push({ x: left, y: y - half, w: across, h: MARK_WIDTH });
      marks.push({ x: x - half, y: top, w: MARK_WIDTH, h: len });
    }
  }
  return marks.filter(usable).map((rect) => ({ Fill: { rect, color: 'BlackInk' } }));
}

/** The cover's spine: the override, else the table's, else none for a page count the table refuses. */
function spineOf(book: Book): number {
  const { coverBoardW, coverWrap } = BLURB_12;
  return Math.max(0, boundsFor(book, -1).w - 2 * (coverBoardW + coverWrap));
}

function coverRegion(book: Book, panel: 'front' | 'back', b: number): { region: Region; trim: RectPt } {
  const spine = spineOf(book);
  const panels = coverPanels(spine);
  const p = panels[panel];
  const cover = book.cover;
  const paper = (panel === 'front' ? cover.paper.right : cover.paper.left) ?? book.settings.paperColor;
  const { coverWrap, coverTrimH } = BLURB_12;
  const coverTrimW = panels.back.w + panels.spine.w + panels.front.w;
  const region: Region = {
    spread: cover,
    paper,
    offset: { x: b - p.x, y: b - p.y },
    width: p.w + 2 * b,
    height: p.h + 2 * b,
    // The cover's own trim decides a frame's border; cover frames are not extended (the cover has its wrap).
    outer: { top: coverWrap, bottom: coverWrap + coverTrimH, left: coverWrap, right: coverWrap + coverTrimW },
    bleed: 0,
    onPage: () => true,
  };
  return { region, trim: { x: b, y: b, w: p.w, h: p.h } };
}

/**
 * The book without Blurb's rules: one page per book page at the trim size,
 * or with 9 pt of bleed on all four sides; trim marks in the bleed when asked
 * (only with bleed); the front cover panel first and the back last when asked.
 */
export function plainJob(book: Book, ctx: PrintContext, opts: { bleed: boolean; marks: boolean; covers: boolean }): PrintJob {
  const removed = removedSet(book);
  const b = opts.bleed ? BLEED : 0;
  const shape: PageShape = { width: TRIM + 2 * b, height: TRIM + 2 * b, bleed: b };
  const trim: RectPt = { x: b, y: b, w: TRIM, h: TRIM };
  const pages: PrintPage[] = [];
  const add = (page: PrintPage) => {
    if (opts.bleed && opts.marks) page.items.push(...trimMarks(page));
    pages.push(page);
  };
  const cover = (panel: 'front' | 'back') => {
    const { region, trim: t } = coverRegion(book, panel, b);
    add({ width: region.width, height: region.height, trim: t, items: regionItems(book, region, ctx, removed) });
  };

  if (opts.covers) cover('front');
  for (let n = 1; n <= pageCount(book); n++) {
    const { spreadIndex, side } = locate(n);
    const region = pageRegion(book, spreadIndex, side, { x: b, y: b }, shape);
    add({ width: shape.width, height: shape.height, trim: { ...trim }, items: regionItems(book, region, ctx, removed) });
  }
  if (opts.covers) cover('back');
  return { title: book.title, pages };
}
