// The cover: its geometry, its spine width and its starting designs. Pure: no
// React, DOM or Tauri in here. All lengths are points.
//
// Cover space: the origin is the top-left of the cover's trim. The back panel
// runs x 0 to 858, the spine 858 to 858 + spine, the front 858 + spine to
// 1716 + spine; y runs 0 to 874. Blurb's 22 pt wrap lies beyond every edge,
// so the cover PDF is (1760 + spine) × 918 with the trim inset 22.

import { BLURB_12, type Rect } from './blurb';
import { stepsFor } from './blurbSpine';
import { refitCrop } from './edit';
import { applyLayout, type LayoutArea, type LayoutDef } from './layouts';
import { pageCount, type Book, type Frame, type Spread, type TextBox, type TextStyle } from './model';
import { LINE_HEIGHT } from './textLayout';

const { coverBoardW: BOARD, coverTrimH: HEIGHT, coverWrap: WRAP } = BLURB_12;

/** The cover's safe line, inset from the trim. */
export const COVER_SAFE = 18;

/** Spine text keeps this far from each fold. */
export const SPINE_TEXT_INSET = 9;

/**
 * The narrowest spine Tidings puts text on, in points. docs/print-facts.md has
 * no figure from Blurb for this; half an inch is Tidings' own floor, which
 * keeps the smallest spine (33 pt, 20 to 72 pages on Standard) plain, as the
 * Blurb test book's cover already is.
 */
export const MIN_SPINE_FOR_TEXT = 36;

/** The spine width in use: the one typed in (`spineOverride`), else the built-in table's. */
export function bookSpine(book: Book): { pt: number; overridden: boolean } {
  const typed = book.settings.spineOverride;
  if (typeof typed === 'number' && Number.isFinite(typed) && typed > 0) return { pt: typed, overridden: true };
  const pages = pageCount(book);
  const steps = stepsFor(book.settings.paper);
  // A page count the table refuses (odd, too few, too many) takes the nearest step; the checks report the count.
  const step = steps.find((s) => pages <= s.lastPages) ?? steps[steps.length - 1];
  return { pt: step?.spine ?? 0, overridden: false };
}

export interface CoverGeometry {
  back: Rect;
  spine: Rect;
  front: Rect;
  trim: Rect;
  wrap: number;
  safe: number;
}

/** The panels and the trim in cover space. */
export function coverGeometry(spine: number): CoverGeometry {
  const s = Number.isFinite(spine) && spine > 0 ? spine : 0;
  return {
    back: { x: 0, y: 0, w: BOARD, h: HEIGHT },
    spine: { x: BOARD, y: 0, w: s, h: HEIGHT },
    front: { x: BOARD + s, y: 0, w: BOARD, h: HEIGHT },
    trim: { x: 0, y: 0, w: 2 * BOARD + s, h: HEIGHT },
    wrap: WRAP,
    safe: COVER_SAFE,
  };
}

/** Whether a line of `style` can go on a spine this wide: inside 9 pt each side, and no narrower than MIN_SPINE_FOR_TEXT. */
export function spineTextFits(spine: number, style: Pick<TextStyle, 'size'>): boolean {
  if (!Number.isFinite(spine) || !Number.isFinite(style.size) || style.size <= 0) return false;
  // A line is LINE_HEIGHT deep, as the spine box and the checks lay it out.
  return spine >= MIN_SPINE_FOR_TEXT && spine - 2 * SPINE_TEXT_INSET >= style.size * LINE_HEIGHT - 1e-9;
}

/** A text box whose centre is on the spine panel: it prints a quarter turn clockwise. */
export function isSpineText(text: Pick<TextBox, 'rect'>, spine: number): boolean {
  const cx = text.rect.x + text.rect.w / 2;
  return cx >= BOARD && cx <= BOARD + spine;
}

type Placed = { rect: Rect };

/**
 * Keeps the cover's items with their panels when the spine changes width:
 * an item whose centre is on the front moves by the change, one on the spine
 * stays centred on it, one on the back stays. An item that runs from the back
 * across the spine onto the front (a wrap photo, a band) keeps its left edge
 * and grows or shrinks by the change, its crop refitted.
 */
