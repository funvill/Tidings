// The only file that talks to Tauri. The rest of the page calls these typed
// wrappers, and tests hand a component a fake of `ExportApi` instead.

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { ExportProblem } from "./bindings/ExportProblem";
import type { ExportProgress } from "./bindings/ExportProgress";
import type { PrintJob } from "./bindings/PrintJob";
import type { Settings } from "./bindings/Settings";

export type { ExportProgress, Settings };

/** What the program remembers between runs, kept in the data folder. */
export interface SettingsApi {
  get(): Promise<Settings>;
  set(settings: Settings): Promise<void>;
}

/** The shell's commands for writing a PDF, and the settings. */
export interface ExportApi {
  settings: SettingsApi;
  /** Writes test photos into the app's data folder; resolves to their paths. */
  makeTestPhotos(count: number): Promise<string[]>;
  /** Writes the job as a PDF. Rejects with an ExportProblem. */
  exportPdf(job: PrintJob, outPath: string, iccPath: string): Promise<void>;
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
}

/** Anything a command rejects with becomes an ExportProblem. */
function asProblem(error: unknown): ExportProblem {
  if (typeof error === "object" && error !== null && "kind" in error && "detail" in error) {
    return error as ExportProblem;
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

export const tauriApi: ExportApi = {
  settings: {
    get: () => call("settings_get"),
    set: (settings) => call("settings_set", { settings }),
  },
  makeTestPhotos: (count) => call("make_test_photos", { count }),
  exportPdf: (job, outPath, iccPath) => call("export_pdf", { job, outPath, iccPath }),
  exportBegin: () => call("export_begin"),
  exportCancel: () => call("export_cancel"),
  onExportProgress: (handler) => listen<ExportProgress>("export-progress", (e) => handler(e.payload)),
  pickFolder: (title) => call<string | null>("pick_folder", { title }),
  pickProfile: (title) => call<string | null>("pick_profile", { title }),
};
