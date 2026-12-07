import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { overlayOpen, typing } from "../app/overlay";
import { COVER_INDEX, spreadAt } from "../book/cover";
import { pageCount, spreadPages } from "../book/model";
import { useBook } from "../book/store";
import type { Measure } from "../book/textLayout";
import { Banner, Button, IconButton } from "../controls";
import { coverText } from "../text/cover";
import { editorText, pagesName } from "../text/editor";
import { useBookFonts } from "./bookFonts";
import { clientToSpread, spreadToClient, type Point } from "./geometry";
import { SPREAD_SHAPE, stageShape } from "./space";
import { draftOptionsOf } from "../book/draftUpdate";
import { visibleLibrary } from "../book/library";
import { hasPlacedPhotos, runDraft } from "./draftState";
import { useAllLayouts } from "./savedLayouts";
import { SpreadEditor } from "./SpreadEditor";
import "./Stage.css";

/** Room left round the spread when it is fitted, in CSS pixels: the canvas's padding, set from here alone. */
const FIT_PAD = 24;
/** The stage's size before it can be measured (and under tests, which do no layout). */
const FALLBACK = { width: 1000, height: 600 };
export const ZOOM_MIN = 0.1;
export const ZOOM_MAX = 4;
const ZOOM_STEP = 1.25;
/** How fast the wheel zooms: the zoom is multiplied by exp(-deltaY x this), at most one step a turn. */
const WHEEL_RATE = 0.0025;

/** The zoom that fits the whole spread (or the cover, `shape`), bleed included, in a view of this size. */
export function fitZoom(size: { width: number; height: number }, shape: { width: number; height: number } = SPREAD_SHAPE): number {
  const w = Math.max(1, size.width - 2 * FIT_PAD) / shape.width;
  const h = Math.max(1, size.height - 2 * FIT_PAD) / shape.height;
  return Math.max(ZOOM_MIN / 4, Math.min(w, h));
}

/** A zoom kept between the least (or the fit, when that is smaller) and the most. */
const clampZoom = (z: number, fit: number) => Math.min(ZOOM_MAX, Math.max(Math.min(ZOOM_MIN, fit), z));

/** The zoom after one step in or out from `now`; a fit under the least zoom is as far out as it goes. */
export function stepZoom(now: number, dir: 1 | -1, fit: number): number {
  return clampZoom(dir > 0 ? now * ZOOM_STEP : now / ZOOM_STEP, fit);
}

/** The zoom after a wheel turn of `deltaY` pixels: small turns (a touchpad pinch) make small changes. */
function wheelZoom(now: number, deltaY: number, fit: number): number {
  const factor = Math.min(ZOOM_STEP, Math.max(1 / ZOOM_STEP, Math.exp(-deltaY * WHEEL_RATE)));
  return clampZoom(now * factor, fit);
}

interface Anchor {
  /** The client position whose spread point stays put. */
  client: Point;
  spreadBox: { left: number; top: number };
  zoom: number;
}

/**
 * The scroll that keeps the spread point under `before.client` at that
 * client position once the spread is drawn at `after.zoom` and laid out at
 * `after.spreadBox` (measured before this scroll is applied).
 */
