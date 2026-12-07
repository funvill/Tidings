import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import type { PhotoRecord } from "../api";
import { libraryText } from "../text/library";
import { GAP, gridLayout, scrollToShow, tileOrigin, visibleRange } from "./gridLayout";
import { PhotoTile, tileId } from "./PhotoTile";

/** The view's size before it can be measured (and under tests, which do no layout). */
const FALLBACK_HEIGHT = 600;

export interface GridKeys {
  /** Moves the keyboard to a photo; Shift extends the selection to it. */
  onMove(id: string, extend: boolean): void;
  onSelectAll(): void;
  onClear(): void;
  onToggleFavourite(): void;
  onRemove(): void;
  /** Enter: the selected photos go on the page on the stage. */
  onPlace(): void;
}

interface PhotoGridProps {
  photos: PhotoRecord[];
  selected: ReadonlySet<string>;
  current: string | null;
  missing: ReadonlySet<string>;
  used: ReadonlyMap<string, number>;
  /** The width to lay out at until the grid can be measured. */
  fallbackWidth: number;
  /** Changes when `current` must be scrolled into view. */
  reveal: number;
  onTileClick(id: string, event: MouseEvent): void;
  onTilePointerDown?(id: string, event: PointerEvent): void;
  keys: GridKeys;
}

/**
 * The library's tiles on the stage colour, as a list box the arrow keys move
 * through. Only the rows in view are in the page.
 */
export function PhotoGrid({
  photos,
  selected,
  current,
  missing,
  used,
  fallbackWidth,
  reveal,
  onTileClick,
  onTilePointerDown,
  keys,
}: PhotoGridProps) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [scrollTop, setScrollTop] = useState(0);

  useLayoutEffect(() => {
    const el = box.current;
    if (el === null) return;
    const measure = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const width = size.width > 0 ? size.width : fallbackWidth;
  const height = size.height > 0 ? size.height : FALLBACK_HEIGHT;
  const layout = gridLayout(width, photos.length);
  const { first, last } = visibleRange(layout, scrollTop, height);

  const scrollTo = useCallback((top: number) => {
    if (box.current !== null) box.current.scrollTop = top;
    setScrollTop(top);
  }, []);

  const indexOf = (id: string | null) => (id === null ? -1 : photos.findIndex((p) => p.id === id));
  const show = (index: number) => {
    if (index < 0) return;
    const top = scrollToShow(layout, index, scrollTop, height);
    if (top !== scrollTop) scrollTo(top);
  };

  // After an add, the photo named first is brought into view: once it is in
  // the list, which may be a draw later, when the filter has switched to All.
  // A grid that has just appeared shows the keyboard's photo too.
  const lastReveal = useRef<number | null>(null);
  useEffect(() => {
    if (lastReveal.current === reveal) return;
    const index = indexOf(current);
    if (index < 0 && current !== null && lastReveal.current !== null) return;
    lastReveal.current = reveal;
    show(index);
  });

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === "a") {
      e.preventDefault();
      keys.onSelectAll();
      return;
    }
    if (mod || e.altKey) return;
    if (e.key === "s" || e.key === "S") {
      e.preventDefault();
      keys.onToggleFavourite();
      return;
    }
    // Delete only: Backspace is too easy to press by mistake.
    if (e.key === "Delete") {
      e.preventDefault();
      keys.onRemove();
      return;
    }
    if (e.key === "Escape") {
      keys.onClear();
      return;
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      // A held Enter places once.
      if (!e.repeat) keys.onPlace();
      return;
    }
    if (photos.length === 0) return;
    const at = indexOf(current);
    const from = at < 0 ? 0 : at;
    const pageRows = Math.max(1, Math.floor(height / (layout.side + GAP)));
    const moves: Record<string, number> = {
      ArrowRight: from + 1,
      ArrowLeft: from - 1,
      ArrowDown: from + layout.columns,
      ArrowUp: from - layout.columns,
      PageDown: from + layout.columns * pageRows,
      PageUp: from - layout.columns * pageRows,
      Home: 0,
      End: photos.length - 1,
    };
    const wanted = moves[e.key];
    if (wanted === undefined) return;
    e.preventDefault();
    const target = at < 0 ? 0 : Math.min(photos.length - 1, Math.max(0, wanted));
    keys.onMove(photos[target]!.id, e.shiftKey);
    show(target);
  };

  const tiles = [];
  for (let i = first; i <= last; i++) {
    const photo = photos[i]!;
    const { x, y } = tileOrigin(layout, i);
    tiles.push(
      <PhotoTile
        key={photo.id}
        photo={photo}
        index={i}
        total={photos.length}
        x={x}
        y={y}
        side={layout.side}
        selected={selected.has(photo.id)}
        current={photo.id === current}
        missing={missing.has(photo.id)}
        uses={used.get(photo.id) ?? 0}
        onClick={onTileClick}
        onPointerDown={onTilePointerDown}
      />,
    );
  }
  const currentShown = current !== null && indexOf(current) >= first && indexOf(current) <= last;

  return (
    <div
      ref={box}
      role="listbox"
      aria-label={libraryText.grid}
      aria-multiselectable="true"
      aria-activedescendant={currentShown && current !== null ? tileId(current) : undefined}
      tabIndex={0}
      className="td-grid"
      onKeyDown={onKeyDown}
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
    >
      <div role="presentation" className="td-grid__content" style={{ height: layout.height }}>
        {tiles}
      </div>
    </div>
  );
}
