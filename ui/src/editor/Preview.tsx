import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { overlayOpen } from "../app/overlay";
import { previewUrl, type PhotoRecord } from "../api";
import type { Rect } from "../book/blurb";
import { bookSpine, coverGeometry, COVER_INDEX } from "../book/cover";
import { pageCount, spreadPages, type Book } from "../book/model";
import { useBook } from "../book/store";
import type { Measure } from "../book/textLayout";
import { Button, IconButton, Slider, Tooltip } from "../controls";
import { layerRoot } from "../controls/layers";
import { keepTabInside, useModalFocus } from "../controls/modal";
import { controlsText } from "../text/controls";
import { editorText, pagesName } from "../text/editor";
import { previewText } from "../text/preview";
import { useBookFonts } from "./bookFonts";
import { drawSpread, type DrawContext } from "./drawing";
import { FramePicture } from "./FrameView";
import { placeAt, px, TRIM, trimBox } from "./space";
import { TextLines } from "./TextView";
import "./SpreadView.css";
import "./Preview.css";

/** The key that opens Preview. P is taken on the spread (the Page panel), and Ctrl+P reads as printing. */
export const PREVIEW_KEY = "F5";

/** A place in the book as Preview shows it: the front cover, a spread, or the back cover. */
export type PreviewPlace = { kind: "front" } | { kind: "spread"; index: number } | { kind: "back" };

/** Every place, in reading order: the front cover, each spread, the back cover. */
export function previewPlaces(book: Book): PreviewPlace[] {
  return [{ kind: "front" }, ...book.spreads.map((_, index) => ({ kind: "spread" as const, index })), { kind: "back" }];
}

/** "Front cover", "Page 1 of 60", "Pages 12–13 of 60" or "Back cover". */
export function placeName(book: Book, place: PreviewPlace): string {
  if (place.kind === "front") return previewText.frontCover;
  if (place.kind === "back") return previewText.backCover;
  const { left, right } = spreadPages(book, place.index);
  return editorText.spreadCaption(pagesName(left, right), pageCount(book));
}

/**
 * What a place shows, in its own space (cover space for the covers, spread
 * space otherwise): `box` is the area it is laid out in, `clip` the part
 * drawn. A cover panel is its own box; a spread's box is always both pages,
 * so page 1 sits on the right and the last page on the left, as a book opens.
 */
function placeShape(book: Book, place: PreviewPlace): { box: Rect; clip: Rect } {
  if (place.kind !== "spread") {
    const g = coverGeometry(bookSpine(book).pt);
    const panel = place.kind === "front" ? g.front : g.back;
    return { box: panel, clip: panel };
  }
  const { left, right } = spreadPages(book, place.index);
  const box = { x: 0, y: 0, w: 2 * TRIM, h: TRIM };
  const x0 = left !== null ? 0 : TRIM;
  const x1 = right !== null ? 2 * TRIM : TRIM;
  return { box, clip: { x: x0, y: 0, w: x1 - x0, h: TRIM } };
}

/** Room left round the pages, in CSS pixels. */
const PAD = 32;
/** The view's size before it can be measured (and under tests, which do no layout). */
const FALLBACK = { width: 1000, height: 600 };

/** One zoom for every place, so the covers and the pages keep their sizes against each other. */
function previewZoom(book: Book, size: { width: number; height: number }): number {
  const g = coverGeometry(bookSpine(book).pt);
  const w = Math.max(2 * TRIM, g.front.w);
  const h = Math.max(TRIM, g.front.h);
  return Math.max(0.01, Math.min((size.width - 2 * PAD) / w, (size.height - 2 * PAD) / h));
}

/** The photo ids a place shows. */
function photosAt(book: Book, place: PreviewPlace): string[] {
  const frames = place.kind === "spread" ? (book.spreads[place.index]?.frames ?? []) : book.cover.frames;
  return frames.flatMap((f) => (f.photoId === null ? [] : [f.photoId]));
}

interface SheetProps {
  book: Book;
  place: PreviewPlace;
  zoom: number;
  ctx: DrawContext;
  byId: Map<string, PhotoRecord>;
}

