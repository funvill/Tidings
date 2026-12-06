import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// The script the shell runs in the window before the page does.
const script = readFileSync(resolve(process.cwd(), "../src-tauri/src/theme-init.js"), "utf8");

/** Runs the shell's start script as the shell would, for a saved setting. */
function run(setting: string): void {
  new Function(script.replaceAll("__SETTING__", JSON.stringify(setting)))();
}

function systemPrefers(scheme: "light" | "dark"): void {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: scheme === "light" && query === "(prefers-color-scheme: light)",
  }));
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.documentElement.setAttribute("data-theme", "dark");
});

describe("the shell's start script", () => {
  it("sets a saved light theme before the page runs, over the page's own dark default", () => {
    document.documentElement.setAttribute("data-theme", "dark");
    run("light");
    expect(document.documentElement.dataset.theme).toBe("light");
  });

  it("resolves system with the system's choice, at once", () => {
    systemPrefers("light");
    run("system");
    expect(document.documentElement.dataset.theme).toBe("light");
    systemPrefers("dark");
    run("system");
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("agrees with resolveTheme for every setting", async () => {
    const { resolveTheme } = await import("./theme");
    for (const setting of ["system", "dark", "light"] as const) {
      for (const scheme of ["light", "dark"] as const) {
        systemPrefers(scheme);
        run(setting);
        expect(document.documentElement.dataset.theme).toBe(resolveTheme(setting, scheme === "light"));
      }
    }
  });
});
