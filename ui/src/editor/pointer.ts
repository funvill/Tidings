// The pointer on the spread as a pure state machine, and the snapping of a
// drag. No React or DOM here, so the logic is tested without either.
//
//   idle --press--> pressed --moved 4 px--> dragging-move    (on an item)
//                                       \-> dragging-resize  (on a handle)
//                                       \-> dragging-box     (on paper)
//                                       \-> dragging-photo   (on a photo's handle)
//   pressed --release--> idle, a click
//   dragging-* --release--> idle, one outcome to commit
//   any --cancel (Escape)--> idle, nothing
//
// Positions are client (screen) pixels; the outcomes turn them into points
// with the zoom given at the press.

import { pageGuides, snapResize, snapMove, type Handle, type SnapLine } from "../book/snap";
import { spreadAt } from "../book/cover";
import type { Book, Rect } from "../book/model";
import type { Point } from "./geometry";

/** How far the pointer moves, in screen pixels, before a press becomes a drag. */
export const DRAG_START = 4;
/** How close, in screen pixels, an edge comes before it snaps. */
export const SNAP_PX = 6;

export type Press =
  | { kind: "item"; id: string; shift: boolean }
  | { kind: "handle"; id: string; handle: Handle }
  | { kind: "photo"; frameId: string }
  | { kind: "paper"; shift: boolean };

export type Mode = "idle" | "pressed" | "dragging-move" | "dragging-resize" | "dragging-box" | "dragging-photo";

export interface Pointer {
  mode: Mode;
  press: Press | null;
  /** The items a move drag carries. */
  ids: string[];
  start: Point;
  now: Point;
  /** Screen pixels per point at the press. */
  zoom: number;
  /** Alt was held at the last move: no snapping. */
  alt: boolean;
}

export type Outcome =
  | { kind: "click"; press: Press }
  | { kind: "move"; ids: string[]; dx: number; dy: number; snap: boolean }
  | { kind: "resize"; id: string; handle: Handle; dx: number; dy: number; snap: boolean }
  | { kind: "box"; start: Point; end: Point; add: boolean }
  | { kind: "photo"; frameId: string; at: Point };

export const IDLE: Pointer = { mode: "idle", press: null, ids: [], start: { x: 0, y: 0 }, now: { x: 0, y: 0 }, zoom: 1, alt: false };

/** A press: `ids` are the items a move would carry (the selection after the press). */
export function press(p: Press, at: Point, zoom: number, ids: string[] = []): Pointer {
  return { mode: "pressed", press: p, ids, start: at, now: at, zoom: zoom > 0 ? zoom : 1, alt: false };
}

const DRAG_MODE: Record<Press["kind"], Mode> = {
  item: "dragging-move",
  handle: "dragging-resize",
  paper: "dragging-box",
  photo: "dragging-photo",
};

export function move(s: Pointer, at: Point, alt = false): Pointer {
  if (s.mode === "idle" || s.press === null) return s;
  const far = Math.hypot(at.x - s.start.x, at.y - s.start.y) >= DRAG_START;
  const mode = s.mode === "pressed" && far ? DRAG_MODE[s.press.kind] : s.mode;
  return { ...s, mode, now: at, alt };
}

/** What the gesture would commit if released now; null while it is still a press. */
export function current(s: Pointer): Outcome | null {
  const p = s.press;
  if (p === null) return null;
  const dx = (s.now.x - s.start.x) / s.zoom;
  const dy = (s.now.y - s.start.y) / s.zoom;
  switch (s.mode) {
    case "dragging-move":
      return { kind: "move", ids: s.ids, dx, dy, snap: !s.alt };
    case "dragging-resize":
      return p.kind === "handle" ? { kind: "resize", id: p.id, handle: p.handle, dx, dy, snap: !s.alt } : null;
    case "dragging-box":
      return { kind: "box", start: s.start, end: s.now, add: p.kind === "paper" && p.shift };
    case "dragging-photo":
      return p.kind === "photo" ? { kind: "photo", frameId: p.frameId, at: s.now } : null;
    default:
      return null;
  }
}

