// What the rest of the page imports: the real shell, or under Vitest the
// in-memory fake. Nothing else outside tauri.ts talks to Tauri.

import { tauriApi } from "./tauri";
import type { Api } from "./types";

export type { Api, AppApi, BookApi, ExportApi, SettingsApi } from "./types";
export type { AddResult } from "./bindings/AddResult";
export type { FontCoverage } from "./bindings/FontCoverage";
export type { FindResult } from "./bindings/FindResult";
export type { FilesDropped } from "./bindings/FilesDropped";
export type { OpenRequest } from "./bindings/OpenRequest";
export type { OpenedBook } from "./bindings/OpenedBook";
export type { PhotoRecord } from "./bindings/PhotoRecord";
export type { Problem } from "./bindings/Problem";
export type { RefusedFile } from "./bindings/RefusedFile";
export type { Settings } from "./bindings/Settings";
export type { UpdateCheck } from "./bindings/UpdateCheck";
export { mediaPlatform, previewUrl, thumbUrl, type MediaPlatform } from "./media";

// The build replaces `import.meta.env.MODE`, so the fake is not shipped.
export const api: Api =
  import.meta.env.MODE === "test" ? (await import("./fake")).createFakeApi() : tauriApi;
