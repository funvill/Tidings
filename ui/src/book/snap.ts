// Snapping a frame to its neighbours and to the page's guides. No React, DOM
// or Tauri in here. Lengths are points in spread space.

import { BLURB_12 } from './blurb';
import { bookSpine, coverGeometry, COVER_INDEX } from './cover';
import type { Book, Rect } from './model';

export interface SnapLine {
  axis: 'x' | 'y';
  at: number;
  from: number;
  to: number;
}

export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

interface Guides {
  xs: number[];
  ys: number[];
}

const MIN = 18;

interface Hit {
  /** Move to add to the edge being snapped. */
  delta: number;
  at: number;
  /** The rect the line was drawn to, or null for a guide. */
  other: Rect | null;
}

function xsOf(r: Rect): number[] {
  return [r.x, r.x + r.w / 2, r.x + r.w];
}
function ysOf(r: Rect): number[] {
  return [r.y, r.y + r.h / 2, r.y + r.h];
}

/** The nearest target to any of `mine` within the tolerance, or null. */
function nearest(mine: number[], axis: 'x' | 'y', others: Rect[], guides: number[], tolerance: number): Hit | null {
  let best: Hit | null = null;
  const consider = (target: number, other: Rect | null) => {
    for (const m of mine) {
      const delta = target - m;
      if (Math.abs(delta) <= tolerance && (best === null || Math.abs(delta) < Math.abs(best.delta))) {
        best = { delta, at: target, other };
      }
    }
  };
  for (const g of guides) consider(g, null);
  for (const o of others) for (const t of axis === 'x' ? xsOf(o) : ysOf(o)) consider(t, o);
  return best;
}

function lineFor(axis: 'x' | 'y', hit: Hit, rect: Rect): SnapLine {
  const span = (r: Rect) => (axis === 'x' ? [r.y, r.y + r.h] : [r.x, r.x + r.w]) as [number, number];
  const [a, b] = span(rect);
  const [c, d] = hit.other === null ? [a, b] : span(hit.other);
  return { axis, at: hit.at, from: Math.min(a, c), to: Math.max(b, d) };
}

/** How far to move so an edge or centre of `moving` meets another frame or a guide; one line for each axis that snaps. */
export function snapMove(
  moving: Rect,
  others: Rect[],
  guides: Guides,
  tolerance: number,
): { dx: number; dy: number; lines: SnapLine[] } {
  const hx = nearest(xsOf(moving), 'x', others, guides.xs, tolerance);
  const hy = nearest(ysOf(moving), 'y', others, guides.ys, tolerance);
  const dx = hx?.delta ?? 0;
  const dy = hy?.delta ?? 0;
  const snapped = { ...moving, x: moving.x + dx, y: moving.y + dy };
  const lines: SnapLine[] = [];
  if (hx !== null) lines.push(lineFor('x', hx, snapped));
  if (hy !== null) lines.push(lineFor('y', hy, snapped));
  return { dx, dy, lines };
}

/** Snaps the edges the handle drags, and no others. A snap that would take a side under 18 pt is skipped. */
export function snapResize(
  rect: Rect,
  handle: Handle,
  others: Rect[],
  guides: Guides,
  tolerance: number,
): { rect: Rect; lines: SnapLine[] } {
  let { x, y, w, h } = rect;
  const lines: SnapLine[] = [];
  const xHit = (edge: number) => nearest([edge], 'x', others, guides.xs, tolerance);
  const yHit = (edge: number) => nearest([edge], 'y', others, guides.ys, tolerance);
  if (handle.includes('w')) {
    const hit = xHit(x);
    if (hit !== null && w - hit.delta >= MIN) {
      x += hit.delta;
      w -= hit.delta;
      lines.push(lineFor('x', hit, { x, y, w, h }));
    }
  } else if (handle.includes('e')) {
    const hit = xHit(x + w);
    if (hit !== null && w + hit.delta >= MIN) {
      w += hit.delta;
      lines.push(lineFor('x', hit, { x, y, w, h }));
    }
  }
  if (handle.includes('n')) {
    const hit = yHit(y);
    if (hit !== null && h - hit.delta >= MIN) {
      y += hit.delta;
      h -= hit.delta;
      lines.push(lineFor('y', hit, { x, y, w, h }));
    }
  } else if (handle.includes('s')) {
    const hit = yHit(y + h);
    if (hit !== null && h + hit.delta >= MIN) {
      h += hit.delta;
      lines.push(lineFor('y', hit, { x, y, w, h }));
    }
  }
  return { rect: lines.length === 0 ? rect : { x, y, w, h }, lines };
}

/**
 * The lines worth snapping to on a spread: the trim edges, the margins, the
 * page centres and the fold, for the pages the spread has.
 */
export function pageGuides(spreadIndex: number, book: Book): Guides {
  const trim = BLURB_12.trim;
  const m = book.settings.margin;
  if (spreadIndex === COVER_INDEX) {
    // The cover: each panel's edges, margins and centre, and the safe line.
    const g = coverGeometry(bookSpine(book).pt);
    const xs = new Set<number>();
    for (const p of [g.back, g.spine, g.front]) for (const x of [p.x, p.x + p.w / 2, p.x + p.w]) xs.add(x);
    for (const p of [g.back, g.front]) for (const x of [p.x + m, p.x + p.w - m]) xs.add(x);
    const h = g.trim.h;
    return { xs: [...xs].sort((a, b) => a - b), ys: [0, g.safe, m, h / 2, h - m, h - g.safe, h].sort((a, b) => a - b) };
  }
  const hasLeft = spreadIndex !== 0;
  const hasRight = spreadIndex !== book.spreads.length - 1;
  const xs = new Set<number>([trim]);
  if (hasLeft) for (const x of [0, m, trim / 2, trim - m]) xs.add(x);
  if (hasRight) for (const x of [trim + m, trim * 1.5, 2 * trim - m, 2 * trim]) xs.add(x);
  const ys = [0, m, trim / 2, trim - m, trim];
  return { xs: [...xs].sort((a, b) => a - b), ys };
}
