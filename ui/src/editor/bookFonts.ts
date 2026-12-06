// The book fonts, loaded once for the whole page, and the canvas measure that
// needs them. Text on the stage is drawn only once they are ready; if they
// fail or never arrive, the stage says so until they are loaded.

import { useEffect, useSyncExternalStore } from "react";
import type { Measure } from "../book/textLayout";
import { loadBookFonts } from "./fonts";
import { canvasMeasure } from "./measure";

/** How long the fonts may take before the stage says they failed. */
export const FONT_TIMEOUT_MS = 15_000;

interface FontState {
  measure: Measure | null;
  /** The last load failed or timed out: text is hidden until a retry works. */
  failed: boolean;
}

let state: FontState = { measure: null, failed: false };
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function set(next: FontState): void {
  state = next;
  for (const listener of listeners) listener();
}

function withTimeout(job: Promise<void>, ms: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("The fonts took too long to load")), ms);
    job.then(
      () => {
        clearTimeout(timer);
        resolve();
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

/**
 * Starts loading the fonts unless a load is running or done. A page that
 * cannot load fonts at all (no FontFace, as under tests) draws no text and
 * says nothing.
 */
function start(): void {
  if (loading !== null) return;
  if (typeof FontFace === "undefined" || typeof document === "undefined" || !("fonts" in document)) {
    loading = Promise.resolve();
    return;
  }
  const run: Promise<void> = withTimeout(loadBookFonts(), FONT_TIMEOUT_MS).then(
    () => {
      if (loading === run) set({ measure: canvasMeasure(), failed: false });
    },
    () => {
      if (loading !== run) return;
      loading = null;
      set({ measure: null, failed: true });
    },
  );
  loading = run;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const snapshot = () => state;

/** Tries the fonts again after a failure. */
export function retryBookFonts(): void {
  if (!state.failed) return;
  set({ measure: null, failed: false });
  start();
}

/** Forgets the fonts; for tests. */
export function resetBookFonts(): void {
  loading = null;
  state = { measure: null, failed: false };
}

/** The measure in the book fonts once they are loaded, whether they failed, and a retry; `given` (for tests) wins. */
export function useBookFonts(given?: Measure | null): { measure: Measure | null; failed: boolean; retry: () => void } {
  const now = useSyncExternalStore(subscribe, snapshot);
  useEffect(() => {
    if (given === undefined) start();
  }, [given]);
  if (given !== undefined) return { measure: given, failed: false, retry: retryBookFonts };
  return { measure: now.measure, failed: now.failed, retry: retryBookFonts };
}

/** The measure in the book fonts once they are loaded, else null; `given` (for tests) wins. */
export function useBookMeasure(given?: Measure | null): Measure | null {
  return useBookFonts(given).measure;
}
