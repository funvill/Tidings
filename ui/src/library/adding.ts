// Every way photos come in (the picker, a paste, a drop, another launch)
// ends here: the new photos join the library, the photos named are
// selected, and toasts say what happened.

import { api, type AddResult } from "../api";
import { useBook } from "../book/store";
import { showToast } from "../controls/toastQueue";
import { problemReason } from "../text/book";
import { libraryText } from "../text/library";
import { useLibraryView } from "./view";

function isProblemOf(error: unknown, kind: string): boolean {
  return typeof error === "object" && error !== null && (error as { kind?: unknown }).kind === kind;
}

/** Puts an add's result into the library of the book at `path`, if it is still open. */
export function takeAddResult(path: string, result: AddResult): void {
  const state = useBook.getState();
  if (state.path !== path) return;
  const known = new Set(state.library.map((p) => p.id));
  const fresh = result.added.filter((p) => !known.has(p.id));
  if (fresh.length > 0) state.setLibrary([...state.library, ...fresh]);

  const named = [...new Set([...result.added.map((p) => p.id), ...result.already])];
  if (named.length > 0) {
    state.select(named);
    useLibraryView.getState().revealPhoto(named[0]!);
  }

  const said = [
    result.added.length > 0 ? libraryText.added(result.added.length) : null,
    result.already.length > 0 ? libraryText.already(result.already.length) : null,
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
}

/** Adds photos by path (files or folders) to the open book. */
export async function addPhotos(paths: string[]): Promise<void> {
  const path = useBook.getState().path;
  if (path === null || paths.length === 0) return;
  try {
    takeAddResult(path, await api.photosAdd(paths));
  } catch (error) {
    showToast({ kind: "error", message: libraryText.couldNotAdd(problemReason(error)) });
  }
}

/** Asks for photos with the picker and adds them. */
export async function pickAndAddPhotos(): Promise<void> {
  const paths = await api.pickPhotos();
  await addPhotos(paths);
}

/** Adds what the clipboard holds. */
export async function pastePhotos(): Promise<void> {
  const path = useBook.getState().path;
  if (path === null) return;
  try {
    takeAddResult(path, await api.photosPaste());
  } catch (error) {
    if (isProblemOf(error, "NothingToPaste")) showToast({ kind: "info", message: libraryText.nothingToPaste });
    else showToast({ kind: "error", message: libraryText.couldNotPaste(problemReason(error)) });
  }
}
