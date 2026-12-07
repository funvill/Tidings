import { produce } from "immer";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import type { PhotoRecord } from "../api";
import { overlayOpen, typing } from "../app/overlay";
import {
  addTextBox,
  clearFrame,
  coverCrop,
  deleteItems,
  moveItems,
  resizeItem,
  setCaption,
  setCrop,
  setLocked,
  setText,
  swapPhotos,
  type PhotoInfo,
} from "../book/edit";
import { BLURB_12 } from "../book/blurb";
import { bookSpine, coverGeometry, COVER_INDEX, spreadAt } from "../book/cover";
import { spreadPages, type Book, type Crop, type Rect, type TextBox } from "../book/model";
import { frameParts } from "../book/printList";
import type { Handle, SnapLine } from "../book/snap";
import { useBook } from "../book/store";
import type { Measure } from "../book/textLayout";
import { type MenuEntry } from "../controls";
import { pastePhotosToPlace } from "../library/adding";
import { editorText } from "../text/editor";
import { frameMenu, paperMenu, SpreadMenu, textMenu, type MenuActions } from "./ContextMenu";
import { missingChars, useCoverage } from "./coverage";
import { CropMode } from "./CropMode";
import { movePhotoToPaper } from "./drop";
import { setStageDrop, useDrag, type Placer } from "./dragStore";
import { clientToSpread, dropTargetAt, frameAt, hitTest, itemsIn, sideAt, spreadToClient, type DropTarget, type Point } from "./geometry";
import { DragGhost, DropHighlight, Handles, Marquee, SnapLines } from "./Handles";
import { centreOf, placeOn } from "./place";
import { onCropRequest } from "./requests";
import { cancel, current, IDLE, move, moveDrag, press, release, resizeDrag, SNAP_PX, type Outcome, type Pointer, type Press } from "./pointer";
import { stageShape, trimBox } from "./space";
import { SpreadView } from "./SpreadView";
import { TextEditor } from "./TextView";

/** A nudge, and a nudge with Shift, in points. */
const NUDGE = 1;
const NUDGE_FAR = 9;
/** A new text box's size, in points. */
const NEW_TEXT = { w: 288, h: 72 };
/** The least width of the band a gap between frames is found from, in CSS pixels. */
const GAP_HIT_PX = 12;

interface SpreadEditorProps {
  book: Book;
  index: number;
  zoom: number;
  guides: boolean;
  photos: readonly PhotoRecord[];
  missing: readonly string[];
  measure: Measure | null;
  /** The stage's scrolling view: drops count only over it. */
  view: RefObject<HTMLDivElement | null>;
}

/** The spreads and the cover. */
const everySpread = (b: Book) => [...b.spreads, b.cover];

/** The pages a view index has: the cover has the back as its left and the front as its right. */
function pagesOf(b: Book, index: number): { left: number | null; right: number | null } {
  return index === COVER_INDEX ? { left: 0, right: 0 } : spreadPages(b, index);
}

/** A page's trim, or on the cover the back (left) or front (right) panel. */
function pageTrim(b: Book, index: number, side: "left" | "right"): Rect {
  if (index !== COVER_INDEX) return trimBox(side);
  const g = coverGeometry(bookSpine(b).pt);
  return side === "left" ? g.back : g.front;
}

/** Text or a caption being edited, with the book it was started in: a commit to another book is skipped. */
type Editing = { kind: "text" | "caption"; id: string; path: string | null; bookId: string };

/** What was typed in the editor so far, kept by the spread editor in case the text editor goes without finishing. */
type Draft = { editing: Editing; spreadId: string; text: string; pending: TextBox | null; before: string };

const rectsEqual = (a: Book["spreads"][number] | undefined, b: Book["spreads"][number] | undefined) =>
  JSON.stringify([a?.frames, a?.texts]) === JSON.stringify([b?.frames, b?.texts]);

/**
 * Runs an edit of a spread (the one with `spreadId`, else the one on
 * screen) as one undo step, unless it changes no frame or text box there
 * (every edit op marks the spread as edited by hand, so the store alone
 * would keep an empty step).
 */
function commit(label: string, fn: (d: Book) => void, spreadId?: string): void {
  const { book, view, change } = useBook.getState();
  if (book === null) return;
  const id = spreadId ?? spreadAt(book, view.spreadIndex)?.id;
  const next = produce(book, fn);
  if (rectsEqual(everySpread(book).find((s) => s.id === id), everySpread(next).find((s) => s.id === id))) return;
  change(label, fn);
}

/**
 * Keeps typed text as one step, in the book and on the spread it was typed
 * on: a caption; a new box's text (left empty, no box and no step); an
 * existing box's text (emptied, the box is deleted). Nothing when another
 * book is open now or the spread or item has gone; it never throws, as it
 * may run as an editor goes. Returns a new box's id.
 */
