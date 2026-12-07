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
  /**
   * Lines of footer at the foot of the box, each as tall as a caption line
   * (the book's caption size x 1.6). The frames then fill the box above the
   * strip, and the layout's `footer` text is placed in it; that text's own
   * rect is only nominal. Absent is none.
   */
  footerLines?: number;
  /**
   * A spread layout whose frames are fractions of the two pages side by side
   * (x 0..0.5 is the left page, 0.5..1 the right), each taken of its own page's
   * box, so the fold gets a margin on each side. Absent is one box across.
   */
  pageHalves?: boolean;
}

type Side = 'left' | 'right' | 'spread';

/** The layout id of a spread that is only blank padding: no frames. */
export const BLANK_LAYOUT = 'blank-page';

const FOLD = BLURB_12.trim;
const EDGE = 1e-6;
/** A caption or footer line is this many times the caption size tall. */
const LINE = 1.6;
/** Where a footer text sits in a layout with a footer strip. Nominal: the strip's real height comes from the book's caption size. */
const FOOTER_NOMINAL: FracRect = { x: 0, y: 0.98, w: 1, h: 0.02 };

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

const footerText: LayoutText = { rect: FOOTER_NOMINAL, role: 'footer' };
const withFooter = { texts: [footerText], footerLines: 1 };

/** Columns of equal cells; `perColumn[i]` is how many cells column i has, inside `area`. */
function columns(perColumn: number[], area: FracRect = whole): FracRect[] {
  const out: FracRect[] = [];
  const w = area.w / perColumn.length;
  perColumn.forEach((count, col) => {
    for (let row = 0; row < count; row++) {
      out.push({ x: area.x + w * col, y: area.y + (area.h * row) / count, w, h: area.h / count });
    }
  });
  return out;
}

function def(id: string, name: string, frames: FracRect[], extra: Partial<LayoutDef> = {}): LayoutDef {
  return { id, name, scope: 'page', bleed: false, frames, captions: false, texts: [], builtIn: true, ...extra };
}

