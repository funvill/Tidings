// Where things are on the spread, for the pointer. No React or DOM here: the
// stage passes in the client rect it measured. Spread space is points with
// the origin at the left page's trim corner (see space.ts).

import { bookSpine, coverGeometry, COVER_INDEX, spreadAt } from "../book/cover";
import { boundsFor, framesOn } from "../book/edit";
import { spreadPages, type Book, type Frame, type Rect, type Spread } from "../book/model";
import { BLEED, bleedBox, FOLD, TRIM } from "./space";

export interface Point {
  x: number;
  y: number;
}

/**
 * A client (viewport) position as a point in spread space. `spreadBox` is
 * the client rect of the `.td-spread` element: it already moves as the stage
 * scrolls, and the element draws the bleed margin before the trim corner, so
 * the point is the distance from it over the zoom, less the bleed.
 */
export function clientToSpread(client: Point, spreadBox: { left: number; top: number }, zoom: number, margin: number = BLEED): Point {
  const z = zoom > 0 ? zoom : 1;
  return { x: (client.x - spreadBox.left) / z - margin, y: (client.y - spreadBox.top) / z - margin };
}

/** A spread point as a client position: the inverse of clientToSpread. `margin` is the cover's wrap on the cover. */
export function spreadToClient(pt: Point, spreadBox: { left: number; top: number }, zoom: number, margin: number = BLEED): Point {
  return { x: spreadBox.left + (pt.x + margin) * zoom, y: spreadBox.top + (pt.y + margin) * zoom };
}

// ---------------------------------------------------------------- hit tests

/** A page with its bleed, or on the cover a panel with the wrap round it, in the space of view index `index`. */
export function pageBox(book: Book, index: number, side: "left" | "right"): Rect {
  if (index !== COVER_INDEX) return bleedBox(side);
  const g = coverGeometry(bookSpine(book).pt);
  const p = side === "left" ? g.back : g.front;
  return { x: p.x - (side === "left" ? g.wrap : 0), y: -g.wrap, w: p.w + g.wrap, h: p.h + 2 * g.wrap };
}

const inside = (r: Rect, p: Point) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
const touches = (a: Rect, b: Rect) => a.x <= b.x + b.w && a.x + a.w >= b.x && a.y <= b.y + b.h && a.y + a.h >= b.y;

/**
 * The page of spread `index` under a point, its bleed included, or null off
 * the pages it has. On the cover the back is 'left' and the front 'right',
 * split at the middle of the spine, the wrap included.
 */
export function sideAt(book: Book, index: number, pt: Point): "left" | "right" | null {
  if (index === COVER_INDEX) {
    const b = boundsFor(book, index);
    if (!inside(b, pt)) return null;
    const g = coverGeometry(bookSpine(book).pt);
    return pt.x < g.spine.x + g.spine.w / 2 ? "left" : "right";
  }
  const { left, right } = spreadPages(book, index);
  if (left !== null && pt.x < FOLD && inside(bleedBox("left"), pt)) return "left";
  if (right !== null && pt.x >= FOLD && inside(bleedBox("right"), pt)) return "right";
  return null;
}

export type Hit = { kind: "frame"; id: string } | { kind: "text"; id: string } | { kind: "paper"; side: "left" | "right" } | { kind: "outside" };

/** What is under a point: the topmost text box, else the topmost frame (later ones are drawn above), else the paper. */
export function hitTest(book: Book, index: number, pt: Point): Hit {
  const spread = spreadAt(book, index);
  if (spread === undefined) return { kind: "outside" };
  for (let i = spread.texts.length - 1; i >= 0; i--) {
    const t = spread.texts[i] as Spread["texts"][number];
    if (inside(t.rect, pt)) return { kind: "text", id: t.id };
  }
  for (let i = spread.frames.length - 1; i >= 0; i--) {
    const f = spread.frames[i] as Frame;
    if (inside(f.rect, pt)) return { kind: "frame", id: f.id };
  }
  const side = sideAt(book, index, pt);
  return side === null ? { kind: "outside" } : { kind: "paper", side };
}

/** The frames on a page in reading order (top to bottom, then left to right): edit.ts's own count, which insertPhoto uses. */
export function readingOrder(spread: Spread, side: "left" | "right"): Frame[] {
  return framesOn(spread, side);
}

export interface Gap {
  side: "left" | "right";
  /** Where the photo goes in, in reading order: the later of the two frames. */
  index: number;
  /** The space between the two frames, to show as the drop target. */
  rect: Rect;
}

/** A span widened about its middle to at least `least` long. */
function band(lo: number, hi: number, least: number): [number, number] {
  const grow = Math.max(0, least - (hi - lo)) / 2;
  return [lo - grow, hi + grow];
}

/**
 * The gap between two frames on a page that a point is in: no wider than
 * `reach` points, between two frames that face each other across it. A gap
 * narrower than `hit` points is found from a band that wide about its
 * middle, over the frames' edges, so a narrow gap is easy to drop in.
 */
