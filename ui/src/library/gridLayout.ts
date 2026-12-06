// Where the library's square tiles go, and which of them are in view. Only
// the rows in view (and a few either side) are drawn, so a library of
// 1,000 photos keeps a few dozen tiles in the page. The tiles are placed
// here, not by CSS, so these numbers are the ones that count; a test holds
// them to the tokens: --space-3 between tiles and round the edge, and
// --size-tile-min for the smallest tile.

export const TILE_MIN = 96;
export const GAP = 8;
export const PAD = 8;
/** Rows drawn beyond each edge of the view, so a quick scroll shows no holes. */
export const OVERSCAN = 2;

export interface GridLayout {
  count: number;
  columns: number;
  /** A tile's side in px. */
  side: number;
  rows: number;
  /** The whole grid's height in px. */
  height: number;
}

export function gridLayout(width: number, count: number): GridLayout {
  const inner = Math.max(0, width - 2 * PAD);
  const columns = Math.max(1, Math.floor((inner + GAP) / (TILE_MIN + GAP)));
  const side = Math.max(1, Math.floor((inner - GAP * (columns - 1)) / columns));
  const rows = Math.ceil(count / columns);
  const height = rows === 0 ? 0 : 2 * PAD + rows * side + (rows - 1) * GAP;
  return { count, columns, side, rows, height };
}

export function tileOrigin(l: GridLayout, index: number): { x: number; y: number } {
  const row = Math.floor(index / l.columns);
  const col = index % l.columns;
  return { x: PAD + col * (l.side + GAP), y: PAD + row * (l.side + GAP) };
}

/** The first and last tile index to draw; last is -1 when there are none. */
export function visibleRange(l: GridLayout, scrollTop: number, viewHeight: number): { first: number; last: number } {
  if (l.count === 0) return { first: 0, last: -1 };
  const step = l.side + GAP;
  const firstRow = Math.max(0, Math.floor((scrollTop - PAD) / step) - OVERSCAN);
  const lastRow = Math.min(l.rows - 1, Math.floor((scrollTop + viewHeight - PAD) / step) + OVERSCAN);
  return { first: firstRow * l.columns, last: Math.min(l.count - 1, (lastRow + 1) * l.columns - 1) };
}

/** The scroll position that shows tile `index` whole, moving as little as it can. */
export function scrollToShow(l: GridLayout, index: number, scrollTop: number, viewHeight: number): number {
  const { y } = tileOrigin(l, index);
  const top = y - PAD;
  const bottom = y + l.side + PAD;
  if (top < scrollTop) return Math.max(0, top);
  if (bottom > scrollTop + viewHeight) return bottom - viewHeight;
  return scrollTop;
}