export function reflowCover(cover: Spread, oldSpine: number, newSpine: number): void {
  const d = newSpine - oldSpine;
  if (!Number.isFinite(d) || d === 0) return;
  const frontAt = BOARD + oldSpine;
  const move = (item: Placed, frame?: Frame) => {
    const r = item.rect;
    const x1 = r.x + r.w;
    const cx = r.x + r.w / 2;
    if (r.x < BOARD && x1 > frontAt) {
      const to = { ...r, w: Math.max(1, r.w + d) };
      if (frame?.crop) frame.crop = refitCrop(frame.crop, r, to);
      item.rect = to;
    } else if (cx >= frontAt) item.rect = { ...r, x: r.x + d };
    else if (cx > BOARD) item.rect = { ...r, x: r.x + d / 2 };
  };
  for (const f of cover.frames) move(f, f);
  for (const t of cover.texts) move(t);
}

function newId(): string {
  return crypto.randomUUID();
}

function textBox(rect: Rect, text: string, style: TextStyle, role: TextBox['role'] = 'free', binds?: TextBox['binds']): TextBox {
  const box: TextBox = { id: newId(), rect, text, style, role };
  if (binds !== undefined) box.binds = binds;
  return box;
}

function emptyFrame(rect: Rect): Frame {
  return { id: newId(), rect, photoId: null, crop: null, caption: '', border: false, captionSpace: 0 };
}

/** The title's style on the cover: the book's text font, bold and centred. */
export function coverTitleStyle(book: Book, size: number, onPhoto: boolean): TextStyle {
  return {
    family: book.settings.textStyle.family,
    bold: true,
    size,
    color: onPhoto ? { kind: 'white' } : { kind: 'black' },
    align: 'centre',
  };
}

/** Height of the front's photo in the band design; the band is the rest. */
const BAND_PHOTO_H = 640;
/** The title's inset from the front panel's sides. */
const TITLE_INSET = 54;

/**
 * One of the two starting covers, empty of photos, keeping the cover's id:
 * 'wrap-photo' is one frame over the whole trim (it prints out to the wrap)
 * with the title on the front; 'front-photo-band' is a photo across the top
 * of the front with the title, and the subtitle when there is one, on the
 * plain band below it.
 */
export function coverDesign(kind: 'wrap-photo' | 'front-photo-band', book: Book): Spread {
  const g = coverGeometry(bookSpine(book).pt);
  const frames: Frame[] = [];
  const texts: TextBox[] = [];
  const titleX = g.front.x + TITLE_INSET;
  const titleW = g.front.w - 2 * TITLE_INSET;
  if (kind === 'wrap-photo') {
    frames.push(emptyFrame({ ...g.trim }));
    texts.push(textBox({ x: titleX, y: 120, w: titleW, h: 72 }, book.title, coverTitleStyle(book, 48, true), 'free', 'title'));
    if (book.subtitle.trim() !== '') {
      texts.push(textBox({ x: titleX, y: 200, w: titleW, h: 36 }, book.subtitle, { ...coverTitleStyle(book, 22, true), bold: false }, 'free', 'subtitle'));
    }
  } else {
    frames.push(emptyFrame({ x: g.front.x, y: 0, w: g.front.w, h: BAND_PHOTO_H }));
    texts.push(textBox({ x: titleX, y: BAND_PHOTO_H + 40, w: titleW, h: 60 }, book.title, coverTitleStyle(book, 40, false), 'free', 'title'));
    if (book.subtitle.trim() !== '') {
      texts.push(textBox({ x: titleX, y: BAND_PHOTO_H + 110, w: titleW, h: 36 }, book.subtitle, { ...coverTitleStyle(book, 20, false), bold: false }, 'free', 'subtitle'));
    }
  }
  return {
    id: book.cover.id,
    frames,
    texts,
    layoutId: null,
    editedByHand: false,
    locked: false,
    paper: { left: null, right: null },
  };
}