/**
 * One place as it will be trimmed, from the drawing the stage uses (the
 * print list's geometry): each page's paper, each frame's border and photo,
 * the captions and the text, cut at the trim. No guides, handles, badges,
 * selection, empty-frame marks or inside cover. A photo that fails to load
 * leaves its place blank (its border still drawn), with no mark, as print
 * has none. A dim hairline outside the trim shows where the pages end.
 */
function Sheet({ book, place, zoom, ctx, byId }: SheetProps) {
  const index = place.kind === "spread" ? place.index : COVER_INDEX;
  const drawing = useMemo(() => drawSpread(book, index, ctx), [book, index, ctx]);
  const { box, clip } = placeShape(book, place);
  const paperRect = (side: "left" | "right"): Rect => {
    if (place.kind === "spread") return trimBox(side);
    // The back's paper runs to the middle of the spine and the front's from there, as print fills them.
    const g = coverGeometry(bookSpine(book).pt);
    const half = g.spine.x + g.spine.w / 2;
    return side === "left" ? { x: g.trim.x, y: g.trim.y, w: half - g.trim.x, h: g.trim.h } : { x: half, y: g.trim.y, w: g.trim.x + g.trim.w - half, h: g.trim.h };
  };
  return (
    <div className="td-preview__sheet" style={{ width: px(box.w, zoom), height: px(box.h, zoom) }}>
      <div className="td-preview__clip" style={placeAt(clip, zoom, box)}>
        <div className="td-preview__plane" style={{ left: px(-clip.x, zoom), top: px(-clip.y, zoom) }}>
          {drawing.pages.map((page) => (
            <div key={page.side} className="td-preview__paper" style={{ ...placeAt(paperRect(page.side), zoom), background: page.paper }} />
          ))}
          {drawing.frames.map((f) => (
            <FramePicture key={f.id} drawing={f} photo={f.photoId === null ? undefined : byId.get(f.photoId)} zoom={zoom} sayFailure={false} />
          ))}
          {drawing.frames.map((f) => f.captions.length > 0 && <TextLines key={`caption-${f.id}`} box={f.rect} lines={f.captions} zoom={zoom} />)}
          {drawing.texts.map((t) => (
            <TextLines key={t.id} box={t.rect} lines={t.lines} zoom={zoom} turned={t.turned} />
          ))}
        </div>
      </div>
      {/* A dim hairline just outside the trim, so a black page keeps its edge on the black. */}
      <div className="td-preview__edge" aria-hidden="true" style={placeAt(clip, zoom, box)} />
    </div>
  );
}

interface PreviewProps {
  onClose: () => void;
  /** Where the focus goes when it closes. */
  returnTo?: () => HTMLElement | null | undefined;
  /** The text measure, for tests; the page loads the book fonts and measures in them. */
  measure?: Measure | null;
}

/**
 * The whole book as it will print, full-window on the viewer colour: the
 * front cover alone, each spread as trimmed, then the back cover. Left and
 * Right, Home and End, the slider, a click on either half of the pages, or
 * the buttons move through it; Escape closes it. Only the place on screen is
 * drawn; the next one's photos are fetched ahead. No page-turn animation.
 */
