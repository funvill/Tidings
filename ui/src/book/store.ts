// The open book, its undo history and its autosave. No React or DOM here: the
// zustand store is framework-free until a component subscribes to it.

import { produce } from 'immer';
import { create } from 'zustand';
import type { PhotoRecord } from '../api/bindings/PhotoRecord';
import { bookSpine, COVER_INDEX, reflowCover, spreadAt } from './cover';
import type { Book } from './model';

/** One photo in the book's library, as the shell reads it. */
export type LibraryPhoto = PhotoRecord;

export type SaveState = 'saved' | 'waiting' | 'saving' | 'failed';

export const UNDO_LIMIT = 200;

/** How the pages are being looked at: which spread, how large, and whether the guides show. */
export interface BookView {
  /** The spread on screen; -1 (COVER_INDEX) is the cover. */
  spreadIndex: number;
  /** 'fit' fits the spread to the stage; a number is screen pixels per point. */
  zoom: 'fit' | number;
  guides: boolean;
}

const FIRST_VIEW: BookView = { spreadIndex: 0, zoom: 'fit', guides: true };
export const AUTOSAVE_DELAY_MS = 1000;

export interface BookState {
  path: string | null;
  book: Book | null;
  library: LibraryPhoto[];
  /** Ids of library photos whose file is not where it was. */
  missing: string[];
  /** Library photos, and frames and text boxes on the spread on screen, by id; a change, undo or redo drops items no longer there. */
  selection: { photos: string[]; items: string[] };
  /**
   * The page of the spread on screen picked by a click on its paper, when no
   * item is selected; null is the book. Never an undo step.
   */
  page: 'left' | 'right' | null;
  /** Not part of the book: never an undo step, never saved. */
  view: BookView;
  canUndo: boolean;
  canRedo: boolean;
  saveState: SaveState;
  /** Why the last save failed, as the save function rejected; null unless `failed`. */
  saveError: unknown;
  /** Counts book edits (change, undo, redo) so autosave can tell them from open and close. */
  revision: number;
  open(path: string, book: Book, library: LibraryPhoto[], missing?: string[]): void;
  close(): void;
  /**
   * One undo step. Changes given the same `runOn` key, one after another,
   * share one step until `settle()` (a slider dragged, a field typed in): each
   * shows at once, and one undo takes them all back.
   */
  change(label: string, fn: (draft: Book) => void, runOn?: string): void;
  /** Ends a run of changes sharing a key: the next change is a step of its own. */
  settle(): void;
  /** Takes back the open run of `key`, leaving no step and nothing to redo; does nothing when that run is not open. */
  revertRun(key: string): void;
  undo(): void;
  redo(): void;
  setLibrary(photos: LibraryPhoto[]): void;
  setMissing(ids: string[]): void;
  /** Selects these library photos, in this order. */
  select(ids: string[]): void;
  /** Selects these frames and text boxes, in this order. */
  selectItems(ids: string[]): void;
  /** Selects a page of the spread on screen, with no item. */
  selectPage(side: 'left' | 'right'): void;
  /** Shows the spread at `index` (-1 the cover), kept inside the book; the selected items are forgotten. */
  goToSpread(index: number): void;
  setZoom(zoom: 'fit' | number): void;
  setGuides(on: boolean): void;
}

// History lives outside the state: it is large and nothing renders it. The
// label is kept for the later "Undo <label>" menu text.
interface Step {
  label: string;
  book: Book;
}
let undoStack: Step[] = [];
let redoStack: Step[] = [];
// Bumped by open and close; a save that finishes under another generation is stale.
let generation = 0;
// The key of the run of changes the last undo step holds; null when it is closed.
let runKey: string | null = null;
// Set by startAutosave: saves the current book now, if it has unsaved edits.
let flushHook: (() => Promise<void>) | null = null;
// Set by startAutosave: saves the current book now, edited or not.
let retryHook: (() => Promise<void>) | null = null;

/** The view, with its spread kept inside a book of `spreads` spreads; -1 is the cover. */
function clampView(view: BookView, spreads: number): BookView {
  const spreadIndex = Math.max(COVER_INDEX, Math.min(view.spreadIndex, spreads - 1));
  return spreadIndex === view.spreadIndex ? view : { ...view, spreadIndex };
}

/** The selected items that are still on the spread on screen, or the same object when all are. */
function keepOnScreen(selection: BookState['selection'], book: Book, view: BookView): BookState['selection'] {
  const spread = spreadAt(book, view.spreadIndex);
  if (selection.items.length === 0) return selection;
  const here = new Set<string>();
  for (const f of spread?.frames ?? []) here.add(f.id);
  for (const t of spread?.texts ?? []) here.add(t.id);
  const items = selection.items.filter((id) => here.has(id));
  return items.length === selection.items.length ? selection : { ...selection, items };
}