/** The view's index for the cover: before the first spread, as boundsFor's -1. */
export const COVER_INDEX = -1;

/** The spread at a view index: the cover at COVER_INDEX, else that spread, else undefined. */
export function spreadAt(book: Book, index: number): Spread | undefined {
  return index === COVER_INDEX ? book.cover : book.spreads[index];
}

// ------------------------------------------------------------- spine text

/** The spine title's size, in points. */
export const SPINE_TITLE_SIZE = 14;

/** Whether a frame of the cover spans the whole spine, as the wrap photo does. */
function frameOverSpine(book: Book): boolean {
  const s = coverGeometry(bookSpine(book).pt).spine;
  return book.cover.frames.some((f) => f.rect.x <= s.x && f.rect.x + f.rect.w >= s.x + s.w && f.rect.y <= s.y + COVER_SAFE && f.rect.y + f.rect.h >= s.y + s.h - COVER_SAFE);
}

/** The spine title's style: the cover title's, at the spine size; white over a frame that covers the spine, else black. */
export function spineTextStyle(book: Book): TextStyle {
  return coverTitleStyle(book, SPINE_TITLE_SIZE, frameOverSpine(book));
}

/**
 * The book's title as a spine text box: a heading one line deep, centred
 * across the spine, running down it inside the safe line and 36 pt more.
 */
export function spineTextBox(book: Book, spine: number): TextBox {
  const style = spineTextStyle(book);
  const deep = style.size * LINE_HEIGHT;
  const end = COVER_SAFE + 36;
  return textBox({ x: BOARD + (spine - deep) / 2, y: end, w: deep, h: HEIGHT - 2 * end }, book.title, style, 'heading', 'title');
}

/**
 * The box spine text is laid out in before it is turned: the spine box's
 * length becomes the line's width and its width the depth, about the same
 * centre. A quarter turn clockwise (turnClockwise) about that centre then
 * puts it back on the box, reading top to bottom.
 */
export function spineLayoutRect(box: Rect): Rect {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  return { x: cx - box.h / 2, y: cy - box.w / 2, w: box.h, h: box.w };
}

/** A point of the laid-out spine text turned a quarter turn clockwise (on screen, y down) about the box's centre. */
export function turnClockwise(pt: { x: number; y: number }, box: Rect): { x: number; y: number } {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  return { x: cx - (pt.y - cy), y: cy + (pt.x - cx) };
}

/** A rect of the laid-out spine text, turned with it. */
export function turnRectClockwise(r: Rect, box: Rect): Rect {
  const a = turnClockwise({ x: r.x, y: r.y + r.h }, box);
  return { x: a.x, y: a.y, w: r.h, h: r.w };
}

// -------------------------------------------------------------- the edits
// Each mutates an immer draft of the book inside `useBook.change`.

/** Replaces the cover with a starting design. Its photos go back to Not placed. */
export function chooseCoverDesign(book: Book, kind: 'wrap-photo' | 'front-photo-band'): void {
  book.cover = coverDesign(kind, book);
}

/** The panel a gallery layout goes on, as a layout area: its trim, and the items whose centre is on it. */
function panelArea(book: Book, panel: 'front' | 'back'): LayoutArea {
  const page = coverGeometry(bookSpine(book).pt)[panel];
  return {
    page,
    holds: (r) => {
      const cx = r.x + r.w / 2;
      return cx >= page.x && cx <= page.x + page.w;
    },
  };
}

/**
 * Lays a page layout out on the front or back panel, as on a page: the
 * panel's photos fill the new frames in reading order and the rest go to Not
 * placed (returned). Free text, like the title, stays.
 */
export function applyCoverLayout(book: Book, panel: 'front' | 'back', def: LayoutDef): { unplaced: string[] } {
  if (def.scope !== 'page') throw new Error(`The layout "${def.name}" spans a spread and cannot go on a cover panel`);
  const out = applyLayout(book.cover, panel === 'front' ? 'right' : 'left', def, book.settings, null, panelArea(book, panel));
  book.cover.editedByHand = true;
  return out;
}

