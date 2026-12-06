/**
 * The colour theme. The setting picks dark, light or the system's choice;
 * the root element's `data-theme` selects the token block in
 * styles/tokens.css. The setting is kept in the settings file in the data
 * folder, through the shell; the shell also gives the window its colour.
 */

import { api as shellApi, type ExportApi } from "../api";

export type ThemeSetting = "system" | "dark" | "light";

const LIGHT_QUERY = "(prefers-color-scheme: light)";

/** The theme to draw with. */
export function resolveTheme(setting: ThemeSetting, systemPrefersLight: boolean): "dark" | "light" {
  if (setting === "system") return systemPrefersLight ? "light" : "dark";
  return setting;
}

function isThemeSetting(value: unknown): value is ThemeSetting {
  return value === "system" || value === "dark" || value === "light";
}

/** The saved setting; `system` until one is saved, or when it cannot be read. */
export async function readThemeSetting(api: ExportApi = shellApi): Promise<ThemeSetting> {
  try {
    const { theme } = await api.settings.get();
    return isThemeSetting(theme) ? theme : "system";
  } catch {
    return "system";
  }
}

function systemQuery(): MediaQueryList | null {
  return typeof window.matchMedia === "function" ? window.matchMedia(LIGHT_QUERY) : null;
}

function draw(setting: ThemeSetting): void {
  document.documentElement.dataset.theme = resolveTheme(setting, systemQuery()?.matches ?? false);
}

let stopFollowing: (() => void) | null = null;

/**
 * Draws the theme, and under `system` keeps following the system's choice
 * until a later call picks a fixed theme. Does not save anything.
 */
export function drawTheme(setting: ThemeSetting): void {
  stopFollowing?.();
  stopFollowing = null;
  draw(setting);
  if (setting === "system") {
    const query = systemQuery();
    const onChange = () => draw("system");
    query?.addEventListener("change", onChange);
    stopFollowing = () => query?.removeEventListener("change", onChange);
  }
}

/**
 * Draws the theme and saves it in the settings, leaving the rest of the
 * settings as they are. The shell gives the window the theme as it saves.
 */
export async function applyTheme(setting: ThemeSetting, api: ExportApi = shellApi): Promise<void> {
  drawTheme(setting);
  try {
    const settings = await api.settings.get();
    await api.settings.set({ ...settings, theme: setting });
  } catch {
    // The theme still applies for this run.
  }
}
