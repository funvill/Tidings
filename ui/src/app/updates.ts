// The updater as the page sees it (docs/releasing.md): one quiet check at
// startup, Check for updates in the menus, and the banner's state. The
// shell does the network work; in a build that cannot update itself its
// check answers Off and asks nothing. No React here.

import { create } from "zustand";
import { api } from "../api";
import { flushAutosave, useBook } from "../book/store";
import { showToast } from "../controls/toastQueue";
import { appText } from "../text/app";
import { problemReason } from "../text/book";
import { stopExport } from "./exportRun";

interface UpdateState {
  /** The newer version a check found, or null. */
  version: string | null;
  /** Later was chosen: the banner stays hidden for the session, until a check from the menu. */
  later: boolean;
  /** Restart and update is under way. */
  installing: boolean;
}

export const useUpdate = create<UpdateState>(() => ({ version: null, later: false, installing: false }));

/**
 * Asks for a newer version. A quiet check (at startup) shows only what it
 * finds and never a failure; a manual one (the menu) always answers, and
 * brings back a banner that Later hid.
 */
export async function checkForUpdates({ manual }: { manual: boolean }): Promise<void> {
  try {
    const found = await api.updateCheck();
    if (found.kind === "found") {
      useUpdate.setState((s) => ({ version: found.version, later: manual ? false : s.later }));
      return;
    }
    if (!manual) return;
    if (found.kind === "off") {
      showToast({ kind: "info", message: appText.updatesOff });
      return;
    }
    // No release from the feed: none published yet, or a broken feed. Never "the newest version".
    if (found.kind === "not_published") {
      showToast({ kind: "info", message: appText.notPublished });
      return;
    }
    const version = await api.appVersion().catch(() => "");
    showToast({ kind: "success", message: appText.upToDate(version) });
  } catch (error) {
    if (manual) showToast({ kind: "error", message: appText.updateCheckFailed(problemReason(error)) });
  }
}

let checkedAtStartup = false;

/** The one quiet check of a session. */
export function checkAtStartup(): void {
  if (checkedAtStartup) return;
  checkedAtStartup = true;
  void checkForUpdates({ manual: false });
}

/** Hides the banner for the rest of the session. */
export function updateLater(): void {
  useUpdate.setState({ later: true });
}

/**
 * Restart and update: stops an export under way and saves the book's last
 * changes, as closing the window does, then hands over to the shell, which
 * installs the update and starts Tidings again. If the save fails, nothing
 * is installed.
 */
export async function restartAndUpdate(): Promise<void> {
  if (useUpdate.getState().installing) return;
  useUpdate.setState({ installing: true });
  try {
    await stopExport();
    await flushAutosave();
    if (useBook.getState().book !== null && useBook.getState().saveState === "failed") {
      showToast({ kind: "error", message: appText.updateNotSaved });
      return;
    }
    await api.updateInstall();
  } catch (error) {
    showToast({ kind: "error", message: appText.updateFailed(problemReason(error)) });
  } finally {
    useUpdate.setState({ installing: false });
  }
}

/** For tests: a new session. */
export function resetUpdates(): void {
  checkedAtStartup = false;
  useUpdate.setState({ version: null, later: false, installing: false });
}
