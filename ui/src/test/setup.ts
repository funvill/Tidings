import "@testing-library/jest-dom/vitest";
import { afterEach, vi } from "vitest";
import { cleanup } from "@testing-library/react";
import { api } from "../api";
import type { FakeApi } from "../api/fake";
import { useSettingsOpen } from "../app/appMenu";
import { resetSession } from "../app/session";
import { resetCoverage } from "../editor/coverage";
import { useDrag } from "../editor/dragStore";
import { useBookSettings } from "../editor/bookSettingsState";
import { useDraftPanel } from "../editor/draftState";
import { forgetPanelLayout } from "../editor/panelLayout";
import { resetSavedLayouts } from "../editor/savedLayouts";
import { useBook } from "../book/store";
import { useToasts } from "../controls/toastQueue";
import { forgetFailedThumbnails } from "../library/thumbnails";
import { resetLibraryView } from "../library/view";

// Testing Library waits with setTimeout and advances fake timers only when
// it sees Jest's; hand it Vitest's, so tests can use vi.useFakeTimers().
(globalThis as unknown as { jest: unknown }).jest = {
  advanceTimersByTime: (ms: number) => vi.advanceTimersByTime(ms),
};

afterEach(() => {
  cleanup();
  // The app's own state starts every test empty too: no book, no toasts.
  useBook.getState().close();
  resetSession();
  resetCoverage();
  resetSavedLayouts();
  forgetPanelLayout();
  useDrag.getState().end();
  resetLibraryView();
  forgetFailedThumbnails();
  useToasts.setState({ toasts: [] });
  useDraftPanel.getState().hide();
  useSettingsOpen.setState({ open: false });
  useBookSettings.setState({ open: false });
  // The shared fake shell starts every test empty.
  (api as FakeApi).control.reset();
});