function keepText(d: Draft): string | null {
  const st = useBook.getState();
  const b = st.book;
  if (b === null || st.path !== d.editing.path || b.id !== d.editing.bookId) return null;
  const spread = everySpread(b).find((s) => s.id === d.spreadId);
  if (spread === undefined) return null;
  const { kind, id } = d.editing;
  const text = d.text;
  try {
    if (kind === "caption") {
      if (spread.frames.some((f) => f.id === id) && text !== d.before) commit(editorText.caption, (x) => setCaption(x, id, text), spread.id);
      return null;
    }
    if (d.pending !== null) {
      if (text.trim() === "") return null;
      let made = "";
      const box = d.pending;
      st.change(editorText.addText, (x) => {
        made = addTextBox(x, spread.id, box.rect);
        setText(x, made, text);
      });
      return made === "" ? null : made;
    }
    if (!spread.texts.some((t) => t.id === id)) return null;
    if (text.trim() === "") commit(editorText.deleteText, (x) => deleteItems(x, [id]), spread.id);
    else if (text !== d.before) commit(editorText.editText, (x) => setText(x, id, text), spread.id);
  } catch {
    // The book changed under the edit: nothing is kept.
  }
  return null;
}

/** Whether the keys belong to the spread: the focus is on it, inside it, or on something that holds it (the region, the page). */
function holdsKeys(root: HTMLElement | null): boolean {
  const active = document.activeElement;
  if (root === null) return false;
  return active === null || root.contains(active) || active.contains(root);
}

function photoInfo(id: string): PhotoInfo | null {
  const p = useBook.getState().library.find((r) => r.id === id);
  return p === undefined ? null : { id: p.id, width: p.width, height: p.height };
}

/**
 * The spread on the stage, edited with the pointer and the keyboard. Every
 * gesture ends in one `change`, so one undo reverts it; while dragging, the
 * spread shows a preview made with the same edit op, and the book is not
 * touched until release.
 *
 * Pointer: click selects, Shift-click adds or removes, a click on paper
 * selects that page, a drag from paper draws a box, a drag moves the selection (snapped
 * unless Alt), a handle resizes, the photo handle swaps or moves a photo,
 * double-click crops a photo or edits text, right-click opens the menu.
 * Keys (with the focus on the spread or what holds it, never while typing or
 * with a menu or dialog open): Ctrl+A, Escape, the arrows (Shift for 9 pt),
 * Delete, Enter, T, L, Shift+F10.
 */
