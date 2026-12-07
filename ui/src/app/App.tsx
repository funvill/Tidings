import { useEffect } from "react";
import { useBook } from "../book/store";
import { Toasts } from "../controls";
import { AboutDialog } from "./AboutDialog";
import { BookWindow } from "./BookWindow";
import { CloseFailedDialog } from "./CloseFailedDialog";
import { SettingsDialog } from "./SettingsDialog";
import { startSession } from "./session";
import { StartScreen } from "./StartScreen";
import { checkAtStartup } from "./updates";

interface AppProps {
  /** How long after an edit the book is saved; tests make it short. */
  autosaveDelayMs?: number;
}

/** The window: the start screen until a book is open, then the book window. */
export function App({ autosaveDelayMs }: AppProps) {
  const hasBook = useBook((s) => s.book !== null);
  const path = useBook((s) => s.path);
  useEffect(() => startSession({ delayMs: autosaveDelayMs }), [autosaveDelayMs]);
  // The one quiet update check; it asks nothing in a build that cannot update itself.
  useEffect(() => checkAtStartup(), []);
  return (
    <>
      {/* A new window for each book, so no dialog or Preview left open over
          one book (a second launch can open another) stays over the next. */}
      {hasBook ? <BookWindow key={path ?? ""} /> : <StartScreen />}
      <CloseFailedDialog />
      <AboutDialog />
      <SettingsDialog />
      <Toasts />
    </>
  );
}
