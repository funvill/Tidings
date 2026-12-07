// What the stage draws of a spread, taken from the print list so that what is
// seen is what prints. No React or DOM here: SpreadView and the page strip
// turn this into elements.
//
// printList.ts decides each frame's border, how far it is pushed into the
// bleed, how its photo and caption share it and which part of the photo
// shows (printedFrame); text is laid out by layoutText, the same function
// the print list uses. A frame across the fold comes out whole: the screen
// draws it once and clips the spread at its bleed edge.
//
// Spread space: points, the origin at the top-left of the left page's trim,
// the fold at x = 846.

import { bookSpine, COVER_INDEX, isSpineText, spineLayoutRect } from '../book/cover';
import { printedDpi } from '../book/dpi';
import { spreadPages, type Book, type Color, type Crop, type Frame, type Rect, type Spread, type TextBox, type TextStyle } from '../book/model';
import { frameParts, printedFrame } from '../book/printList';
import { layoutText, type Measure } from '../book/textLayout';

export interface DrawContext {
  /** The library's photos by id, upright pixel size. */
  photos: Map<string, { id: string; width: number; height: number }>;
  /** Photos whose file is not where it was. */
  missing: ReadonlySet<string>;
  /** Null until the book fonts are loaded: no text is drawn before then. */
  measure: Measure | null;
}

export interface TextLineDrawing {
  text: string;
  family: TextStyle['family'];
  bold: boolean;
  size: number;
  color: string;
  /** The left edge, middle or right edge of the line, by `align`. */
  x: number;
  baseline: number;
  align: 'left' | 'centre' | 'right';
}

export interface FrameDrawing {
  id: string;
  rect: Rect;
  /** Empty: no photo, or one the book does not have. Missing: the photo's file can't be found. */
  state: 'photo' | 'empty' | 'missing';
  /** The frame less its caption strip: where an empty or missing frame's box goes, so the caption shows. */
  body: Rect;
  photoId: string | null;
  /** The border colour filled behind the photo, or null when the frame prints none. */
  border: { rect: Rect; color: string } | null;
  /** Where the photo is drawn and which part of it shows there. */
  photo: { rect: Rect; crop: Crop } | null;
  captions: TextLineDrawing[];
  /** The printed resolution, or null without a photo. */
  dpi: number | null;
}

export interface TextDrawing {
  id: string;
  rect: Rect;
  lines: TextLineDrawing[];
  /**
   * Spine text: the lines are laid out along the box (spineLayoutRect) and
   * drawn turned a quarter turn clockwise about the box's centre, as print
   * turns them. False for upright text.
   */
  turned: boolean;
}

export interface SpreadDrawing {
  pages: { side: 'left' | 'right'; paper: string }[];
  frames: FrameDrawing[];
  texts: TextDrawing[];
}

// ----------------------------------------------------------------- colours

const hex = (v: number) => (Number.isFinite(v) ? Math.min(255, Math.max(0, Math.round(v))) : 0).toString(16).padStart(2, '0');
const hexColour = (r: number, g: number, b: number) => `#${hex(r)}${hex(g)}${hex(b)}`;

/**
 * A book colour as CSS. These are the book's own colours (paper, border,
 * text), data like the photos, not the interface's, so they do not come from
 * the tokens. Black ink and Blurb's rich black both look black on screen.
 */
export function cssColor(c: Color): string {
  if (c.kind === 'black') return hexColour(0, 0, 0);
  if (c.kind === 'white') return hexColour(255, 255, 255);
  return hexColour(c.r, c.g, c.b);
}

// ------------------------------------------------------------------- text

/** The lines print draws of `text` in `rect`: blank lines are not drawn. */
function lines(rect: Rect, text: string, style: TextStyle, measure: Measure | null): TextLineDrawing[] {
  if (measure === null || !(rect.w > 0 && rect.h > 0) || !(style.size > 0)) return [];
  const color = cssColor(style.color);
  return layoutText(rect, text, style, measure)
    .lines.filter((l) => l.text.trim() !== '' && Number.isFinite(l.x) && Number.isFinite(l.baseline))
    .map((l) => ({ text: l.text, family: style.family, bold: style.bold, size: style.size, color, x: l.x, baseline: l.baseline, align: l.align }));
}

// ----------------------------------------------------------------- frames

