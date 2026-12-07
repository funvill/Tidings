// Which book the shell has open, as far as the page knows, and whether that
// is the book the page shows. The shell's save and photo commands take no
// path: they act on whatever book the shell has open. While the page asks the
// shell to open, make or close a book, the answer is "none", so nothing is
// sent that could land in the wrong book.

import { useBook } from "../book/store";

let open: string | null = null;

/** The book the shell has open; null while none is, or while it is changing. */
export function shellBook(): string | null {
  return open;
}

export function setShellBook(path: string | null): void {
  open = path;
}

/** Whether a photo command now reaches the book the page shows. */
export function shellHasShownBook(): boolean {
  const shown = useBook.getState().path;
  return shown !== null && shown === open;
}
