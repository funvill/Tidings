// Page layouts: named arrangements of photo frames and text places, as
// fractions of a box, and the code that turns one into frames on a spread.
// No React, DOM or Tauri in here. All lengths are in points, in spread space.

import { BLURB_12 } from './blurb';
import type { BookSettings, Frame, Rect, Spread, TextBox } from './model';

/** Fractions of the layout's box. */
export interface FracRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LayoutText {
  rect: FracRect;
  role: 'footer' | 'heading' | 'column';
}

export interface LayoutDef {
  id: string;
  name: string;
  scope: 'page' | 'spread';
  /** The box is the page out to the bleed edge; otherwise the trim inset by the book's margin. */
  bleed: boolean;
  frames: FracRect[];
  /** Each frame leaves room under it for a caption. */
  captions: boolean;
  texts: LayoutText[];
  builtIn: boolean;
}

type Side = 'left' | 'right' | 'spread';

const FOLD = BLURB_12.trim;
const EDGE = 1e-6;
/** A caption or footer line is this many times the caption size tall. */
const LINE = 1.6;
/** The footer strip of the built-in layouts, for the default 9 pt caption on the default 774 pt box. */
const FOOTER = (9 * LINE) / (BLURB_12.trim - 2 * 36);

// ---------------------------------------------------------------- the gallery

const whole: FracRect = { x: 0, y: 0, w: 1, h: 1 };

/** Rows of equal cells; `perRow[i]` is how many cells row i has, inside `area`. */
function rows(perRow: number[], area: FracRect = whole): FracRect[] {
  const out: FracRect[] = [];
  const h = area.h / perRow.length;
  perRow.forEach((count, row) => {
    for (let col = 0; col < count; col++) {
      out.push({ x: area.x + (area.w * col) / count, y: area.y + h * row, w: area.w / count, h });
    }
  });
  return out;
}

function grid(cols: number, rowCount: number, area: FracRect = whole): FracRect[] {
  return rows(Array<number>(rowCount).fill(cols), area);
}

/** The area above a footer strip. */
const aboveFooter: FracRect = { x: 0, y: 0, w: 1, h: 1 - FOOTER };
const footerText: LayoutText = { rect: { x: 0, y: 1 - FOOTER, w: 1, h: FOOTER }, role: 'footer' };

function def(id: string, name: string, frames: FracRect[], extra: Partial<LayoutDef> = {}): LayoutDef {
  return { id, name, scope: 'page', bleed: false, frames, captions: false, texts: [], builtIn: true, ...extra };
}

export const BUILT_IN_LAYOUTS: LayoutDef[] = [
  def('large', 'One large photo', [whole]),
  def('full-page', 'Full page', [whole], { bleed: true }),
  def('side-by-side', 'Two side by side', grid(2, 1)),
  def('three', 'Three photos', rows([1, 2])),
  def('grid-2x2', '2 × 2 grid', grid(2, 2)),
  def(
    'mixed-2x2-text',
    'Mixed 2 × 2 with caption line',
    [
      { x: 0, y: 0, w: 2 / 3, h: aboveFooter.h / 2 },
      { x: 2 / 3, y: 0, w: 1 / 3, h: aboveFooter.h / 2 },
      { x: 0, y: aboveFooter.h / 2, w: 1 / 3, h: aboveFooter.h / 2 },
      { x: 1 / 3, y: aboveFooter.h / 2, w: 2 / 3, h: aboveFooter.h / 2 },
    ],
    { texts: [footerText] },
  ),
  def('five', 'Five photos', rows([2, 3])),
  def('grid-2x3', '2 × 3 grid', grid(2, 3)),
  def('grid-3x2-text', '3 × 2 grid with caption line', grid(3, 2, aboveFooter), { texts: [footerText] }),
  def('seven', 'Seven photos', rows([3, 4])),
  def('eight', 'Eight photos', grid(2, 4)),
  def('grid-5x5-text', '5 × 5 grid with caption line', grid(5, 5, aboveFooter), { texts: [footerText] }),
  def('captions-5x4', '5 × 4 grid with a caption under each photo', grid(5, 4, aboveFooter), {
    captions: true,
    texts: [footerText],
  }),
  def('grid-9x9-text', '9 × 9 grid with caption line', grid(9, 9, aboveFooter), { texts: [footerText] }),
  def('text-two-columns', 'Heading and two text columns', [], {
    texts: [
      { rect: { x: 0, y: 0, w: 1, h: 0.1 }, role: 'heading' },
      { rect: { x: 0, y: 0.13, w: 0.485, h: 0.87 }, role: 'column' },
      { rect: { x: 0.515, y: 0.13, w: 0.485, h: 0.87 }, role: 'column' },
    ],
  }),
  def('spread-full', 'Full spread', [whole], { scope: 'spread', bleed: true }),
  def('spread-4x4', '4 × 4 grid on each page', grid(8, 4), { scope: 'spread' }),
  def(
    'spread-full-with-four',
    'Full spread with four on the left',
    [whole, ...grid(2, 2, { x: 0.04, y: 0.08, w: 0.42, h: 0.84 })],
    { scope: 'spread', bleed: true },
  ),
];

