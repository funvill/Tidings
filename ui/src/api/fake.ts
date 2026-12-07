// The in-memory stand-in for the shell, used by every page test. It keeps a
// "disk" of books, a library, the settings, and lets a test queue what the
// pickers and the clipboard give and send the shell's events. Every method is
// a vi.fn, so a test can also assert on calls or replace one.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { vi } from "vitest";
import type { AddResult } from "./bindings/AddResult";
import type { ExportProgress } from "./bindings/ExportProgress";
import type { FilesDropped } from "./bindings/FilesDropped";
import type { OpenRequest } from "./bindings/OpenRequest";
import type { PhotoRecord } from "./bindings/PhotoRecord";
import type { PrintJob } from "./bindings/PrintJob";
import type { Problem } from "./bindings/Problem";
import type { Settings } from "./bindings/Settings";
import type { UpdateCheck } from "./bindings/UpdateCheck";
import type { Api } from "./types";

const PICTURES = ["jpg", "jpeg", "png", "webp", "tif", "tiff", "heic", "heif", "avif"];
const RAW = ["cr2", "cr3", "nef", "arw", "dng", "orf", "rw2", "raf"];
const VIDEOS = ["mp4", "mov", "avi", "mkv", "webm"];
export const RAW_OR_VIDEO = "Tidings can't use RAW files or videos";

interface Stored {
  docJson: string;
  photos: PhotoRecord[];
}

type Handlers<T> = Set<(value: T) => void>;

/** What a test can do to the fake beyond calling the Api. */
export interface FakeControls {
  /** The next photosPaste resolves to this, or rejects if it is a Problem. Queued in order. */
  queuePaste(result: AddResult | Problem): void;
  /** The next pickPhotos / pickBook / pickNewBook resolve to these. Queued in order; an empty queue is a cancelled dialog. */
  queuePickPhotos(paths: string[]): void;
  queuePickBook(path: string | null): void;
  queuePickNewBook(path: string | null): void;
  /** What the first launch's command line asked for, handed out by openRequestTake. */
  setLaunchRequest(request: OpenRequest): void;
  emitFilesDropped(drop: FilesDropped): void;
  emitOpenRequest(request: OpenRequest): void;
  emitCloseRequested(): void;
  /** Puts settings on the "disk", as an earlier run would have saved them. */
  setSettings(next: Settings): void;
  /** How many handlers listen to each of the shell's events. */
  listeners(): { filesDropped: number; openRequest: number; closeRequested: number };
  /** Whether the page asked the window to close (windowCloseNow). */
  windowClosed(): boolean;
  emitExportProgress(progress: ExportProgress): void;
  /** Puts a file on the "disk", where a find under its folder can turn it up. */
  putFile(path: string): void;
  /** Takes a photo's file away, so opening its book lists it as missing. */
  deleteFile(path: string): void;
  /** Makes a book unopenable, as a damaged file would be. */
  corrupt(path: string): void;
  /** What updateCheck answers from now on, or rejects with if it is a Problem. Starts as Off. */
  setUpdateCheck(result: UpdateCheck | Problem): void;
  /** Forgets every book, queue, listener and recorded call. */
  reset(): void;
  /** A book as the "disk" holds it, open or not. */
  readBook(path: string): { docJson: string; photos: PhotoRecord[] } | null;
  /** The book that is open, if any, as the "disk" holds it. */
  openBook(): { path: string; docJson: string; photos: PhotoRecord[] } | null;
}

export type FakeApi = Api & { control: FakeControls };

/** A stand-in for the fonts' character maps: basic and extended Latin and common punctuation. */
const LATIN_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x20, 0x7e],
  [0xa0, 0x17f],
  [0x2010, 0x2027],
  [0x20ac, 0x20ac],
];

/** The workspace's version, as the shell reads it from Cargo.toml. */
function workspaceVersion(): string {
  const toml = readFileSync(resolve(process.cwd(), "../Cargo.toml"), "utf8");
  return /\[workspace\.package\][\s\S]*?^version = "([^"]+)"/m.exec(toml)?.[1] ?? "0.0.0";
}

function problem(kind: string, fields: Record<string, unknown> = {}): Problem {
  return { kind, detail: JSON.stringify(fields) };
}

function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

function extension(path: string): string {
  const name = baseName(path);
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
}

function sameFile(a: string, b: string): boolean {
  const norm = (s: string) => s.replaceAll("/", "\\").toLowerCase();
  return norm(a) === norm(b);
}

