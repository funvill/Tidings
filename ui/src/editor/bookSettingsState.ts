// Whether Book settings is open. A newly made book opens it once. No React here.

import { create } from "zustand";
import { useBook } from "../book/store";

export const useBookSettings = create<{ open: boolean }>(() => ({ open: false }));

// Another book (or none) closes it: it belongs to the book it was opened for.
useBook.subscribe((now, before) => {
  if (now.path !== before.path) useBookSettings.setState({ open: false });
});

export function openBookSettings(): void {
  useBookSettings.setState({ open: true });
}