// ------------------------------------------------------------------ the boxes

/** The box a layout's fractions are taken of. `onlyPage` is the one page of a first or last spread. */
export function layoutBox(side: Side, def: LayoutDef, settings: BookSettings, onlyPage: 'left' | 'right' | null): Rect {
  const page = side === 'spread' && onlyPage !== null ? onlyPage : side;
  const { bleed } = BLURB_12;
  const inset = settings.margin;
  const trim = FOLD;
  if (def.bleed) {
    const y = -bleed;
    const h = trim + 2 * bleed;
    if (page === 'left') return { x: -bleed, y, w: trim + bleed, h };
    if (page === 'right') return { x: trim, y, w: trim + bleed, h };
    return { x: -bleed, y, w: 2 * trim + 2 * bleed, h };
  }
  const h = trim - 2 * inset;
  if (page === 'left') return { x: inset, y: inset, w: trim - 2 * inset, h };
  if (page === 'right') return { x: trim + inset, y: inset, w: trim - 2 * inset, h };
  return { x: inset, y: inset, w: 2 * trim - 2 * inset, h };
}

/** Is this frame or text on that side of the fold? Spread layouts' frames that cross the fold are on both pages. */
function onSide(rect: Rect, side: Side): boolean {
  if (side === 'spread') return true;
  const centre = rect.x + rect.w / 2;
  if (side === 'left' ? centre < FOLD : centre >= FOLD) return true;
  return rect.x < FOLD - 1 && rect.x + rect.w > FOLD + 1;
}

function textOnSide(rect: Rect, side: Side): boolean {
  if (side === 'spread') return true;
  const centre = rect.x + rect.w / 2;
  return side === 'left' ? centre < FOLD : centre >= FOLD;
}

// ------------------------------------------------------------------ applying

/** The frame a fractional cell becomes: the book's gap is split between neighbours, and a caption keeps its room. */
function frameRect(f: FracRect, box: Rect, gap: number, captionSpace: number): Rect {
  const half = gap / 2;
  const left = f.x > EDGE ? half : 0;
  const top = f.y > EDGE ? half : 0;
  const right = f.x + f.w < 1 - EDGE ? half : 0;
  const bottom = f.y + f.h < 1 - EDGE ? half : 0;
  return {
    x: box.x + f.x * box.w + left,
    y: box.y + f.y * box.h + top,
    w: f.w * box.w - left - right,
    h: f.h * box.h - top - bottom - captionSpace,
  };
}

function fracRect(r: Rect, box: Rect): FracRect {
  return { x: (r.x - box.x) / box.w, y: (r.y - box.y) / box.h, w: r.w / box.w, h: r.h / box.h };
}

/** The inverse of frameRect. An edge off the box's edge was shrunk by half the gap. */
function cellOf(frame: Frame, box: Rect, gap: number): FracRect {
  const half = gap / 2;
  const r = { ...frame.rect, h: frame.rect.h + (frame.captionSpace ?? 0) };
  const onEdge = (a: number, b: number) => Math.abs(a - b) < 1e-4;
  const left = onEdge(r.x, box.x) ? 0 : half;
  const top = onEdge(r.y, box.y) ? 0 : half;
  const right = onEdge(r.x + r.w, box.x + box.w) ? 0 : half;
  const bottom = onEdge(r.y + r.h, box.y + box.h) ? 0 : half;
  return fracRect({ x: r.x - left, y: r.y - top, w: r.w + left + right, h: r.h + top + bottom }, box);
}

function readingOrder(a: Frame, b: Frame): number {
  return a.rect.y - b.rect.y || a.rect.x - b.rect.x;
}

function textStyleFor(role: LayoutText['role'], settings: BookSettings): TextBox['style'] {
  if (role === 'footer') return { ...settings.captionStyle };
  if (role === 'heading') return { ...settings.textStyle, bold: true, size: settings.textStyle.size * 2 };
  return { ...settings.textStyle };
}

/**
 * Replaces the frames and layout text boxes on one side with the layout's.
 * The photos that were there fill the new frames in reading order with their
 * crops reset, and captions travel with them. Photos that do not fit are
 * returned in `unplaced`. Free text boxes are left alone. Sets `layoutId`;
 * `editedByHand` is the caller's to set. `onlyPage` is the one page of a first
 * or last spread, for a spread layout.
 */
