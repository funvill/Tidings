import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExportApi, Settings } from "../api/tauri";
import { applyTheme, currentThemeSetting, drawTheme, initTheme, readThemeSetting } from "./theme";

/** Makes `prefers-color-scheme: light` match or not, as the system would. */
function mockPrefersColorScheme(scheme: "light" | "dark"): void {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: scheme === "light" && query === "(prefers-color-scheme: light)",
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

/** An api whose settings live in memory. */
function fakeApi(saved: Partial<Settings> = {}) {
  let settings: Settings = {
    theme: "system",
    recent_books: ["a.tidings"],
    last_folder: null,
    library_width: null,
    side_width: null,
    ...saved,
  } as Settings;
  const set = vi.fn(async (s: Settings) => {
    settings = s;
  });
  const setTheme = vi.fn(async (theme: string) => {
    settings = { ...settings, theme };
  });
  const api = { settings: { get: vi.fn(async () => settings), set, setTheme } } as unknown as ExportApi;
  return { api, set, setTheme, current: () => settings };
}

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  delete document.documentElement.dataset.theme;
});

describe("drawTheme", () => {
  it("sets data-theme for dark and light, and follows the system for system", () => {
    drawTheme("light");
    expect(document.documentElement.dataset.theme).toBe("light");
    drawTheme("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    mockPrefersColorScheme("light");
    drawTheme("system");
    expect(document.documentElement.dataset.theme).toBe("light");
    mockPrefersColorScheme("dark");
    drawTheme("system");
    expect(document.documentElement.dataset.theme).toBe("dark");
  });
});

describe("applyTheme", () => {
  it("draws the theme and saves only the theme through api.settings.setTheme", async () => {
    const { api, set, setTheme, current } = fakeApi();
    await applyTheme("dark", api);
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(setTheme).toHaveBeenCalledWith("dark");
    expect(set).not.toHaveBeenCalled();
    expect(current()).toMatchObject({ theme: "dark", recent_books: ["a.tidings"], last_folder: null });
  });

  it("does not use localStorage", async () => {
    const { api } = fakeApi();
    await applyTheme("light", api);
    expect(localStorage.getItem("tidings.theme")).toBeNull();
  });

  it("still draws the theme when the settings cannot be saved", async () => {
    const { api, setTheme } = fakeApi();
    setTheme.mockRejectedValueOnce(new Error("disk full"));
    await applyTheme("light", api);
    expect(document.documentElement.dataset.theme).toBe("light");
  });
});

describe("initTheme", () => {
  it("draws the saved theme and remembers it for the first screen", async () => {
    await initTheme(fakeApi({ theme: "light" }).api);
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(currentThemeSetting()).toBe("light");
  });

  it("keeps a theme the shell's script already set when it agrees", async () => {
    document.documentElement.dataset.theme = "light";
    await initTheme(fakeApi({ theme: "light" }).api);
    expect(document.documentElement.dataset.theme).toBe("light");
  });
});

describe("readThemeSetting", () => {
  it("reads the theme from api.settings", async () => {
    expect(await readThemeSetting(fakeApi({ theme: "light" }).api)).toBe("light");
  });

  it("is system for a value it does not know", async () => {
    expect(await readThemeSetting(fakeApi({ theme: "purple" }).api)).toBe("system");
  });

  it("is system when the settings cannot be read", async () => {
    const api = { settings: { get: vi.fn().mockRejectedValue(new Error("no shell")) } } as unknown as ExportApi;
    expect(await readThemeSetting(api)).toBe("system");
  });
});
