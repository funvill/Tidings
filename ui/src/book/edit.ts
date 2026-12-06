// The edit operations of the spread editor. Each one mutates an immer draft of
// the book inside `useBook.change(label, fn)` and never calls the store. No
// React, DOM or Tauri in here. Lengths are points in spread space: the origin
// is the top-left of the left page's trim, the fold is at x = 846.
//
// A frame's crop is null while it shows the centred cover fit, which is also
// what a layout leaves. Operations that know the photo's size (placePhoto,
// setCrop) write a crop; those that do not (swapPhotos, insertPhoto) reset it
// to null.

import { current, isDraft } from 'immer';
import { BLURB_12, coverSize, maxPages, spinePt } from './blurb';
import { applyLayout, layoutsFor, type LayoutDef } from './layouts';
import { pageCount, usedPhotoIds, type Book, type Color, type Crop, type Frame, type Rect, type Spread, type TextBox, type TextStyle } from './model';
import type { Handle } from './snap';

type Side = 'left' | 'right' | 'spread';

/** The smallest a frame or text box is made, and how much of one stays on the spread. */
export const MIN_SIZE = 18;

/**
 * Where items may be on a spread: the trim plus bleed on every side but the
 * binding. The first spread has only its right page and the last only its
 * left, so the missing page is outside the bounds. Index -1 is the cover,
 * which has its own space: the whole cover PDF rectangle, wrap included.
 */
export function boundsFor(book: Book, spreadIndex: number): Rect {
  const { bleed, trim } = BLURB_12;
  if (spreadIndex < 0 || spreadIndex >= book.spreads.length) {
    let spine = book.settings.spineOverride ?? 0;
    if (book.settings.spineOverride === null) {
      try {
        spine = spinePt(book.settings.paper, pageCount(book));
      } catch {
        spine = 0;
      }
    }
    const { w, h } = coverSize(spine);
    return { x: 0, y: 0, w, h };
  }
  const x0 = spreadIndex === 0 ? trim : -bleed;
  const x1 = spreadIndex === book.spreads.length - 1 ? trim : 2 * trim + bleed;
  return { x: x0, y: -bleed, w: x1 - x0, h: trim + 2 * bleed };
}

function boundsOf(book: Book, spread: Spread): Rect {
  return boundsFor(book, spread.id === book.cover.id ? -1 : book.spreads.findIndex((s) => s.id === spread.id));
}

const finite = (...values: number[]): boolean => values.every((v) => Number.isFinite(v));
const sound = (r: Rect): boolean => finite(r.x, r.y, r.w, r.h);
/** The most a crop can be zoomed in: a twentieth of the photo's width at cover size. */
const MAX_ZOOM = 20;

// ------------------------------------------------------------------- finding

type Item = { spread: Spread; frame: Frame; text?: undefined } | { spread: Spread; text: TextBox; frame?: undefined };

function everySpread(book: Book): Spread[] {
  return [...book.spreads, book.cover];
}

function findSpread(book: Book, spreadId: string): Spread {
  const spread = everySpread(book).find((s) => s.id === spreadId);
  if (spread === undefined) throw new Error(`No spread ${spreadId}`);
  return spread;
}

function findItem(book: Book, id: string): Item {
  for (const spread of everySpread(book)) {
    const frame = spread.frames.find((f) => f.id === id);
    if (frame !== undefined) return { spread, frame };
    const text = spread.texts.find((t) => t.id === id);
    if (text !== undefined) return { spread, text };
  }
  throw new Error(`No frame or text box ${id}`);
}

function findFrame(book: Book, id: string): { spread: Spread; frame: Frame } {
  const item = findItem(book, id);
  if (item.frame === undefined) throw new Error(`${id} is not a frame`);
  return { spread: item.spread, frame: item.frame };
}

/** Does the frame hold a photo the book still has? */
function holds(book: Book, frame: Frame): boolean {
  return frame.photoId !== null && !book.removed.includes(frame.photoId);
}

