// The only file that talks to Tauri. The rest of the page calls these typed
// wrappers through `api` (index.ts); tests get fake.ts in its place.

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { ExportProgress } from "./bindings/ExportProgress";
import type { FilesDropped } from "./bindings/FilesDropped";
import type { OpenRequest } from "./bindings/OpenRequest";
import type { Problem } from "./bindings/Problem";
import type { Settings } from "./bindings/Settings";
import type { Api } from "./types";

export type { Api, BookApi, ExportApi, SettingsApi } from "./types";
export type { ExportProgress, Settings };

/** Anything a command rejects with becomes a Problem (an ExportProblem has the same shape). */
function asProblem(error: unknown): Problem {
  if (typeof error === "object" && error !== null && "kind" in error && "detail" in error) {
    return error as Problem;
  }
  return { kind: "Other", detail: JSON.stringify({ reason: String(error) }) };
}

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (error) {
    throw asProblem(error);
  }
}

export const tauriApi: Api = {
  settings: {
    get: () => call("settings_get"),
    setTheme: (theme) => call("settings_set_theme", { theme }),
    setColumns: (library, side) => call("settings_set_columns", { library, side }),
    setPanels: (panels) => call("settings_set_panels", { panels }),
    forgetRecent: (path) => call("settings_forget_recent", { path }),
    setBlurbProfile: (path) => call("settings_set_blurb_profile", { path }),
  },
  makeTestPhotos: (count) => call("make_test_photos", { count }),
  exportPdf: (job, outPath, iccPath) => call("export_pdf", { job, outPath, iccPath }),
  exportBegin: () => call("export_begin"),
  exportCancel: () => call("export_cancel"),
  onExportProgress: (handler) => listen<ExportProgress>("export-progress", (e) => handler(e.payload)),
  pickFolder: (title) => call<string | null>("pick_folder", { title }),
  pickProfile: (title) => call<string | null>("pick_profile", { title }),
  showInFolder: (path) => call("show_in_folder", { path }),
  openUrl: (url) => call("open_url", { url }),

  bookNew: (path, docJson, overwrite) => call("book_new", { path, docJson, overwrite }),
  bookOpen: (path) => call("book_open", { path }),
  bookClose: () => call("book_close"),
  bookCurrent: () => call<string | null>("book_current"),
  bookSaveDoc: (docJson) => call("book_save_doc", { docJson }),
  bookSaveCopy: (to) => call("book_save_copy", { to }),
  photosAdd: (paths) => call("photos_add", { paths }),
  photosPaste: () => call("photos_paste"),
  photosRemove: (ids) => call("photos_remove", { ids }),
  photosSetFavourite: (id, favourite) => call("photos_set_favourite", { id, favourite }),
  photosSetFavouriteMany: (ids, favourite) => call("photos_set_favourite_many", { ids, favourite }),
  photosReadInfoAgain: (ids) => call("photos_read_info_again", { ids }),
  photosFind: (folder) => call("photos_find", { folder }),
  photosCheckMissing: () => call("photos_check_missing"),
  filesExist: (paths) => call("files_exist", { paths }),
  pickPhotos: () => call("pick_photos"),
  pickBook: () => call<string | null>("pick_book"),
  pickNewBook: (suggestedName) => call<string | null>("pick_new_book", { suggestedName }),
  fontCoverage: () => call("font_coverage"),
  layoutsList: () => call("layouts_list"),
  layoutsSave: (id, json) => call("layouts_save", { id, json }),
  layoutsDelete: (id) => call("layouts_delete", { id }),
  openRequestTake: () => call("open_request_take"),
  onFilesDropped: (handler) => listen<FilesDropped>("files-dropped", (e) => handler(e.payload)),
  onCloseRequested: (handler) => listen("close-requested", () => handler()),
  windowCloseNow: () => call("window_close_now"),
  windowCloseKeep: () => call("window_close_keep"),
  onOpenRequest: (handler) => listen<OpenRequest>("open-request", (e) => handler(e.payload)),
  appVersion: () => call("app_version"),
  noticesText: () => call("notices_text"),
  updateCheck: () => call("update_check"),
  updateInstall: () => call("update_install"),
};
