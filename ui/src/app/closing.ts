// Why the window or the book could not close: its last changes would not
// save. While this holds a reason, the window shows the question; nothing
// else keeps it.

import { create } from "zustand";

/** What the question does with each answer. */
export interface CloseAnswers {
  /** Close without saving; with none, it closes the window. */
  closeAnyway?: () => void;
  /** Keep open, Escape, or the question going away unanswered. */
  keep?: () => void;
}

interface CloseProblemState {
  /** Set while the question is showing: the failure the save gave, and what each answer does. */
  asking: ({ error: unknown } & CloseAnswers) | null;
  ask(error: unknown, answers?: CloseAnswers): void;
  /** Keep open: the question goes, and its `keep` runs. */
  dismiss(): void;
  /** Close without saving: the question goes, and its `closeAnyway` runs. Returns whether there was one. */
  closeAnyway(): boolean;
}

export const useCloseProblem = create<CloseProblemState>((set, get) => ({
  asking: null,
  ask: (error, answers = {}) => set({ asking: { error, ...answers } }),
  dismiss: () => {
    const keep = get().asking?.keep;
    set({ asking: null });
    keep?.();
  },
  closeAnyway: () => {
    const go = get().asking?.closeAnyway;
    set({ asking: null });
    go?.();
    return go !== undefined;
  },
}));
