// The open book, its undo history and its autosave. No React or DOM here: the
// zustand store is framework-free until a component subscribes to it.

import { produce } from 'immer';
import { create } from 'zustand';
import type { Book } from './model';

/** The photo library entry. Task 3 replaces this with the generated PhotoRecord binding. */
export interface LibraryPhoto {
  id: string;
}

export type SaveState = 'saved' | 'waiting' | 'saving' | 'failed';

export const UNDO_LIMIT = 200;
export const AUTOSAVE_DELAY_MS = 1000;

export interface BookState {
  path: string | null;
  book: Book | null;
  library: LibraryPhoto[];
  selection: { photos: string[] };
  canUndo: boolean;
  canRedo: boolean;
  saveState: SaveState;
  /** Counts book edits (change, undo, redo) so autosave can tell them from open and close. */
  revision: number;
  open(path: string, book: Book, library: LibraryPhoto[]): void;
  close(): void;
  /** One undo step. */
  change(label: string, fn: (draft: Book) => void): void;
  undo(): void;
  redo(): void;
  setLibrary(photos: LibraryPhoto[]): void;
}

// History lives outside the state: it is large and nothing renders it. The
// label is kept for the later "Undo <label>" menu text.
interface Step {
  label: string;
  book: Book;
}
let undoStack: Step[] = [];
let redoStack: Step[] = [];

export const useBook = create<BookState>()((set, get) => {
  const flags = () => ({ canUndo: undoStack.length > 0, canRedo: redoStack.length > 0 });
  return {
    path: null,
    book: null,
    library: [],
    selection: { photos: [] },
    canUndo: false,
    canRedo: false,
    saveState: 'saved',
    revision: 0,

    open(path, book, library) {
      undoStack = [];
      redoStack = [];
      set({ path, book, library, selection: { photos: [] }, ...flags(), saveState: 'saved' });
    },
    close() {
      undoStack = [];
      redoStack = [];
      set({ path: null, book: null, library: [], selection: { photos: [] }, ...flags(), saveState: 'saved' });
    },
    change(label, fn) {
      const { book, revision } = get();
      if (!book) return;
      undoStack.push({ label, book });
      if (undoStack.length > UNDO_LIMIT) undoStack.shift();
      redoStack = [];
      set({ book: produce(book, fn), ...flags(), revision: revision + 1 });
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
  };
});

/**
 * Saves the book `delayMs` after the last edit. A failed save sets `failed`; the
 * next edit schedules another try. Returns a function that stops it.
 */
export function startAutosave(save: (bookJson: string) => Promise<void>, delayMs = AUTOSAVE_DELAY_MS): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let lastRevision = useBook.getState().revision;

  const run = async () => {
    timer = undefined;
    const { book, revision } = useBook.getState();
    if (stopped || !book) return;
    useBook.setState({ saveState: 'saving' });
    let next: 'saved' | 'failed' = 'saved';
    try {
      await save(JSON.stringify(book));
    } catch {
      next = 'failed';
    }
    // An edit made while saving has already set 'waiting' and a new timer.
    if (!stopped && useBook.getState().revision === revision) useBook.setState({ saveState: next });
  };

  const unsubscribe = useBook.subscribe((state) => {
    if (state.revision === lastRevision) return;
    lastRevision = state.revision;
    if (!state.book) return;
    useBook.setState({ saveState: 'waiting' });
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => void run(), delayMs);
  });

  return () => {
    stopped = true;
    unsubscribe();
    if (timer !== undefined) clearTimeout(timer);
  };
}