function centreSide(rect: Rect): 'left' | 'right' {
  return rect.x + rect.w / 2 < BLURB_12.trim ? 'left' : 'right';
}

/** The frames on a side, in reading order. A frame is on the side its centre is on. */
function framesOn(spread: Spread, side: Side): Frame[] {
  return spread.frames
    .filter((f) => side === 'spread' || centreSide(f.rect) === side)
    .sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);
}

function touch(spread: Spread): void {
  spread.editedByHand = true;
}

// --------------------------------------------------------------------- crops

/** The largest crop of a photo of this shape that has the frame's shape, as fractions. */
function maxCrop(photoAspect: number, frameAspect: number): { w: number; h: number } {
  const ratio = frameAspect / photoAspect; // crop w / crop h
  return ratio >= 1 ? { w: 1, h: 1 / ratio } : { w: ratio, h: 1 };
}

/** The centred crop of a photo that fills a frame. */
export function coverCrop(photoW: number, photoH: number, frameW: number, frameH: number): Crop {
  if (!finite(photoW, photoH, frameW, frameH) || photoW <= 0 || photoH <= 0 || frameW <= 0 || frameH <= 0) {
    return { x: 0, y: 0, w: 1, h: 1 };
  }
  const { w, h } = maxCrop(photoW / photoH, frameW / frameH);
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}

/**
 * The crop made to have the frame's shape and to lie inside the photo, about
 * its own centre. Its width decides its size (or `zoom`, the share of the
 * cover fit it shows), up to the cover fit and down to a twentieth of that.
 */
export function fitCrop(crop: Crop, photoAspect: number, frameAspect: number, zoom?: number): Crop {
  const max = maxCrop(photoAspect, frameAspect);
  const wanted = zoom === undefined ? crop.w : zoom * max.w;
  const w = Math.min(max.w, Math.max(max.w / MAX_ZOOM, wanted));
  const h = (w / max.w) * max.h;
  const cx = crop.x + crop.w / 2;
  const cy = crop.y + crop.h / 2;
  return {
    x: Math.min(1 - w, Math.max(0, cx - w / 2)),
    y: Math.min(1 - h, Math.max(0, cy - h / 2)),
    w,
    h,
  };
}

/** `photoAspect` is the upright width over height. A crop wider than the photo is brought inside and given the frame's shape. */
export function setCrop(book: Book, frameId: string, crop: Crop, photoAspect: number): void {
  const { spread, frame } = findFrame(book, frameId);
  if (!finite(crop.x, crop.y, crop.w, crop.h, photoAspect) || photoAspect <= 0 || crop.w <= 0 || frame.rect.h <= 0) return;
  frame.crop = fitCrop(crop, photoAspect, frame.rect.w / frame.rect.h);
  touch(spread);
}

/**
 * A crop panned by `pan` (fractions of the photo) and zoomed by `zoomBy`
 * (2 shows half as much, 1 / 2 twice as much) about its centre. It stays
 * inside the photo and cannot show less than the cover fit's worth.
 */
export function panZoomCrop(
  crop: Crop,
  photoAspect: number,
  frameAspect: number,
  pan: { dx: number; dy: number },
  zoomBy: number,
): Crop {
  if (
    !finite(crop.x, crop.y, crop.w, crop.h, photoAspect, frameAspect, pan.dx, pan.dy, zoomBy) ||
    photoAspect <= 0 ||
    frameAspect <= 0 ||
    zoomBy <= 0
  ) {
    return crop;
  }
  const max = maxCrop(photoAspect, frameAspect);
  const w = Math.min(max.w, Math.max(max.w / MAX_ZOOM, crop.w / zoomBy));
  const h = (w / max.w) * max.h;
  const cx = crop.x + crop.w / 2 + pan.dx;
  const cy = crop.y + crop.h / 2 + pan.dy;
  return {
    x: Math.min(1 - w, Math.max(0, cx - w / 2)),
    y: Math.min(1 - h, Math.max(0, cy - h / 2)),
    w,
    h,
  };
}

