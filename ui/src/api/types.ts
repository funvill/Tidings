// The shapes of the shell's commands, with no import from Tauri, so the real
// wrappers (tauri.ts) and the test fake (fake.ts) are held to the same ones.

import type { AddResult } from "./bindings/AddResult";
import type { ExportProgress } from "./bindings/ExportProgress";
import type { FilesDropped } from "./bindings/FilesDropped";
import type { FontCoverage } from "./bindings/FontCoverage";
import type { FindResult } from "./bindings/FindResult";
import type { OpenRequest } from "./bindings/OpenRequest";
import type { OpenedBook } from "./bindings/OpenedBook";
import type { PhotoRecord } from "./bindings/PhotoRecord";
import type { PrintJob } from "./bindings/PrintJob";
import type { Settings } from "./bindings/Settings";
import type { UpdateCheck } from "./bindings/UpdateCheck";

/** What the program remembers between runs, kept in the data folder. */
export interface SettingsApi {
  get(): Promise<Settings>;
  /** Changes only the theme, so nothing else saved at the same moment is lost. */
  setTheme(theme: string): Promise<void>;
  /** Changes only the book window's column widths, in CSS pixels. */
  setColumns(library: number, side: number): Promise<void>;
  /** Changes only the side panel's layout: JSON text the page reads back (see editor/panelLayout.ts). */
  setPanels(json: string): Promise<void>;
  /** Takes one book off the recent list, changing nothing else. */
  forgetRecent(path: string): Promise<void>;
  /** Remembers Blurb's colour profile once it is found to be a whole CMYK profile; null forgets it. Rejects with an ExportProblem (ProfileUnreadable, ProfileUnusable). */
  setBlurbProfile(path: string | null): Promise<void>;
}

/** The shell's commands for writing a PDF, and the settings. */
export interface ExportApi {
  settings: SettingsApi;
  /** Writes test photos into the app's data folder; resolves to their paths. */
  makeTestPhotos(count: number): Promise<string[]>;
  /** Writes the job as a PDF: Blurb's PDF/X-3 file with the profile at `iccPath`, or with null the plain sRGB PDF. Rejects with an ExportProblem. */
  exportPdf(job: PrintJob, outPath: string, iccPath: string | null): Promise<void>;
  /** Clears an earlier cancel; call once at the start of a run. */
  exportBegin(): Promise<void>;
  /** Asks the running export to stop. */
  exportCancel(): Promise<void>;
  /** Listens for progress; resolves to the function that stops listening. */
  onExportProgress(handler: (progress: ExportProgress) => void): Promise<() => void>;
  /** Asks for a folder; null when the person closes the dialog. */
  pickFolder(title: string): Promise<string | null>;
  /** Asks for a colour profile file; null when the person closes the dialog. */
  pickProfile(title: string): Promise<string | null>;
  /** Shows a PDF the export has just written in its folder; any other path is refused. */
  showInFolder(path: string): Promise<void>;
  /** Opens one of Blurb's own pages (`https://www.blurb.com/…`) in the browser; any other address is refused. */
  openUrl(url: string): Promise<void>;
}

/** The shell's commands for the book file and its photos. Each rejects with a Problem. */
export interface BookApi {
  /** Makes a book file holding the document, and opens it (closing any open book). */
  /** `overwrite` false refuses a file already at `path`; true replaces it (unless it is the open book). */
  bookNew(path: string, docJson: string, overwrite: boolean): Promise<void>;
  /** Opens a book, closing any open one. `missing` lists photos whose file is gone. */
  bookOpen(path: string): Promise<OpenedBook>;
  bookClose(): Promise<void>;
  /** The open book's path, or null. Ask after any failed bookOpen or bookNew: a failed reopen of the open book itself leaves none open, a failed open of another leaves the old one. */
  bookCurrent(): Promise<string | null>;
  bookSaveDoc(docJson: string): Promise<void>;
  /** Writes a copy of the open book; never over an existing file. */
  bookSaveCopy(to: string): Promise<void>;
  /** Adds photos by path; folders are expanded. */
  photosAdd(paths: string[]): Promise<AddResult>;
  /** Adds what the clipboard holds; rejects with kind NothingToPaste if nothing fits. */
  photosPaste(): Promise<AddResult>;
  photosRemove(ids: string[]): Promise<void>;
  photosSetFavourite(id: string, favourite: boolean): Promise<void>;
  /** Stars or un-stars several photos in one transaction: all of them or none. */
  photosSetFavouriteMany(ids: string[], favourite: boolean): Promise<void>;
  /** Re-reads the XMP info of photos; resolves to their new records. */
  photosReadInfoAgain(ids: string[]): Promise<PhotoRecord[]>;
  /** Looks under a folder and its subfolders for the missing photos, by file name and then size, and relinks what it finds. */
  photosFind(folder: string): Promise<FindResult>;
  /** The ids of the photos whose file is not there now. */
  photosCheckMissing(): Promise<string[]>;
  /** Whether each path names a file that is there (for the recent books). */
  filesExist(paths: string[]): Promise<boolean[]>;
  /** Asks for photos; empty when the person closes the dialog. */
  pickPhotos(): Promise<string[]>;
  /** Asks for a book; null when the person closes the dialog. */
  pickBook(): Promise<string | null>;
  /** Asks where to save a new book; null when the person closes the dialog. */
  pickNewBook(suggestedName: string): Promise<string | null>;
  /** The characters each book font can draw, by family name (`Inter`, `Source Serif 4`, `Caveat`). */
  fontCoverage(): Promise<FontCoverage[]>;
  /** The saved page layouts, each as its JSON text (the page parses it). */
  layoutsList(): Promise<string[]>;
  /** Saves a layout under `id` (letters, digits, dash, underscore); anything else rejects with a Problem. */
  layoutsSave(id: string, json: string): Promise<void>;
  /** Deletes a saved layout; one that is not there is not an error. */
  layoutsDelete(id: string): Promise<void>;
  /** What the first launch's command line asked to open; resolves once, then empty. */
  openRequestTake(): Promise<OpenRequest>;
  /** Files dropped on the window; x and y are CSS pixels from its corner. */
  onFilesDropped(handler: (drop: FilesDropped) => void): Promise<() => void>;
  /** The window was asked to close: save, then call windowCloseNow, or windowCloseKeep if the save failed. */
  onCloseRequested(handler: () => void): Promise<() => void>;
  /** Closes the window now; the page has saved. */
  windowCloseNow(): Promise<void>;
  /** Keeps the window open after a close request; the next request asks again. */
  windowCloseKeep(): Promise<void>;
  /** A second launch asking this window to open files. */
  onOpenRequest(handler: (request: OpenRequest) => void): Promise<() => void>;
}

/** The shell's commands for About and the updater (docs/releasing.md). */
export interface AppApi {
  /** Tidings' version, such as `0.1.0`, from the workspace's Cargo.toml. */
  appVersion(): Promise<string>;
  /** The third-party notices' text, from the program's resources. */
  noticesText(): Promise<string>;
  /** Asks the update feed for a newer version; Off in a build that cannot update itself, which asks nothing. Rejects with the reason as text. */
  updateCheck(): Promise<UpdateCheck>;
  /** Downloads and installs the update the last check found, then starts Tidings again. Save the book first. */
  updateInstall(): Promise<void>;
}

/** Everything the page asks of the shell. */
export interface Api extends ExportApi, BookApi, AppApi {}
