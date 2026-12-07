// Helpers for page tests that need a book: make one on the fake shell's
// "disk", then open it in the app the way the person would.

import { act, render } from "@testing-library/react";
import { createElement } from "react";
import { vi } from "vitest";
import { api, type PhotoRecord } from "../api";
import type { FakeApi } from "../api/fake";
import { App } from "../app/App";
import { openBook } from "../app/session";
import { newBook, type Book } from "../book/model";

export const fake = api as FakeApi;
export const BOOK_PATH = "C:\\Books\\Japan 2026.tidings";

/** `count` photo paths, IMG_0001.jpg upwards, in C:\Photos. */
export function photoPaths(count: number, from = 1): string[] {
  return Array.from({ length: count }, (_, i) => `C:\\Photos\\IMG_${String(from + i).padStart(4, "0")}.jpg`);
}

let made = 0;

/** A photo record as the shell would hand it over, for queued pastes. */
export function photoRecord(path: string, over: Partial<PhotoRecord> = {}): PhotoRecord {
  return {
    id: `made-${++made}`,
    source: { kind: "File", path },
    file_name: path.split("\\").pop() ?? path,
    bytes: 1000,
    modified: 0,
    width: 600,
    height: 400,
    taken: null,
    info: { title: "", notes: "", keywords: [], people: [], place: "", alt_text: "", rating: null },
    favourite: false,
    ...over,
  };
}

interface MakeOptions {
  title?: string;
  path?: string;
  photos?: string[];
  /** File names of photos to mark as favourites. */
  favourites?: string[];
  /** Places photos on pages: gets the book and the photo ids by file name. */
  arrange?: (book: Book, ids: Map<string, string>) => void;
}

/** Makes a book on the fake disk, closed, with the shell's call records cleared. */
export async function makeBook({
  title = "Japan 2026",
  path = BOOK_PATH,
  photos = [],
  favourites = [],
  arrange,
}: MakeOptions = {}): Promise<Map<string, string>> {
  const book = newBook(title, "premium-matte");
  await api.bookNew(path, JSON.stringify(book), false);
  const ids = new Map<string, string>();
  if (photos.length > 0) {
    const result = await api.photosAdd(photos);
    for (const p of result.added) ids.set(p.file_name, p.id);
  }
  for (const name of favourites) await api.photosSetFavourite(ids.get(name)!, true);
  arrange?.(book, ids);
  await api.bookSaveDoc(JSON.stringify(book));
  await api.bookClose();
  for (const method of [...Object.values(api), ...Object.values(api.settings)]) {
    if (vi.isMockFunction(method)) method.mockClear();
  }
  return ids;
}

/** A frame on a spread holding a photo; `x` picks the page (under 846 is the left one). */
export function placed(photoId: string, x = 100) {
  return { id: crypto.randomUUID(), rect: { x, y: 100, w: 200, h: 200 }, photoId, crop: null, caption: "", border: null };
}

/** Renders the app and opens the book at `path` in it. */
export async function openInApp(path = BOOK_PATH) {
  const view = render(createElement(App, { autosaveDelayMs: 20 }));
  await act(async () => {
    await openBook(path);
  });
  return view;
}
