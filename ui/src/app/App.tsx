import { useEffect } from "react";
import { useBook } from "../book/store";
import { Toasts } from "../controls";
import { BookWindow } from "./BookWindow";
import { CloseFailedDialog } from "./CloseFailedDialog";
import { startSession } from "./session";
import { StartScreen } from "./StartScreen";

interface AppProps {
  /** How long after an edit the book is saved; tests make it short. */
  autosaveDelayMs?: number;
}

/** The window: the start screen until a book is open, then the book window. */
export function App({ autosaveDelayMs }: AppProps) {
  const hasBook = useBook((s) => s.book !== null);
  useEffect(() => startSession({ delayMs: autosaveDelayMs }), [autosaveDelayMs]);
  return (
    <>
      {hasBook ? <BookWindow /> : <StartScreen />}
      <CloseFailedDialog />
      <Toasts />
    </>
  );
}
