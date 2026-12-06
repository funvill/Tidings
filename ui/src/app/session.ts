// The open book's life with the shell: making, opening, copying and closing
// it, saving it, and what other launches and drops ask for. No React here.
//
// The shell's save command takes no path: it writes whatever book the shell
// has open. So every call that changes which book that is first saves the
// edits still waiting, and a save for any other book is refused here rather
// than written into the wrong file.

import { api, type OpenRequest, type Problem } from "../api";
import { newBook, type Book, type Paper } from "../book/model";
import { AUTOSAVE_DELAY_MS, flushAutosave, startAutosave, useBook, type LibraryPhoto } from "../book/store";
import { showToast } from "../controls/toastQueue";
import { addPhotos } from "../library/adding";
import { resetLibraryView } from "../library/view";
import { bookText, problemReason } from "../text/book";

/** The book the shell has open, as far as the page knows. */
let shellPath: string | null = null;
/** The last save that failed, so a save refused here can say the real reason. */
let lastFailure: { path: string; error: unknown } | null = null;
/** Photos another launch or a drop asked for while no book was open. */
let waiting: string[] = [];

const noBookOpen: Problem = { kind: "NoBookOpen", detail: "{}" };

/** Saves through the shell, only into the book it was opened from. */
async function save(path: string, json: string): Promise<void> {
  if (path !== shellPath) throw lastFailure?.path === path ? lastFailure.error : noBookOpen;
  try {
    await api.bookSaveDoc(json);
    lastFailure = null;
  } catch (error) {
    lastFailure = { path, error };
    throw error;
  }
}

/** Forgets the session; for tests. */
export function resetSession(): void {
  shellPath = null;
  lastFailure = null;
  waiting = [];
}

function isBook(value: unknown): value is Book {
  if (typeof value !== "object" || value === null) return false;
  const book = value as Partial<Book>;
  return typeof book.title === "string" && Array.isArray(book.spreads) && typeof book.cover === "object";
}

/** Shows the book the shell has just opened, and adds any photos waiting for one. */
function adopt(path: string, book: Book, photos: LibraryPhoto[], missing: string[]): void {
  shellPath = path;
  lastFailure = null;
  resetLibraryView();
  useBook.getState().open(path, book, photos, missing);
  if (waiting.length > 0) {
    const paths = waiting;
    waiting = [];
    void addPhotos(paths);
  }
}

/** Makes a new book file and opens it. Rejects with the shell's Problem. */
export async function createBook(path: string, title: string, paper: Paper): Promise<void> {
  await flushAutosave();
  const book = newBook(title, paper);
  await api.bookNew(path, JSON.stringify(book));
  adopt(path, book, [], []);
}

/**
 * After an open failed: the shell may have closed the open book first. A
 * save of the book on screen finds out; if none is open, go to the start.
 */
async function checkStillOpen(): Promise<void> {
  const { book, path } = useBook.getState();
  if (book === null || path === null) return;
  try {
    await save(path, JSON.stringify(book));
  } catch (error) {
    if ((error as Problem | null)?.kind === "NoBookOpen") {
      shellPath = null;
      useBook.getState().close();
    }
  }
}

/** Opens a book, closing the open one. A failure is a toast; resolves to whether it opened. */
export async function openBook(path: string): Promise<boolean> {
  if (shellPath === path && useBook.getState().path === path) return true;
  await flushAutosave();
  let opened;
  try {
    opened = await api.bookOpen(path);
  } catch (error) {
    showToast({ kind: "error", message: bookText.couldNotOpen(path, problemReason(error)) });
    await checkStillOpen();
    return false;
  }
  let book: unknown = null;
  try {
    book = JSON.parse(opened.doc_json);
  } catch {
    // Reported below.
  }
  if (!isBook(book)) {
    showToast({ kind: "error", message: bookText.couldNotOpen(path, bookText.unreadableDoc) });
    await api.bookClose().catch(() => {});
    shellPath = null;
    useBook.getState().close();
    return false;
  }
  adopt(path, book, opened.photos, opened.missing);
  return true;
}

/** Writes a copy of the open book, its waiting edits saved first. Rejects with the shell's Problem. */
export async function saveCopy(to: string): Promise<void> {
  await flushAutosave();
  await api.bookSaveCopy(to);
}

/** Saves the waiting edits, closes the book, and goes back to the start screen. */
export async function closeBook(): Promise<void> {
  await flushAutosave();
  try {
    await api.bookClose();
  } catch {
    // The shell has nothing open: closing is done either way.
  }
  shellPath = null;
  useBook.getState().close();
}

/** Photos to add once a book is open, with a word to say so. */
function keepForLater(paths: string[]): void {
  if (paths.length === 0) return;
  waiting = [...waiting, ...paths];
  showToast({ kind: "info", message: bookText.addLater(waiting.length) });
}

/** What a launch asked for: a book opens; photos go into the open book. */
export async function handleOpenRequest(request: OpenRequest): Promise<void> {
  const book = request.books[0];
  if (book !== undefined) await openBook(book);
  if (request.photos.length === 0) return;
  if (useBook.getState().book !== null) await addPhotos(request.photos);
  else keepForLater(request.photos);
}

/** Files dropped on the window: into the open book, or a dropped book opens. */
export async function handleDrop(paths: string[]): Promise<void> {
  if (useBook.getState().book !== null) {
    await addPhotos(paths);
    return;
  }
  const isBookPath = (p: string) => /\.tidings$/i.test(p);
  await handleOpenRequest({ books: paths.filter(isBookPath), photos: paths.filter((p) => !isBookPath(p)) });
}

/**
 * Starts autosave and listens to the shell. Returns the function that
 * stops it. The first launch's command line is acted on even if this is
 * stopped meanwhile, since it can be taken only once.
 */
export function startSession({ delayMs = AUTOSAVE_DELAY_MS }: { delayMs?: number } = {}): () => void {
  const stopAutosave = startAutosave(save, delayMs, {
    onLost: (path, error) => showToast({ kind: "error", message: bookText.notSaved(path, problemReason(error)) }),
  });
  let live = true;
  const unlisten: (() => void)[] = [];
  const keep = (listening: Promise<() => void>) =>
    listening.then((stop) => {
      if (live) unlisten.push(stop);
      else stop();
    });

  void keep(api.onFilesDropped((drop) => void handleDrop(drop.paths)));
  void keep(api.onOpenRequest((request) => void handleOpenRequest(request)))
    .then(() => api.openRequestTake())
    .then((request) => handleOpenRequest(request));

  // Closing the window: hand the waiting edits to the shell.
  const onLeave = () => void flushAutosave();
  window.addEventListener("pagehide", onLeave);
  window.addEventListener("beforeunload", onLeave);

  return () => {
    live = false;
    stopAutosave();
    for (const stop of unlisten) stop();
    window.removeEventListener("pagehide", onLeave);
    window.removeEventListener("beforeunload", onLeave);
  };
}
