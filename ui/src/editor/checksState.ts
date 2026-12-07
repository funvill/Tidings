// The print checks as the window keeps them: worked out again after each
// committed change, at low priority, and never while a slider is dragged or
// a field typed in (a run of changes; see store.ts) or a drag is under way
// (the spread editor only previews a drag, so the book does not change). The
// Checks panel's open flag lives here too; it is not part of the book.

import { useEffect } from "react";
import { create } from "zustand";
import { checkBook, type Check, type CheckPhoto, type FontCoverage } from "../book/checks";
import { COVER_INDEX } from "../book/cover";
import { visibleLibrary } from "../book/library";
import type { Book } from "../book/model";
import { runOpen, useBook, type LibraryPhoto } from "../book/store";
import type { Measure } from "../book/textLayout";
import { withText } from "../text/checks";
import { useBookFonts } from "./bookFonts";
import { useCoverage, type Coverage } from "./coverage";
import { useDraftPanel } from "./draftState";

/** How long after the last change the checks wait before they run. */
export const CHECKS_DELAY_MS = 300;
/** While a run of changes stays open, the checks still run this long after they were first due. */
export const CHECKS_MAX_WAIT_MS = 5000;

interface ChecksState {
  /** The last result; null before the first run for the open book. */
  checks: Check[] | null;
  open: boolean;
  /** The item a row last went to, so selecting it does not close the panel. */
  jumpedTo: string | null;
  /** Checks the last run skipped: text layout until the fonts load, characters until their coverage is known. */
  waiting: { fonts: boolean; coverage: boolean };
  show(): void;
  hide(): void;
}

export const useChecks = create<ChecksState>()((set) => ({
  checks: null,
  open: false,
  jumpedTo: null,
  waiting: { fonts: false, coverage: false },
  show: () => set({ open: true, jumpedTo: null }),
  hide: () => set({ open: false, jumpedTo: null }),
}));

/** Today as YYYY-MM-DD on this machine's calendar. */
export function today(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** The library as the checks read it: what the person sees, each marked missing or not. */
export function checkPhotos(library: readonly LibraryPhoto[], book: Book, missing: readonly string[]): CheckPhoto[] {
  const gone = new Set(missing);
  return visibleLibrary({ library, book }).map((p) => ({ id: p.id, width: p.width, height: p.height, missing: gone.has(p.id), fileName: p.file_name }));
}

/** The coverage map as the checks take it; null when unknown. */
export function coverageRecord(coverage: Coverage | null): FontCoverage | null {
  return coverage === null ? null : Object.fromEntries(coverage);
}

/** The checks of a book with its library and missing photos, with their sentences. */
export function bookChecks(
  book: Book,
  library: readonly LibraryPhoto[],
  missing: readonly string[],
  measure: Measure | null,
  coverage: FontCoverage | null,
  on = today(),
): Check[] {
  return withText(checkBook(book, checkPhotos(library, book, missing), measure, coverage, on));
}

/** The checks of the open book now, with their sentences. */
export function checksNow(measure: Measure | null, coverage: FontCoverage | null, on = today()): Check[] {
  const { book, library, missing } = useBook.getState();
  return book === null ? [] : bookChecks(book, library, missing, measure, coverage, on);
}

/** Closes what else the side panel shows and opens the Checks panel there. */
export function reviewChecks(): void {
  useDraftPanel.getState().hide();
  useBook.getState().selectItems([]);
  useChecks.getState().show();
}

type Idle = (fn: () => void) => () => void;

const idle: Idle = (fn) => {
  if (typeof requestIdleCallback === "function") {
    const id = requestIdleCallback(fn, { timeout: 1000 });
    return () => cancelIdleCallback(id);
  }
  const id = setTimeout(fn, 0);
  return () => clearTimeout(id);
};

/**
 * Keeps `useChecks().checks` up to date: once now, then `delayMs` after each
 * change to the book, the library or the missing photos, in an idle moment.
 * While a run of changes is open it waits, up to `maxWaitMs`. Returns the
 * function that stops it.
 */
export function watchChecks(
  measure: Measure | null,
  coverage: FontCoverage | null,
  { delayMs = CHECKS_DELAY_MS, maxWaitMs = CHECKS_MAX_WAIT_MS, compute = checksNow }: { delayMs?: number; maxWaitMs?: number; compute?: typeof checksNow } = {},
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancelIdle: (() => void) | null = null;
  let waited = 0;

  const run = () => {
    cancelIdle = null;
    waited = 0;
    useChecks.setState({ checks: compute(measure, coverage), waiting: { fonts: measure === null, coverage: coverage === null } });
  };
  const fire = () => {
    timer = undefined;
    if (runOpen() && waited < maxWaitMs) {
      waited += delayMs;
      timer = setTimeout(fire, delayMs);
      return;
    }
    cancelIdle?.();
    cancelIdle = idle(run);
  };
  const schedule = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(fire, delayMs);
  };

  const unsubscribe = useBook.subscribe((state, before) => {
    if (state.book === null) {
      useChecks.setState({ checks: null });
      return;
    }
    if (state.book !== before.book || state.library !== before.library || state.missing !== before.missing) schedule();
  });
  if (useBook.getState().book !== null) run();
  return () => {
    unsubscribe();
    if (timer !== undefined) clearTimeout(timer);
    cancelIdle?.();
  };
}

/** Runs the checks for the open book while the window is up, with the book fonts and their coverage once known. */
export function useChecksWatcher(given?: Measure | null): void {
  const measure = useBookFonts(given).measure;
  const coverage = useCoverage();
  useEffect(() => watchChecks(measure, coverageRecord(coverage)), [measure, coverage]);
}

/**
 * Goes to a check's spread (or the cover) and selects its item; the panel
 * stays open. A row left over from before an edit whose item has gone only
 * goes to the spread; the checks run again after that edit anyway.
 */
export function goToCheck(check: Check): void {
  const st = useBook.getState();
  if (check.spreadIndex === null || st.book === null) return;
  const index = check.spreadIndex === "cover" ? COVER_INDEX : check.spreadIndex;
  st.goToSpread(index);
  const spread = index === COVER_INDEX ? st.book.cover : st.book.spreads[index];
  const there = spread !== undefined && [...spread.frames, ...spread.texts].some((item) => item.id === check.itemId);
  if (check.itemId !== null && there) {
    useChecks.setState({ jumpedTo: check.itemId });
    useBook.getState().selectItems([check.itemId]);
  } else if (useBook.getState().selection.items.length > 0) {
    // Already on that spread, going there kept the selection: nothing of this row is left to select.
    useBook.getState().selectItems([]);
  }
}
