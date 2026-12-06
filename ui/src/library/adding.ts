// Every way photos come in (the picker, a paste, a drop, another launch)
// ends here: the new photos join the library, the photos named are
// selected, and toasts say what happened.

import { api, type AddResult } from "../api";
import { shellHasShownBook } from "../app/shellBook";
import type { Book } from "../book/model";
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
  return takeAdd(path, result, true).ids;
}

/**
 * Photos an add named, for the stage to place, and those of them the book
 * had removed. The removed ones are not yet brought back: the placing
 * change brings them back, so the restore and the placing are one undo step.
 */
export interface ToPlace {
  ids: string[];
  back: string[];
}

/** Takes the book's removed photos in `back` off its removed list, on a draft. */
export function bringBack(draft: Book, back: readonly string[]): void {
  if (back.length === 0) return;
  const gone = new Set(back);
  draft.removed = draft.removed.filter((id) => !gone.has(id));
}

/** Brings back removed photos as their own undo step, when nothing placed them. */
export function bringBackAlone(back: readonly string[]): void {
  if (back.length > 0) useBook.getState().change(libraryText.addBack, (draft) => bringBack(draft, back));
}

function takeAdd(path: string, result: AddResult, restore: boolean): ToPlace {
  const state = useBook.getState();
  if (state.path !== path || state.book === null) return { ids: [], back: [] };
  const removed = new Set(state.book.removed);
  const back = new Set(result.already.filter((id) => removed.has(id)));
  if (back.size > 0 && restore) bringBackAlone([...back]);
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
  return { ids: named, back: [...back] };
}

/** Adds photos by path (files or folders) to the open book; resolves to the ids of the photos named. */
export async function addPhotos(paths: string[]): Promise<string[]> {
  return (await addPhotosToPlace(paths, true)).ids;
}

/** Adds photos by path for the stage to place; removed ones come back with the placing (see ToPlace) unless `restore`. */
export async function addPhotosToPlace(paths: string[], restore = false): Promise<ToPlace> {
  const path = useBook.getState().path;
  // While another book is opening, the shell's photo commands would reach it.
  if (path === null || paths.length === 0 || !shellHasShownBook()) return { ids: [], back: [] };
  try {
    return takeAdd(path, await api.photosAdd(paths), restore);
  } catch (error) {
    showToast({ kind: "error", message: libraryText.couldNotAdd(problemReason(error)) });
    return { ids: [], back: [] };
  }
}

/** Asks for photos with the picker and adds them. */
export async function pickAndAddPhotos(): Promise<void> {
  const paths = await api.pickPhotos();
  await addPhotos(paths);
}

/** Adds what the clipboard holds; resolves to the ids of the photos named. */
export async function pastePhotos(): Promise<string[]> {
  return (await pastePhotosToPlace(true)).ids;
}

/** Adds what the clipboard holds for the stage to place; removed ones come back with the placing (see ToPlace) unless `restore`. */
export async function pastePhotosToPlace(restore = false): Promise<ToPlace> {
  const path = useBook.getState().path;
  if (path === null || !shellHasShownBook()) return { ids: [], back: [] };
  try {
    return takeAdd(path, await api.photosPaste(), restore);
  } catch (error) {
    if (isProblemOf(error, "NothingToPaste")) showToast({ kind: "info", message: libraryText.nothingToPaste });
    else showToast({ kind: "error", message: libraryText.couldNotPaste(problemReason(error)) });
    return { ids: [], back: [] };
  }
}