/** The release: a click if it never became a drag, else the drag's one outcome. */
export function release(s: Pointer, at?: Point, alt?: boolean): { pointer: Pointer; outcome: Outcome | null } {
  if (s.mode === "idle" || s.press === null) return { pointer: IDLE, outcome: null };
  const last = at === undefined ? s : move(s, at, alt ?? s.alt);
  const outcome = last.mode === "pressed" ? { kind: "click" as const, press: last.press as Press } : current(last);
  return { pointer: IDLE, outcome };
}

/** Escape: back to idle with nothing to commit. */
export function cancel(s: Pointer): { pointer: Pointer; outcome: null } {
  void s;
  return { pointer: IDLE, outcome: null };
}

// ------------------------------------------------------------------ snapping

/** Every frame and text box on spread `index`, by id. */
function rectsOn(book: Book, index: number): Map<string, Rect> {
  const spread = spreadAt(book, index);
  const out = new Map<string, Rect>();
  for (const f of spread?.frames ?? []) out.set(f.id, f.rect);
  for (const t of spread?.texts ?? []) out.set(t.id, t.rect);
  return out;
}

/** The smallest rect holding them all. */
export function union(rects: Rect[]): Rect | null {
  if (rects.length === 0) return null;
  const x0 = Math.min(...rects.map((r) => r.x));
  const y0 = Math.min(...rects.map((r) => r.y));
  const x1 = Math.max(...rects.map((r) => r.x + r.w));
  const y1 = Math.max(...rects.map((r) => r.y + r.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * A move of the items by (dx, dy) points, snapped (unless `snap` is false)
 * so the group's edges or centre meet another item or a page guide within
 * `tolerance` points. The lines are where to draw the snap guides.
 */
export function moveDrag(
  book: Book,
  index: number,
  ids: string[],
  dx: number,
  dy: number,
  snap: boolean,
  tolerance: number,
): { dx: number; dy: number; lines: SnapLine[] } {
  if (!snap) return { dx, dy, lines: [] };
  const all = rectsOn(book, index);
  const moving = new Set(ids);
  const group = union(ids.flatMap((id) => (all.has(id) ? [all.get(id) as Rect] : [])));
  if (group === null) return { dx, dy, lines: [] };
  const others = [...all].filter(([id]) => !moving.has(id)).map(([, r]) => r);
  const shifted = { ...group, x: group.x + dx, y: group.y + dy };
  const s = snapMove(shifted, others, pageGuides(index, book), tolerance);
  return { dx: dx + s.dx, dy: dy + s.dy, lines: s.lines };
}

/** The rect after dragging a handle by (dx, dy), before any rule keeps it on the spread. */
function dragged(r: Rect, handle: Handle, dx: number, dy: number): Rect {
  let { x, y, w, h } = r;
  if (handle.includes("w")) {
    x += dx;
    w -= dx;
  } else if (handle.includes("e")) {
    w += dx;
  }
  if (handle.includes("n")) {
    y += dy;
    h -= dy;
  } else if (handle.includes("s")) {
    h += dy;
  }
  return { x, y, w, h };
}

/** A handle's drag, snapped on the edges it moves, turned back into the handle's (dx, dy) for resizeItem. */
export function resizeDrag(
  book: Book,
  index: number,
  id: string,
  handle: Handle,
  dx: number,
  dy: number,
  snap: boolean,
  tolerance: number,
): { dx: number; dy: number; lines: SnapLine[] } {
  const all = rectsOn(book, index);
  const r = all.get(id);
  if (!snap || r === undefined) return { dx, dy, lines: [] };
  const raw = dragged(r, handle, dx, dy);
  const others = [...all].filter(([other]) => other !== id).map(([, rect]) => rect);
  const s = snapResize(raw, handle, others, pageGuides(index, book), tolerance);
  const out = s.rect;
  const ndx = handle.includes("w") ? out.x - r.x : handle.includes("e") ? out.x + out.w - (r.x + r.w) : 0;
  const ndy = handle.includes("n") ? out.y - r.y : handle.includes("s") ? out.y + out.h - (r.y + r.h) : 0;
  return { dx: ndx, dy: ndy, lines: s.lines };
}