export function Preview({ onClose, returnTo, measure: given }: PreviewProps) {
  const fonts = useBookFonts(given);
  const book = useBook((s) => s.book);
  const library = useBook((s) => s.library);
  const missing = useBook((s) => s.missing);
  const byId = useMemo(() => new Map(library.map((p) => [p.id, p])), [library]);
  const missingSet = useMemo(() => new Set(missing), [missing]);
  const ctx = useMemo<DrawContext>(() => ({ photos: byId, missing: missingSet, measure: fonts.measure }), [byId, missingSet, fonts.measure]);
  const [at, setAt] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const view = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

  // The focus starts on Preview itself, where the keys are read.
  useModalFocus(root, () => null, returnTo);

  useLayoutEffect(() => {
    const el = view.current;
    if (el === null) return;
    const read = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    read();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const places = useMemo(() => (book === null ? [] : previewPlaces(book)), [book]);
  const last = Math.max(0, places.length - 1);
  const shown = Math.min(at, last);
  const place = places[shown];
  const next = places[shown + 1];

  // The next place's photos, fetched ahead so it is ready when it is shown.
  useEffect(() => {
    if (book === null || next === undefined || typeof Image === "undefined") return;
    for (const id of photosAt(book, next)) {
      const photo = byId.get(id);
      if (photo === undefined || missingSet.has(id)) continue;
      new Image().src = previewUrl(photo.id, photo.modified);
    }
  }, [book, next, byId, missingSet]);

  if (book === null || place === undefined) return null;
  const go = (to: number) => setAt(Math.min(last, Math.max(0, to)));
  const zoom = previewZoom(book, size.width > 0 && size.height > 0 ? size : FALLBACK);
  const name = placeName(book, place);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key === PREVIEW_KEY) {
      // Never reload the window's page.
      e.preventDefault();
      return;
    }
    keepTabInside(e, root.current);
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const to =
      e.key === "ArrowRight" ? shown + 1 : e.key === "ArrowLeft" ? shown - 1 : e.key === "Home" ? 0 : e.key === "End" ? last : null;
    if (to === null) return;
    // The slider would step too: one move a key.
    e.preventDefault();
    go(to);
  };

  return createPortal(
    <div ref={root} className="td-preview" role="dialog" aria-modal="true" aria-label={previewText.title} tabIndex={-1} onKeyDown={onKeyDown}>
      <div className="td-preview__top">
        <IconButton icon="x" label={previewText.close} shortcut="Escape" className="td-preview__button" onClick={onClose} />
      </div>
      <div className="td-preview__view" ref={view}>
        <div className="td-preview__place" role="img" aria-label={name} data-place={place.kind}>
          <Sheet key={shown} book={book} place={place} zoom={zoom} ctx={ctx} byId={byId} />
        </div>
        {/* A click on either half moves back or forward; the keys and buttons do the same. */}
        <div className="td-preview__zone td-preview__zone--back" data-zone="back" aria-hidden="true" onClick={() => go(shown - 1)} />
        <div className="td-preview__zone td-preview__zone--forward" data-zone="forward" aria-hidden="true" onClick={() => go(shown + 1)} />
      </div>
      <div className="td-preview__bar">
        <IconButton
          icon="chevron-left"
          label={previewText.previous}
          shortcut="Left"
          className="td-preview__button"
          disabledReason={shown <= 0 ? previewText.atFirst : undefined}
          onClick={() => go(shown - 1)}
        />
        <div className="td-preview__slider">
          <Slider
            label={previewText.place}
            hideLabel
            value={shown}
            min={0}
            max={last}
            onChange={go}
            format={(v) => {
              const p = places[v];
              return p === undefined ? "" : placeName(book, p);
            }}
          />
        </div>
        <IconButton
          icon="chevron-right"
          label={previewText.next}
          shortcut="Right"
          className="td-preview__button"
          disabledReason={shown >= last ? previewText.atLast : undefined}
          onClick={() => go(shown + 1)}
        />
      </div>
    </div>,
    layerRoot(),
  );
}

/**
 * The top bar's Preview button, which opens Preview; so does F5 anywhere in
 * the window outside a dialog or menu. Closing gives the focus back to it.
 */
export function PreviewButton({ measure }: { measure?: Measure | null }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== PREVIEW_KEY || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      // F5 would reload the window's page, losing the view.
      e.preventDefault();
      if (overlayOpen()) return;
      setOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <span ref={wrap} className="td-preview-open">
      <Tooltip text={controlsText.tooltipWithShortcut(previewText.button, PREVIEW_KEY)} describe={false}>
        <Button size="sm" aria-keyshortcuts={PREVIEW_KEY} onClick={() => setOpen(true)}>
          {previewText.button}
        </Button>
      </Tooltip>
      {open && <Preview onClose={() => setOpen(false)} returnTo={() => wrap.current?.querySelector("button")} measure={measure} />}
    </span>
  );
}