// --------------------------------------------------------------- photo edits

export interface PhotoInfo {
  id: string;
  width: number;
  height: number;
}

function fill(frame: Frame, photo: PhotoInfo): void {
  frame.photoId = photo.id;
  frame.crop = coverCrop(photo.width, photo.height, frame.rect.w, frame.rect.h);
}

/** Puts a photo in a frame, whatever was there. The old photo stays in the library, unplaced. */
export function placePhoto(book: Book, frameId: string, photo: PhotoInfo): void {
  const { spread, frame } = findFrame(book, frameId);
  fill(frame, photo);
  touch(spread);
}

/** Exchanges the photos of two frames; captions travel and crops reset. */
export function swapPhotos(book: Book, frameA: string, frameB: string): void {
  const a = findFrame(book, frameA);
  const b = findFrame(book, frameB);
  const keep = { photoId: a.frame.photoId, caption: a.frame.caption };
  a.frame.photoId = b.frame.photoId;
  a.frame.caption = b.frame.caption;
  b.frame.photoId = keep.photoId;
  b.frame.caption = keep.caption;
  a.frame.crop = null;
  b.frame.crop = null;
  touch(a.spread);
  touch(b.spread);
}

/**
 * Puts a photo at frame `index` (in reading order) on a side and moves the
 * photos from there along, each into the next frame, until one lands in an
 * empty frame. If every frame is full the last photo is pushed out and
 * returned, so the screen can say where it went. With no frame to take it,
 * the photo itself is pushed out. A frame holding a removed photo is empty.
 */
export function insertPhoto(
  book: Book,
  spreadId: string,
  side: Side,
  index: number,
  photo: PhotoInfo,
): { pushedOut: string | null } {
  const spread = findSpread(book, spreadId);
  const frames = framesOn(spread, side);
  touch(spread);
  const at = Math.max(0, Math.min(index, frames.length));
  if (at >= frames.length) return { pushedOut: photo.id };
  let carry: { photoId: string; caption: string } | null = { photoId: photo.id, caption: '' };
  for (let i = at; i < frames.length && carry !== null; i++) {
    const frame = frames[i] as Frame;
    const next: { photoId: string; caption: string } | null = holds(book, frame)
      ? { photoId: frame.photoId as string, caption: frame.caption }
      : null;
    frame.photoId = carry.photoId;
    frame.caption = carry.caption;
    frame.crop = i === at ? coverCrop(photo.width, photo.height, frame.rect.w, frame.rect.h) : null;
    carry = next;
  }
  return { pushedOut: carry?.photoId ?? null };
}

function empty(frame: Frame): void {
  frame.photoId = null;
  frame.crop = null;
  frame.caption = '';
}

/** The photo leaves, the frame stays. Its caption goes with the photo. */
export function clearFrame(book: Book, frameId: string): void {
  const { spread, frame } = findFrame(book, frameId);
  empty(frame);
  touch(spread);
}

/**
 * Empties every frame holding the photo, cover included. It does not touch
 * `book.removed`: the caller must push the id to `book.removed` in the same
 * `change()`, or the photo is neither placed nor removed.
 */
export function removePhotoEverywhere(book: Book, photoId: string): void {
  for (const spread of everySpread(book)) {
    let hit = false;
    for (const frame of spread.frames) {
      if (frame.photoId === photoId) {
        empty(frame);
        hit = true;
      }
    }
    if (hit) touch(spread);
  }
}

// ------------------------------------------------------- frames and geometry

