// Photos placed on the spread from outside it: a library drag, files
// dropped on the window, a paste, or the library's Place on this page. One
// undo step brings back any the book had removed and places them, named
// for what was placed; toasts say what found no place.

import { produce } from "immer";
import { bookSpine, coverGeometry, COVER_INDEX, spreadAt } from "../book/cover";
import type { PhotoInfo } from "../book/edit";
import { spreadPages, type Book } from "../book/model";
import { useBook } from "../book/store";
import { showToast } from "../controls/toastQueue";
import { bringBack, bringBackAlone } from "../library/adding";
import { editorText } from "../text/editor";
import { dropPhotos, firstEmptyFrame } from "./drop";
import type { DropTarget, Point } from "./geometry";
import { trimBox } from "./space";

function photoInfo(id: string): PhotoInfo | null {
  const p = useBook.getState().library.find((r) => r.id === id);
  return p === undefined ? null : { id: p.id, width: p.width, height: p.height };
}

/**
 * Places photos on the spread with this id at `target`, as one undo step
 * that also brings back `back`. Nothing is placed when the spread or the
 * target frame has gone (an undo while the add ran); removed photos still
 * come back then, as their own step.
 */
export function placeOn(spreadId: string, target: DropTarget, ids: readonly string[], pt: Point, back: readonly string[] = []): void {
  const st = useBook.getState();
  const book = st.book;
  const index = book === null ? -2 : book.cover.id === spreadId ? COVER_INDEX : book.spreads.findIndex((s) => s.id === spreadId);
  const spread = book === null ? undefined : spreadAt(book, index);
  const infos = ids.map(photoInfo).filter((p): p is PhotoInfo => p !== null);
  const gone = target.kind === "frame" && spread !== undefined && !spread.frames.some((f) => f.id === target.id);
  if (book === null || spread === undefined || gone || infos.length === 0) {
    bringBackAlone(back);
    return;
  }
  // A dry run first, to name the step for what is placed.
  let result = { pushedOut: [] as string[], placed: 0 };
  const run = (d: Book) => {
    bringBack(d, back);
    result = dropPhotos(d, index, target, infos, pt);
  };
  produce(book, run);
  const placed = result.placed;
  if (placed > 0) st.change(editorText.placePhotos(placed), run);
  else bringBackAlone(back);
  if (result.pushedOut.length > 0) showToast({ kind: "info", message: editorText.movedToNotPlaced(result.pushedOut.length) });
  const left = infos.length - placed;
  if (left > 0) showToast({ kind: "info", message: editorText.notPlacedNoFrame(left) });
}

/**
 * The library's Place on this page: the photos go where a drop on the
 * first empty frame of the spread on screen would put them, starting at the
 * selected page when one is. With no empty
 * frame, a toast says none was placed.
 */
export function placeOnThisPage(ids: readonly string[], back: readonly string[] = []): void {
  const st = useBook.getState();
  const book = st.book;
  const index = st.view.spreadIndex;
  const spread = book === null ? undefined : spreadAt(book, index);
  if (book === null || spread === undefined || ids.length === 0) return;
  // From the page picked in the side panel, when one is.
  const frameId = firstEmptyFrame(book, index, st.page ?? "left");
  if (frameId === null) {
    bringBackAlone(back);
    showToast({ kind: "info", message: editorText.notPlacedNoFrame(ids.length) });
    return;
  }
  placeOn(spread.id, { kind: "frame", id: frameId }, ids, centreOf(book, index), back);
}

/** The middle of the spread's right page, or its left when it has no right; on the cover, the front panel's. */
export function centreOf(book: Book, index: number): Point {
  const page = index === COVER_INDEX ? coverGeometry(bookSpine(book).pt).front : trimBox(spreadPages(book, index).right !== null ? "right" : "left");
  return { x: page.x + page.w / 2, y: page.y + page.h / 2 };
}