/** Adds the title down the spine (spineTextBox); returns its id. */
export function addSpineTitle(book: Book): string {
  const box = spineTextBox(book, bookSpine(book).pt);
  book.cover.texts.push(box);
  book.cover.editedByHand = true;
  return box.id;
}

/** Adds a box of text on the back panel, in the book's text style, centred; returns its id. */
export function addBackText(book: Book, text: string): string {
  const g = coverGeometry(bookSpine(book).pt);
  const inset = 108;
  const box = textBox(
    { x: g.back.x + inset, y: g.back.h - 280, w: g.back.w - 2 * inset, h: 160 },
    text,
    { ...book.settings.textStyle, align: 'centre' },
    'free',
  );
  book.cover.texts.push(box);
  book.cover.editedByHand = true;
  return box.id;
}

/** The widest spine Tidings takes typed in, in points: past Blurb's widest step. */
export const MAX_SPINE = 200;

/** Types Blurb's spine width over the table's (a number above 0 and up to MAX_SPINE), or clears it with null. */
export function setSpineOverride(book: Book, pt: number | null): void {
  if (pt === null) book.settings.spineOverride = null;
  else if (Number.isFinite(pt) && pt > 0 && pt <= MAX_SPINE) book.settings.spineOverride = pt;
}

/**
 * Renames the book, or changes its subtitle, and every box made to show it
 * (the cover's title and subtitle, the spine title, the title page) while
 * that box still shows the old value; one the person wrote over by hand
 * stays theirs. A box from a book saved before boxes were tied to the title
 * is found by its text and tied from then on. A subtitle typed when the
 * cover has no box for one gets a box under the cover's title, where the
 * starting design puts it. One edit, so one undo step.
 */
export function setBookTitle(book: Book, which: 'title' | 'subtitle', value: string): void {
  const old = book[which];
  book[which] = value;
  const follows = (t: TextBox, adopt: boolean) =>
    t.text === old && (t.binds === which || (adopt && t.binds === undefined && old.trim() !== ''));
  const titlePage = book.spreads[0]?.layoutId === 'title-page' ? [book.spreads[0]] : [];
  for (const spread of [book.cover, ...book.spreads]) {
    const adopt = spread === book.cover || titlePage.includes(spread);
    for (const t of spread.texts) {
      if (!follows(t, adopt)) continue;
      t.text = value;
      t.binds = which;
    }
  }
  if (which === 'subtitle' && value.trim() !== '' && !book.cover.texts.some((t) => t.binds === 'subtitle')) addCoverSubtitle(book);
}

/** A subtitle box under the cover's title: where a starting design puts it when the title is where that design put it, else just below the title. */
function addCoverSubtitle(book: Book): void {
  const spine = bookSpine(book).pt;
  // A book saved before boxes were tied to the title: the front box that shows it.
  const front = (t: TextBox) => !isSpineText(t, spine);
  const title =
    book.cover.texts.find((t) => t.binds === 'title' && front(t)) ??
    book.cover.texts.find((t) => t.binds === undefined && front(t) && book.title.trim() !== '' && t.text === book.title);
  if (title === undefined) return;
  title.binds = 'title';
  const same = (a: Rect, b: Rect) => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6 && Math.abs(a.w - b.w) < 1e-6 && Math.abs(a.h - b.h) < 1e-6;
  for (const kind of ['wrap-photo', 'front-photo-band'] as const) {
    const design = coverDesign(kind, book).texts;
    const designedTitle = design.find((t) => t.binds === 'title');
    const designedSub = design.find((t) => t.binds === 'subtitle');
    if (designedTitle !== undefined && designedSub !== undefined && same(designedTitle.rect, title.rect)) {
      book.cover.texts.push(designedSub);
      return;
    }
  }
  const size = Math.max(8, Math.round(title.style.size * 0.45));
  book.cover.texts.push(
    textBox({ x: title.rect.x, y: title.rect.y + title.rect.h + 8, w: title.rect.w, h: size * 1.6 }, book.subtitle, { ...title.style, bold: false, size }, 'free', 'subtitle'),
  );
}
