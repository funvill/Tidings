// The open book, its undo history and its autosave. No React or DOM here: the
// zustand store is framework-free until a component subscribes to it.

import { produce } from 'immer';
import { create } from 'zustand';
import type { PhotoRecord } from '../api/bindings/PhotoRecord';
import type { Book } from './model';

/** One photo in the book's library, as the shell reads it. */
export type LibraryPhoto = PhotoRecord;

export type SaveState = 'saved' | 'waiting' | 'saving' | 'failed';

export const UNDO_LIMIT = 200;
export const AUTOSAVE_DELAY_MS = 1000;

export interface BookState {
  path: string | null;
  book: Book | null;
  library: LibraryPhoto[];
  /** Ids of library photos whose file is not where it was. */
  missing: string[];
  selection: { photos: string[] };
  canUndo: boolean;
  canRedo: boolean;
  saveState: SaveState;
  /** Why the last save failed, as the save function rejected; null unless `failed`. */
  saveError: unknown;
  /** Counts book edits (change, undo, redo) so autosave can tell them from open and close. */
  revision: number;
  open(path: string, book: Book, library: LibraryPhoto[], missing?: string[]): void;
  close(): void;
  /** One undo step. */
  change(label: string, fn: (draft: Book) => void): void;
  undo(): void;
  redo(): void;
  setLibrary(photos: LibraryPhoto[]): void;
  setMissing(ids: string[]): void;
  /** Selects these library photos, in this order. */
  select(ids: string[]): void;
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
// Set by startAutosave: saves the current book now, if it has unsaved edits.
let flushHook: (() => Promise<void>) | null = null;
// Set by startAutosave: saves the current book now, edited or not.
let retryHook: (() => Promise<void>) | null = null;

export const useBook = create<BookState>()((set, get) => {
  const flags = () => ({ canUndo: undoStack.length > 0, canRedo: redoStack.length > 0 });
  return {
    path: null,
    book: null,
    library: [],
    missing: [],
    selection: { photos: [] },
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
      set({
        path,
        book,
        library,
        missing,
        selection: { photos: [] },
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
      set({
        path: null,
        book: null,
        library: [],
        missing: [],
        selection: { photos: [] },
        ...flags(),
        saveState: 'saved',
        saveError: null,
      });
    },
    change(label, fn) {
      const { book, revision } = get();
      if (!book) return;
      const next = produce(book, fn);
      if (next === book) return;
      undoStack.push({ label, book });
      if (undoStack.length > UNDO_LIMIT) undoStack.shift();
      redoStack = [];
      set({ book: next, ...flags(), revision: revision + 1 });
    },
    undo() {
      const { book, revision } = get();
      const step = undoStack.pop();
      if (!book || !step) return;
      redoStack.push({ label: step.label, book });
      set({ book: step.book, ...flags(), revision: revision + 1 });
    },
    redo() {
      const { book, revision } = get();
      const step = redoStack.pop();
      if (!book || !step) return;
      undoStack.push({ label: step.label, book });
      set({ book: step.book, ...flags(), revision: revision + 1 });
    },
    setLibrary(photos) {
      set({ library: photos });
    },
    setMissing(ids) {
      set({ missing: ids });
    },
    select(ids) {
      set({ selection: { photos: ids } });
    },
  };
});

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