export const BUILT_IN_LAYOUTS: LayoutDef[] = [
  def('large', 'One large photo', [whole]),
  def('full-page', 'Full page', [whole], { bleed: true }),
  def('side-by-side', 'Two side by side', grid(2, 1)),
  def('two-stacked', 'Two stacked', grid(1, 2)),
  def('landscape-portrait', 'A wide photo beside a tall one', [
    { x: 0, y: 0.3, w: 0.6, h: 0.4 },
    { x: 0.6, y: 0.2, w: 0.4, h: 0.6 },
  ]),
  def('three', 'Three photos', rows([1, 2])),
  def('three-tall', 'A tall photo beside two', [{ x: 0, y: 0, w: 0.5, h: 1 }, ...grid(1, 2, { x: 0.5, y: 0, w: 0.5, h: 1 })]),
  def('grid-2x2', '2 × 2 grid', grid(2, 2)),
  def(
    'mixed-2x2-text',
    'Mixed 2 × 2 with caption line',
    [
      { x: 0, y: 0, w: 2 / 3, h: 0.5 },
      { x: 2 / 3, y: 0, w: 1 / 3, h: 0.5 },
      { x: 0, y: 0.5, w: 1 / 3, h: 0.5 },
      { x: 1 / 3, y: 0.5, w: 2 / 3, h: 0.5 },
    ],
    withFooter,
  ),
  def('five', 'Five photos', rows([2, 3])),
  def('five-side', 'Five photos on their side', columns([2, 3])),
  def('five-mixed', 'Two wide over three tall', rows([2, 3]).map((c, i) => (i < 2 ? { ...c, h: 0.35 } : { ...c, y: 0.35, h: 0.65 }))),
  def('grid-2x3', '2 × 3 grid', grid(2, 3)),
  def('grid-3x2-text', '3 × 2 grid with caption line', grid(3, 2), withFooter),
  def('six-four-wide', 'Six photos, four wide and two tall', [
    ...grid(2, 1, { x: 0, y: 0, w: 0.6, h: 0.6 }),
    ...grid(1, 2, { x: 0.6, y: 0, w: 0.4, h: 0.6 }),
    ...grid(2, 1, { x: 0, y: 0.6, w: 1, h: 0.4 }),
  ]),
  def('six-three-wide', 'Six photos, three wide and three tall', [
    ...grid(3, 1, { x: 0, y: 0, w: 1, h: 0.5 }),
    { x: 0, y: 0.5, w: 2 / 3, h: 0.5 },
    ...grid(1, 2, { x: 2 / 3, y: 0.5, w: 1 / 3, h: 0.5 }),
  ]),
  def('six-two-wide', 'Six photos, two wide and four tall', [...grid(2, 1, { x: 0, y: 0, w: 1, h: 0.4 }), ...grid(4, 1, { x: 0, y: 0.4, w: 1, h: 0.6 })]),
  def('seven', 'Seven photos', rows([3, 4])),
  def('seven-side', 'Seven photos on their side', columns([3, 4])),
  def('seven-mixed', 'Three tall over four wide', [...grid(3, 1, { x: 0, y: 0, w: 1, h: 0.4 }), ...grid(2, 2, { x: 0, y: 0.4, w: 1, h: 0.6 })]),
  def('eight', 'Eight photos', grid(2, 4)),
  def('eight-tall', 'Eight tall photos', grid(4, 2)),
  // Plain grids with no caption line, so the dense setting reaches 9 or more a page with the line off.
  // Ten and eleven keep the counts 1 to 12 without a gap, so a dense page is never dealt a count no layout has.
  def('grid-3x3', '3 × 3 grid', grid(3, 3)),
  def('ten', 'Ten photos', rows([3, 4, 3])),
  def('eleven', 'Eleven photos', rows([4, 3, 4])),
  def('grid-3x4', '3 × 4 grid', grid(3, 4)),
  def('grid-4x3', '4 × 3 grid', grid(4, 3)),
  // Thirteen to fifteen close the gap below sixteen, so a page a target packs past twelve is never dealt a count no layout has.
  def('thirteen', 'Thirteen photos', rows([4, 5, 4])),
  def('fourteen', 'Fourteen photos', rows([5, 4, 5])),
  def('grid-5x3', '5 × 3 grid', grid(5, 3)),
  def('grid-4x4', '4 × 4 grid', grid(4, 4)),
  def('grid-5x5-text', '5 × 5 grid with caption line', grid(5, 5), withFooter),
  def('captions-5x4', '5 × 4 grid with a caption under each photo', grid(5, 4), {
    captions: true,
    ...withFooter,
  }),
  def('grid-9x9-text', '9 × 9 grid with caption line', grid(9, 9), withFooter),
  def('text-two-columns', 'Heading and two text columns', [], {
    texts: [
      { rect: { x: 0, y: 0, w: 1, h: 0.1 }, role: 'heading' },
      { rect: { x: 0, y: 0.13, w: 0.485, h: 0.87 }, role: 'column' },
      { rect: { x: 0.515, y: 0.13, w: 0.485, h: 0.87 }, role: 'column' },
    ],
  }),
  def('spread-full', 'Full spread', [whole], { scope: 'spread', bleed: true }),
  def('spread-4x4', '4 × 4 grid on each page', grid(8, 4), { scope: 'spread', pageHalves: true }),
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

/**
 * A page of its own size and place, in place of a spread's page: a cover
 * panel. `page` is its trim; `holds` says which items are on it.
 */
export interface LayoutArea {
  page: Rect;
  holds: (r: Rect) => boolean;
}

/** The box a page layout's fractions are taken of in an area: its trim for a bleed layout, else the trim inset by the margin. */
function areaBox(area: LayoutArea, def: LayoutDef, settings: BookSettings): Rect {
  const p = area.page;
  if (def.bleed) return { ...p };
  const m = settings.margin;
  return { x: p.x + m, y: p.y + m, w: p.w - 2 * m, h: p.h - 2 * m };
}

/** Is this frame or text on that side of the fold? Spread layouts' frames that cross the fold are on both pages. */
export function onSide(rect: Rect, side: Side): boolean {
  if (side === 'spread') return true;
  const centre = rect.x + rect.w / 2;
  if (side === 'left' ? centre < FOLD : centre >= FOLD) return true;
  return rect.x < FOLD - 1 && rect.x + rect.w > FOLD + 1;
}

/** Is this layout text on that side? Its centre decides. */
export function textOnSide(rect: Rect, side: Side): boolean {
  if (side === 'spread') return true;
  const centre = rect.x + rect.w / 2;
  return side === 'left' ? centre < FOLD : centre >= FOLD;
}

// ------------------------------------------------------------------ applying

/** The frame a fractional cell becomes: the book's gap is split between neighbours, and a caption keeps its room. */
function frameRect(cell: FracRect, box: Rect, gap: number, captionSpace: number, scale: number): Rect {
  const f = { ...cell, y: cell.y * scale, h: cell.h * scale };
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

/** The part of a cell inside its box (a frame placed partly in the margin is pulled in); null when none is. */
function insideBox(c: FracRect): FracRect | null {
  const x = Math.max(0, c.x);
  const y = Math.max(0, c.y);
  const w = Math.min(1, c.x + c.w) - x;
  const h = Math.min(1, c.y + c.h) - y;
  return w > EDGE && h > EDGE ? { x, y, w, h } : null;
}

/** The inverse of frameRect, in the cell's own box. An edge off the box's edge was shrunk by half the gap. */
function cellOf(frame: Frame, box: Rect, gap: number, scale: number): FracRect {
  const half = gap / 2;
  const r = { ...frame.rect, h: frame.rect.h + (frame.captionSpace ?? 0) };
  const onEdge = (a: number, b: number) => Math.abs(a - b) < 1e-4;
  const left = onEdge(r.x, box.x) ? 0 : half;
  const top = onEdge(r.y, box.y) ? 0 : half;
  const right = onEdge(r.x + r.w, box.x + box.w) ? 0 : half;
  const bottom = onEdge(r.y + r.h, box.y + box.h) ? 0 : half;
  const f = fracRect({ x: r.x - left, y: r.y - top, w: r.w + left + right, h: r.h + top + bottom }, box);
  return { x: f.x, y: f.y / scale, w: f.w, h: f.h / scale };
}

/** The box a cell is taken of, and the cell in that box's own fractions. */
function placeCell(cell: FracRect, layout: LayoutDef, box: Rect, settings: BookSettings): { box: Rect; cell: FracRect } {
  if (!layout.pageHalves) return { box, cell };
  const rightHalf = cell.x + cell.w / 2 >= 0.5;
  const offset = rightHalf ? 0.5 : 0;
  return {
    box: layoutBox(rightHalf ? 'right' : 'left', layout, settings, null),
    cell: { x: (cell.x - offset) * 2, y: cell.y, w: cell.w * 2, h: cell.h },
  };
}

/** The strip at the foot of a box for the layout's footer lines, in points. */
function footerHeight(layout: Pick<LayoutDef, 'footerLines'>, settings: BookSettings): number {
  return (layout.footerLines ?? 0) * settings.captionStyle.size * LINE;
}

/** What the frames' fractions are squeezed to, to leave the footer strip. */
function footerScale(layout: Pick<LayoutDef, 'footerLines'>, box: Rect, settings: BookSettings): number {
  return 1 - footerHeight(layout, settings) / box.h;
}

/** Frames in reading order: rows top to bottom (frames within 1 pt of a row's first share it), then left to right. */
export function inReadingOrder<F extends Pick<Frame, 'rect'>>(frames: F[]): F[] {
  const byY = [...frames].sort((a, b) => a.rect.y - b.rect.y);
  const out: F[] = [];
  let row: F[] = [];
  let rowY = 0;
  const flush = () => out.push(...row.sort((a, b) => a.rect.x - b.rect.x));
  for (const f of byY) {
    if (row.length > 0 && f.rect.y - rowY > 1) {
      flush();
      row = [];
    }
    if (row.length === 0) rowY = f.rect.y;
    row.push(f);
  }
  flush();
  return out;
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
  area?: LayoutArea,
): { unplaced: string[] } {
  if (layout.scope === 'spread' && (onlyPage !== null || area !== undefined)) {
    throw new Error(`The layout "${layout.name}" spans a spread and cannot be applied to a single-page spread`);
  }
  const target: Side = layout.scope === 'spread' ? 'spread' : side;
  const box = area === undefined ? layoutBox(target, layout, settings, onlyPage) : areaBox(area, layout, settings);
  const here = (r: Rect) => (area === undefined ? onSide(r, target) : area.holds(r));
  const textHere = (r: Rect) => (area === undefined ? textOnSide(r, target) : area.holds(r));

  const leaving = spread.frames.filter((f) => here(f.rect));
  const photos = inReadingOrder(leaving.filter((f) => f.photoId !== null)).map((f) => ({
    photoId: f.photoId as string,
    caption: f.caption,
    border: f.border,
  }));
  const captionSpace = layout.captions ? settings.captionStyle.size * LINE : 0;

  const frames: Frame[] = layout.frames.map((fraction, i) => {
    const placed = placeCell(fraction, layout, box, settings);
    return {
      id: crypto.randomUUID(),
      rect: frameRect(placed.cell, placed.box, settings.gap, captionSpace, footerScale(layout, placed.box, settings)),
      photoId: photos[i]?.photoId ?? null,
      crop: null,
      caption: photos[i]?.caption ?? '',
      border: photos[i]?.border ?? null,
      captionSpace,
    };
  });
  const unplaced = photos.slice(layout.frames.length).map((p) => p.photoId);

  const oldTexts = spread.texts.filter((t) => t.role !== 'free' && textHere(t.rect));
  const used = new Map<string, number>();
  const texts: TextBox[] = layout.texts.map((place) => {
    const nth = used.get(place.role) ?? 0;
    used.set(place.role, nth + 1);
    const before = oldTexts.filter((t) => t.role === place.role)[nth];
    const strip = place.role === 'footer' && nth === 0 && layout.footerLines !== undefined;
    const rect = strip
      ? { x: box.x, y: box.y + box.h - footerHeight(layout, settings), w: box.w, h: footerHeight(layout, settings) }
      : {
          x: box.x + place.rect.x * box.w,
          y: box.y + place.rect.y * box.h,
          w: place.rect.w * box.w,
          h: place.rect.h * box.h,
        };
    return {
      id: crypto.randomUUID(),
      rect,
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
export function layoutsFor(
  count: number,
  scope: 'page' | 'spread',
  all: LayoutDef[],
  onlyPage: 'left' | 'right' | null = null,
): LayoutDef[] {
  if (scope === 'spread' && onlyPage !== null) return [];
  return all.filter((d) => d.scope === scope && d.frames.length === count);
}

/**
 * The next layout with the same number of frames as the side has now,
 * cycling; null when there is no other. It does not change the spread.
 */
export function shuffleLayout(
  spread: Spread,
  side: Side,
  all: LayoutDef[],
  settings: BookSettings,
  onlyPage: 'left' | 'right' | null = null,
): LayoutDef | null {
  void settings;
  if (side === 'spread' && onlyPage !== null) return null;
  const count = spread.frames.filter((f) => onSide(f.rect, side)).length;
  const candidates = layoutsFor(count, side === 'spread' ? 'spread' : 'page', all, onlyPage);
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
  if (side === 'spread' && onlyPage !== null) {
    throw new Error('A layout cannot be saved from the single page of a first or last spread as a spread layout');
  }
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
  const whole = layoutBox(side, draft, settings, null);
  // Two grids that never cross the fold are each taken of their own page.
  const entirelyOnAPage = (f: Frame) => f.rect.x + f.rect.w <= FOLD + EDGE || f.rect.x >= FOLD - EDGE;
  const halves =
    side === 'spread' &&
    frames.length > 0 &&
    frames.every(entirelyOnAPage) &&
    frames.some((f) => f.rect.x < FOLD) &&
    frames.some((f) => f.rect.x >= FOLD);
  if (halves) draft.pageHalves = true;

  // A footer text that fills the foot of the box is a strip the frames stop above.
  const strip = footerHeight({ footerLines: 1 }, settings);
  const footer = texts.find((t) => t.role === 'footer');
  const hasStrip =
    !halves &&
    footer !== undefined &&
    Math.abs(footer.rect.h - strip) < 1e-4 &&
    Math.abs(footer.rect.y + footer.rect.h - (whole.y + whole.h)) < 1e-4 &&
    Math.abs(footer.rect.x - whole.x) < 1e-4 &&
    Math.abs(footer.rect.w - whole.w) < 1e-4;
  if (hasStrip) draft.footerLines = 1;

  draft.frames = frames
    .map((f) => {
      if (!halves) return cellOf(f, whole, settings.gap, footerScale(draft, whole, settings));
      const rightHalf = f.rect.x + f.rect.w / 2 >= FOLD;
      const page = layoutBox(rightHalf ? 'right' : 'left', draft, settings, null);
      const local = cellOf(f, page, settings.gap, 1);
      return { x: local.x / 2 + (rightHalf ? 0.5 : 0), y: local.y, w: local.w / 2, h: local.h };
    })
    .map(insideBox)
    .filter((c): c is FracRect => c !== null);
  draft.texts = texts.flatMap((t) => {
    const rect = hasStrip && t === footer ? FOOTER_NOMINAL : insideBox(fracRect(t.rect, whole));
    return rect === null ? [] : [{ rect, role: t.role as LayoutText['role'] }];
  });
  return draft;
}