/** The rect with at least 18 pt each way, and at least 18 pt of it inside the bounds. */
export function keepOnSpread(rect: Rect, spreadBounds: Rect): Rect {
  const w = Math.max(MIN_SIZE, rect.w);
  const h = Math.max(MIN_SIZE, rect.h);
  const x = Math.min(spreadBounds.x + spreadBounds.w - MIN_SIZE, Math.max(spreadBounds.x + MIN_SIZE - w, rect.x));
  const y = Math.min(spreadBounds.y + spreadBounds.h - MIN_SIZE, Math.max(spreadBounds.y + MIN_SIZE - h, rect.y));
  return { x, y, w, h };
}

export function addFrame(book: Book, spreadId: string, rect: Rect, photo: PhotoInfo | null): string {
  const spread = findSpread(book, spreadId);
  const frame: Frame = {
    id: crypto.randomUUID(),
    rect: keepOnSpread(rect, boundsOf(book, spread)),
    photoId: null,
    crop: null,
    caption: '',
    border: null,
    captionSpace: 0,
  };
  if (photo !== null) fill(frame, photo);
  spread.frames.push(frame);
  touch(spread);
  return frame.id;
}

export function addTextBox(book: Book, spreadId: string, rect: Rect): string {
  const spread = findSpread(book, spreadId);
  const text: TextBox = {
    id: crypto.randomUUID(),
    rect: keepOnSpread(rect, boundsOf(book, spread)),
    text: '',
    style: { ...book.settings.textStyle },
    role: 'free',
  };
  spread.texts.push(text);
  touch(spread);
  return text.id;
}

function rectOf(item: Item): Rect {
  return (item.frame ?? item.text).rect;
}

/** The range of moves along one axis that leave 18 pt of the item on the spread. */
function reach(start: number, size: number, from: number, length: number): [number, number] {
  return [from + MIN_SIZE - size - start, from + length - MIN_SIZE - start];
}

/** Moves frames and text boxes together; the group stops where one of them would leave the spread. */
export function moveItems(book: Book, ids: string[], dx: number, dy: number): void {
  if (!finite(dx, dy)) return;
  const items = ids.map((id) => findItem(book, id));
  let xs: [number, number] = [-Infinity, Infinity];
  let ys: [number, number] = [-Infinity, Infinity];
  for (const item of items) {
    const r = rectOf(item);
    const b = boundsOf(book, item.spread);
    const [x0, x1] = reach(r.x, r.w, b.x, b.w);
    const [y0, y1] = reach(r.y, r.h, b.y, b.h);
    xs = [Math.max(xs[0], x0), Math.min(xs[1], x1)];
    ys = [Math.max(ys[0], y0), Math.min(ys[1], y1)];
  }
  const mx = Math.min(Math.max(dx, xs[0]), Math.max(xs[0], xs[1]));
  const my = Math.min(Math.max(dy, ys[0]), Math.max(ys[0], ys[1]));
  for (const item of items) {
    const r = rectOf(item);
    r.x += mx;
    r.y += my;
    touch(item.spread);
  }
}

/** Drags a handle by (dx, dy). At least 18 x 18 stays; a frame's crop is refitted to cover at its zoom. */
export function resizeItem(book: Book, id: string, handle: Handle, dx: number, dy: number): void {
  if (!finite(dx, dy)) return;
  const item = findItem(book, id);
  const r = rectOf(item);
  if (!sound(r)) return;
  const before = { ...r };
  let { x, y, w, h } = before;
  if (handle.includes('w')) {
    const right = x + w;
    w = Math.max(MIN_SIZE, w - dx);
    x = right - w;
  } else if (handle.includes('e')) {
    w = Math.max(MIN_SIZE, w + dx);
  }
  if (handle.includes('n')) {
    const bottom = y + h;
    h = Math.max(MIN_SIZE, h - dy);
    y = bottom - h;
  } else if (handle.includes('s')) {
    h = Math.max(MIN_SIZE, h + dy);
  }
  Object.assign(r, keepOnSpread({ x, y, w, h }, boundsOf(book, item.spread)));
  if (item.frame !== undefined && item.frame.crop !== null) {
    const c = item.frame.crop;
    // The photo's shape follows from the crop and the frame it filled.
    const photoAspect = (before.w / before.h) * (c.h / c.w);
    const zoom = c.w / maxCrop(photoAspect, before.w / before.h).w;
    item.frame.crop = fitCrop(c, photoAspect, r.w / r.h, zoom);
  }
  touch(item.spread);
}