/** The picked page, while the same spread is on screen; null once that spread goes or the view moves. */
function keepPage(page: BookState['page'], before: Book | null, view: BookView, after: Book, nextView: BookView): BookState['page'] {
  if (page === null) return null;
  const was = before === null ? undefined : spreadAt(before, view.spreadIndex)?.id;
  return was !== undefined && spreadAt(after, nextView.spreadIndex)?.id === was ? page : null;
}

/**
 * The edited book with its cover kept in step with the spine: when the edit
 * changed the spine width in use (the page count, the paper, the typed-in
 * width), the cover's items move with their panels (cover.ts reflowCover).
 */
function withCoverReflowed(before: Book, after: Book): Book {
  if (after === before) return after;
  const was = bookSpine(before).pt;
  const now = bookSpine(after).pt;
  return was === now ? after : produce(after, (d) => reflowCover(d.cover, was, now));
}

export const useBook = create<BookState>()((set, get) => {
  const flags = () => ({ canUndo: undoStack.length > 0, canRedo: redoStack.length > 0 });
  /** A new book on screen: the first spread, fitted; the guides stay as they were. */
  const freshView = () => ({ ...FIRST_VIEW, guides: get().view.guides });
  return {
    path: null,
    book: null,
    library: [],
    missing: [],
    selection: { photos: [], items: [] },
    page: null,
    view: FIRST_VIEW,
    canUndo: false,
    canRedo: false,
    saveState: 'saved',
    saveError: null,
    revision: 0,

    open(path, book, library, missing = []) {
      void flushHook?.();
      generation++;
      undoStack = [];
      redoStack = [];
      runKey = null;
      set({
        path,
        book,
        library,
        missing,
        selection: { photos: [], items: [] },
        page: null,
        view: freshView(),
        ...flags(),
        saveState: 'saved',
        saveError: null,
      });
    },
    close() {
      void flushHook?.();
      generation++;
      undoStack = [];
      redoStack = [];
      runKey = null;
      set({
        path: null,
        book: null,
        library: [],
        missing: [],
        selection: { photos: [], items: [] },
        page: null,
        view: freshView(),
        ...flags(),
        saveState: 'saved',
        saveError: null,
      });
    },
    change(label, fn, runOn) {
      const { book, revision } = get();
      if (!book) return;
      const next = withCoverReflowed(book, produce(book, fn));
      if (next === book) return;
      // A change in an open run keeps the step that holds the book from before the run.
      if (runOn === undefined || runOn !== runKey || undoStack.length === 0) {
        undoStack.push({ label, book });
        if (undoStack.length > UNDO_LIMIT) undoStack.shift();
      }
      runKey = runOn ?? null;
      redoStack = [];
      const view = clampView(get().view, next.spreads.length);
      const page = keepPage(get().page, book, get().view, next, view);
      set({ book: next, view, selection: keepOnScreen(get().selection, next, view), page, ...flags(), revision: revision + 1 });
    },
    settle() {
      runKey = null;
    },
    revertRun(key) {
      const { book, revision } = get();
      if (runKey !== key || !book) return;
      runKey = null;
      const step = undoStack.pop();
      if (!step) return;
      const view = clampView(get().view, step.book.spreads.length);
      const page = keepPage(get().page, book, get().view, step.book, view);
      set({ book: step.book, view, selection: keepOnScreen(get().selection, step.book, view), page, ...flags(), revision: revision + 1 });
    },
    undo() {
      runKey = null;
      const { book, revision } = get();
      const step = undoStack.pop();
      if (!book || !step) return;
      redoStack.push({ label: step.label, book });
      const view = clampView(get().view, step.book.spreads.length);
      const page = keepPage(get().page, book, get().view, step.book, view);
      set({ book: step.book, view, selection: keepOnScreen(get().selection, step.book, view), page, ...flags(), revision: revision + 1 });
    },
    redo() {
      runKey = null;
      const { book, revision } = get();
      const step = redoStack.pop();
      if (!book || !step) return;
      undoStack.push({ label: step.label, book });
      const view = clampView(get().view, step.book.spreads.length);
      const page = keepPage(get().page, book, get().view, step.book, view);
      set({ book: step.book, view, selection: keepOnScreen(get().selection, step.book, view), page, ...flags(), revision: revision + 1 });
    },
    setLibrary(photos) {
      set({ library: photos });
    },
    setMissing(ids) {
      set({ missing: ids });
    },
    select(ids) {
      set({ selection: { ...get().selection, photos: ids } });
    },
    selectItems(ids) {
      set({ selection: { ...get().selection, items: ids }, page: null });
    },
    selectPage(side) {
      set({ selection: { ...get().selection, items: [] }, page: side });
    },
    goToSpread(index) {
      const { book, view, selection } = get();
      const spreads = book?.spreads.length ?? 1;
      const next = clampView({ ...view, spreadIndex: Math.trunc(index) || 0 }, spreads);
      if (next.spreadIndex === view.spreadIndex) return;
      set({ view: next, selection: { ...selection, items: [] }, page: null });
    },
    setZoom(zoom) {
      set({ view: { ...get().view, zoom } });
    },
    setGuides(on) {
      set({ view: { ...get().view, guides: on } });
    },
  };
});

