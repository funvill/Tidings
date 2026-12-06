import { afterEach, describe, expect, it, vi } from "vitest";
import { applyTheme, readThemeSetting } from "./theme";

/** Makes `prefers-color-scheme: light` match or not, as the system would. */
function mockPrefersColorScheme(scheme: "light" | "dark"): void {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: scheme === "light" && query === "(prefers-color-scheme: light)",
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  delete document.documentElement.dataset.theme;
});

describe("applyTheme", () => {
  it("sets data-theme for dark and light, and follows the system for system", () => {
    applyTheme("light");
    expect(document.documentElement.dataset.theme).toBe("light");
    applyTheme("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    mockPrefersColorScheme("light");
    applyTheme("system");
    expect(document.documentElement.dataset.theme).toBe("light");
    mockPrefersColorScheme("dark");
    applyTheme("system");
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("keeps the choice under tidings.theme and reads it back", () => {
    expect(readThemeSetting()).toBe("system");
    applyTheme("dark");
    expect(localStorage.getItem("tidings.theme")).toBe("dark");
    expect(readThemeSetting()).toBe("dark");
  });

  it("ignores a stored value it does not know", () => {
    localStorage.setItem("tidings.theme", "purple");
    expect(readThemeSetting()).toBe("system");
  });
});
