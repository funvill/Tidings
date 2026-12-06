/**
 * The colour theme. The setting picks dark, light or the system's choice;
 * the root element's `data-theme` selects the token block in
 * styles/tokens.css. For now the setting is kept in localStorage under
 * `tidings.theme`; the book-file plan moves settings to the data folder.
 */

export type ThemeSetting = "system" | "dark" | "light";

const STORAGE_KEY = "tidings.theme";
const LIGHT_QUERY = "(prefers-color-scheme: light)";

/** The theme to draw with. */
export function resolveTheme(setting: ThemeSetting, systemPrefersLight: boolean): "dark" | "light" {
  if (setting === "system") return systemPrefersLight ? "light" : "dark";
  return setting;
}

function isThemeSetting(value: unknown): value is ThemeSetting {
  return value === "system" || value === "dark" || value === "light";
}

/** The saved setting; `system` until one is saved. */
export function readThemeSetting(): ThemeSetting {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return isThemeSetting(stored) ? stored : "system";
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
 * Draws the theme, keeps the setting, and under `system` keeps following
 * the system's choice until a later call picks a fixed theme.
 */
export function applyTheme(setting: ThemeSetting): void {
  stopFollowing?.();
  stopFollowing = null;
  try {
    localStorage.setItem(STORAGE_KEY, setting);
  } catch {
    // Storage may be unavailable; the theme still applies for this run.
  }
  draw(setting);
  if (setting === "system") {
    const query = systemQuery();
    const onChange = () => draw("system");
    query?.addEventListener("change", onChange);
    stopFollowing = () => query?.removeEventListener("change", onChange);
  }
}
