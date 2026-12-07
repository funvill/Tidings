// Whether Book settings is open. A newly made book opens it once. No React here.

import { create } from "zustand";

export const useBookSettings = create<{ open: boolean }>(() => ({ open: false }));

export function openBookSettings(): void {
  useBookSettings.setState({ open: true });
}