/** A fresh fake with nothing in it. */
export function createFakeApi(): FakeApi {
  const freshSettings = (): Settings => ({
    theme: "system",
    recent_books: [],
    last_folder: null,
    library_width: null,
    side_width: null,
    blurb_profile: null,
    panels: "",
  });
  let settings: Settings = freshSettings();
  const disk = new Map<string, Stored>();
  const gone = new Set<string>();
  const present = new Set<string>();
  const written = new Set<string>();
  const damaged = new Set<string>();
  let current: string | null = null;
  let counter = 0;

  const pastes: (AddResult | Problem)[] = [];
  const photoPicks: string[][] = [];
  const bookPicks: (string | null)[] = [];
  const layouts = new Map<string, string>();
  const newBookPicks: (string | null)[] = [];
  let launch: OpenRequest = { books: [], photos: [] };
  const dropped: Handlers<FilesDropped> = new Set();
  const opened: Handlers<OpenRequest> = new Set();
  const closing: Handlers<undefined> = new Set();
  let closed = false;
  const progress: Handlers<ExportProgress> = new Set();
  let updateAnswer: UpdateCheck | Problem = { kind: "off" };

  const listener = <T>(set: Handlers<T>) =>
    vi.fn(async (handler: (value: T) => void) => {
      set.add(handler);
      return () => {
        set.delete(handler);
      };
    });

  const stored = (): Stored => {
    const book = current === null ? undefined : disk.get(current);
    if (!book) throw problem("NoBookOpen");
    return book;
  };
  const isProblem = (v: AddResult | Problem): v is Problem => "kind" in v;

  const record = (path: string): PhotoRecord => ({
    id: `photo-${++counter}`,
    source: { kind: "File", path },
    file_name: baseName(path),
    bytes: 1000,
    modified: 0,
    width: 600,
    height: 400,
    taken: null,
    info: { title: "", notes: "", keywords: [], people: [], place: "", alt_text: "", rating: null },
    favourite: false,
  });

  const api: Api = {
    settings: {
      get: vi.fn(async () => settings),
      setTheme: vi.fn(async (theme: string) => {
        settings = { ...settings, theme };
      }),
      setColumns: vi.fn(async (library: number, side: number) => {
        settings = { ...settings, library_width: library, side_width: side };
      }),
      setPanels: vi.fn(async (panels: string) => {
        JSON.parse(panels);
        settings = { ...settings, panels };
      }),
      forgetRecent: vi.fn(async (path: string) => {
        settings = { ...settings, recent_books: settings.recent_books.filter((p) => p !== path) };
      }),
      // A profile taken away is unreadable; one whose name says RGB stands for an RGB profile.
      setBlurbProfile: vi.fn(async (path: string | null) => {
        if (path !== null && gone.has(path)) throw problem("ProfileUnreadable", { path, reason: "The file is not there." });
        if (path !== null && /rgb/i.test(baseName(path))) throw problem("ProfileUnusable", { reason: "it is an RGB profile, not a CMYK one" });
        settings = { ...settings, blurb_profile: path };
      }),
    },
    makeTestPhotos: vi.fn(async (count: number) =>
      Array.from({ length: count }, (_, i) => `C:\\data\\photo-${i + 1}.jpg`),
    ),
    exportPdf: vi.fn(async (_job: PrintJob, outPath: string) => {
      written.add(outPath);
      gone.delete(outPath);
    }),
    exportBegin: vi.fn(async () => {}),
    exportCancel: vi.fn(async () => {}),
    onExportProgress: listener(progress),
    pickFolder: vi.fn(async () => "C:\\out"),
    pickProfile: vi.fn(async () => "C:\\profiles\\Blurb_ICC_Profile.icc"),
    showInFolder: vi.fn(async (path: string) => {
      if (!written.has(path)) throw problem("Other", { reason: "Tidings shows only the files it has just written." });
    }),
    openUrl: vi.fn(async (url: string) => {
      if (!url.startsWith("https://www.blurb.com/")) throw problem("Other", { reason: "Tidings opens only Blurb's own pages." });
    }),

    bookNew: vi.fn(async (path: string, docJson: string, overwrite: boolean) => {
      // Without overwrite a file that is there is refused; with it, replaced,
      // unless it is the book that is open.
      if (!overwrite && disk.has(path)) {
        throw problem("Io", { path, reason: "There is already a file with that name. Choose another name." });
      }
      if (path === current) {
        throw problem("Io", { path, reason: "That book is open, so it cannot be replaced." });
      }
      disk.set(path, { docJson, photos: [] });
      current = path;
      settings = { ...settings, recent_books: [path, ...settings.recent_books.filter((p) => p !== path)] };
    }),
    bookOpen: vi.fn(async (path: string) => {
      // The same book is closed first, as in the shell, so a failure leaves none.
      if (path === current) current = null;
      const book = disk.get(path);
      if (!book || damaged.has(path)) throw problem("Io", { path, reason: "The file is not there." });
      current = path;
      settings = { ...settings, recent_books: [path, ...settings.recent_books.filter((p) => p !== path)] };
      const missing = book.photos
        .filter((p) => p.source.kind === "File" && gone.has(p.source.path))
        .map((p) => p.id);
      return { doc_json: book.docJson, photos: [...book.photos], missing };
    }),
    bookClose: vi.fn(async () => {
      current = null;
    }),
    bookCurrent: vi.fn(async () => current),
    bookSaveDoc: vi.fn(async (docJson: string) => {
      stored().docJson = docJson;
    }),
    bookSaveCopy: vi.fn(async (to: string) => {
      const book = stored();
      if (disk.has(to)) throw problem("Io", { path: to, reason: "The file already exists." });
      disk.set(to, { docJson: book.docJson, photos: [...book.photos] });
    }),
    photosAdd: vi.fn(async (paths: string[]) => {
      const book = stored();
      const result: AddResult = { added: [], already: [], refused: [] };
      // Folders are not modelled; the shell sorts the paths and drops repeats.
      for (const path of [...new Set(paths)].sort()) {
        const ext = extension(path);
        const name = baseName(path);
        if (RAW.includes(ext) || VIDEOS.includes(ext)) {
          result.refused.push({ name, reason: RAW_OR_VIDEO });
        } else if (!PICTURES.includes(ext)) {
          result.refused.push({ name, reason: "This is not a picture" });
        } else if (gone.has(path)) {
          result.refused.push({ name, reason: "The file is not there any more." });
        } else {
          const have = [...book.photos, ...result.added].find(
            (p) => p.source.kind === "File" && sameFile(p.source.path, path),
          );
          if (have) result.already.push(have.id);
          else result.added.push(record(path));
        }
      }
      book.photos.push(...result.added);
      return result;
    }),
    photosPaste: vi.fn(async () => {
      const next = pastes.shift();
      if (!next) throw problem("NothingToPaste");
      if (isProblem(next)) throw next;
      stored().photos.push(...next.added);
      return next;
    }),
    photosRemove: vi.fn(async (ids: string[]) => {
      const book = stored();
      book.photos = book.photos.filter((p) => !ids.includes(p.id));
    }),
    photosSetFavourite: vi.fn(async (id: string, favourite: boolean) => {
      const photo = stored().photos.find((p) => p.id === id);
      if (!photo) throw problem("NoSuchPhoto", { id });
      photo.favourite = favourite;
    }),
    photosSetFavouriteMany: vi.fn(async (ids: string[], favourite: boolean) => {
      const book = stored();
      const photos = ids.map((id) => book.photos.find((p) => p.id === id));
      if (photos.some((p) => p === undefined)) throw problem("NoSuchPhoto", {});
      for (const photo of photos) photo!.favourite = favourite;
    }),
    photosReadInfoAgain: vi.fn(async (ids: string[]) =>
      stored().photos.filter((p) => ids.includes(p.id)),
    ),
    photosFind: vi.fn(async (folder: string) => {
      const book = stored();
      const norm = (s: string) => s.replaceAll("/", "\\").toLowerCase();
      const prefix = norm(folder).replace(/\\+$/, "") + "\\";
      const missing = book.photos.filter((p) => p.source.kind === "File" && gone.has(p.source.path));
      const relinked: PhotoRecord[] = [];
      for (const photo of missing) {
        const hit = [...present]
          .sort()
          .find((f) => norm(f).startsWith(prefix) && baseName(f).toLowerCase() === photo.file_name.toLowerCase());
        if (hit === undefined) continue;
        const updated: PhotoRecord = { ...photo, source: { kind: "File", path: hit }, modified: photo.modified + 1 };
        book.photos[book.photos.indexOf(photo)] = updated;
        relinked.push(updated);
      }
      return { relinked, still_missing: missing.length - relinked.length };
    }),
    photosCheckMissing: vi.fn(async () =>
      stored()
        .photos.filter((p) => p.source.kind === "File" && gone.has(p.source.path))
        .map((p) => p.id),
    ),
    // A book is there if it is on the "disk"; a PDF if it was written or put
    // there; any other file unless it was taken away.
    filesExist: vi.fn(async (paths: string[]) =>
      paths.map((p) => {
        if (gone.has(p)) return false;
        const ext = extension(p);
        if (ext === "tidings") return disk.has(p);
        if (ext === "pdf") return written.has(p) || present.has(p);
        return true;
      }),
    ),
    pickPhotos: vi.fn(async () => photoPicks.shift() ?? []),
    pickBook: vi.fn(async () => bookPicks.shift() ?? null),
    pickNewBook: vi.fn(async () => newBookPicks.shift() ?? null),
    fontCoverage: vi.fn(async () =>
      ["Caveat", "Inter", "Source Serif 4"].map((family) => ({ family, ranges: LATIN_RANGES.map(([a, b]): [number, number] => [a, b]) })),
    ),
    layoutsList: vi.fn(async () => [...layouts.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, json]) => json)),
    layoutsSave: vi.fn(async (id: string, json: string) => {
      if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) throw problem("Other");
      layouts.set(id, json);
    }),
    layoutsDelete: vi.fn(async (id: string) => {
      if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) throw problem("Other");
      layouts.delete(id);
    }),
    openRequestTake: vi.fn(async () => {
      const request = launch;
      launch = { books: [], photos: [] };
      return request;
    }),
    onFilesDropped: listener(dropped),
    onOpenRequest: listener(opened),
    onCloseRequested: listener(closing),
    windowCloseNow: vi.fn(async () => {
      closed = true;
    }),
    windowCloseKeep: vi.fn(async () => {}),
    appVersion: vi.fn(async () => workspaceVersion()),
    noticesText: vi.fn(async () => "Third-party notices for Tidings\n\nOwlbum, Lucide, Inter, Source Serif 4, Caveat"),
    updateCheck: vi.fn(async () => {
      if ("detail" in updateAnswer) throw updateAnswer;
      return updateAnswer;
    }),
    updateInstall: vi.fn(async () => {}),
  };

  const control: FakeControls = {
    reset: () => {},
    corrupt: (path) => void damaged.add(path),
    queuePaste: (result) => void pastes.push(result),
    queuePickPhotos: (paths) => void photoPicks.push(paths),
    queuePickBook: (path) => void bookPicks.push(path),
    queuePickNewBook: (path) => void newBookPicks.push(path),
    setLaunchRequest: (request) => {
      launch = request;
    },
    emitFilesDropped: (drop) => dropped.forEach((h) => h(drop)),
    emitOpenRequest: (request) => opened.forEach((h) => h(request)),
    emitCloseRequested: () => closing.forEach((h) => h(undefined)),
    setSettings: (next: Settings) => {
      settings = next;
    },
    listeners: () => ({ filesDropped: dropped.size, openRequest: opened.size, closeRequested: closing.size }),
    windowClosed: () => closed,
    setUpdateCheck: (result) => {
      updateAnswer = result;
    },
    emitExportProgress: (p) => progress.forEach((h) => h(p)),
    deleteFile: (path) => void gone.add(path),
    putFile: (path) => void present.add(path),
    readBook: (path) => {
      const book = disk.get(path);
      return book ? { docJson: book.docJson, photos: [...book.photos] } : null;
    },
    openBook: () => {
      const book = current === null ? undefined : disk.get(current);
      return current !== null && book ? { path: current, ...book } : null;
    },
  };

  control.reset = () => {
    settings = freshSettings();
    disk.clear();
    gone.clear();
    present.clear();
    written.clear();
    damaged.clear();
    current = null;
    counter = 0;
    pastes.length = 0;
    photoPicks.length = 0;
    bookPicks.length = 0;
    layouts.clear();
    newBookPicks.length = 0;
    launch = { books: [], photos: [] };
    dropped.clear();
    opened.clear();
    closing.clear();
    closed = false;
    progress.clear();
    updateAnswer = { kind: "off" };
    // mockReset also drops what a test put in place of a method, and puts
    // back the fake's own.
    for (const method of [...Object.values(api), ...Object.values(api.settings)]) {
      if (vi.isMockFunction(method)) method.mockReset();
    }
  };
  return { ...api, control };
}
