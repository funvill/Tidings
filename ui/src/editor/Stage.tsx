import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { overlayOpen, typing } from "../app/overlay";
import { pageCount, spreadPages } from "../book/model";
import { useBook } from "../book/store";
import type { Measure } from "../book/textLayout";
import { IconButton } from "../controls";
import { editorText, pagesName } from "../text/editor";
import { useBookMeasure } from "./bookFonts";
import { SPREAD_H, SPREAD_W } from "./space";
import { SpreadView } from "./SpreadView";
import "./Stage.css";

/** Room left round the spread when it is fitted, in CSS pixels. */
const FIT_PAD = 24;
/** The stage's size before it can be measured (and under tests, which do no layout). */
const FALLBACK = { width: 1000, height: 600 };
export const ZOOM_MIN = 0.1;
export const ZOOM_MAX = 4;
const ZOOM_STEP = 1.25;

/** The zoom that fits the whole spread, bleed included, in a view of this size. */
export function fitZoom(size: { width: number; height: number }): number {
  const w = Math.max(1, size.width - 2 * FIT_PAD) / SPREAD_W;
  const h = Math.max(1, size.height - 2 * FIT_PAD) / SPREAD_H;
  return Math.max(ZOOM_MIN / 4, Math.min(w, h));
}

const clampZoom = (z: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));

/** The zoom after one step in or out from `now`. */
function stepZoom(now: number, dir: 1 | -1): number {
  return clampZoom(dir > 0 ? now * ZOOM_STEP : now / ZOOM_STEP);
}

interface StageProps {
  /** The text measure, for tests; the page loads the book fonts and measures in them. */
  measure?: Measure | null;
}

/**
 * The current spread, centred on the stage colour and fitted to it unless
 * zoomed, with the caption and the ways to move under it. Only this spread
 * is drawn. Keys (outside fields and menus): PageUp and PageDown move
 * between spreads, Ctrl+plus, Ctrl+minus and Ctrl+0 zoom, as does Ctrl with
 * the wheel.
 */
export function Stage({ measure: given }: StageProps) {
  const measure = useBookMeasure(given);
  const book = useBook((s) => s.book);
  const view = useBook((s) => s.view);
  const library = useBook((s) => s.library);
  const missing = useBook((s) => s.missing);
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

  useLayoutEffect(() => {
    const el = box.current;
    if (el === null) return;
    const read = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    read();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const fit = fitZoom(size.width > 0 && size.height > 0 ? size : FALLBACK);
  const zoom = view.zoom === "fit" ? fit : view.zoom;
  // The zoom the keys and the wheel step from, kept for their listeners.
  const zoomNow = useRef(zoom);
  useLayoutEffect(() => {
    zoomNow.current = zoom;
  }, [zoom]);

  // Keys for the stage, kept from fields, menus and dialogs.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || overlayOpen() || typing(e.target)) return;
      const state = useBook.getState();
      const mod = e.ctrlKey || e.metaKey;
      if (!mod && !e.altKey && !e.shiftKey && (e.key === "PageDown" || e.key === "PageUp")) {
        state.goToSpread(state.view.spreadIndex + (e.key === "PageDown" ? 1 : -1));
      } else if (mod && !e.altKey && e.key === "0") {
        state.setZoom("fit");
      } else if (mod && !e.altKey && (e.key === "=" || e.key === "+")) {
        state.setZoom(stepZoom(zoomNow.current, 1));
      } else if (mod && !e.altKey && (e.key === "-" || e.key === "_")) {
        state.setZoom(stepZoom(zoomNow.current, -1));
      } else {
        return;
      }
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Ctrl and the wheel zoom the spread, not the whole window: the listener
  // must not be passive to stop the webview's own zoom.
  useEffect(() => {
    const el = box.current;
    if (el === null) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.deltaY === 0) return;
      e.preventDefault();
      useBook.getState().setZoom(stepZoom(zoomNow.current, e.deltaY < 0 ? 1 : -1));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  if (book === null) return null;
  const index = view.spreadIndex;
  const last = book.spreads.length - 1;
  const { left, right } = spreadPages(book, index);
  const go = (to: number) => useBook.getState().goToSpread(to);
  const percent = Math.round(zoom * 100);

  return (
    <div className="td-stage">
      <div className="td-stage__view" ref={box}>
        <div className="td-stage__canvas">
          <SpreadView
            book={book}
            index={index}
            zoom={zoom}
            guides={view.guides}
            photos={library}
            missing={missing}
            measure={measure}
          />
        </div>
      </div>
      <div className="td-stage__bar">
        <div className="td-stage__nav">
          <IconButton
            icon="chevron-left"
            label={editorText.previous}
            shortcut="PageUp"
            disabledReason={index <= 0 ? editorText.atFirst : undefined}
            onClick={() => go(index - 1)}
          />
          <span className="td-stage__caption td-num" data-testid="spread-caption" aria-live="polite">
            {editorText.spreadCaption(pagesName(left, right), pageCount(book))}
          </span>
          <IconButton
            icon="chevron-right"
            label={editorText.next}
            shortcut="PageDown"
            disabledReason={index >= last ? editorText.atLast : undefined}
            onClick={() => go(index + 1)}
          />
        </div>
        <div className="td-stage__zoom" role="group" aria-label={editorText.zoomGroup}>
          <IconButton
            icon="zoom-out"
            label={editorText.zoomOut}
            shortcut="Ctrl+Minus"
            disabledReason={zoom <= ZOOM_MIN + 1e-9 ? editorText.leastZoom : undefined}
            onClick={() => useBook.getState().setZoom(stepZoom(zoom, -1))}
          />
          <span className="td-stage__level td-num" data-testid="zoom-level">
            {editorText.zoomLevel(percent)}
          </span>
          <IconButton
            icon="zoom-in"
            label={editorText.zoomIn}
            shortcut="Ctrl+Plus"
            disabledReason={zoom >= ZOOM_MAX - 1e-9 ? editorText.mostZoom : undefined}
            onClick={() => useBook.getState().setZoom(stepZoom(zoom, 1))}
          />
          <IconButton
            icon="fit"
            label={editorText.zoomFit}
            shortcut="Ctrl+0"
            pressed={view.zoom === "fit"}
            onClick={() => useBook.getState().setZoom("fit")}
          />
        </div>
      </div>
    </div>
  );
}
