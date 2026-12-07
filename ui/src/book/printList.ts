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
//    A stored crop whose shape no longer matches the frame (the photo was
//    relinked to a file of another size) is first refitted about its centre
//    to the frame's shape, inside the photo (edit.ts fitCrop).
//  - A frame edge on or past the top, bottom or outside trim edge is pushed
//    out to the bleed edge; one already past it stays where it is. On a Blurb
//    page the fold is never extended. On a plain page with bleed each page is
//    its own sheet, so a borderless frame edge on the fold is extended into
//    the fold-side bleed as well.
//  - The border: see hasBorder. One rule, the same with or without bleed.
//  - Black: the Blurb job prints black text and lines as black ink and black
//    paper as rich black; the plain PDF (an sRGB profile) prints both as sRGB
//    black.
//  - A frame's caption prints whether or not the frame holds a photo.
//  - printedFrame gives the editor the same geometry, so the screen draws
//    exactly what prints.
//  - A frame that crosses the fold goes on both pages with its whole rect;
//    the writer keeps the part on each page.

import type { Color as PrintColor } from '../api/bindings/Color';
import type { CropFrac } from '../api/bindings/CropFrac';
import type { PrintItem } from '../api/bindings/PrintItem';
import type { PrintJob } from '../api/bindings/PrintJob';
import type { PrintPage } from '../api/bindings/PrintPage';
import type { RectPt } from '../api/bindings/RectPt';
import { BLURB_12, pageSide, pageTrimBox } from './blurb';
import { bookSpine, coverGeometry, isSpineText, spineLayoutRect, spineTextFits, turnClockwise, turnRectClockwise } from './cover';
import { coverCrop, fitCrop } from './edit';
import { pageCount, type Book, type BookSettings, type Color, type Crop, type Frame, type Rect, type Spread, type TextBox, type TextStyle } from './model';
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
  /** The page is its own sheet with bleed at the fold too (the plain PDF). Absent is false. */
  foldBleed?: boolean;
  /** How black prints: as ink (Blurb, a CMYK profile) or as sRGB (the plain PDF). Absent is 'blurb'. */
  inks?: Inks;
}

/** How black prints. */
export type Inks = 'blurb' | 'srgb';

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
const SRGB_BLACK: PrintColor = { Srgb: { r: 0, g: 0, b: 0 } };

/** Text and lines: black is black ink only on Blurb's pages, sRGB black on plain ones. */
function inkColor(c: Color, inks: Inks): PrintColor {
  if (c.kind === 'black') return inks === 'blurb' ? 'BlackInk' : SRGB_BLACK;
  if (c.kind === 'white') return WHITE;
  return srgb(c);
}