export function gapAt(book: Book, index: number, pt: Point, reach: number, hit = 0): Gap | null {
  const spread = spreadAt(book, index);
  const side = sideAt(book, index, pt);
  if (spread === undefined || side === null) return null;
  const frames = readingOrder(spread, side);
  let best: Gap | null = null;
  let bestSize = Infinity;
  for (let i = 0; i < frames.length; i++) {
    for (let j = 0; j < frames.length; j++) {
      if (i === j) continue;
      const a = (frames[i] as Frame).rect;
      const b = (frames[j] as Frame).rect;
      // a on the left of b, or above it.
      const across = { x0: a.x + a.w, x1: b.x, y0: Math.max(a.y, b.y), y1: Math.min(a.y + a.h, b.y + b.h) };
      const down = { y0: a.y + a.h, y1: b.y, x0: Math.max(a.x, b.x), x1: Math.min(a.x + a.w, b.x + b.w) };
      const at = Math.max(i, j);
      const [ax0, ax1] = band(across.x0, across.x1, hit);
      const [dy0, dy1] = band(down.y0, down.y1, hit);
      if (across.x1 >= across.x0 && across.x1 - across.x0 <= reach && across.y1 > across.y0) {
        if (pt.x >= ax0 && pt.x <= ax1 && pt.y >= across.y0 && pt.y <= across.y1 && across.x1 - across.x0 < bestSize) {
          bestSize = across.x1 - across.x0;
          best = { side, index: at, rect: { x: across.x0, y: across.y0, w: across.x1 - across.x0, h: across.y1 - across.y0 } };
        }
      }
      if (down.y1 >= down.y0 && down.y1 - down.y0 <= reach && down.x1 > down.x0) {
        if (pt.y >= dy0 && pt.y <= dy1 && pt.x >= down.x0 && pt.x <= down.x1 && down.y1 - down.y0 < bestSize) {
          bestSize = down.y1 - down.y0;
          best = { side, index: at, rect: { x: down.x0, y: down.y0, w: down.x1 - down.x0, h: down.y1 - down.y0 } };
        }
      }
    }
  }
  return best;
}

/**
 * A paper target's `at`, when given, is where a new frame goes instead of
 * the drop point: beside the text box the photos were dropped on.
 */
export type DropTarget = { kind: "frame"; id: string } | ({ kind: "gap" } & Gap) | { kind: "paper"; side: "left" | "right"; at?: Point };

/** The topmost frame under a point, text boxes ignored. */
export function frameAt(spread: Spread, pt: Point): Frame | undefined {
  for (let i = spread.frames.length - 1; i >= 0; i--) {
    const f = spread.frames[i] as Frame;
    if (inside(f.rect, pt)) return f;
  }
  return undefined;
}

/**
 * Where a new frame's middle goes so the frame keeps off a text box: below
 * the box, or above it when there is no room below, kept on the page.
 */
function besideText(box: Rect, side: "left" | "right", pt: Point, page: Rect = bleedBox(side)): Point {
  const half = NEW_FRAME / 2;
  const x = Math.min(page.x + page.w - half, Math.max(page.x + half, pt.x));
  const below = box.y + box.h + half;
  if (below + half <= page.y + page.h) return { x, y: below };
  return { x, y: box.y - half };
}

/**
 * Where photos dropped at a point go: the gap between two frames (found
 * from a band `hit` points wide), else a frame, else the paper; null off the
 * pages. A text box takes no photo: a drop on one goes to the frame under
 * it, or to the paper beside it.
 */
export function dropTargetAt(book: Book, index: number, pt: Point, reach: number, hit = 0): DropTarget | null {
  const spread = spreadAt(book, index);
  if (spread === undefined) return null;
  const gap = gapAt(book, index, pt, reach, hit);
  if (gap !== null) return { kind: "gap", ...gap };
  const frame = frameAt(spread, pt);
  if (frame !== undefined) return { kind: "frame", id: frame.id };
  const side = sideAt(book, index, pt);
  if (side === null) return null;
  const text = [...spread.texts].reverse().find((t) => inside(t.rect, pt));
  return text === undefined ? { kind: "paper", side } : { kind: "paper", side, at: besideText(text.rect, side, pt, pageBox(book, index, side)) };
}

/** The ids of the frames and text boxes a box touches. */
export function itemsIn(book: Book, index: number, box: Rect): string[] {
  const spread = spreadAt(book, index);
  if (spread === undefined) return [];
  return [...spread.frames, ...spread.texts].filter((item) => touches(item.rect, box)).map((item) => item.id);
}

/** A new frame's long side: a third of the page. */
export const NEW_FRAME = TRIM / 3;

/** A new frame for a photo dropped on paper: a third of a page on its long side, the photo's shape, centred on the point. */
export function newFrameRect(photo: { width: number; height: number } | null, pt: Point): Rect {
  const aspect = photo !== null && photo.width > 0 && photo.height > 0 ? photo.width / photo.height : 1;
  const w = aspect >= 1 ? NEW_FRAME : NEW_FRAME * aspect;
  const h = aspect >= 1 ? NEW_FRAME / aspect : NEW_FRAME;
  return { x: pt.x - w / 2, y: pt.y - h / 2, w, h };
}