export function applyLayout(
  spread: Spread,
  side: Side,
  layout: LayoutDef,
  settings: BookSettings,
  onlyPage: 'left' | 'right' | null = null,
): { unplaced: string[] } {
  const target: Side = layout.scope === 'spread' ? 'spread' : side;
  const box = layoutBox(target, layout, settings, onlyPage);

  const leaving = spread.frames.filter((f) => onSide(f.rect, target));
  const photos = leaving
    .filter((f) => f.photoId !== null)
    .sort(readingOrder)
    .map((f) => ({ photoId: f.photoId as string, caption: f.caption }));
  const captionSpace = layout.captions ? settings.captionStyle.size * LINE : 0;

  const frames: Frame[] = layout.frames.map((cell, i) => ({
    id: crypto.randomUUID(),
    rect: frameRect(cell, box, settings.gap, captionSpace),
    photoId: photos[i]?.photoId ?? null,
    crop: null,
    caption: photos[i]?.caption ?? '',
    border: null,
    captionSpace,
  }));
  const unplaced = photos.slice(layout.frames.length).map((p) => p.photoId);

  const oldTexts = spread.texts.filter((t) => t.role !== 'free' && textOnSide(t.rect, target));
  const used = new Map<string, number>();
  const texts: TextBox[] = layout.texts.map((place) => {
    const nth = used.get(place.role) ?? 0;
    used.set(place.role, nth + 1);
    const before = oldTexts.filter((t) => t.role === place.role)[nth];
    return {
      id: crypto.randomUUID(),
      rect: {
        x: box.x + place.rect.x * box.w,
        y: box.y + place.rect.y * box.h,
        w: place.rect.w * box.w,
        h: place.rect.h * box.h,
      },
      text: before?.text ?? '',
      style: textStyleFor(place.role, settings),
      role: place.role,
    };
  });

  const gone = new Set(leaving);
  const goneTexts = new Set(oldTexts);
  spread.frames = [...spread.frames.filter((f) => !gone.has(f)), ...frames];
  spread.texts = [...spread.texts.filter((t) => !goneTexts.has(t)), ...texts];
  spread.layoutId = layout.id;
  return { unplaced };
}

// ------------------------------------------------------------------ choosing

/** The layouts with exactly `count` frames, in the order given. */
export function layoutsFor(count: number, scope: 'page' | 'spread', all: LayoutDef[]): LayoutDef[] {
  return all.filter((d) => d.scope === scope && d.frames.length === count);
}

/**
 * The next layout with the same number of frames as the side has now,
 * cycling; null when there is no other. It does not change the spread.
 */
export function shuffleLayout(spread: Spread, side: Side, all: LayoutDef[], settings: BookSettings): LayoutDef | null {
  void settings;
  const count = spread.frames.filter((f) => onSide(f.rect, side)).length;
  const candidates = layoutsFor(count, side === 'spread' ? 'spread' : 'page', all);
  const at = candidates.findIndex((d) => d.id === spread.layoutId);
  const next = candidates[(at + 1) % candidates.length];
  if (next === undefined || next.id === spread.layoutId) return null;
  return next;
}

// ---------------------------------------------------------------- saving one

/** A layout made from what is on a side now: the inverse of applyLayout. */
export function layoutFromPage(
  spread: Spread,
  side: Side,
  name: string,
  settings: BookSettings,
  onlyPage: 'left' | 'right' | null = null,
): LayoutDef {
  const frames = spread.frames.filter((f) => onSide(f.rect, side));
  const texts = spread.texts.filter((t) => t.role !== 'free' && textOnSide(t.rect, side));
  const bleed = frames.some(
    (f) => f.rect.x < -EDGE || f.rect.y < -EDGE || f.rect.y + f.rect.h > FOLD + EDGE || f.rect.x + f.rect.w > 2 * FOLD + EDGE,
  );
  const scope = side === 'spread' ? 'spread' : 'page';
  const draft: LayoutDef = {
    id: `saved-${crypto.randomUUID()}`,
    name,
    scope,
    bleed,
    frames: [],
    captions: frames.some((f) => (f.captionSpace ?? 0) > 0),
    texts: [],
    builtIn: false,
  };
  const box = layoutBox(side, draft, settings, onlyPage);
  draft.frames = frames.map((f) => cellOf(f, box, settings.gap));
  draft.texts = texts.flatMap((t) =>
    t.role === 'free' ? [] : [{ rect: fracRect(t.rect, box), role: t.role }],
  );
  return draft;
}