/** Paper: black is Blurb's rich black on Blurb's pages, sRGB black on plain ones. */
function paperColor(c: Color, inks: Inks): PrintColor {
  if (c.kind === 'black') return inks === 'blurb' ? 'RichBlack' : SRGB_BLACK;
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

/** A frame edge on the fold (at x = `fold`) pushed out `bleed` past it, on the page `side` (a plain page's own sheet). */
function extendFold(r: Rect, side: 'left' | 'right', bleed: number, fold: number = FOLD): Rect {
  if (bleed <= 0) return r;
  if (side === 'left' && Math.abs(r.x + r.w - fold) <= EDGE) return { ...r, w: fold + bleed - r.x };
  if (side === 'right' && Math.abs(r.x - fold) <= EDGE) return { x: fold - bleed, y: r.y, w: r.x + r.w - (fold - bleed), h: r.h };
  return r;
}

function soundCrop(c: Crop | null): c is Crop {
  return c !== null && finite(c.x, c.y, c.w, c.h) && c.w > 0 && c.h > 0;
}

/** Relative difference allowed between a crop's pixel shape and its frame's. */
const SHAPE_TOLERANCE = 1e-6;

/**
 * The crop that places the picture in the frame `r`: the stored one, or the
 * centred cover fit when there is none. A stored crop whose pixel shape is not
 * the frame's (the photo was relinked to a file of another size) is refitted
 * about its centre to the frame's shape, inside the photo.
 */
function placingCrop(stored: Crop | null, photo: { width: number; height: number }, r: Rect): Crop {
  const { width, height } = photo;
  if (!(finite(width, height) && width > 0 && height > 0)) return soundCrop(stored) ? stored : { x: 0, y: 0, w: 1, h: 1 };
  if (!soundCrop(stored)) return coverCrop(width, height, r.w, r.h);
  const want = r.w / r.h;
  const shape = (stored.w * width) / (stored.h * height);
  if (Math.abs(shape / want - 1) <= SHAPE_TOLERANCE) return stored;
  return fitCrop(stored, width / height, want);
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
  space: FrameSpace;
  inks: Inks;
  /** Whether a rect (in spread space) is not wholly on the other side of the fold. */
  onPage: (x0: number, x1: number) => boolean;
  /** How a text box prints: upright (absent), turned (spine text) or not at all. */
  textMode?: (text: TextBox) => 'upright' | 'turned' | 'skip';
  /** The paper is drawn as these fills instead of one over the page. */
  papers?: { rect: RectPt; color: Color }[];
}

/** Where frames may bleed and how far, in a spread's or the cover's own space. */
interface FrameSpace {
  outer: OuterTrim;
  bleed: number;
  /** The page whose fold edge is extended too (a plain page with bleed), or null. */
  fold: 'left' | 'right' | null;
  /** Where that fold is, in this space: the spread's fold unless given (a cover panel's spine edge). */
  foldX?: number;
}

/** The one border rule; `bleeds` is whether an edge reaches the top, bottom or outside trim. */
function borderRule(frame: Frame, settings: BookSettings, bleeds: boolean): boolean {
  const { on, width } = settings.border;
  return (frame.border ?? on) && Number.isFinite(width) && width > 0 && !bleeds;
}

/** What a frame prints, in its own (spread or cover) space. */
export interface PrintedFrame {
  /** The border fill, drawn under the photo; null when there is none. */
  border: { rect: Rect; width: number; color: Color } | null;
  /** The photo's rect (bleed extension included, border inset taken off) and its final crop; null when nothing prints. */
  photo: { rect: Rect; crop: Crop } | null;
  /** The caption strip (see frameParts), printed whether or not there is a photo; null with no caption. */
  caption: Rect | null;
}

function frameGeometry(settings: BookSettings, frame: Frame, photo: { width: number; height: number } | undefined, space: FrameSpace): PrintedFrame {
  const r = frame.rect;
  if (!usable(r)) return { border: null, photo: null, caption: null };
  const parts = frameParts(frame, settings.captionStyle);
  if (photo === undefined || !usable(parts.photo)) return { border: null, photo: null, caption: parts.caption };
  const border = borderRule(frame, settings, touches(r, space.outer));
  let box = extend(parts.photo, space.outer, space.bleed);
  // A border sits on the trim line; only a borderless edge runs on into the fold-side bleed.
  if (!border && space.fold !== null) box = extendFold(box, space.fold, space.bleed, space.foldX);
  const crop = placingCrop(frame.crop, photo, r);
  const b = settings.border.width;
  const shown = border ? { x: box.x + b, y: box.y + b, w: box.w - 2 * b, h: box.h - 2 * b } : box;
  return {
    border: border ? { rect: box, width: b, color: settings.border.color } : null,
    photo: usable(shown) ? { rect: shown, crop: cropFor(r, crop, shown) } : null,
    caption: parts.caption,
  };
}

function frameItems(book: Book, frame: Frame, region: Region, ctx: PrintContext, removed: ReadonlySet<string>): PrintItem[] {
  if (!holdsPhoto(frame, ctx, removed)) return [];
  const id = frame.photoId as string;
  const r = frame.rect;
  if (!region.onPage(r.x, r.x + r.w)) return [];
  const got = frameGeometry(book.settings, frame, ctx.photos.get(id), region.space);
  const items: PrintItem[] = [];
  if (got.border !== null) {
    const rect = shift(got.border.rect, region.offset);
    if (overlaps(rect, region.width, region.height)) items.push({ Fill: { rect, color: inkColor(got.border.color, region.inks) } });
  }
  if (got.photo !== null) {
    const rect = shift(got.photo.rect, region.offset);
    if (overlaps(rect, region.width, region.height)) items.push({ Photo: { path: `${PHOTO_PATH_PREFIX}${id}`, crop: { ...got.photo.crop }, rect } });
  }
  return items;
}

const ALIGN = { left: 'Left', centre: 'Centre', right: 'Right' } as const;

/**
 * The text's lines as print items. `turned` is spine text: it is laid out
 * along the box's length (spineLayoutRect) and each line is turned a quarter
 * turn clockwise about the box's centre, its anchor and its extent with it;
 * the writer turns the line about that anchor.
 */
function textItems(rect: Rect, text: string, style: TextStyle, region: Region, ctx: PrintContext, turned = false): PrintItem[] {
  if (!usable(rect) || !finite(style.size) || style.size <= 0) return [];
  const ascent = ASCENT[style.family] ?? 1;
  const color = inkColor(style.color, region.inks);
  const font = { family: style.family, bold: style.bold };
  const items: PrintItem[] = [];
  const box = turned ? spineLayoutRect(rect) : rect;
  for (const line of layoutText(box, text, style, ctx.measure).lines) {
    if (line.text.trim() === '' || !finite(line.x, line.baseline)) continue;
    const width = ctx.measure(line.text, style);
    const x0 = line.align === 'left' ? line.x : line.align === 'centre' ? line.x - width / 2 : line.x - width;
    const top = line.baseline - style.size * ascent;
    const upright = { x: x0, y: top, w: Math.max(width, EDGE), h: style.size * LINE_HEIGHT };
    const extent = turned ? turnRectClockwise(upright, rect) : upright;
    const anchor = turned ? turnClockwise({ x: line.x, y: line.baseline }, rect) : { x: line.x, y: line.baseline };
    if (!finite(anchor.x, anchor.y)) continue;
    if (!region.onPage(extent.x, extent.x + extent.w)) continue;
    if (!overlaps(shift(extent, region.offset), region.width, region.height)) continue;
    items.push({
      TextLine: {
        text: line.text,
        font,
        size: style.size,
        color,
        x: anchor.x + region.offset.x,
        baseline: anchor.y + region.offset.y,
        align: ALIGN[line.align],
        rotate: turned ? 'Clockwise90' : 'None',
      },
    });
  }
  return items;
}

/** Paper, then each frame's border and photo, then captions, then text boxes. */
function regionItems(book: Book, region: Region, ctx: PrintContext, removed: ReadonlySet<string>): PrintItem[] {
  const papers = region.papers ?? [{ rect: { x: 0, y: 0, w: region.width, h: region.height }, color: region.paper }];
  const items: PrintItem[] = papers.map((p) => ({ Fill: { rect: p.rect, color: paperColor(p.color, region.inks) } }));
  const { spread } = region;
  for (const frame of spread.frames) items.push(...frameItems(book, frame, region, ctx, removed));
  for (const frame of spread.frames) {
    // The caption strip is the frame's whether or not it holds a photo.
    if (!usable(frame.rect)) continue;
    const { caption } = frameParts(frame, book.settings.captionStyle);
    if (caption !== null) items.push(...textItems(caption, frame.caption, book.settings.captionStyle, region, ctx));
  }
  for (const text of spread.texts) {
    const how = region.textMode?.(text) ?? 'upright';
    if (how !== 'skip') items.push(...textItems(text.rect, text.text, text.style, region, ctx, how === 'turned'));
  }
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

function spreadOuter(book: Book, spreadIndex: number): OuterTrim {
  const has = pagesOf(book, spreadIndex);
  return { top: 0, bottom: TRIM, left: has.left ? 0 : null, right: has.right ? 2 * TRIM : null };
}

/** The cover's trim, in cover space (cover.ts): the origin is its top-left. */
function coverOuter(book: Book): OuterTrim {
  const { trim } = coverGeometry(spineOf(book));
  return { top: trim.y, bottom: trim.y + trim.h, left: trim.x, right: trim.x + trim.w };
}

const isSpread = (book: Book, spreadIndex: number) => Number.isInteger(spreadIndex) && spreadIndex >= 0 && spreadIndex < book.spreads.length;

/**
 * Whether a frame holding a photo draws its border. One rule: the frame asks
 * for one (`frame.border`, or the book's setting when that is null), the
 * book's border width is above 0, and no edge of the frame is on or past the
 * top, bottom or outside trim edge of its spread (the fold does not count). A
 * frame that reaches the trim has no border, whichever asked, with or without
 * bleed. `spreadIndex` outside the spreads (-1) is the cover, whose trim is
 * the one inside its wrap.
 */
export function hasBorder(book: Book, spreadIndex: number, frame: Frame): boolean {
  if (!usable(frame.rect)) return false;
  const outer = isSpread(book, spreadIndex) ? spreadOuter(book, spreadIndex) : coverOuter(book);
  return borderRule(frame, book.settings, touches(frame.rect, outer));
}

/**
 * What a frame prints on Blurb's pages, in spread space (or cover space for
 * `spreadIndex` -1), for the editor to draw exactly that: the border fill,
 * the photo rect after the bleed extension and the border inset with its
 * final crop (after any refit of a crop of the wrong shape, and the slide or
 * zoom the bleed may need), and the caption strip. `photo` is the photo's
 * upright pixel size, or undefined when the frame shows no photo (empty,
 * removed, not in the library): then only the caption strip is given.
 */
export function printedFrame(book: Book, spreadIndex: number, frame: Frame, photo: { width: number; height: number } | undefined): PrintedFrame {
  const space: FrameSpace = isSpread(book, spreadIndex)
    ? { outer: spreadOuter(book, spreadIndex), bleed: BLEED, fold: null }
    : { outer: coverOuter(book), bleed: BLURB_12.coverWrap, fold: null };
  return frameGeometry(book.settings, frame, photo, space);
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
    space: { outer: spreadOuter(book, spreadIndex), bleed: shape.bleed, fold: shape.foldBleed ? side : null },
    inks: shape.inks ?? 'blurb',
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

/** Thin black lines along the trim edges, in the bleed margin at each corner (sRGB black: the plain PDF). */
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
  return marks.filter(usable).map((rect) => ({ Fill: { rect, color: SRGB_BLACK } }));
}

/** The cover's spine: the override, else the table's (bookSpine). */
function spineOf(book: Book): number {
  return bookSpine(book).pt;
}

function coverRegion(book: Book, panel: 'front' | 'back', b: number): { region: Region; trim: RectPt } {
  const g = coverGeometry(spineOf(book));
  const p = g[panel];
  const cover = book.cover;
  const paper = (panel === 'front' ? cover.paper.right : cover.paper.left) ?? book.settings.paperColor;
  const outer = coverOuter(book);
  const region: Region = {
    spread: cover,
    paper,
    offset: { x: b - p.x, y: b - p.y },
    width: p.w + 2 * b,
    height: p.h + 2 * b,
    // The cover's own trim decides a frame's border; a frame at the panel's top,
    // bottom or outer edge runs into the page's bleed. Each panel is its own
    // sheet, so a borderless edge on the spine fold runs into the bleed too, as
    // an inner page's does at the fold.
    space: {
      outer: { ...outer, left: panel === 'back' ? outer.left : null, right: panel === 'front' ? outer.right : null },
      bleed: b,
      fold: panel === 'front' ? 'right' : 'left',
      foldX: panel === 'front' ? p.x : p.x + p.w,
    },
    inks: 'srgb',
    onPage: () => true,
    // Spine text belongs to neither board.
    textMode: (t) => (isSpineText(t, g.spine.w) ? 'skip' : 'upright'),
  };
  return { region, trim: { x: b, y: b, w: p.w, h: p.h } };
}

/**
 * Blurb's cover: one page of (1760 + spine) × 918 with the trim inset 22, the
 * back, spine and front side by side. The 22 pt wrap is the cover's bleed: a
 * frame at a trim edge runs out to the page edge; nothing extends at the
 * spine folds. Black prints as on the pages (black ink for text and lines,
 * rich black for paper). The back's paper runs to the middle of the spine and
 * the front's from there. Text on the spine prints a quarter turn clockwise,
 * reading top to bottom, when spineTextFits; otherwise it is left out (it
 * stays in the book, and the checks say why).
 */
export function blurbCoverJob(book: Book, ctx: PrintContext): PrintJob {
  const spine = spineOf(book);
  const g = coverGeometry(spine);
  const wrap = g.wrap;
  const width = g.trim.w + 2 * wrap;
  const height = g.trim.h + 2 * wrap;
  const cover = book.cover;
  const half = wrap + g.spine.x + g.spine.w / 2;
  const back = cover.paper.left ?? book.settings.paperColor;
  const front = cover.paper.right ?? book.settings.paperColor;
  const region: Region = {
    spread: cover,
    paper: front,
    offset: { x: wrap, y: wrap },
    width,
    height,
    space: { outer: coverOuter(book), bleed: wrap, fold: null },
    inks: 'blurb',
    onPage: () => true,
    textMode: (t) => (!isSpineText(t, spine) ? 'upright' : spineTextFits(spine, t.style) ? 'turned' : 'skip'),
    papers: [
      { rect: { x: 0, y: 0, w: half, h: height }, color: back },
      { rect: { x: half, y: 0, w: width - half, h: height }, color: front },
    ],
  };
  const trim: RectPt = { x: wrap, y: wrap, w: g.trim.w, h: g.trim.h };
  return { title: book.title, pages: [{ width, height, trim, items: regionItems(book, region, ctx, removedSet(book)) }] };
}

/**
 * The book without Blurb's rules: one page per book page at the trim size,
 * or with 9 pt of bleed on all four sides (a borderless frame on the fold runs
 * into the fold-side bleed too); trim marks in the bleed when asked (only with
 * bleed); the front cover panel first and the back last when asked. Black is
 * sRGB black throughout, for the plain PDF's sRGB profile.
 */
export function plainJob(book: Book, ctx: PrintContext, opts: { bleed: boolean; marks: boolean; covers: boolean }): PrintJob {
  const removed = removedSet(book);
  const b = opts.bleed ? BLEED : 0;
  // Each page is its own sheet: bleed at the fold too, and black as sRGB (the plain PDF's profile is sRGB).
  const shape: PageShape = { width: TRIM + 2 * b, height: TRIM + 2 * b, bleed: b, foldBleed: true, inks: 'srgb' };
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
