import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { previewUrl, type PhotoRecord } from "../api";
import { editsText, overlayOpen } from "../app/overlay";
import { LOW_DPI_WARN, printedDpi } from "../book/dpi";
import { coverCrop, fitCrop, panZoomCrop } from "../book/edit";
import type { Crop, Frame, Rect } from "../book/model";
import { printedFrame } from "../book/printList";
import { useBook } from "../book/store";
import { Button, Slider } from "../controls";
import { Icon } from "../icons";
import { editorText } from "../text/editor";
import { placeAt, px, TRIM } from "./space";

/** The most a crop zooms in, as edit.ts allows: a twentieth of the cover fit. */
const MOST = 20;
/** One wheel notch of 100 px zooms by this much. */
const WHEEL_BASE = 1.15;
/** A wheel line, in pixels, for wheels that report lines. */
const WHEEL_LINE = 16;

/**
 * The crop after a wheel zoom by `zoomBy` about the photo point (u, v), as
 * fractions of the photo: the zoom is held to what a crop allows first, and
 * the point is kept still with the zoom actually made, so a turn at either
 * limit changes nothing. Null when nothing changes.
 */
export function wheelCrop(c: Crop, cover: Crop, aspect: number, frameAspect: number, u: number, v: number, zoomBy: number): Crop | null {
  const w = Math.min(cover.w, Math.max(cover.w / MOST, c.w / zoomBy));
  const made = c.w / w;
  if (!Number.isFinite(made) || Math.abs(made - 1) < 1e-9) return null;
  const h = c.h / made;
  const centre = { x: u - ((u - c.x) / c.w) * w + w / 2, y: v - ((v - c.y) / c.h) * h + h / 2 };
  const pan = { dx: centre.x - (c.x + c.w / 2), dy: centre.y - (c.y + c.h / 2) };
  return panZoomCrop(c, aspect, frameAspect, pan, made);
}

interface CropModeProps {
  frame: Frame;
  photo: PhotoRecord;
  zoom: number;
  /** The crop to keep, or null to put it back as it was. */
  onDone: (crop: Crop | null) => void;
}

/**
 * Crop mode over one frame, in the editor's layer: the whole photo, dimmed
 * beyond the frame; dragging pans, the wheel zooms about the pointer. A small
 * bar has a zoom slider, Fill, Reset, the live DPI and Done. Enter keeps the
 * crop, Escape puts it back. Nothing reaches the book until Done.
 */
