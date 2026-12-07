// Photos whose file is not where the book remembers it: looking for them in a
// folder, and checking now and then whether they are back. Only what the
// person sees counts: a photo the book removed is not missing, however its
// file is (see book/library.ts).

import { api } from "../api";
import { shellHasShownBook } from "../app/shellBook";
import { visibleLibrary, visibleMissing } from "../book/library";
import { useBook } from "../book/store";
import { showToast } from "../controls/toastQueue";
import { problemReason } from "../text/book";
import { libraryText } from "../text/library";

// A find changes which photos are missing. A check that started before it
// would answer with the old state and mark relinked photos missing again, so
// no check starts while a find runs, and one that was already out is
// discarded when it answers (its generation is not the current one).
let finding = 0;
let generation = 0;

/** The ids the person sees as missing now. */
export function missingNow(): string[] {
  const { library, book, missing } = useBook.getState();
  return visibleMissing({ library, book, missing });
}

/**
 * Asks for a folder and relinks the missing photos it holds, by file name and
 * then size. Says what it found; the photos stay where they are in the library
 * and on the pages, and the ones not found stay marked.
 */
export async function findMissingPhotos(): Promise<void> {
  if (!shellHasShownBook()) return;
  const folder = await api.pickFolder(libraryText.findTitle).catch(() => null);
  // The dialog took a while; the book may have changed under it.
  if (folder === null || !shellHasShownBook()) return;
  const { path, book } = useBook.getState();
  let result;
  finding++;
  generation++;
  try {
    result = await api.photosFind(folder);
  } catch (error) {
    showToast({ kind: "error", message: libraryText.couldNotFind(problemReason(error)) });
    return;
  } finally {
    finding--;
    generation++;
  }
  const state = useBook.getState();
  if (state.path !== path || state.book?.id !== book?.id) return;
  const byId = new Map(result.relinked.map((p) => [p.id, p]));
  state.setLibrary(state.library.map((p) => byId.get(p.id) ?? p));
  const stillMissing = state.missing.filter((id) => !byId.has(id));
  state.setMissing(stillMissing);
  const shown = new Set(visibleLibrary(useBook.getState()).map((p) => p.id));
  const found = result.relinked.filter((p) => shown.has(p.id)).length;
  showToast({
    kind: found > 0 ? "success" : "info",
    message: libraryText.found(found, missingNow().length),
  });
}

/** Asks the shell which files are not there now, and marks them. A failure leaves the marks as they were. */
export async function checkMissing(): Promise<void> {
  if (finding > 0 || !shellHasShownBook()) return;
  const path = useBook.getState().path;
  const started = generation;
  let ids: string[];
  try {
    ids = await api.photosCheckMissing();
  } catch {
    return;
  }
  const state = useBook.getState();
  if (state.path !== path || started !== generation || !shellHasShownBook()) return;
  const same = ids.length === state.missing.length && ids.every((id) => state.missing.includes(id));
  if (!same) state.setMissing(ids);
}

/** How long after the window regains focus the check waits, so a burst of focus events is one check. */
export const FOCUS_CHECK_DELAY_MS = 250;

/**
 * Checks for missing photos whenever the window regains focus. Skipped while
 * a book is switching (no command is sent then). Returns the function that stops it.
 */
export function watchMissingOnFocus(delayMs = FOCUS_CHECK_DELAY_MS): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const onFocus = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      void checkMissing();
    }, delayMs);
  };
  window.addEventListener("focus", onFocus);
  return () => {
    window.removeEventListener("focus", onFocus);
    if (timer !== undefined) clearTimeout(timer);
  };
}
