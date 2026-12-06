// Why the window could not close: its last changes would not save. While this
// holds a reason, the window shows the question; nothing else keeps it.

import { create } from "zustand";

interface CloseProblemState {
  /** Set while the question is showing; the failure the save gave. */
  asking: { error: unknown } | null;
  ask(error: unknown): void;
  dismiss(): void;
}

export const useCloseProblem = create<CloseProblemState>((set) => ({
  asking: null,
  ask: (error) => set({ asking: { error } }),
  dismiss: () => set({ asking: null }),
}));
