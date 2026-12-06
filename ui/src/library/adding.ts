// Every way photos come in (the picker, a paste, a drop, another launch)
// ends here: the new photos join the library, the photos named are
// selected, and toasts say what happened.

import { api, type AddResult } from "../api";
import { shellHasShownBook } from "../app/shellBook";
import { useBook } from "../book/store";
import { showToast } from "../controls/toastQueue";
import { problemReason } from "../text/book";
import { libraryText } from "../text/library";
import { useLibraryView } from "./view";

function isProblemOf(error: unknown, kind: string): boolean {
  return typeof error === "object" && error !== null && (error as { kind?: unknown }).kind === kind;
}

/**
 * Puts an add's result into the library of the book at `path`, if it is
 * still open. A photo the book removed (it is kept until the book is opened
 * again, so undo can bring it back) comes back as already there: adding it
 * restores it, as one undo step, and it counts as added. Returns the ids
 * of the photos the add named (new or already there), in order.
 */
export function takeAddResult(path: string, result: AddResult): string[] {
  const state = useBook.getState();
  if (state.path !== path || state.book === null) return [];
  const removed = new Set(state.book.removed);
  const back = new Set(result.already.filter((id) => removed.has(id)));
  if (back.size > 0) {
    state.change(libraryText.addBack, (draft) => void (draft.removed = draft.removed.filter((id) => !back.has(id))));
  }
  const addedCount = result.added.length + back.size;
  const alreadyCount = result.already.length - back.size;
  const known = new Set(state.library.map((p) => p.id));
  const fresh = result.added.filter((p) => !known.has(p.id));
  if (fresh.length > 0) state.setLibrary([...state.library, ...fresh]);

  const named = [...new Set([...result.added.map((p) => p.id), ...result.already])];
  if (named.length > 0) {
    state.select(named);
    useLibraryView.getState().revealPhoto(named[0]!);
  }

  const said = [
    addedCount > 0 ? libraryText.added(addedCount) : null,
    alreadyCount > 0 ? libraryText.already(alreadyCount) : null,
  ].filter((s): s is string => s !== null);
  if (said.length > 0) showToast({ kind: "success", message: said.join(". ") });

  if (result.refused.length > 0) {
    const refused = result.refused;
    showToast({
      kind: "error",
      message: libraryText.refused(refused.length),
      action: { label: libraryText.show, onAction: () => useLibraryView.getState().showRefused(refused) },
    });
  }
  return named;
}

/** Adds photos by path (files or folders) to the open book; resolves to the ids of the photos named. */
export async function addPhotos(paths: string[]): Promise<string[]> {
  const path = useBook.getState().path;
  // While another book is opening, the shell's photo commands would reach it.
  if (path === null || paths.length === 0 || !shellHasShownBook()) return [];
  try {
    return takeAddResult(path, await api.photosAdd(paths));
  } catch (error) {
    showToast({ kind: "error", message: libraryText.couldNotAdd(problemReason(error)) });
    return [];
  }
}

/** Asks for photos with the picker and adds them. */
export async function pickAndAddPhotos(): Promise<void> {
  const paths = await api.pickPhotos();
  await addPhotos(paths);
}

/** Adds what the clipboard holds; resolves to the ids of the photos named. */
export async function pastePhotos(): Promise<string[]> {
  const path = useBook.getState().path;
  if (path === null || !shellHasShownBook()) return [];
  try {
    return takeAddResult(path, await api.photosPaste());
  } catch (error) {
    if (isProblemOf(error, "NothingToPaste")) showToast({ kind: "info", message: libraryText.nothingToPaste });
    else showToast({ kind: "error", message: libraryText.couldNotPaste(problemReason(error)) });
    return [];
  }
}
