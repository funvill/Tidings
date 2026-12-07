// Why the window or the book could not close: its last changes would not
// save. While this holds a reason, the window shows the question; nothing
// else keeps it.

import { create } from "zustand";

interface CloseProblemState {
  /**
   * Set while the question is showing: the failure the save gave, and what
   * Close without saving does (with none, it closes the window).
   */
  asking: { error: unknown; closeAnyway?: () => void } | null;
  ask(error: unknown, closeAnyway?: () => void): void;
  dismiss(): void;
}

export const useCloseProblem = create<CloseProblemState>((set) => ({
  asking: null,
  ask: (error, closeAnyway) => set({ asking: { error, closeAnyway } }),
  dismiss: () => set({ asking: null }),
}));