export function CropMode({ frame, photo, zoom, onDone }: CropModeProps) {
  const r = frame.rect;
  const aspect = photo.width / photo.height;
  const frameAspect = r.w / r.h;
  const cover = useMemo(() => coverCrop(photo.width, photo.height, r.w, r.h), [photo.width, photo.height, r.w, r.h]);
  const [crop, setCrop] = useState<Crop>(() => fitCrop(frame.crop ?? cover, aspect, frameAspect));
  const area = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const now = useRef(crop);
  const finish = useRef(onDone);
  // Ends a pan running now; a pan still running when crop mode closes is dropped.
  const endPan = useRef<() => void>(() => {});
  useEffect(() => () => endPan.current(), []);
  const book = useBook((s) => s.book);
  const index = useBook((s) => s.view.spreadIndex);
  useLayoutEffect(() => {
    now.current = crop;
    finish.current = onDone;
  });

  // Enter keeps, Escape puts back: before the stage's own keys. Enter on a
  // button of the bar presses that button instead; a text field, or a menu
  // or dialog over the stage, keeps its own keys.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Enter" && e.key !== "Escape") return;
      if (e.isComposing || editsText(e.target) || overlayOpen()) return;
      if (e.key === "Enter" && e.target instanceof HTMLButtonElement) return;
      e.preventDefault();
      e.stopPropagation();
      finish.current(e.key === "Enter" ? now.current : null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  useEffect(() => {
    bar.current?.querySelector<HTMLElement>("input, button")?.focus({ preventScroll: true });
  }, []);

  // The wheel zooms about the pointer: the photo point under it stays put.
  useEffect(() => {
    const el = area.current;
    if (el === null) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const c = now.current;
      const box = el.getBoundingClientRect();
      // Lines or pages, as some wheels report, become pixels.
      const pixels = e.deltaY * (e.deltaMode === 1 ? WHEEL_LINE : e.deltaMode === 2 ? Math.max(el.clientHeight, 100) : 1);
      const zoomBy = Math.pow(WHEEL_BASE, -pixels / 100);
      // The element is the whole photo: the pointer as a fraction of it.
      const u = (e.clientX - box.left) / zoom / (r.w / c.w);
      const v = (e.clientY - box.top) / zoom / (r.h / c.h);
      const next = wheelCrop(c, cover, aspect, frameAspect, u, v, zoomBy);
      if (next !== null) setCrop(next);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [aspect, frameAspect, r.w, r.h, zoom, cover]);

  // What prints: the photo inside any border, above any caption strip, out
  // into the bleed at the page edge. The rest of the frame is dimmed too.
  const printed: Rect = (book === null ? null : printedFrame(book, index, { ...frame, crop }, photo).photo?.rect) ?? r;
  const dispW = r.w / crop.w;
  const dispH = r.h / crop.h;
  const whole = { x: r.x - crop.x * dispW, y: r.y - crop.y * dispH, w: dispW, h: dispH };
  const src = previewUrl(photo.id, photo.modified);
  const level = Math.min(MOST, Math.max(1, cover.w / crop.w));
  const dpi = Math.floor(printedDpi(photo, crop, r));

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !e.isPrimary) return;
    e.stopPropagation();
    e.preventDefault();
    endPan.current();
    const id = e.pointerId;
    const el = e.currentTarget;
    el.setPointerCapture?.(id);
    const start = { x: e.clientX, y: e.clientY, crop: now.current };
    const onMove = (m: PointerEvent) => {
      if (m.pointerId !== id) return;
      // A release missed (outside the window): the pan is over.
      if (m.buttons === 0) {
        end();
        return;
      }
      const c = start.crop;
      const w = r.w / c.w;
      const h = r.h / c.h;
      // Dragging the photo right shows more of its left: the crop moves left.
      const pan = { dx: -(m.clientX - start.x) / zoom / w, dy: -(m.clientY - start.y) / zoom / h };
      setCrop(panZoomCrop(c, aspect, frameAspect, pan, 1));
    };
    const onEnd = (m: PointerEvent) => {
      if (m.pointerId === id) end();
    };
    const end = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
      if (el.hasPointerCapture?.(id)) el.releasePointerCapture(id);
      endPan.current = () => {};
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
    endPan.current = end;
  };

  // The bar goes under the frame, or over it when the frame is near the foot of the page.
  const below = r.y + r.h < TRIM * 0.8;
  const barStyle = below
    ? { left: px(Math.max(r.x, 0), zoom), top: `calc(${px(r.y + r.h, zoom)} + var(--space-3))` }
    : { left: px(Math.max(r.x, 0), zoom), top: `calc(${px(r.y, zoom)} - var(--space-3))`, transform: "translateY(-100%)" };

  return (
    <>
      <div ref={area} className="td-crop" style={placeAt(whole, zoom)} onPointerDown={onPointerDown}>
        <img className="td-crop__whole" src={src} alt="" draggable={false} />
      </div>
      <div className="td-crop__window" style={placeAt(printed, zoom)} aria-hidden="true">
        <img
          src={src}
          alt=""
          draggable={false}
          style={{ left: px(whole.x - printed.x, zoom), top: px(whole.y - printed.y, zoom), width: px(whole.w, zoom), height: px(whole.h, zoom) }}
        />
      </div>
      <div
        ref={bar}
        role="toolbar"
        aria-label={editorText.cropBar}
        aria-describedby="td-crop-hint"
        className="td-crop-bar"
        style={barStyle}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <span id="td-crop-hint" className="td-visually-hidden">
          {editorText.cropHint}
        </span>
        <Slider
          label={editorText.cropZoom}
          value={Math.round(level * 10) / 10}
          min={1}
          max={MOST}
          step={0.1}
          format={editorText.zoomTimes}
          onChange={(z) => setCrop(fitCrop(now.current, aspect, frameAspect, 1 / z))}
        />
        <Button size="sm" onClick={() => setCrop(fitCrop(now.current, aspect, frameAspect, 1))}>
          {editorText.cropFill}
        </Button>
        <Button size="sm" onClick={() => setCrop(cover)}>
          {editorText.cropReset}
        </Button>
        <span className={`td-crop-bar__dpi td-num${dpi < LOW_DPI_WARN ? " td-crop-bar__dpi--low" : ""}`} aria-live="polite">
          {dpi < LOW_DPI_WARN && <Icon name="warning" size="sm" />}
          {dpi < LOW_DPI_WARN ? `${editorText.lowResolution}, ${editorText.dpi(dpi)}` : editorText.dpi(dpi)}
        </span>
        <Button size="sm" kind="primary" onClick={() => finish.current(now.current)}>
          {editorText.cropDone}
        </Button>
      </div>
    </>
  );
}
