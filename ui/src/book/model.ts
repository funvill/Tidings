// The book as plain, JSON-serialisable data. All lengths are in points.
// No React, DOM or Tauri in here.
//
// Spread coordinates: the origin is the top-left of the left page's trim. The
// fold is at x = 846, the right page's trim ends at x = 1692, and y runs 0 to
// 846. Bleed lies outside those bounds. The first spread has only a right page
// and the last only a left page.

import { BLURB_12, type Paper, type Rect } from './blurb';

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
}

export interface TextBox {
  id: string;
  rect: Rect;
  text: string;
  style: TextStyle;
  role: 'free' | 'footer' | 'heading' | 'column';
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
  draft: { seed: number; density: number; groupBy: 'day' | 'month' | 'none' } | null;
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

export function newBook(title: string, paper: Paper): Book {
  const black: Color = { kind: 'black' };
  return {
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
  };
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

/** Photo id to the number of times it is placed, cover included. */
export function usedPhotoIds(book: Book): Map<string, number> {
  const used = new Map<string, number>();
  for (const spread of [...book.spreads, book.cover]) {
    for (const frame of spread.frames) {
      if (frame.photoId !== null) used.set(frame.photoId, (used.get(frame.photoId) ?? 0) + 1);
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
