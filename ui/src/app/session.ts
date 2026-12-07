// The open book's life with the shell: making, opening, copying and closing
// it, saving it, and what other launches and drops ask for. No React here.
//
// The shell's save command takes no path: it writes whatever book the shell
// has open. So every call that changes which book that is first saves the
// edits still waiting, and a save for any other book is refused here rather
// than written into the wrong file.

import { api, type OpenRequest, type Problem } from "../api";
import { framedPhotoIds, newBook, readBook, type Book, type Paper } from "../book/model";
import {
  AUTOSAVE_DELAY_MS,
  flushAutosave,
  retrySave,
  startAutosave,
  useBook,
  type LibraryPhoto,
} from "../book/store";
import { focusableIn } from "../controls/focus";
import { showToast } from "../controls/toastQueue";
import { stageDropAt } from "../editor/dragStore";
import { addPhotos, addPhotosToPlace } from "../library/adding";
import { forgetFailedThumbnails } from "../library/thumbnails";
import { resetLibraryView } from "../library/view";
import { bookText, problemReason } from "../text/book";
import { useCloseProblem } from "./closing";
import { exportRunning, stopExport } from "./exportRun";
import { overlayOpen } from "./overlay";
import { setShellBook, shellBook } from "./shellBook";

/**
 * Opens, makes and closes books one at a time. Two at once (two dropped
 * books, a second launch during a drop) would each remember a different
 * "book before", and one failing could leave the page believing none is open.
 */
let turn: Promise<unknown> = Promise.resolve();
function inTurn<T>(job: () => Promise<T>): Promise<T> {
  const run = turn.then(job, job);
  turn = run.catch(() => {});
  return run;
}

/** The last save that failed, so a save refused here can say the real reason. */
let lastFailure: { path: string; error: unknown } | null = null;
/** Photos another launch or a drop asked for while no book was open. */
let waiting: string[] = [];

const noBookOpen: Problem = { kind: "NoBookOpen", detail: "{}" };

/** Saves through the shell, only into the book it was opened from. */
async function save(path: string, json: string): Promise<void> {
  if (path !== shellBook()) throw lastFailure?.path === path ? lastFailure.error : noBookOpen;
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
  setShellBook(null);
  lastFailure = null;
  waiting = [];
  useCloseProblem.getState().dismiss();
}

/** Shows the book the shell has just opened, and adds any photos waiting for one. */
function adopt(path: string, book: Book, photos: LibraryPhoto[], missing: string[]): void {
  setShellBook(path);
  lastFailure = null;
  resetLibraryView();
  forgetFailedThumbnails();
  useBook.getState().open(path, book, photos, missing);
  if (waiting.length > 0) {
    const paths = waiting;
    waiting = [];
    void addPhotos(paths);
  }
}

/**
 * Runs a shell call that changes which book is open. Until it answers, the
 * page counts no book as open in the shell, so no save or photo command can
 * land in the wrong one; if it fails, the book before is open again.
 */
async function switching<T>(call: () => Promise<T>): Promise<T> {
  const before = shellBook();
  setShellBook(null);
  try {
    return await call();
  } catch (error) {
    setShellBook(before);
    throw error;
  }
}

/**
 * Takes the photos the book removed out of its file for good, as it is
 * opened again: until it was closed, undo could bring them back. This runs
 * before the book is shown, so nothing else reaches the shell first. Not an
 * edit and not undoable; the book is saved without them once it is shown.
 * If the shell refuses, they stay listed and go at the next open.
 */
async function purgeRemoved(opened: { book: Book; photos: LibraryPhoto[]; missing: string[] }): Promise<boolean> {
  // Only ids, and never a photo a frame still holds: that one stays in the
  // library (it is no longer listed as removed) rather than be lost.
  const framed = framedPhotoIds(opened.book);
  const ids = opened.book.removed.filter((id): id is string => typeof id === "string" && !framed.has(id));
  if (opened.book.removed.length === 0) return false;
  if (ids.length === 0) {
    opened.book = { ...opened.book, removed: [] };
    return true;
  }
  try {
    await api.photosRemove(ids);
  } catch {
    return false;
  }
  const gone = new Set(ids);
  opened.book = { ...opened.book, removed: [] };
  opened.photos = opened.photos.filter((p) => !gone.has(p.id));
  opened.missing = opened.missing.filter((id) => !gone.has(id));
  return true;
}

