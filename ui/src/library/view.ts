// How the library is being looked at: the filter, the photo the keyboard is
// on, where a Shift-click range starts, and the refused files to list. Kept
// outside React so adding photos (from a paste, a drop or another launch)
// can point the grid at what it added.

import { create } from "zustand";
import type { RefusedFile } from "../api";

export type LibraryFilter = "all" | "not-placed" | "favourites";

interface LibraryView {
  filter: LibraryFilter;
  /** The photo the keyboard is on; arrow keys move from it. */
  current: string | null;
  /** Where a Shift-click or Shift+arrow range starts. */
  anchor: string | null;
  /** Bumped to make the grid show `current` (after an add). */
  reveal: number;
  /** The files listed by the "Files not added" dialog, or null when it is closed. */
  refused: RefusedFile[] | null;
  setFilter(filter: LibraryFilter): void;
  setCurrent(current: string | null, anchor?: string | null): void;
  /** Puts the keyboard on `id`, starts a range there, and scrolls it into view. */
  revealPhoto(id: string): void;
  showRefused(files: RefusedFile[] | null): void;
}

const initial = { filter: "all" as LibraryFilter, current: null, anchor: null, reveal: 0, refused: null };

export const useLibraryView = create<LibraryView>()((set) => ({
  ...initial,
  setFilter: (filter) => set({ filter }),
  setCurrent: (current, anchor) => set(anchor === undefined ? { current } : { current, anchor }),
  revealPhoto: (id) => set((s) => ({ current: id, anchor: id, reveal: s.reveal + 1 })),
  showRefused: (refused) => set({ refused }),
}));

/** Back to how a newly opened book is shown. */
export function resetLibraryView(): void {
  useLibraryView.setState(initial);
}
