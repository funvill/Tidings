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
import { BLURB_12, coverSize, maxPages } from './blurb';
import { bookSpine } from './cover';
import { applyLayout, BLANK_LAYOUT, inReadingOrder, layoutsFor, onSide, shuffleLayout, textOnSide, type LayoutDef } from './layouts';
import { pageCount, usedPhotoIds, type Book, type BookSettings, type Color, type Crop, type Frame, type Rect, type Spread, type TextBox, type TextStyle } from './model';
import type { Handle } from './snap';

type Side = 'left' | 'right' | 'spread';

/** The smallest a frame or text box is made, and how much of one stays on the spread. */
export const MIN_SIZE = 18;

/**
 * Where items may be on a spread: the trim plus bleed on every side but the
 * binding. The first spread has only its right page and the last only its
 * left, so the missing page is outside the bounds. Index -1 is the cover,
 * which has its own space (cover.ts): the origin at the trim's top-left and
 * the whole cover PDF rectangle, wrap included, as the bounds.
 */
export function boundsFor(book: Book, spreadIndex: number): Rect {
  const { bleed, trim } = BLURB_12;
  if (spreadIndex < 0 || spreadIndex >= book.spreads.length) {
    const { w, h } = coverSize(bookSpine(book).pt);
    const wrap = BLURB_12.coverWrap;
    return { x: -wrap, y: -wrap, w, h };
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
export function framesOn(spread: Spread, side: Side): Frame[] {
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

/**
 * A crop that filled a frame of one shape, made to fill a frame of another at
 * the same zoom and about the same centre. The photo's shape follows from the
 * crop and the frame it filled. Never stretched.
 */
export function refitCrop(crop: Crop, from: Rect, to: Rect): Crop {
  if (!sound(from) || !sound(to) || from.w <= 0 || from.h <= 0 || to.w <= 0 || to.h <= 0 || crop.w <= 0 || crop.h <= 0) return crop;
  const photoAspect = (from.w / from.h) * (crop.h / crop.w);
  const zoom = crop.w / maxCrop(photoAspect, from.w / from.h).w;
  return fitCrop(crop, photoAspect, to.w / to.h, zoom);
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
  const at = Math.max(0, Math.min(index, frames.length));
  // No frame to take it: nothing changes, so the page is not marked edited.
  if (at >= frames.length) return { pushedOut: photo.id };
  touch(spread);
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
  if (item.frame !== undefined && item.frame.crop !== null) item.frame.crop = refitCrop(item.frame.crop, before, r);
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

/** null is the book's colour. Not an edit by hand (design, section 6): the page still follows its layout. */
export function setPagePaper(book: Book, spreadId: string, side: 'left' | 'right', color: Color | null): void {
  const spread = findSpread(book, spreadId);
  spread.paper = { ...spread.paper, [side]: color };
}

/** null follows the book. Like the page's paper, not an edit by hand: the page still follows its layout. */
export function setFrameBorder(book: Book, frameId: string, on: boolean | null): void {
  findFrame(book, frameId).frame.border = on;
}

/** A lock is not an edit of the pages, so it leaves `editedByHand` alone. */
export function setLocked(book: Book, spreadId: string, locked: boolean): void {
  findSpread(book, spreadId).locked = locked;
}

// ------------------------------------------------------------------- spreads

/** A blank page of the book, as the draft leaves padding: the draft may fill it (design section 6 does not count adding a spread as an edit by hand). */
function blankSpread(): Spread {
  return {
    id: crypto.randomUUID(),
    frames: [],
    texts: [],
    layoutId: BLANK_LAYOUT,
    editedByHand: false,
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
  const only = onlyPageOf(book, spread);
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

// ------------------------------------------------------------ layouts by page

/** The one page of the first or last spread; null for a spread with both. */
export function onlyPageOf(book: Book, spread: Spread): 'left' | 'right' | null {
  const index = book.spreads.findIndex((s) => s.id === spread.id);
  return index === 0 ? 'right' : index === book.spreads.length - 1 ? 'left' : null;
}

/** How near a frame must be to where a layout puts it to count as that layout's, in points. */
const SAME = 0.01;

/** The frames on a side as a layout would count them: a spread layout's on both pages. */
function layoutFrames(spread: Spread, side: Side): Frame[] {
  return spread.frames.filter((f) => onSide(f.rect, side));
}

/** Whether two lists of rects are the same rects, in any order, within SAME. */
function sameRects(have: Rect[], want: Rect[]): boolean {
  if (have.length !== want.length) return false;
  const left = [...want];
  return have.every((r) => {
    const i = left.findIndex((w) => Math.abs(w.x - r.x) < SAME && Math.abs(w.y - r.y) < SAME && Math.abs(w.w - r.w) < SAME && Math.abs(w.h - r.h) < SAME);
    if (i < 0) return false;
    left.splice(i, 1);
    return true;
  });
}

/**
 * Whether the side's frames are where `def` would put them with these
 * settings; for a layout of text places only, its text boxes.
 */
function follows(spread: Spread, side: Side, def: LayoutDef, settings: BookSettings, onlyPage: 'left' | 'right' | null): boolean {
  const target: Side = def.scope === 'spread' ? 'spread' : side;
  if (def.scope === 'spread' && onlyPage !== null) return false;
  if (def.scope === 'page' && side === 'spread') return false;
  const have = layoutFrames(spread, target);
  if (have.length !== def.frames.length) return false;
  const texts = spread.texts.filter((t) => t.role !== 'free' && textOnSide(t.rect, target));
  if (have.length === 0 && (def.texts.length === 0 || texts.length !== def.texts.length)) return false;
  const trial: Spread = { ...spread, frames: have.map((f) => ({ ...f, rect: { ...f.rect } })), texts: [] };
  applyLayout(trial, target, def, settings, onlyPage);
  if (!sameRects(have.map((f) => f.rect), trial.frames.map((f) => f.rect))) return false;
  return have.length > 0 || sameRects(texts.map((t) => t.rect), trial.texts.map((t) => t.rect));
}

/**
 * The layout a page side follows now: the one whose frames, with these
 * settings, are where the side's frames are. The spread's `layoutId` is tried
 * first, then a spread layout, then every layout with as many frames. A spread
 * holds one `layoutId` for both pages, so each page is matched on its own.
 * null when the frames were placed by hand or by a layout no longer known.
 */
export function layoutOn(
  spread: Spread,
  side: 'left' | 'right',
  settings: BookSettings,
  all: LayoutDef[],
  onlyPage: 'left' | 'right' | null,
): LayoutDef | null {
  const first = all.filter((d) => d.id === spread.layoutId);
  const spreadWide = all.filter((d) => d.scope === 'spread' && d.id !== spread.layoutId);
  const pages = all.filter((d) => d.scope === 'page' && d.id !== spread.layoutId);
  for (const def of [...first, ...spreadWide, ...pages]) {
    if (follows(spread, side, def, settings, onlyPage)) return def;
  }
  return null;
}

/** The sides of a spread that exist: the first spread has only its right page and the last only its left. */
function sidesOf(onlyPage: 'left' | 'right' | null): Array<'left' | 'right'> {
  return onlyPage === null ? ['left', 'right'] : [onlyPage];
}

/**
 * Lays a side out again with a layout, as applyLayout does, but keeps what the
 * person did there: each photo's crop is refitted to its new frame (never
 * stretched), and when the frame count is the same the frames and layout text
 * boxes keep their ids and their place in the stacking order, so nothing on
 * screen is made again.
 */
function relay(spread: Spread, side: Side, def: LayoutDef, settings: BookSettings, only: 'left' | 'right' | null): { unplaced: string[] } {
  const target: Side = def.scope === 'spread' ? 'spread' : side;
  const frameOrder = spread.frames.map((f) => f.id);
  const textOrder = spread.texts.map((t) => t.id);
  const oldFrames = spread.frames
    .filter((f) => onSide(f.rect, target))
    .map((f) => ({ id: f.id, photoId: f.photoId, rect: { ...f.rect }, crop: f.crop === null ? null : { ...f.crop } }));
  const oldTexts = spread.texts.filter((t) => t.role !== 'free' && textOnSide(t.rect, target)).map((t) => ({ id: t.id, role: t.role }));
  const result = applyLayout(spread, side, def, settings, only);
  const frames = spread.frames.slice(spread.frames.length - def.frames.length);
  const texts = spread.texts.slice(spread.texts.length - def.texts.length);

  // applyLayout fills the frames in the reading order of the old ones, so a photo placed twice keeps each copy's crop.
  const byPhoto = inReadingOrder(oldFrames);
  for (const f of frames) {
    const i = byPhoto.findIndex((o) => o.photoId !== null && o.photoId === f.photoId);
    if (i < 0) continue;
    const was = byPhoto.splice(i, 1)[0]!;
    if (was.crop) f.crop = refitCrop(was.crop, was.rect, f.rect);
  }
  if (oldFrames.length === frames.length) {
    // In reading order too, so two copies of a photo keep their own ids.
    const unused = inReadingOrder(oldFrames);
    const take = (test: (o: (typeof oldFrames)[number]) => boolean) => {
      const i = unused.findIndex(test);
      return i < 0 ? undefined : unused.splice(i, 1)[0];
    };
    const ids = frames.map((f) => (f.photoId === null ? undefined : take((o) => o.photoId === f.photoId)));
    frames.forEach((f, i) => {
      f.id = (ids[i] ?? take((o) => o.photoId === null) ?? take(() => true))!.id;
    });
    const byId = new Map(spread.frames.map((f) => [f.id, f]));
    spread.frames = frameOrder.map((id) => byId.get(id)!);
  }
  if (oldTexts.length === texts.length && texts.every((t, i) => t.role === oldTexts[i]!.role)) {
    texts.forEach((t, i) => (t.id = oldTexts[i]!.id));
    const byId = new Map(spread.texts.map((t) => [t.id, t]));
    spread.texts = textOrder.map((id) => byId.get(id)!);
  }
  return result;
}

/** A page, or a spread layout's two pages, to lay out again with its layout once a setting changes. */
export interface Relayout {
  spreadId: string;
  side: 'left' | 'right';
  layoutId: string;
}

/**
 * The pages that follow a layout with the settings as they are now, on every
 * spread that has a `layoutId`, is not edited by hand and is not locked. Take
 * it before a spacing setting changes, and once for a run of changes.
 */
export function spacingPlan(book: Book, all: LayoutDef[]): Relayout[] {
  const plan: Relayout[] = [];
  for (const spread of book.spreads) {
    if (spread.layoutId === null || spread.editedByHand || spread.locked) continue;
    const only = onlyPageOf(book, spread);
    const done = new Set<string>();
    for (const side of sidesOf(only)) {
      const def = layoutOn(spread, side, book.settings, all, only);
      if (def === null) continue;
      // A spread layout is one plan for both pages.
      const key = def.scope === 'spread' ? 'spread' : side;
      if (done.has(key)) continue;
      done.add(key);
      plan.push({ spreadId: spread.id, side, layoutId: def.id });
    }
  }
  return plan;
}

/** Lays out again, with the book's settings now, each page of a plan. The spreads keep their `layoutId`. */
function followPlan(book: Book, plan: Relayout[], all: LayoutDef[]): void {
  const spreads = new Map(book.spreads.map((s) => [s.id, s]));
  const defs = new Map(all.map((d) => [d.id, d]));
  for (const { spreadId, side, layoutId } of plan) {
    const spread = spreads.get(spreadId);
    const def = defs.get(layoutId);
    if (spread === undefined || def === undefined) continue;
    // Spreads moved since the plan was taken: a page that is gone, or a spread layout on what is now an end spread.
    const only = onlyPageOf(book, spread);
    if (!sidesOf(only).includes(side) || (def.scope === 'spread' && only !== null)) continue;
    const kept = spread.layoutId;
    relay(spread, side, def, book.settings, only);
    spread.layoutId = kept;
  }
}

/**
 * Sets the book's margin or gap and lays out again, with the new spacing, the
 * pages in `plan` (by default, the pages that follow a layout now). Photos stay
 * in their frames' order with their crops; no page is marked edited by hand. A
 * page whose frames no layout made is left.
 */
export function setSpacing(book: Book, patch: { margin?: number; gap?: number }, all: LayoutDef[], plan?: Relayout[]): void {
  const todo = plan ?? spacingPlan(book, all);
  if (patch.margin !== undefined && Number.isFinite(patch.margin)) book.settings.margin = Math.max(0, patch.margin);
  if (patch.gap !== undefined && Number.isFinite(patch.gap)) book.settings.gap = Math.max(0, patch.gap);
  followPlan(book, todo, all);
}

/**
 * Changes the Captions style. Every layout caption line in the book (the
 * footer boxes, on every spread and the cover that is not locked) takes its
 * font, weight, colour and alignment; free text boxes keep theirs. The
 * caption size sets the room under captions and the height of the caption
 * line, so a size change lays out again the pages in `plan` (by default, the
 * pages that follow a layout before the change), as setSpacing does, and
 * only their caption lines take the new size.
 */
export function setCaptionStyle(book: Book, patch: Partial<TextStyle>, all: LayoutDef[], plan?: Relayout[]): void {
  const next = { ...book.settings.captionStyle, ...patch };
  if (!Number.isFinite(next.size) || next.size <= 0) next.size = book.settings.captionStyle.size;
  const todo = next.size !== book.settings.captionStyle.size ? (plan ?? spacingPlan(book, all)) : [];
  book.settings.captionStyle = next;
  // A locked spread is kept as it is. Elsewhere the caption lines take the
  // style but keep their size: only a page laid out again below grows its
  // caption line's strip to fit a new size.
  for (const spread of everySpread(book)) {
    if (spread.locked) continue;
    for (const t of spread.texts) if (t.role === 'footer') t.style = { ...next, size: t.style.size };
  }
  followPlan(book, todo, all);
}

/**
 * Applies a layout to a page side (a spread layout to both pages) as the
 * person's own choice. A photo that stays placed keeps its crop, refitted.
 * Returns the photos the book still has that found no frame, which go to Not
 * placed.
 */
export function chooseLayout(book: Book, spreadId: string, side: 'left' | 'right', def: LayoutDef): string[] {
  const spread = findSpread(book, spreadId);
  const { unplaced } = relay(spread, side, def, book.settings, onlyPageOf(book, spread));
  touch(spread);
  return unplaced.filter((id) => !book.removed.includes(id));
}

/** The layout Shuffle would put on a side next: another with as many frames, cycling; null when there is none. Changes nothing. */
export function shuffleTarget(book: Book, spread: Spread, side: 'left' | 'right', all: LayoutDef[]): LayoutDef | null {
  const only = onlyPageOf(book, spread);
  const now = layoutOn(spread, side, book.settings, all, only) ?? layoutOn(spread, side, { ...book.settings, margin: 0 }, all, only);
  const probe = { ...spread, layoutId: now?.id ?? spread.layoutId };
  return shuffleLayout(probe, now?.scope === 'spread' ? 'spread' : side, all, book.settings, only);
}

/** The next layout with as many frames as the side has; false, and nothing changed, when there is no other. */
export function shufflePage(book: Book, spreadId: string, side: 'left' | 'right', all: LayoutDef[]): boolean {
  const spread = findSpread(book, spreadId);
  const next = shuffleTarget(book, spread, side, all);
  if (next === null) return false;
  applyLayout(spread, side, next, book.settings, onlyPageOf(book, spread));
  touch(spread);
  return true;
}

/**
 * Whether a page can be laid out edge to edge, and whether it is: the layout
 * it follows inside the book's margin or with none. A page that follows no
 * layout, or whose layout runs to the edge already, has nothing to change.
 */
export function edgeToEdgeOf(
  book: Book,
  spread: Spread,
  side: 'left' | 'right',
  all: LayoutDef[],
): { layout: LayoutDef | null; on: boolean; why: 'no-layout' | 'full-bleed' | 'no-margin' | null } {
  const only = onlyPageOf(book, spread);
  const inMargin = layoutOn(spread, side, book.settings, all, only);
  const flush = inMargin === null ? layoutOn(spread, side, { ...book.settings, margin: 0 }, all, only) : null;
  const layout = inMargin ?? flush;
  const why = layout === null ? 'no-layout' : layout.bleed ? 'full-bleed' : book.settings.margin <= 0 ? 'no-margin' : null;
  return { layout, on: why === null && flush !== null, why };
}

/**
 * Lays a page out edge to edge (no margin, so frames at the trim bleed when
 * printed) or back inside the book's margin, with the layout it follows.
 * Crops are kept, refitted. False, and nothing changed, when edgeToEdgeOf
 * gives a reason it cannot.
 */
export function setEdgeToEdge(book: Book, spreadId: string, side: 'left' | 'right', on: boolean, all: LayoutDef[]): boolean {
  const spread = findSpread(book, spreadId);
  const { layout, why } = edgeToEdgeOf(book, spread, side, all);
  if (layout === null || why !== null) return false;
  relay(spread, side, layout, on ? { ...book.settings, margin: 0 } : book.settings, onlyPageOf(book, spread));
  touch(spread);
  return true;
}

/** Zooms a frame's crop out to the cover fit about its centre. A null crop already fills it. */
export function fillFrame(book: Book, frameId: string, photoAspect: number): void {
  const { spread, frame } = findFrame(book, frameId);
  if (frame.crop === null || !finite(photoAspect) || photoAspect <= 0 || frame.rect.h <= 0) return;
  frame.crop = fitCrop(frame.crop, photoAspect, frame.rect.w / frame.rect.h, 1);
  touch(spread);
}