/** Deletes frames and text boxes. Photos in them stay in the library, unplaced. */
export function deleteItems(book: Book, ids: string[]): void {
  const gone = new Set(ids);
  for (const spread of everySpread(book)) {
    const frames = spread.frames.length;
    const texts = spread.texts.length;
    spread.frames = spread.frames.filter((f) => !gone.has(f.id));
    spread.texts = spread.texts.filter((t) => !gone.has(t.id));
    if (spread.frames.length !== frames || spread.texts.length !== texts) touch(spread);
  }
}

/** Puts the chosen frames, and the chosen text boxes, at one end of their spread's list (print paints in list order). */
function restack(book: Book, ids: string[], front: boolean): void {
  const chosen = new Set(ids);
  const order = <T extends { id: string }>(list: T[]): T[] => {
    const picked = list.filter((x) => chosen.has(x.id));
    const rest = list.filter((x) => !chosen.has(x.id));
    return front ? [...rest, ...picked] : [...picked, ...rest];
  };
  for (const spread of everySpread(book)) {
    if (!spread.frames.some((f) => chosen.has(f.id)) && !spread.texts.some((t) => chosen.has(t.id))) continue;
    spread.frames = order(spread.frames);
    spread.texts = order(spread.texts);
    touch(spread);
  }
}

/** Draws frames and text boxes above the others of their kind; text boxes stay above frames. */
export function bringToFront(book: Book, ids: string[]): void {
  restack(book, ids, true);
}

/** Draws frames and text boxes below the others of their kind. */
export function sendToBack(book: Book, ids: string[]): void {
  restack(book, ids, false);
}

// ---------------------------------------------------------- text and styling

export function setCaption(book: Book, frameId: string, text: string): void {
  const { spread, frame } = findFrame(book, frameId);
  frame.caption = text;
  touch(spread);
}

function findText(book: Book, textId: string): { spread: Spread; text: TextBox } {
  const item = findItem(book, textId);
  if (item.text === undefined) throw new Error(`${textId} is not a text box`);
  return { spread: item.spread, text: item.text };
}

export function setText(book: Book, textId: string, text: string): void {
  const found = findText(book, textId);
  found.text.text = text;
  touch(found.spread);
}

export function setTextStyle(book: Book, textId: string, patch: Partial<TextStyle>): void {
  const found = findText(book, textId);
  found.text.style = { ...found.text.style, ...patch };
  touch(found.spread);
}

/** null is the book's colour. */
export function setPagePaper(book: Book, spreadId: string, side: 'left' | 'right', color: Color | null): void {
  const spread = findSpread(book, spreadId);
  spread.paper = { ...spread.paper, [side]: color };
  touch(spread);
}

/** null follows the book. */
export function setFrameBorder(book: Book, frameId: string, on: boolean | null): void {
  const { spread, frame } = findFrame(book, frameId);
  frame.border = on;
  touch(spread);
}

/** A lock is not an edit of the pages, so it leaves `editedByHand` alone. */
export function setLocked(book: Book, spreadId: string, locked: boolean): void {
  findSpread(book, spreadId).locked = locked;
}

// ------------------------------------------------------------------- spreads

function blankSpread(): Spread {
  return {
    id: crypto.randomUUID(),
    frames: [],
    texts: [],
    layoutId: null,
    editedByHand: true,
    locked: false,
    paper: { left: null, right: null },
  };
}

function checkRoomForSpread(book: Book): void {
  const limit = maxPages(book.settings.paper);
  if (pageCount(book) + 2 > limit) throw new RangeError(`A book on this paper has at most ${limit} pages`);
}

