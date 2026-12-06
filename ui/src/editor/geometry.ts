// Where things are on the spread, for the pointer. No React or DOM here: the
// stage passes in the client rect it measured. Spread space is points with
// the origin at the left page's trim corner (see space.ts).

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
export function clientToSpread(client: Point, spreadBox: { left: number; top: number }, zoom: number): Point {
  const z = zoom > 0 ? zoom : 1;
  return { x: (client.x - spreadBox.left) / z - BLEED, y: (client.y - spreadBox.top) / z - BLEED };
}

/** A spread point as a client position: the inverse of clientToSpread. */
export function spreadToClient(pt: Point, spreadBox: { left: number; top: number }, zoom: number): Point {
  return { x: spreadBox.left + (pt.x + BLEED) * zoom, y: spreadBox.top + (pt.y + BLEED) * zoom };
}

// ---------------------------------------------------------------- hit tests

const inside = (r: Rect, p: Point) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
const touches = (a: Rect, b: Rect) => a.x <= b.x + b.w && a.x + a.w >= b.x && a.y <= b.y + b.h && a.y + a.h >= b.y;

/** The page of spread `index` under a point, its bleed included, or null off the pages it has. */
export function sideAt(book: Book, index: number, pt: Point): "left" | "right" | null {
  const { left, right } = spreadPages(book, index);
  if (left !== null && pt.x < FOLD && inside(bleedBox("left"), pt)) return "left";
  if (right !== null && pt.x >= FOLD && inside(bleedBox("right"), pt)) return "right";
  return null;
}

export type Hit = { kind: "frame"; id: string } | { kind: "text"; id: string } | { kind: "paper"; side: "left" | "right" } | { kind: "outside" };

/** What is under a point: the topmost text box, else the topmost frame (later ones are drawn above), else the paper. */
export function hitTest(book: Book, index: number, pt: Point): Hit {
  const spread = book.spreads[index];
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

/** The frames on a page in reading order (top to bottom, then left to right), as edit.ts's insertPhoto counts them. */
export function readingOrder(spread: Spread, side: "left" | "right"): Frame[] {
  return spread.frames
    .filter((f) => (f.rect.x + f.rect.w / 2 < TRIM ? "left" : "right") === side)
    .sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);
}

export interface Gap {
  side: "left" | "right";
  /** Where the photo goes in, in reading order: the later of the two frames. */
  index: number;
  /** The space between the two frames, to show as the drop target. */
  rect: Rect;
}

/**
 * The gap between two frames on a page that a point is in: no wider than
 * `reach` points, between two frames that face each other across it.
 */
export function gapAt(book: Book, index: number, pt: Point, reach: number): Gap | null {
  const spread = book.spreads[index];
  const side = sideAt(book, index, pt);
  if (spread === undefined || side === null) return null;
  const frames = readingOrder(spread, side);
  if (frames.some((f) => inside(f.rect, pt))) return null;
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
      if (across.x1 >= across.x0 && across.x1 - across.x0 <= reach && across.y1 > across.y0) {
        if (pt.x >= across.x0 && pt.x <= across.x1 && pt.y >= across.y0 && pt.y <= across.y1 && across.x1 - across.x0 < bestSize) {
          bestSize = across.x1 - across.x0;
          best = { side, index: at, rect: { x: across.x0, y: across.y0, w: across.x1 - across.x0, h: across.y1 - across.y0 } };
        }
      }
      if (down.y1 >= down.y0 && down.y1 - down.y0 <= reach && down.x1 > down.x0) {
        if (pt.y >= down.y0 && pt.y <= down.y1 && pt.x >= down.x0 && pt.x <= down.x1 && down.y1 - down.y0 < bestSize) {
          bestSize = down.y1 - down.y0;
          best = { side, index: at, rect: { x: down.x0, y: down.y0, w: down.x1 - down.x0, h: down.y1 - down.y0 } };
        }
      }
    }
  }
  return best;
}

export type DropTarget = { kind: "frame"; id: string } | ({ kind: "gap" } & Gap) | { kind: "paper"; side: "left" | "right" };

/** Where photos dropped at a point go: a frame, the gap between two frames, or the paper; null off the pages. */
export function dropTargetAt(book: Book, index: number, pt: Point, reach: number): DropTarget | null {
  const hit = hitTest(book, index, pt);
  if (hit.kind === "frame") return hit;
  const gap = gapAt(book, index, pt, reach);
  if (gap !== null) return { kind: "gap", ...gap };
  const side = sideAt(book, index, pt);
  return side === null ? null : { kind: "paper", side };
}

/** The ids of the frames and text boxes a box touches. */
export function itemsIn(book: Book, index: number, box: Rect): string[] {
  const spread = book.spreads[index];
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
