// Photos dropped on the spread: from the library, from outside the window, or
// a frame's photo dragged to empty paper. Each runs inside one
// `useBook.change`, on the draft, with the pure edit operations. No React or
// DOM here.

import { addFrame, clearFrame, insertPhoto, placePhoto, setCaption, type PhotoInfo } from "../book/edit";
import type { Book, Frame } from "../book/model";
import { newFrameRect, readingOrder, type DropTarget, type Point } from "./geometry";

/** How far each further new frame is moved from the one before, in points. */
const CASCADE = 18;

const isEmpty = (book: Book, f: Frame) => f.photoId === null || book.removed.includes(f.photoId);

/**
 * Puts the photos where they were dropped. On a frame: the first fills it,
 * the rest fill the following empty frames (left page, then right, in
 * reading order). In a gap: each is inserted and the photos after it move
 * along. On paper: each gets a new frame there. Returns the photos pushed
 * off a full page, which go to Not placed.
 */
export function dropPhotos(book: Book, index: number, target: DropTarget, photos: PhotoInfo[], pt: Point): { pushedOut: string[] } {
  const spread = book.spreads[index];
  const pushedOut: string[] = [];
  if (spread === undefined || photos.length === 0) return { pushedOut };
  if (target.kind === "frame") {
    const order = [...readingOrder(spread, "left"), ...readingOrder(spread, "right")];
    const start = order.findIndex((f) => f.id === target.id);
    if (start < 0) return { pushedOut };
    placePhoto(book, target.id, photos[0] as PhotoInfo);
    const rest = order.slice(start + 1).filter((f) => isEmpty(book, f));
    photos.slice(1).forEach((p, i) => {
      const f = rest[i];
      if (f !== undefined) placePhoto(book, f.id, p);
    });
  } else if (target.kind === "gap") {
    photos.forEach((p, i) => {
      const out = insertPhoto(book, spread.id, target.side, target.index + i, p).pushedOut;
      if (out !== null) pushedOut.push(out);
    });
  } else {
    photos.forEach((p, i) => {
      addFrame(book, spread.id, newFrameRect(p, { x: pt.x + i * CASCADE, y: pt.y + i * CASCADE }), p);
    });
  }
  return { pushedOut };
}

/** A frame's photo dragged to empty paper: a new frame there takes the photo and its caption; the old frame stays, empty. */
export function movePhotoToPaper(book: Book, index: number, frameId: string, photo: PhotoInfo, pt: Point): void {
  const spread = book.spreads[index];
  const from = spread?.frames.find((f) => f.id === frameId);
  if (spread === undefined || from === undefined) return;
  const caption = from.caption;
  const made = addFrame(book, spread.id, newFrameRect(photo, pt), photo);
  if (caption !== "") setCaption(book, made, caption);
  clearFrame(book, frameId);
}
