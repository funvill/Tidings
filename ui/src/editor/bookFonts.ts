// The book fonts, loaded once for the whole page, and the canvas measure that
// needs them. Text on the stage is drawn only once they are ready.

import { useEffect, useState } from "react";
import { showToast } from "../controls";
import type { Measure } from "../book/textLayout";
import { editorText } from "../text/editor";
import { loadBookFonts } from "./fonts";
import { canvasMeasure } from "./measure";

let loading: Promise<Measure | null> | null = null;
let ready: Measure | null = null;

/**
 * Starts loading the fonts the first time it is asked. A page that cannot
 * load fonts at all (no FontFace, as under tests) draws no text and says
 * nothing; a font file that fails to load is told once in a toast.
 */
function bookMeasure(): Promise<Measure | null> {
  if (loading !== null) return loading;
  if (typeof FontFace === "undefined" || typeof document === "undefined" || !("fonts" in document)) {
    loading = Promise.resolve(null);
    return loading;
  }
  loading = loadBookFonts()
    .then(() => {
      ready = canvasMeasure();
      return ready;
    })
    .catch(() => {
      showToast({ kind: "error", message: editorText.fontsFailed });
      return null;
    });
  return loading;
}

/** The measure in the book fonts once they are loaded, else null; `given` (for tests) wins. */
export function useBookMeasure(given?: Measure | null): Measure | null {
  // Boxed: React would call a function put in state as an initialiser or updater.
  const [{ measure }, setBox] = useState<{ measure: Measure | null }>(() => ({ measure: ready }));
  useEffect(() => {
    if (given !== undefined) return;
    let live = true;
    void bookMeasure().then((m) => {
      if (live) setBox({ measure: m });
    });
    return () => {
      live = false;
    };
  }, [given]);
  return given !== undefined ? given : measure;
}
