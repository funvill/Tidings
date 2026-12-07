// The book as plain, JSON-serialisable data. All lengths are in points.
// No React, DOM or Tauri in here.
//
// Spread coordinates: the origin is the top-left of the left page's trim. The
// fold is at x = 846, the right page's trim ends at x = 1692, and y runs 0 to
// 846. Bleed lies outside those bounds. The first spread has only a right page
// and the last only a left page.

import { BLURB_12, type Paper, type Rect } from './blurb';
import { coverDesign } from './cover';
import type { DraftOptions } from './draft';

export type { Paper, Rect };

export const BOOK_FORMAT = 1;

export type Color = { kind: 'srgb'; r: number; g: number; b: number } | { kind: 'black' } | { kind: 'white' };

/** Fractions 0..1 of the upright photo. */
export interface Crop {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TextStyle {
  family: 'Inter' | 'Source Serif 4' | 'Caveat';
  bold: boolean;
  size: number;
  color: Color;
  align: 'left' | 'centre' | 'right';
}

export interface Frame {
  id: string;
  rect: Rect;
  photoId: string | null;
  crop: Crop | null;
  caption: string;
  /** null follows the book. */
  border: boolean | null;
  /**
   * Height below the frame, in points, kept clear for its caption by the layout
   * that made it. Absent in a book saved without it, which reads as 0.
   */
  captionSpace?: number;
}

export interface TextBox {
  id: string;
  rect: Rect;
  text: string;
  style: TextStyle;
  role: 'free' | 'footer' | 'heading' | 'column';
  /**
   * A box made to show the book's title or subtitle (the cover's, the
   * spine's, the title page's): it follows a rename while it still shows the
   * old value (setBookTitle, cover.ts). Absent on any other box, and in a
   * book saved before it existed.
   */
  binds?: 'title' | 'subtitle';
}

export interface Spread {
  id: string;
  frames: Frame[];
  texts: TextBox[];
  layoutId: string | null;
  editedByHand: boolean;
  locked: boolean;
  /** null is the book's colour. */
  paper: { left: Color | null; right: Color | null };
}

export interface BookSettings {
  paper: Paper;
  paperColor: Color;
  margin: number;
  gap: number;
  border: { on: boolean; width: number; color: Color };
  captionStyle: TextStyle;
  textStyle: TextStyle;
  spineOverride: number | null;
}

export interface Book {
  format: number;
  id: string;
  title: string;
  subtitle: string;
  settings: BookSettings;
  spreads: Spread[];
  cover: Spread;
  /**
   * The draft's settings as last used, so Update draft and Another variation
   * draft the same way; null until a draft is made. A book saved by an older
   * version may hold only some of them: read them with `draftOptionsOf`
   * (draftUpdate.ts), which fills in the rest.
   */
  draft: Partial<DraftOptions> | null;
  /**
   * Photos taken out of the book with Remove from book. Their records stay in
   * the file until the book is next opened, so undo can bring them back; the
   * library and the pages treat them as absent. A book saved without this
   * list has none removed.
   */
  removed: string[];
}

/** A new book has 11 spreads, which is 20 pages, the Blurb minimum. */
const NEW_BOOK_SPREADS = BLURB_12.minPages / 2 + 1;

function newId(): string {
  return crypto.randomUUID();
}

function emptySpread(): Spread {
  return {
    id: newId(),
    frames: [],
    texts: [],
    layoutId: null,
    editedByHand: false,
    locked: false,
    paper: { left: null, right: null },
  };
}

/** A new book: 20 empty pages and a starting cover (a front photo over the title on a band). */
export function newBook(title: string, paper: Paper): Book {
  const black: Color = { kind: 'black' };
  const book: Book = {
    format: BOOK_FORMAT,
    id: newId(),
    title,
    subtitle: '',
    settings: {
      paper,
      paperColor: { kind: 'white' },
      margin: 36,
      gap: 9,
      border: { on: true, width: 1, color: { kind: 'white' } },
      captionStyle: { family: 'Inter', bold: false, size: 9, color: black, align: 'left' },
      textStyle: { family: 'Inter', bold: false, size: 11, color: black, align: 'left' },
      spineOverride: null,
    },
    spreads: Array.from({ length: NEW_BOOK_SPREADS }, emptySpread),
    cover: emptySpread(),
    draft: null,
    removed: [],
  };
  book.cover = coverDesign('front-photo-band', book);
  return book;
}

/** A book from its parsed JSON, with fields added since it was saved filled in; null if it is not a book. */
export function readBook(value: unknown): Book | null {
  if (typeof value !== 'object' || value === null) return null;
  const book = value as Partial<Book>;
  if (typeof book.title !== 'string' || !Array.isArray(book.spreads) || typeof book.cover !== 'object' || book.cover === null) {
    return null;
  }
  const removed = Array.isArray(book.removed) ? book.removed.filter((id): id is string => typeof id === 'string') : [];
  const draft = typeof book.draft === 'object' && book.draft !== null && !Array.isArray(book.draft) ? book.draft : null;
  return { ...(book as Book), removed, draft };
}

/**
 * What a frame shows: its photo, or nothing. A frame whose photo has no
 * record in the library, or was removed from the book, reads as empty and
 * missing, so a page never draws a photo the book does not have.
 */
export function frameView(
  frame: Frame,
  known: ReadonlySet<string>,
  removed: readonly string[],
): { photoId: string | null; missing: boolean } {
  if (frame.photoId === null) return { photoId: null, missing: false };
  if (!known.has(frame.photoId) || removed.includes(frame.photoId)) return { photoId: null, missing: true };
  return { photoId: frame.photoId, missing: false };
}

/** The first spread has only a right page and the last only a left one. */
export function pageCount(book: Book): number {
  return 2 * book.spreads.length - 2;
}

export function spreadPages(book: Book, index: number): { left: number | null; right: number | null } {
  const last = book.spreads.length - 1;
  return {
    left: index === 0 ? null : 2 * index,
    right: index === last ? null : 2 * index + 1,
  };
}

/** Photo id to the number of times it is placed, cover included. Removed photos are not counted. */
export function usedPhotoIds(book: Book): Map<string, number> {
  const used = new Map<string, number>();
  const removed = new Set(book.removed ?? []);
  for (const spread of [...book.spreads, book.cover]) {
    for (const frame of spread.frames) {
      if (frame.photoId !== null && !removed.has(frame.photoId)) used.set(frame.photoId, (used.get(frame.photoId) ?? 0) + 1);
    }
  }
  return used;
}

/** Where a photo is placed: the page numbers, in order and once each, and whether it is on the cover. */
export function photoPlaces(book: Book, photoId: string): { pages: number[]; cover: boolean } {
  const fold = BLURB_12.trim;
  const pages = new Set<number>();
  book.spreads.forEach((spread, index) => {
    const { left, right } = spreadPages(book, index);
    for (const frame of spread.frames) {
      if (frame.photoId !== photoId) continue;
      if (left !== null && frame.rect.x < fold) pages.add(left);
      if (right !== null && frame.rect.x + frame.rect.w > fold) pages.add(right);
    }
  });
  const cover = book.cover.frames.some((f) => f.photoId === photoId);
  return { pages: [...pages].sort((a, b) => a - b), cover };
}

/** Every photo id a frame on the pages or the cover still holds, removed or not. */
export function framedPhotoIds(book: Book): Set<string> {
  const ids = new Set<string>();
  for (const spread of [...book.spreads, book.cover]) {
    for (const frame of spread.frames) if (frame.photoId !== null) ids.add(frame.photoId);
  }
  return ids;
}
