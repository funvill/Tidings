// A drag of library photos, held outside the book store: it is never an
// undo step and never saved. The library starts it once the pointer has
// moved 4 px from a tile; from then the store follows the pointer on the
// window (the tile may scroll out of the virtual grid), and on release asks
// the stage, if one is listening, to take the photos at that point. Escape
// drops it. The page uses pointer events rather than HTML5 drag and drop,
// which the shell's native file drop turns off in WebView2.

import { create } from "zustand";
import type { Point } from "./geometry";

export interface PhotoDrag {
  /** The library photos being dragged, in order. */
  ids: string[];
  /** The pointer's client position. */
  at: Point;
}

/**
 * The stage's answer to "what would photos dropped at this client position
 * do?": a function that places them, with the target fixed now, or null
 * when the position is not over the spread. `back` are those of the photos
 * the book had removed, brought back in the same undo step as the placing.
 */
export type Placer = (ids: string[], back?: readonly string[]) => void;
export type StageDrop = (client: Point) => Placer | null;

let stageDrop: StageDrop | null = null;

/** The stage registers here while it is on screen; returns the function that unregisters it. */
export function setStageDrop(fn: StageDrop): () => void {
  stageDrop = fn;
  return () => {
    if (stageDrop === fn) stageDrop = null;
  };
}

/** Where photos dropped at a client position would go on the stage, fixed now; null when not over it. */
export function stageDropAt(client: Point): Placer | null {
  return stageDrop?.(client) ?? null;
}

interface DragState {
  drag: PhotoDrag | null;
  start(ids: string[], at: Point): void;
  end(): void;
}

let detach: (() => void) | null = null;

export const useDrag = create<DragState>()((set, get) => ({
  drag: null,
  start(ids, at) {
    detach?.();
    if (ids.length === 0) return;
    const onMove = (e: PointerEvent) => {
      const drag = get().drag;
      if (drag !== null) set({ drag: { ...drag, at: { x: e.clientX, y: e.clientY } } });
    };
    const onUp = (e: PointerEvent) => {
      const drag = get().drag;
      get().end();
      if (drag !== null) stageDropAt({ x: e.clientX, y: e.clientY })?.(drag.ids);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      get().end();
    };
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", get().end, true);
    window.addEventListener("keydown", onKey, true);
    detach = () => {
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", get().end, true);
      window.removeEventListener("keydown", onKey, true);
      detach = null;
    };
    set({ drag: { ids, at } });
  },
  end() {
    detach?.();
    if (get().drag !== null) set({ drag: null });
  },
}));
