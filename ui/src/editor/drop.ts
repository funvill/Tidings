// Photos dropped on the spread: from the library, from outside the window, or
// a frame's photo dragged to empty paper. Each runs inside one
// `useBook.change`, on the draft, with the pure edit operations. No React or
// DOM here.

import { addFrame, clearFrame, insertPhoto, placePhoto, setCaption, type PhotoInfo } from "../book/edit";
import { spreadAt } from "../book/cover";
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
 * off a full page, which go to Not placed, and how many of the dropped
 * photos found a place (on a frame, those past the last empty frame do not).
 */
export function dropPhotos(book: Book, index: number, target: DropTarget, photos: PhotoInfo[], pt: Point): { pushedOut: string[]; placed: number } {
  const spread = spreadAt(book, index);
  const pushedOut: string[] = [];
  if (spread === undefined || photos.length === 0) return { pushedOut, placed: 0 };
  if (target.kind === "frame") {
    const order = [...readingOrder(spread, "left"), ...readingOrder(spread, "right")];
    const start = order.findIndex((f) => f.id === target.id);
    if (start < 0) return { pushedOut, placed: 0 };
    placePhoto(book, target.id, photos[0] as PhotoInfo);
    const rest = order.slice(start + 1).filter((f) => isEmpty(book, f));
    let placed = 1;
    photos.slice(1).forEach((p, i) => {
      const f = rest[i];
      if (f === undefined) return;
      placePhoto(book, f.id, p);
      placed++;
    });
    return { pushedOut, placed };
  } else if (target.kind === "gap") {
    photos.forEach((p, i) => {
      const out = insertPhoto(book, spread.id, target.side, target.index + i, p).pushedOut;
      if (out !== null) pushedOut.push(out);
    });
  } else {
    // Beside a text box (`at`), each further frame steps along only, so none comes over the box.
    const at = target.at ?? pt;
    const down = target.at === undefined ? CASCADE : 0;
    photos.forEach((p, i) => {
      addFrame(book, spread.id, newFrameRect(p, { x: at.x + i * CASCADE, y: at.y + i * down }), p);
    });
  }
  return { pushedOut, placed: photos.length };
}

/** The first empty frame on the spread, from the page `from` (the left by default) then the other, in reading order; null when every frame holds a photo. */
export function firstEmptyFrame(book: Book, index: number, from: "left" | "right" = "left"): string | null {
  const spread = spreadAt(book, index);
  if (spread === undefined) return null;
  const other = from === "left" ? "right" : "left";
  return [...readingOrder(spread, from), ...readingOrder(spread, other)].find((f) => isEmpty(book, f))?.id ?? null;
}

/** A frame's photo dragged to empty paper: a new frame there takes the photo and its caption; the old frame stays, empty. */
export function movePhotoToPaper(book: Book, index: number, frameId: string, photo: PhotoInfo, pt: Point): void {
  const spread = spreadAt(book, index);
  const from = spread?.frames.find((f) => f.id === frameId);
  if (spread === undefined || from === undefined) return;
  const caption = from.caption;
  const made = addFrame(book, spread.id, newFrameRect(photo, pt), photo);
  if (caption !== "") setCaption(book, made, caption);
  clearFrame(book, frameId);
}