function frameState(book: Book, frame: Frame, ctx: DrawContext): FrameDrawing['state'] {
  if (frame.photoId === null || !ctx.photos.has(frame.photoId) || (book.removed ?? []).includes(frame.photoId)) return 'empty';
  return ctx.missing.has(frame.photoId) ? 'missing' : 'photo';
}

function drawFrame(book: Book, index: number, frame: Frame, ctx: DrawContext): FrameDrawing {
  const state = frameState(book, frame, ctx);
  const info = state === 'photo' && frame.photoId !== null ? ctx.photos.get(frame.photoId) : undefined;
  const printed = printedFrame(book, index, frame, info);
  const photo = printed.photo === null ? null : { rect: printed.photo.rect, crop: printed.photo.crop };
  const caption = printed.caption === null ? [] : lines(printed.caption, frame.caption, book.settings.captionStyle, ctx.measure);
  return {
    id: frame.id,
    rect: frame.rect,
    state,
    body: frameParts(frame, book.settings.captionStyle).photo,
    photoId: state === 'empty' ? null : frame.photoId,
    border: printed.border === null ? null : { rect: printed.border.rect, color: cssColor(printed.border.color) },
    photo,
    captions: caption,
    dpi: info !== undefined && photo !== null ? printedDpi(info, photo.crop, photo.rect) : null,
  };
}

function drawText(text: TextBox, ctx: DrawContext, turned = false): TextDrawing {
  const box = turned ? spineLayoutRect(text.rect) : text.rect;
  return { id: text.id, rect: text.rect, lines: lines(box, text.text, text.style, ctx.measure), turned };
}

/**
 * Everything the stage draws of spread `index`: its pages' paper, its frames
 * and its text boxes, in order. The cover (COVER_INDEX) has the back as its
 * left page and the front as its right, and its spine text turned.
 */
export function drawSpread(book: Book, index: number, ctx: DrawContext): SpreadDrawing {
  if (index === COVER_INDEX) {
    const cover = book.cover;
    const spine = bookSpine(book).pt;
    const paper = (side: 'left' | 'right') => cssColor(cover.paper[side] ?? book.settings.paperColor);
    return {
      pages: [
        { side: 'left', paper: paper('left') },
        { side: 'right', paper: paper('right') },
      ],
      frames: cover.frames.map((f) => drawFrame(book, index, f, ctx)),
      texts: cover.texts.map((t) => drawText(t, ctx, isSpineText(t, spine))),
    };
  }
  const spread = book.spreads[index];
  if (spread === undefined) return { pages: [], frames: [], texts: [] };
  const { left, right } = spreadPages(book, index);
  const paper = (side: 'left' | 'right') => cssColor(spread.paper[side] ?? book.settings.paperColor);
  const pages: SpreadDrawing['pages'] = [];
  if (left !== null) pages.push({ side: 'left', paper: paper('left') });
  if (right !== null) pages.push({ side: 'right', paper: paper('right') });
  return {
    pages,
    frames: spread.frames.map((f) => drawFrame(book, index, f, ctx)),
    texts: spread.texts.map((t) => drawText(t, ctx)),
  };
}

// ------------------------------------------------------------------ strip

interface Kept {
  settings: Book['settings'];
  removed: Book['removed'];
  first: boolean;
  last: boolean;
  ctx: DrawContext;
  drawing: SpreadDrawing;
}

const kept = new WeakMap<Spread, Kept>();

/**
 * The drawing of a spread for the page strip, kept while the spread, the
 * book's settings, its removed photos, its place at either end and the
 * context are unchanged, so scrolling the strip draws nothing again.
 */
export function stripDrawing(book: Book, index: number, ctx: DrawContext): SpreadDrawing {
  const spread = book.spreads[index];
  if (spread === undefined) return { pages: [], frames: [], texts: [] };
  const first = index === 0;
  const last = index === book.spreads.length - 1;
  const old = kept.get(spread);
  if (
    old !== undefined &&
    old.settings === book.settings &&
    old.removed === book.removed &&
    old.first === first &&
    old.last === last &&
    old.ctx === ctx
  ) {
    return old.drawing;
  }
  const drawing = drawSpread(book, index, ctx);
  kept.set(spread, { settings: book.settings, removed: book.removed, first, last, ctx, drawing });
  return drawing;
}