/** Whether a run of changes sharing a key (a slider dragged, a field typed in) is open, until `settle()`. */
export function runOpen(): boolean {
  return runKey !== null;
}

/** Saves the open book now if it has unsaved edits. Call before the window closes. */
export function flushAutosave(): Promise<void> {
  return flushHook?.() ?? Promise.resolve();
}

/** Saves the open book now, even with no edit since a save failed (the Try again button). */
export function retrySave(): Promise<void> {
  return retryHook?.() ?? Promise.resolve();
}

export interface AutosaveOptions {
  /** A save failed after its book was closed or another opened: that edit is lost. */
  onLost?: (path: string, error: unknown) => void;
}

/**
 * Saves the book `delayMs` after the last edit, to the path it was opened from.
 * Closing or opening a book first saves the edits still waiting. Saves run one
 * at a time, in order. A failed save sets `failed` with its reason and keeps
 * the book unsaved: the next edit, `retrySave`, or closing tries again. A save
 * that fails once its book is gone is handed to `onLost`. Returns a function
 * that stops it.
 */
export function startAutosave(
  save: (path: string, bookJson: string) => Promise<void>,
  delayMs = AUTOSAVE_DELAY_MS,
  options: AutosaveOptions = {},
): () => void {
  interface Snapshot {
    path: string;
    json: string;
    revision: number;
    generation: number;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let dirty = false;
  let lastRevision = useBook.getState().revision;
  let inFlight: Promise<void> | null = null;
  const queue: Snapshot[] = [];

  const write = async (snap: Snapshot): Promise<void> => {
    let failed = false;
    let error: unknown = null;
    try {
      await save(snap.path, snap.json);
    } catch (e) {
      failed = true;
      error = e;
    }
    if (stopped) return;
    if (snap.generation !== generation) {
      if (failed) options.onLost?.(snap.path, error);
      return;
    }
    // The same book is open: a failed save leaves it unsaved, to be tried again.
    if (failed) dirty = true;
    // Only show the result if the book is unedited since.
    if (useBook.getState().revision === snap.revision) {
      useBook.setState(failed ? { saveState: 'failed', saveError: error } : { saveState: 'saved', saveError: null });
    }
  };

  // Runs the queue in order. inFlight is cleared in the same tick the queue is
  // found empty, so a flush can never queue behind a loop that has already ended.
  const drain = (first: Snapshot): Promise<void> => {
    const task = (async () => {
      let snap: Snapshot | undefined = first;
      while (snap) {
        if (snap.generation === generation) useBook.setState({ saveState: 'saving' });
        await write(snap);
        snap = queue.shift();
      }
      inFlight = null;
    })();
    inFlight = task;
    return task;
  };

  const flush = (): Promise<void> => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    const { path, book, revision } = useBook.getState();
    if (!dirty || !path || !book) return inFlight ?? Promise.resolve();
    dirty = false;
    const snap = { path, json: JSON.stringify(book), revision, generation };
    if (inFlight) {
      // Coalesce only edits to the same book; never drop another book's edit.
      const last = queue[queue.length - 1];
      if (last && last.path === snap.path && last.generation === snap.generation) queue[queue.length - 1] = snap;
      else queue.push(snap);
      return inFlight;
    }
    return drain(snap);
  };

  const unsubscribe = useBook.subscribe((state) => {
    if (state.revision === lastRevision) return;
    lastRevision = state.revision;
    if (!state.book) return;
    dirty = true;
    useBook.setState({ saveState: 'waiting' });
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => void flush(), delayMs);
  });

  const retry = (): Promise<void> => {
    if (useBook.getState().book) dirty = true;
    return flush();
  };

  flushHook = flush;
  retryHook = retry;
  return () => {
    stopped = true;
    unsubscribe();
    if (timer !== undefined) clearTimeout(timer);
    if (flushHook === flush) flushHook = null;
    if (retryHook === retry) retryHook = null;
  };
}