export function SpreadEditor({ book, index, zoom, guides, photos, missing, measure, view }: SpreadEditorProps) {
  const items = useBook((s) => s.selection.items);
  const selected = useMemo(() => new Set(items), [items]);
  const spread = spreadAt(book, index);
  const root = useRef<HTMLDivElement>(null);
  const zoomNow = useRef(zoom);
  // How far the trim corner sits in from the element's corner: the bleed, or the cover's wrap.
  const margin = stageShape(book, index).margin;
  const marginNow = useRef(margin);
  const gesture = useRef<Pointer>(IDLE);
  const endGesture = useRef<() => void>(() => {});
  const lastPt = useRef<Point | null>(null);
  // The page under the last press on paper, which a click on it selects.
  const pressSide = useRef<"left" | "right" | null>(null);
  const [preview, setPreview] = useState<{ book: Book; lines: SnapLine[] } | null>(null);
  const [marquee, setMarquee] = useState<Rect | null>(null);
  const [photoDrag, setPhotoDrag] = useState<{ at: Point; frameId: string; target: DropTarget | null } | null>(null);
  const [libTarget, setLibTarget] = useState<DropTarget | null>(null);
  const [cropping, setCropping] = useState<string | null>(null);
  /** Where the frame being cropped was when cropping began; a crop drawn for it means nothing once a re-lay moves it. */
  const [cropAt, setCropAt] = useState<Rect | null>(null);
  const draft = useRef<Draft | null>(null);
  const [editing, setEditingState] = useState<Editing | null>(null);
  /** Starts editing an item's text in the book on screen now; null ends it. */
  const setEditing = (e: { kind: "text" | "caption"; id: string } | null) => {
    const st = useBook.getState();
    draft.current = null;
    setEditingState(e === null || st.book === null ? null : { ...e, path: st.path, bookId: st.book.id });
  };
  // A text box added with T or the menu, not in the book until text is typed in it.
  const [pending, setPending] = useState<TextBox | null>(null);
  // The live drag's latest pointer, drawn once a frame.
  const frame = useRef<number | null>(null);
  const [menu, setMenu] = useState<{ at: Point; entries: MenuEntry[]; from: HTMLElement | null } | null>(null);
  const libDrag = useDrag((s) => s.drag);
  const coverage = useCoverage();
  const byId = useMemo(() => new Map(photos.map((p) => [p.id, p])), [photos]);
  const missingSet = useMemo(() => new Set(missing), [missing]);
  // A crop or edit whose item has gone (an undo, the photo removed) is over:
  // only one whose frame, photo or text box is still here counts.
  const cropFrame = cropping === null ? undefined : spread?.frames.find((f) => f.id === cropping);
  const cropPhoto =
    cropFrame?.photoId == null || missing.includes(cropFrame.photoId) || book.removed.includes(cropFrame.photoId)
      ? undefined
      : photos.find((p) => p.id === cropFrame.photoId);
  const cropMoved =
    cropFrame !== undefined && cropAt !== null && (["x", "y", "w", "h"] as const).some((k) => Math.abs(cropFrame.rect[k] - cropAt[k]) > 1e-9);
  const croppingNow = cropFrame !== undefined && cropPhoto !== undefined && !cropMoved ? cropFrame.id : null;
  // Once over, it stays over: an undo that brings the frame back does not reopen it.
  if (cropping !== null && croppingNow === null) setCropping(null);
  const editText =
    editing?.kind === "text" ? (pending?.id === editing.id ? pending : spread?.texts.find((t) => t.id === editing.id)) : undefined;
  const editFrame = editing?.kind === "caption" ? spread?.frames.find((f) => f.id === editing.id) : undefined;
  const editingNow = editText !== undefined || editFrame !== undefined ? editing : null;
  const modes = useRef({ cropping: croppingNow, editing: editingNow });
  useLayoutEffect(() => {
    zoomNow.current = zoom;
    marginNow.current = margin;
    modes.current = { cropping: croppingNow, editing: editingNow };
  });

  const toPt = useCallback((client: Point): Point => {
    const box = root.current?.getBoundingClientRect() ?? { left: 0, top: 0 };
    return clientToSpread(client, box, zoomNow.current, marginNow.current);
  }, []);

  /**
   * Where photos dropped at a spread point go. A gap between frames counts
   * up to half as wide again as the book's gap; a narrow one is found from a
   * band at least GAP_HIT_PX wide on screen.
   */
  const targetAt = useCallback((b: Book, at: number, pt: Point) => {
    const reach = Math.max((b.settings.gap ?? 9) * 1.5, 12 / zoomNow.current);
    return dropTargetAt(b, at, pt, reach, GAP_HIT_PX / zoomNow.current);
  }, []);
  /** Where a frame's photo dragged by its grip goes: the frame under it first (a photo is never put in a gap), else the paper. */
  const photoTargetAt = (b: Book, at: number, pt: Point): DropTarget | null => {
    const s = spreadAt(b, at);
    const f = s === undefined ? undefined : frameAt(s, pt);
    if (f !== undefined) return { kind: "frame", id: f.id };
    const t = targetAt(b, at, pt);
    return t === null || t.kind === "gap" ? null : t;
  };

  const focusSpread = () => root.current?.focus({ preventScroll: true });

  // ------------------------------------------------------------ drops

  /** A placer for photos dropped at a client position, with the target fixed now; null off the spread. */
  const stageDrop = useCallback(
    (client: Point) => {
      const v = view.current?.getBoundingClientRect();
      // An unmeasured stage (no layout) is not under any drop.
      if (v === undefined || v.width === 0 || v.height === 0) return null;
      if (client.x < v.left || client.x > v.right || client.y < v.top || client.y > v.bottom) return null;
      const st = useBook.getState();
      const at = st.view.spreadIndex;
      const s = st.book === null ? undefined : spreadAt(st.book, at);
      if (st.book === null || s === undefined) return null;
      const pt = toPt(client);
      const target = targetAt(st.book, at, pt);
      if (target === null) return null;
      const path = st.path;
      const spreadId = s.id;
      const placer: Placer = (ids, back = []) => {
        if (useBook.getState().path !== path) return;
        placeOn(spreadId, target, ids, pt, back);
      };
      return placer;
    },
    [toPt, targetAt, view],
  );
  useEffect(() => setStageDrop(stageDrop), [stageDrop]);

  // The frame or gap under a library drag.
  useEffect(
    () =>
      useDrag.subscribe((s) => {
        const st = useBook.getState();
        if (s.drag === null || st.book === null) {
          setLibTarget(null);
          return;
        }
        const t = targetAt(st.book, st.view.spreadIndex, toPt(s.drag.at));
        setLibTarget(t !== null && t.kind !== "paper" ? t : null);
      }),
    [toPt, targetAt],
  );

  // ------------------------------------------------------------ gestures

  /** The outcome with only the items still on the spread on screen (an undo may take some away mid-drag). */
  const stillHere = (out: Outcome | null): Outcome | null => {
    const st = useBook.getState();
    const s = st.book === null ? undefined : spreadAt(st.book, st.view.spreadIndex);
    if (out === null || s === undefined) return null;
    const here = (id: string) => s.frames.some((f) => f.id === id) || s.texts.some((t) => t.id === id);
    if (out.kind === "move") {
      const ids = out.ids.filter(here);
      return ids.length === 0 ? null : { ...out, ids };
    }
    if (out.kind === "resize") return here(out.id) ? out : null;
    if (out.kind === "photo") return here(out.frameId) ? out : null;
    return out;
  };

  const showLive = (p: Pointer) => {
    const out = stillHere(current(p));
    if (out === null) {
      setPreview(null);
      setPhotoDrag(null);
    }
    const st = useBook.getState();
    const b = st.book;
    if (out === null || b === null) return;
    const at = st.view.spreadIndex;
    const tol = SNAP_PX / zoomNow.current;
    if (out.kind === "move") {
      const s = moveDrag(b, at, out.ids, out.dx, out.dy, out.snap, tol);
      setPreview({ book: produce(b, (d) => moveItems(d, out.ids, s.dx, s.dy)), lines: s.lines });
    } else if (out.kind === "resize") {
      const s = resizeDrag(b, at, out.id, out.handle, out.dx, out.dy, out.snap, tol);
      setPreview({ book: produce(b, (d) => resizeItem(d, out.id, out.handle, s.dx, s.dy)), lines: s.lines });
    } else if (out.kind === "box") {
      setMarquee(boxOf(out.start, out.end));
    } else if (out.kind === "photo") {
      const t = photoTargetAt(b, at, toPt(out.at));
      const target = t !== null && t.kind === "frame" && t.id === out.frameId ? null : t;
      setPhotoDrag({ at: out.at, frameId: out.frameId, target });
    }
  };

  const boxOf = (a: Point, b: Point): Rect => {
    const p = toPt(a);
    const q = toPt(b);
    return { x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), w: Math.abs(p.x - q.x), h: Math.abs(p.y - q.y) };
  };

  const apply = (raw: Outcome | null) => {
    const out = stillHere(raw);
    const st = useBook.getState();
    const b = st.book;
    if (out === null || b === null) return;
    const at = st.view.spreadIndex;
    const tol = SNAP_PX / zoomNow.current;
    switch (out.kind) {
      case "click":
        clicked(out.press);
        break;
      case "move": {
        const s = moveDrag(b, at, out.ids, out.dx, out.dy, out.snap, tol);
        commit(editorText.moveItems, (d) => moveItems(d, out.ids, s.dx, s.dy));
        break;
      }
      case "resize": {
        const s = resizeDrag(b, at, out.id, out.handle, out.dx, out.dy, out.snap, tol);
        commit(editorText.resizeItem, (d) => resizeItem(d, out.id, out.handle, s.dx, s.dy));
        break;
      }
      case "box": {
        const hit = itemsIn(b, at, boxOf(out.start, out.end));
        st.selectItems(out.add ? [...new Set([...st.selection.items, ...hit])] : hit);
        break;
      }
      case "photo": {
        const pt = toPt(out.at);
        const t = photoTargetAt(b, at, pt);
        const from = spreadAt(b, at)?.frames.find((f) => f.id === out.frameId);
        if (t === null || from === undefined || from.photoId === null) break;
        if (t.kind === "frame" && t.id !== out.frameId) {
          commit(editorText.swapPhotos, (d) => swapPhotos(d, out.frameId, t.id));
        } else if (t.kind === "paper") {
          const info = photoInfo(from.photoId);
          // Beside a text box it was dropped on, not over it.
          const where = t.at ?? pt;
          if (info !== null) commit(editorText.movePhoto, (d) => movePhotoToPaper(d, at, out.frameId, info, where));
        }
        break;
      }
    }
  };

  const clicked = (p: Press) => {
    const st = useBook.getState();
    const now = st.selection.items;
    if (p.kind === "item") {
      if (p.shift) st.selectItems(now.includes(p.id) ? now.filter((id) => id !== p.id) : [...now, p.id]);
      else st.selectItems([p.id]);
    } else if (p.kind === "photo") {
      st.selectItems([p.frameId]);
    } else if (p.kind === "paper" && !p.shift) {
      if (pressSide.current !== null) st.selectPage(pressSide.current);
      else st.selectItems([]);
    }
  };

  const startGesture = (p: Pointer, pointerId: number) => {
    endGesture.current();
    gesture.current = p;
    // Drawn at most once a frame: the pointer moves faster than the spread draws.
    const draw = () => {
      frame.current = null;
      showLive(gesture.current);
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      // The release was missed (outside the window): end the drag as it stands.
      if (e.buttons === 0) {
        // Where it was last shown, not where the pointer came back.
        const { outcome } = release(gesture.current);
        end();
        apply(outcome);
        return;
      }
      gesture.current = move(gesture.current, { x: e.clientX, y: e.clientY }, e.altKey);
      if (frame.current === null) frame.current = requestAnimationFrame(draw);
    };
    const onUp = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      const { outcome } = release(gesture.current, { x: e.clientX, y: e.clientY }, e.altKey);
      end();
      apply(outcome);
    };
    const onCancel = (e: PointerEvent) => {
      if (e.pointerId === pointerId) end();
    };
    const onKey = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      // Undo or redo in the middle of a drag would pull the book from under it.
      if ((e.ctrlKey || e.metaKey) && (key === "z" || key === "y")) {
        e.preventDefault();
        return;
      }
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      cancel(gesture.current);
      end();
    };
    const end = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKey, true);
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
      gesture.current = IDLE;
      endGesture.current = () => {};
      setPreview(null);
      setMarquee(null);
      setPhotoDrag(null);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKey, true);
    endGesture.current = end;
  };
  // A gesture still running when the editor goes (another spread) is dropped.
  useEffect(() => () => endGesture.current(), []);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    // A second finger or pen while one is down, or another button, starts nothing.
    if (e.button !== 0 || !e.isPrimary || gesture.current.mode !== "idle" || modes.current.cropping !== null) return;
    const st = useBook.getState();
    const b = st.book;
    if (b === null) return;
    const at = st.view.spreadIndex;
    const client = { x: e.clientX, y: e.clientY };
    const el = e.target instanceof Element ? e.target : null;
    const handle = el?.closest("[data-handle]")?.getAttribute("data-handle") as Handle | null | undefined;
    const grip = el?.closest("[data-photo-handle]");
    let p: Press;
    let ids: string[] = [];
    pressSide.current = null;
    if (handle != null && st.selection.items.length === 1) {
      p = { kind: "handle", id: st.selection.items[0]!, handle };
    } else if (grip != null) {
      p = { kind: "photo", frameId: grip.closest("[data-frame-id]")?.getAttribute("data-frame-id") ?? "" };
    } else {
      const hit = hitTest(b, at, toPt(client));
      if (hit.kind === "frame" || hit.kind === "text") {
        p = { kind: "item", id: hit.id, shift: e.shiftKey };
        let sel = st.selection.items;
        if (!e.shiftKey && !sel.includes(hit.id)) {
          sel = [hit.id];
          st.selectItems(sel);
        }
        ids = sel.includes(hit.id) ? sel : [...sel, hit.id];
      } else {
        p = { kind: "paper", shift: e.shiftKey };
        if (hit.kind === "paper") pressSide.current = hit.side;
      }
    }
    // No text selection or focus change by the browser: the spread takes the focus.
    e.preventDefault();
    focusSpread();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    startGesture(press(p, client, zoomNow.current, ids), e.pointerId);
  };

  const onDoubleClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    const b = useBook.getState().book;
    if (b === null || modes.current.cropping !== null) return;
    const hit = hitTest(b, index, toPt({ x: e.clientX, y: e.clientY }));
    if (hit.kind === "frame") startCrop(hit.id);
    else if (hit.kind === "text") setEditing({ kind: "text", id: hit.id });
  };

  // ------------------------------------------------------------ commands

  const startCrop = (frameId: string) => {
    const f = spread?.frames.find((x) => x.id === frameId);
    if (f?.photoId == null || !byId.has(f.photoId) || missingSet.has(f.photoId) || book.removed.includes(f.photoId)) return;
    useBook.getState().selectItems([frameId]);
    setCropAt({ ...f.rect });
    setCropping(frameId);
  };
  // The side panel's Crop button.
  const cropAsked = useRef<(frameId: string) => void>(() => {});
  useLayoutEffect(() => {
    cropAsked.current = startCrop;
  });
  useEffect(() => onCropRequest((id) => cropAsked.current(id)), []);

  const addTextAt = (pt: Point | null) => {
    const st = useBook.getState();
    const b = st.book;
    const s = b === null ? undefined : spreadAt(b, st.view.spreadIndex);
    if (b === null || s === undefined) return;
    const { left, right } = pagesOf(b, st.view.spreadIndex);
    const side = (pt === null ? null : sideAt(b, st.view.spreadIndex, pt)) ?? (right !== null ? "right" : left !== null ? "left" : null);
    if (side === null) return;
    const page = pageTrim(b, st.view.spreadIndex, side);
    const rect = { x: page.x + (page.w - NEW_TEXT.w) / 2, y: page.y + (page.h - NEW_TEXT.h) / 2, ...NEW_TEXT };
    // Made on a copy: the box joins the book only when text is typed in it.
    let id = "";
    const made = produce(b, (d) => void (id = addTextBox(d, s.id, rect)));
    const box = spreadAt(made, st.view.spreadIndex)?.texts.find((t) => t.id === id);
    if (box === undefined) return;
    st.selectItems([]);
    setPending(box);
    setEditing({ kind: "text", id: box.id });
  };

  /** Text editing ended (or its editor went): the typed text is kept as one step, see keepText. */
  const finishText = (d: Draft) => {
    setEditing(null);
    if (d.pending !== null) setPending(null);
    const id = keepText(d);
    if (id !== null && useBook.getState().view.spreadIndex === index) useBook.getState().selectItems([id]);
  };
  /** The draft of the editor open now, to keep when the editor goes (another spread, the editor closing). */
  const draftOf = (text: string, spreadId: string): Draft | null => {
    if (editing === null) return null;
    const item = editing.kind === "text" ? editText : editFrame;
    if (item === undefined) return null;
    const before = editing.kind === "text" ? (editText?.text ?? "") : (editFrame?.caption ?? "");
    return { editing, spreadId, text, pending: pending?.id === editing.id ? pending : null, before };
  };
  const holdDraft = (text: string, spreadId: string) => {
    draft.current = draftOf(text, spreadId);
  };
  // An editor still open as the spread editor goes keeps what was typed.
  useEffect(
    () => () => {
      const d = draft.current;
      draft.current = null;
      if (d !== null) keepText(d);
    },
    [],
  );

  /** Pastes the clipboard's photos and places them where a drop at `pt` would. */
  const pasteAt = (pt: Point) => {
    const st = useBook.getState();
    const b = st.book;
    const s = b === null ? undefined : spreadAt(b, st.view.spreadIndex);
    if (b === null || s === undefined) return;
    const side = sideAt(b, st.view.spreadIndex, pt);
    const target = targetAt(b, st.view.spreadIndex, pt) ?? (side === null ? null : { kind: "paper" as const, side });
    const at = target === null ? centreOf(b, st.view.spreadIndex) : pt;
    const where = target ?? targetAt(b, st.view.spreadIndex, at);
    if (where === null) return;
    const path = st.path;
    const spreadId = s.id;
    void pastePhotosToPlace().then(({ ids, back }) => {
      if (useBook.getState().path !== path) return;
      placeOn(spreadId, where, ids, at, back);
    });
  };

  const actions: MenuActions = {
    crop: startCrop,
    editCaption: (id) => setEditing({ kind: "caption", id }),
    editText: (id) => setEditing({ kind: "text", id }),
    addText: (pt) => addTextAt(pt),
    paste: (pt) => pasteAt(pt),
    pageSettings: (side) => useBook.getState().selectPage(side),
  };

  const menuFor = (pt: Point, hit: ReturnType<typeof hitTest>): MenuEntry[] | null => {
    const b = useBook.getState().book;
    const s = b === null ? undefined : spreadAt(b, index);
    if (b === null || s === undefined) return null;
    if (hit.kind === "frame") {
      const f = s.frames.find((x) => x.id === hit.id);
      if (f === undefined) return null;
      const state = f.photoId === null || !byId.has(f.photoId) || b.removed.includes(f.photoId) ? "empty" : missingSet.has(f.photoId) ? "missing" : "photo";
      return frameMenu(b, index, f, state, actions, useBook.getState().selection.items);
    }
    if (hit.kind === "text") {
      const t = s.texts.find((x) => x.id === hit.id);
      return t === undefined ? null : textMenu(t, actions, useBook.getState().selection.items);
    }
    if (hit.kind === "paper") return paperMenu(pt, hit.side, actions);
    return null;
  };

  const onContextMenu = (e: ReactMouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    // The menu key and Shift+F10 opened the menu already; the event Windows sends after them would replace it.
    // Nor in the middle of a drag (a right-click while the left button is down).
    if (modes.current.cropping !== null || overlayOpen() || gesture.current.mode !== "idle") return;
    const pt = toPt({ x: e.clientX, y: e.clientY });
    const b = useBook.getState().book;
    if (b === null) return;
    const hit = hitTest(b, index, pt);
    if ((hit.kind === "frame" || hit.kind === "text") && !useBook.getState().selection.items.includes(hit.id)) {
      useBook.getState().selectItems([hit.id]);
    }
    const entries = menuFor(pt, hit);
    if (entries !== null) setMenu({ at: { x: e.clientX, y: e.clientY }, entries, from: root.current });
  };

  /** Shift+F10: the menu of the first selected item, at its middle, or of the paper at the middle of a page. */
  const openMenuByKey = () => {
    const st = useBook.getState();
    const b = st.book;
    const s = b === null ? undefined : spreadAt(b, index);
    if (b === null || s === undefined) return;
    const box = root.current?.getBoundingClientRect() ?? { left: 0, top: 0 };
    const first = st.selection.items[0];
    const item = first === undefined ? undefined : (s.frames.find((f) => f.id === first) ?? s.texts.find((t) => t.id === first));
    let pt: Point;
    let hit: ReturnType<typeof hitTest>;
    if (item !== undefined) {
      pt = { x: item.rect.x + item.rect.w / 2, y: item.rect.y + item.rect.h / 2 };
      hit = s.frames.some((f) => f.id === item.id) ? { kind: "frame", id: item.id } : { kind: "text", id: item.id };
    } else {
      const { right } = pagesOf(b, index);
      const page = pageTrim(b, index, right !== null ? "right" : "left");
      pt = { x: page.x + page.w / 2, y: page.y + page.h / 2 };
      hit = { kind: "paper", side: right !== null ? "right" : "left" };
    }
    const entries = menuFor(pt, hit);
    if (entries !== null) setMenu({ at: spreadToClient(pt, box, zoomNow.current, marginNow.current), entries, from: root.current });
  };

  // Keys for the spread.
  const keyHandler = useRef<(e: KeyboardEvent) => void>(() => {});
  useLayoutEffect(() => {
    keyHandler.current = (e: KeyboardEvent) => {
      if (e.defaultPrevented || overlayOpen() || typing(e.target) || !holdsKeys(root.current)) return;
      if (gesture.current.mode !== "idle" || modes.current.cropping !== null || modes.current.editing !== null) return;
      const st = useBook.getState();
      const b = st.book;
      const s = b === null ? undefined : spreadAt(b, st.view.spreadIndex);
      if (b === null || s === undefined) return;
      const sel = st.selection.items;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key;
      if ((e.shiftKey && key === "F10") || key === "ContextMenu") {
        openMenuByKey();
      } else if (mod && !e.altKey && !e.shiftKey && key.toLowerCase() === "a") {
        st.selectItems([...s.frames.map((f) => f.id), ...s.texts.map((t) => t.id)]);
      } else if (mod || e.altKey) {
        return;
      } else if (key === "Escape") {
        if (sel.length === 0 && st.page === null) return;
        st.selectItems([]);
      } else if (key.startsWith("Arrow")) {
        if (sel.length === 0) return;
        const step = e.shiftKey ? NUDGE_FAR : NUDGE;
        const dx = key === "ArrowLeft" ? -step : key === "ArrowRight" ? step : 0;
        const dy = key === "ArrowUp" ? -step : key === "ArrowDown" ? step : 0;
        commit(editorText.nudge, (d) => moveItems(d, sel, dx, dy));
      } else if (key === "Delete") {
        if (sel.length === 0) return;
        // A frame holding a photo is emptied first; a second Delete removes it.
        const full = s.frames.filter((f) => sel.includes(f.id) && f.photoId !== null && !b.removed.includes(f.photoId));
        if (full.length > 0) st.change(editorText.removePhoto, (d) => full.forEach((f) => clearFrame(d, f.id)));
        else st.change(editorText.deleteItems, (d) => deleteItems(d, sel));
      } else if (key === "Enter" && !e.shiftKey) {
        if (sel.length !== 1) return;
        const id = sel[0]!;
        if (s.texts.some((t) => t.id === id)) setEditing({ kind: "text", id });
        else startCrop(id);
      } else if ((key === "t" || key === "T") && !e.shiftKey) {
        addTextAt(lastPt.current);
      } else if ((key === "p" || key === "P") && !e.shiftKey) {
        // The page under the pointer, else the left; again, the other page.
        const { left, right } = pagesOf(b, st.view.spreadIndex);
        const sides = [...(left !== null ? ["left" as const] : []), ...(right !== null ? ["right" as const] : [])];
        const under = lastPt.current === null ? null : (sideAt(b, st.view.spreadIndex, lastPt.current) ?? (lastPt.current.x < BLURB_12.trim ? "left" : "right"));
        const wanted = st.page !== null ? (st.page === "left" ? "right" : "left") : (under ?? "left");
        const side = sides.includes(wanted) ? wanted : sides[0];
        if (side !== undefined) st.selectPage(side);
      } else if ((key === "l" || key === "L") && !e.shiftKey) {
        // The cover is never locked: the draft never touches it.
        if (st.view.spreadIndex === COVER_INDEX) return;
        st.change(s.locked ? editorText.unlockSpread : editorText.lockSpread, (d) => setLocked(d, s.id, !s.locked));
      } else {
        return;
      }
      e.preventDefault();
    };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keyHandler.current(e);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Ctrl+V with the focus on the spread itself pastes and places at the
  // pointer (or the page's middle). It is taken before the window's own
  // Ctrl+V, which elsewhere adds to the library alone.
  const pasteKey = useRef<(e: KeyboardEvent) => void>(() => {});
  useLayoutEffect(() => {
    pasteKey.current = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "v") return;
      if (e.defaultPrevented || overlayOpen() || root.current === null || !root.current.contains(document.activeElement)) return;
      if (gesture.current.mode !== "idle" || modes.current.cropping !== null || modes.current.editing !== null) return;
      const b = useBook.getState().book;
      if (b === null) return;
      e.preventDefault();
      pasteAt(lastPt.current ?? centreOf(b, index));
    };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => pasteKey.current(e);
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // ------------------------------------------------------------ drawing

  const unsupported = useMemo(() => {
    const out = new Map<string, string[]>();
    for (const t of spread?.texts ?? []) {
      const chars = missingChars(t.text, t.style.family, coverage);
      if (chars.length > 0) out.set(t.id, chars);
    }
    return out;
  }, [spread, coverage]);

  if (spread === undefined) return null;
  const withPending = pending === null ? book : produce(book, (d) => void spreadAt(d, index)?.texts.push(pending));
  const shown = preview?.book ?? withPending;
  const shownSpread = spreadAt(shown, index) ?? spread;
  const rectOf = (id: string) => shownSpread.frames.find((f) => f.id === id)?.rect ?? shownSpread.texts.find((t) => t.id === id)?.rect;

  const one = items.length === 1 && croppingNow === null && editingNow === null && marquee === null ? rectOf(items[0]!) : undefined;
  const target = photoDrag?.target ?? libTarget;
  const targetRect = target === null ? undefined : target.kind === "frame" ? rectOf(target.id) : target.kind === "gap" ? target.rect : undefined;

  const finishCrop = (crop: Crop | null) => {
    const f = cropFrame;
    setCropping(null);
    focusSpread();
    if (crop === null || f === undefined || cropPhoto === undefined) return;
    const cover = coverCrop(cropPhoto.width, cropPhoto.height, f.rect.w, f.rect.h);
    // Done with nothing moved on a frame that showed the cover fit: no step.
    if (f.crop === null && ["x", "y", "w", "h"].every((k) => Math.abs(crop[k as keyof Crop] - cover[k as keyof Crop]) < 1e-9)) return;
    commit(editorText.crop, (d) => setCrop(d, f.id, crop, cropPhoto.width / cropPhoto.height));
  };

  const overlay = (
    <>
      {preview !== null && <SnapLines lines={preview.lines} zoom={zoom} />}
      {marquee !== null && <Marquee rect={marquee} zoom={zoom} />}
      {targetRect !== undefined && <DropHighlight rect={targetRect} zoom={zoom} />}
      {one !== undefined && <Handles rect={one} zoom={zoom} />}
      {croppingNow !== null && cropFrame !== undefined && cropPhoto !== undefined && <CropMode key={cropFrame.id} frame={cropFrame} photo={cropPhoto} zoom={zoom} onDone={finishCrop} />}
      {editText !== undefined && (
        <TextEditor
          key={editText.id}
          box={editText.rect}
          style={editText.style}
          value={editText.text}
          zoom={zoom}
          label={editorText.textArea}
          unsupportedIn={(text) => missingChars(text, editText.style.family, coverage)}
          onDraft={(text) => holdDraft(text, spread.id)}
          onDone={(text) => {
            const d = draftOf(text, spread.id);
            if (d !== null) finishText(d);
            else setEditing(null);
          }}
        />
      )}
      {editFrame !== undefined && (
        <TextEditor
          key={editFrame.id}
          box={frameParts({ ...editFrame, caption: editFrame.caption.trim() === "" ? "x" : editFrame.caption }, book.settings.captionStyle).caption ?? editFrame.rect}
          style={book.settings.captionStyle}
          value={editFrame.caption}
          zoom={zoom}
          label={editorText.captionArea}
          unsupportedIn={(text) => missingChars(text, book.settings.captionStyle.family, coverage)}
          onDraft={(text) => holdDraft(text, spread.id)}
          onDone={(text) => {
            const d = draftOf(text, spread.id);
            if (d !== null) finishText(d);
            else setEditing(null);
          }}
        />
      )}
    </>
  );

  return (
    <>
      <SpreadView
        book={shown}
        index={index}
        zoom={zoom}
        guides={guides}
        photos={photos}
        missing={missing}
        measure={measure}
        selected={selected}
        editing={editText?.id ?? editFrame?.id ?? null}
        unsupported={unsupported}
        overlay={overlay}
        rootRef={root}
        focusable
        handlers={{
          onPointerDown,
          onDoubleClick,
          onContextMenu,
          onPointerMove: (e) => {
            if (gesture.current.mode === "idle") lastPt.current = toPt({ x: e.clientX, y: e.clientY });
          },
        }}
      />
      {photoDrag !== null && <DragGhost at={photoDrag.at} count={1} />}
      {libDrag !== null && <DragGhost at={libDrag.at} count={libDrag.ids.length} />}
      {menu !== null && <SpreadMenu at={menu.at} entries={menu.entries} returnFocus={menu.from} onClose={() => setMenu(null)} />}
    </>
  );
}