/**
 * Makes a new book file and opens it. Rejects with the shell's Problem. If
 * the open book's last changes would not save, it asks first and waits for
 * the answer: resolves to false after Keep open, true once the book is made.
 */
export function createBook(path: string, title: string, paper: Paper): Promise<boolean> {
  return inTurn(async () => {
    let answer: (go: boolean) => void = () => {};
    const answered = new Promise<boolean>((resolve) => (answer = resolve));
    const ready = await readyToLeave({ closeAnyway: () => answer(true), keep: () => answer(false) });
    if (!ready.go && !(await answered)) return false;
    const book = newBook(title, paper);
    await switching(() => api.bookNew(path, JSON.stringify(book), false));
    adopt(path, book, [], []);
    return true;
  });
}

/**
 * After an open failed: a failed reopen of the open book itself leaves none
 * open in the shell, a failed open of another leaves the old one. Ask which;
 * if none, go to the start.
 */
async function checkStillOpen(): Promise<void> {
  if (useBook.getState().book === null) return;
  let current: string | null;
  try {
    current = await api.bookCurrent();
  } catch {
    return;
  }
  if (current === null) {
    setShellBook(null);
    useBook.getState().close();
  } else {
    // Whatever the shell has open is what saves must go to.
    setShellBook(current);
  }
}

/**
 * Puts text still being typed into the book. The fields that edit in place
 * (the spread's text and captions, the spine width, the inch fields, the
 * draft's Pages) commit when they lose the focus, and a close from the
 * window's title bar or Alt+F4 does not reliably take it from them.
 */
function commitTyping(): HTMLElement | null {
  if (typeof document === "undefined") return null;
  const focused = document.activeElement;
  if (!(focused instanceof HTMLElement) || focused === document.body) return null;
  focused.blur();
  return focused;
}

/**
 * Puts the focus back on `was` (what `commitTyping` took it from) once the
 * book stays, so no one is left with nothing focused. If `was` has gone or
 * cannot take the focus, the first control on the page takes it. Nothing
 * is moved if something already has the focus.
 */
function giveFocusBack(was: HTMLElement | null): void {
  if (typeof document === "undefined") return;
  const now = document.activeElement;
  if (now instanceof HTMLElement && now !== document.body) return;
  if (was !== null && was.isConnected && was.closest("[inert]") === null) {
    was.focus();
    if (document.activeElement === was) return;
  }
  focusableIn(document.body)[0]?.focus();
}

