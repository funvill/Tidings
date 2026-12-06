// The library as the person sees it. A photo the book removed stays in the
// shell's records until the book is next opened (so undo can bring it back),
// and the library list the page holds still has it; this is the one place
// that rule lives. Anything that lists, counts or checks photos reads the
// library through here, never from `library` directly, so a later screen
// cannot forget it.

import type { Book } from "./model";
import type { LibraryPhoto } from "./store";

interface Source {
  library: readonly LibraryPhoto[];
  book: Book | null;
}

let lastLibrary: readonly LibraryPhoto[] | null = null;
let lastRemoved: readonly string[] | null = null;
let lastResult: LibraryPhoto[] = [];

/** The ids the book removed, taking only entries that are ids. */
export function removedIds(book: Book | null): ReadonlySet<string> {
  return new Set((book?.removed ?? []).filter((id): id is string => typeof id === "string"));
}

/**
 * The photos in the library that are not removed, in order. The same list
 * comes back while the library and the removed list are the same ones, so a
 * store subscription does not redraw for nothing; with nothing removed it is
 * the library itself. No book, no photos.
 */
export function visibleLibrary({ library, book }: Source): LibraryPhoto[] {
  if (book === null) return [];
  const removed = book.removed;
  if (lastLibrary === library && lastRemoved === removed) return lastResult;
  const gone = removedIds(book);
  const result = gone.size === 0 ? (library as LibraryPhoto[]) : library.filter((p) => !gone.has(p.id));
  lastLibrary = library;
  lastRemoved = removed;
  lastResult = result;
  return result;
}

/** The ids of the visible photos whose file is missing, in the order given. */
export function visibleMissing({ library, book, missing }: Source & { missing: readonly string[] }): string[] {
  const shown = new Set(visibleLibrary({ library, book }).map((p) => p.id));
  return missing.filter((id) => shown.has(id));
}