function checkIndex(book: Book, index: number): void {
  if (!Number.isInteger(index) || index < 0 || index >= book.spreads.length) throw new RangeError(`No spread ${index}`);
}

/** The place a new spread goes after `index`: never before the first spread or after the last. */
function insertionPoint(book: Book, index: number): number {
  return Math.min(index + 1, book.spreads.length - 1);
}

/** A new empty spread after `afterIndex`. Given the last index it goes before the last spread, which stays the back page. */
export function addSpread(book: Book, afterIndex: number): string {
  checkIndex(book, afterIndex);
  checkRoomForSpread(book);
  const spread = blankSpread();
  book.spreads.splice(insertionPoint(book, afterIndex), 0, spread);
  return spread.id;
}

/** A copy of a spread, with new ids, right after it (before the last spread when copying that one). */
export function duplicateSpread(book: Book, index: number): string {
  checkIndex(book, index);
  checkRoomForSpread(book);
  const source = book.spreads[index] as Spread;
  // Inside `change()` the spread is an immer draft, which structuredClone cannot copy.
  const plain = isDraft(source) ? current(source) : source;
  const copy: Spread = {
    ...structuredClone(plain),
    id: crypto.randomUUID(),
    editedByHand: true,
    locked: false,
  };
  copy.frames = copy.frames.map((f) => ({ ...f, id: crypto.randomUUID() }));
  copy.texts = copy.texts.map((t) => ({ ...t, id: crypto.randomUUID() }));
  book.spreads.splice(insertionPoint(book, index), 0, copy);
  return copy.id;
}

/**
 * Deletes a spread that is neither first nor last, unless the book would then
 * have under 20 pages. `freed` is the photos that were on it and are placed
 * nowhere else now.
 */
export function deleteSpread(book: Book, index: number): { freed: string[] } {
  checkIndex(book, index);
  if (index === 0 || index === book.spreads.length - 1) throw new RangeError('The first and last spread cannot be deleted');
  if (pageCount(book) - 2 < BLURB_12.minPages) throw new RangeError(`A book needs at least ${BLURB_12.minPages} pages`);
  const [gone] = book.spreads.splice(index, 1) as [Spread];
  const still = usedPhotoIds(book);
  const freed = new Set<string>();
  for (const frame of gone.frames) {
    if (holds(book, frame) && !still.has(frame.photoId as string)) freed.add(frame.photoId as string);
  }
  return { freed: [...freed] };
}

/** Moves a spread to another place between the first and last, which stay put. */
export function moveSpread(book: Book, from: number, to: number): void {
  checkIndex(book, from);
  checkIndex(book, to);
  const last = book.spreads.length - 1;
  if (from === 0 || from === last || to === 0 || to === last) {
    throw new RangeError('The first and last spread cannot move, and nothing moves before or after them');
  }
  const [spread] = book.spreads.splice(from, 1) as [Spread];
  book.spreads.splice(to, 0, spread);
  touch(spread);
}

// -------------------------------------------------------------------- tidying

/**
 * Applies the first layout in `all` with as many frames as the side holds
 * photos, so empty frames and gaps go. Photos the book no longer has are
 * dropped. A side with no photos is left as it is.
 */
export function tidyPage(book: Book, spreadId: string, side: Side, all: LayoutDef[]): void {
  const spread = findSpread(book, spreadId);
  const index = book.spreads.findIndex((s) => s.id === spread.id);
  const only = index === 0 ? 'right' : index === book.spreads.length - 1 ? 'left' : null;
  const frames = framesOn(spread, side);
  const count = frames.filter((f) => holds(book, f)).length;
  if (count === 0) return;
  const scope = side === 'spread' ? 'spread' : 'page';
  const layout = layoutsFor(count, scope, all, only)[0];
  if (layout === undefined) return;
  for (const frame of frames) if (frame.photoId !== null && !holds(book, frame)) empty(frame);
  applyLayout(spread, side, layout, book.settings, only);
  touch(spread);
}
