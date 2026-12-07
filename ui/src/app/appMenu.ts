// The entries every "…" menu ends with, on the start screen and in the book
// window: Check for updates and About Tidings. No React here.

import { create } from "zustand";
import type { MenuEntry } from "../controls";
import { appText } from "../text/app";
import { checkForUpdates, resetUpdates } from "./updates";

/** Whether the About dialog is open. */
export const useAboutOpen = create<{ open: boolean }>(() => ({ open: false }));

export function appMenuEntries(): MenuEntry[] {
  return [
    {
      id: "check-updates",
      label: appText.checkForUpdates,
      icon: "download",
      onSelect: () => void checkForUpdates({ manual: true }),
    },
    { id: "about", label: appText.about, icon: "info", onSelect: () => useAboutOpen.setState({ open: true }) },
  ];
}

/** For tests: About closed and a new update session. */
export function resetAppMenu(): void {
  useAboutOpen.setState({ open: false });
  resetUpdates();
}