/** Lets React draw what a change in the store has just asked for. */
const drawn = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * Gets the open book ready to be closed or replaced: commits what is being
 * typed, stops an export under way (it names the open book's photos) and
 * saves what is waiting. If that save failed, the book stays: the person is
 * asked, as closing the window asks; `closeAnyway` runs if they choose Close
 * without saving, `keep` if they keep it open. Resolves to whether the book
 * may go now, and what had the focus (to give it back if the book stays).
 */
async function readyToLeave({
  anyway = false,
  closeAnyway,
  keep,
}: {
  anyway?: boolean;
  closeAnyway: () => void;
  keep?: () => void;
}): Promise<{ go: boolean; was: HTMLElement | null }> {
  const was = commitTyping();
  await stopExport();
  await flushAutosave();
  const { book, saveState, saveError } = useBook.getState();
  if (anyway || book === null || saveState !== "failed") return { go: true, was };
  // The question gives the focus back to what had it when it opened.
  giveFocusBack(was);
  useCloseProblem.getState().ask(saveError, { closeAnyway, keep });
  return { go: false, was };
}

/**
 * Opens a book, closing the open one. A failure is a toast; resolves to
 * whether it opened. If the open book's last changes would not save, it
 * asks first and resolves to false; `anyway` opens without asking.
 */
export function openBook(path: string, { anyway = false }: { anyway?: boolean } = {}): Promise<boolean> {
  return inTurn(() => openBookNow(path, anyway));
}

async function openBookNow(path: string, anyway: boolean): Promise<boolean> {
  if (shellBook() === path && useBook.getState().path === path) return true;
  const closeAnyway = () => void openBook(path, { anyway: true });
  const { go, was } = await readyToLeave({ anyway, closeAnyway });
  if (!go) return false;
  const failed = async () => {
    await drawn();
    giveFocusBack(was);
    return false;
  };
  let opened;
  try {
    opened = await switching(() => api.bookOpen(path));
  } catch (error) {
    showToast({ kind: "error", message: bookText.couldNotOpen(path, problemReason(error)) });
    await checkStillOpen();
    return failed();
  }
  let book: Book | null = null;
  try {
    book = readBook(JSON.parse(opened.doc_json));
  } catch {
    // Reported below.
  }
  if (book === null) {
    showToast({ kind: "error", message: bookText.couldNotOpen(path, bookText.unreadableDoc) });
    setShellBook(null);
    await api.bookClose().catch(() => {});
    useBook.getState().close();
    return failed();
  }
  const shown = { book, photos: opened.photos, missing: opened.missing };
  const purged = await purgeRemoved(shown);
  adopt(path, shown.book, shown.photos, shown.missing);
  if (purged) await retrySave();
  return true;
}

/** Writes a copy of the open book, its waiting edits saved first. Rejects with the shell's Problem. */
export async function saveCopy(to: string): Promise<void> {
  await flushAutosave();
  await api.bookSaveCopy(to);
}

/**
 * Saves the waiting edits, closes the book, and goes back to the start
 * screen. If those edits would not save, it asks first; `anyway` closes
 * without asking.
 */
export function closeBook({ anyway = false }: { anyway?: boolean } = {}): Promise<void> {
  return inTurn(async () => {
    const closeAnyway = () => void closeBook({ anyway: true });
    if (!(await readyToLeave({ anyway, closeAnyway })).go) return;
    setShellBook(null);
    try {
      await api.bookClose();
    } catch {
      // The shell has nothing open: closing is done either way.
    }
    useBook.getState().close();
  });
}

/** Photos to add once a book is open, with a word to say so. */
function keepForLater(paths: string[]): void {
  if (paths.length === 0) return;
  waiting = [...waiting, ...paths];
  showToast({ kind: "info", message: bookText.addLater(waiting.length) });
}

/** What a launch asked for: a book opens; photos go into the open book, never into another. */
export async function handleOpenRequest(request: OpenRequest): Promise<void> {
  const book = request.books[0];
  if (book !== undefined && !(await openBook(book))) return;
  if (request.photos.length === 0) return;
  if (useBook.getState().book !== null) await addPhotos(request.photos);
  else keepForLater(request.photos);
}

/**
 * Files dropped on the window: a dropped book opens, photos go into the open
 * book. Photos alone dropped over the spread (`at`, in CSS pixels from the
 * window's corner) are also placed there, as a library drag would place
 * them: the target is fixed at the drop, and placed only if the same book
 * and spread are still there once the photos are added.
 */
export async function handleDrop(paths: string[], at?: { x: number; y: number }): Promise<void> {
  // A dialog or menu is in front: the drop was not meant for the book.
  if (overlayOpen()) return;
  const isBookPath = (p: string) => /\.tidings$/i.test(p);
  const books = paths.filter(isBookPath);
  const photos = paths.filter((p) => !isBookPath(p));
  const place = books.length === 0 && at !== undefined && useBook.getState().book !== null ? stageDropAt(at) : null;
  if (place === null) {
    await handleOpenRequest({ books, photos });
    return;
  }
  // A photo the book had removed comes back in the placing's undo step.
  const taken = await addPhotosToPlace(photos);
  place(taken.ids, taken.back);
}

/**
 * The shell asks before the window closes: stop an export under way and
 * wait for it to clear up, save what is waiting, then close; if that save
 * fails, stay open and ask whether to close anyway.
 */
async function answerClose(): Promise<void> {
  const was = commitTyping();
  if (exportRunning()) showToast({ kind: "info", message: bookText.closeStopsExport });
  await stopExport();
  await flushAutosave();
  const { saveState, saveError } = useBook.getState();
  if (saveState === "failed") {
    // The window stays open, and the person chooses: keep it, or close and lose the edits.
    await api.windowCloseKeep();
    giveFocusBack(was);
    useCloseProblem.getState().ask(saveError);
  } else {
    await api.windowCloseNow();
  }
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

  void keep(api.onFilesDropped((drop) => void handleDrop(drop.paths, { x: drop.x, y: drop.y })));
  void keep(api.onCloseRequested(() => void answerClose().catch(() => {})));
  void keep(api.onOpenRequest((request) => void handleOpenRequest(request)))
    .then(() => api.openRequestTake())
    .then((request) => handleOpenRequest(request));

  return () => {
    live = false;
    stopAutosave();
    for (const stop of unlisten) stop();
  };
}