export function anchorScroll(
  before: Anchor,
  after: { spreadBox: { left: number; top: number }; zoom: number },
  scroll: { left: number; top: number },
): { left: number; top: number } {
  const pt = clientToSpread(before.client, before.spreadBox, before.zoom);
  const now = spreadToClient(pt, after.spreadBox, after.zoom);
  return { left: scroll.left + now.x - before.client.x, top: scroll.top + now.y - before.client.y };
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
  const fonts = useBookFonts(given);
  const measure = fonts.measure;
  // Only what the spread on screen is drawn from: an edit elsewhere in the
  // book draws nothing again.
  const spread = useBook((s) => (s.book === null ? undefined : spreadAt(s.book, s.view.spreadIndex)));
  const settings = useBook((s) => s.book?.settings);
  const removed = useBook((s) => s.book?.removed);
  const spreads = useBook((s) => s.book?.spreads.length ?? 0);
  // The index too: a spread moved in the strip keeps its object but not its place.
  const at = useBook((s) => s.view.spreadIndex);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- read afresh when what is drawn changes
  const book = useMemo(() => useBook.getState().book, [spread, settings, removed, spreads, at]);
  const view = useBook((s) => s.view);
  const library = useBook((s) => s.library);
  const missing = useBook((s) => s.missing);
  const layouts = useAllLayouts();
  // A book with photos and no page holding one: the way in is Make the draft.
  const unplaced = useBook((s) => (s.book !== null && !hasPlacedPhotos(s.book, s.library) ? visibleLibrary(s).length : 0));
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

  const shapeW = useBook((s) => (s.book === null ? SPREAD_SHAPE : stageShape(s.book, s.view.spreadIndex)).width);
  const shapeH = useBook((s) => (s.book === null ? SPREAD_SHAPE : stageShape(s.book, s.view.spreadIndex)).height);
  const shape = { width: shapeW, height: shapeH };
  // The cover's own width: a page count or spine change refits it.
  const fit = fitZoom(size.width > 0 && size.height > 0 ? size : FALLBACK, shape);
  const zoom = view.zoom === "fit" ? fit : view.zoom;
  // The zoom and fit the keys and the wheel step from, kept for their listeners.
  const zoomNow = useRef({ zoom, fit });
  // The point to keep still through the next zoom change.
  const anchor = useRef<Anchor | null>(null);
  useLayoutEffect(() => {
    zoomNow.current = { zoom, fit };
    const a = anchor.current;
    anchor.current = null;
    const el = box.current;
    const spreadEl = el?.querySelector<HTMLElement>(".td-spread");
    if (a === null || el === null || spreadEl == null || a.zoom === zoom) return;
    const r = spreadEl.getBoundingClientRect();
    const next = anchorScroll(a, { spreadBox: r, zoom }, { left: el.scrollLeft, top: el.scrollTop });
    el.scrollLeft = next.left;
    el.scrollTop = next.top;
  }, [zoom, fit]);

  /** Zooms to `z`, keeping the spread point at `client` (the view's centre unless given) where it is. */
  const zoomTo = useCallback((z: number, client?: Point) => {
    // A zoom held at its limit changes nothing: keep no point for a later change to use.
    anchor.current = null;
    if (Math.abs(z - zoomNow.current.zoom) < 1e-9) return;
    const el = box.current;
    const spreadEl = el?.querySelector<HTMLElement>(".td-spread");
    if (el != null && spreadEl != null) {
      const v = el.getBoundingClientRect();
      const at = client ?? { x: v.left + v.width / 2, y: v.top + v.height / 2 };
      anchor.current = { client: at, spreadBox: spreadEl.getBoundingClientRect(), zoom: zoomNow.current.zoom };
    }
    useBook.getState().setZoom(z);
  }, []);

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
        zoomTo(stepZoom(zoomNow.current.zoom, 1, zoomNow.current.fit));
      } else if (mod && !e.altKey && (e.key === "-" || e.key === "_")) {
        zoomTo(stepZoom(zoomNow.current.zoom, -1, zoomNow.current.fit));
      } else {
        return;
      }
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zoomTo]);

  // Ctrl and the wheel zoom the spread, not the whole window: the listener
  // must not be passive to stop the webview's own zoom.
  useEffect(() => {
    const el = box.current;
    if (el === null) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.deltaY === 0) return;
      e.preventDefault();
      // Lines (16 px) or pages, as some wheels report, become pixels.
      const pixels = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1);
      zoomTo(wheelZoom(zoomNow.current.zoom, pixels, zoomNow.current.fit), { x: e.clientX, y: e.clientY });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomTo]);

  if (book === null) return null;
  const index = view.spreadIndex;
  const last = book.spreads.length - 1;
  const onCover = index === COVER_INDEX;
  const { left, right } = onCover ? { left: null, right: null } : spreadPages(book, index);
  const go = (to: number) => useBook.getState().goToSpread(to);
  const percent = Math.round(zoom * 100);

  return (
    <div className="td-stage">
      {fonts.failed && (
        <Banner
          tone="error"
          actions={
            <Button size="sm" onClick={fonts.retry}>
              {editorText.tryAgain}
            </Button>
          }
        >
          {editorText.fontsFailed}
        </Banner>
      )}
      {unplaced > 0 && (
        <Banner
          tone="info"
          actions={
            <Button size="sm" kind="primary" onClick={() => runDraft("make", draftOptionsOf(book), layouts)}>
              {editorText.makeDraft}
            </Button>
          }
        >
          {editorText.draftEmptyHint(unplaced)}
        </Banner>
      )}
      <div className="td-stage__view" ref={box}>
        <div className="td-stage__canvas" style={{ padding: FIT_PAD }}>
          {spread !== undefined && (
            // Keyed by the spread: another spread starts with no crop, edit or drag running.
            <SpreadEditor
              key={spread.id}
              book={book}
              index={index}
              zoom={zoom}
              guides={view.guides}
              photos={library}
              missing={missing}
              measure={measure}
              view={box}
            />
          )}
        </div>
      </div>
      <div className="td-stage__bar">
        <div className="td-stage__nav">
          <IconButton
            icon="chevron-left"
            label={editorText.previous}
            shortcut="PageUp"
            disabledReason={index <= COVER_INDEX ? editorText.atFirst : undefined}
            onClick={() => go(index - 1)}
          />
          <span className="td-stage__caption td-num" data-testid="spread-caption" aria-live="polite">
            {onCover ? coverText.stageCaption : editorText.spreadCaption(pagesName(left, right), pageCount(book))}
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
            disabledReason={zoom <= Math.min(ZOOM_MIN, fit) + 1e-9 ? editorText.leastZoom : undefined}
            onClick={() => zoomTo(stepZoom(zoom, -1, fit))}
          />
          <span className="td-stage__level td-num" data-testid="zoom-level">
            {editorText.zoomLevel(percent)}
          </span>
          <IconButton
            icon="zoom-in"
            label={editorText.zoomIn}
            shortcut="Ctrl+Plus"
            disabledReason={zoom >= ZOOM_MAX - 1e-9 ? editorText.mostZoom : undefined}
            onClick={() => zoomTo(stepZoom(zoom, 1, fit))}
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
