import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// The files the installers are made from (docs/releasing.md).
const repo = (...parts: string[]) => resolve(process.cwd(), "..", ...parts);
const json = (...parts: string[]) => JSON.parse(readFileSync(repo(...parts), "utf8")) as Record<string, unknown>;

describe("the third-party notices", () => {
  const notices = readFileSync(repo("notices", "THIRD-PARTY-NOTICES.txt"), "utf8");

  it.each(["Owlbum", "Lucide", "Inter", "Source Serif 4", "Caveat"])("name %s", (name) => {
    expect(notices).toContain(name);
  });

  it("list the Rust crates and the page's packages, with their versions", () => {
    expect(notices).toMatch(/^tauri \d+\.\d+\.\d+/m);
    expect(notices).toMatch(/^react \d+\.\d+\.\d+/m);
    expect(notices).toMatch(/^react-dom \d+\.\d+\.\d+/m);
  });

  it("hold no path from the computer they were made on", () => {
    expect(notices).not.toMatch(/[A-Za-z]:[\\/]Users|\/home\/|\.cargo[\\/]registry|node_modules[\\/]/);
  });
});

describe("the bundle configuration", () => {
  const bundle = json("src-tauri", "tauri.bundle.conf.json").bundle as Record<string, unknown>;

  it("registers .tidings books with Tidings", () => {
    const associations = bundle.fileAssociations as { ext: string[]; name: string }[];
    expect(associations.some((a) => a.ext.includes("tidings"))).toBe(true);
  });

  it("installs per user on Windows and ships the fonts and the notices", () => {
    const windows = bundle.windows as { nsis: { installMode: string } };
    expect(windows.nsis.installMode).toBe("currentUser");
    expect(bundle.targets).toEqual(["nsis", "deb", "appimage"]);
    const resources = bundle.resources as Record<string, string>;
    expect(Object.values(resources)).toEqual(
      expect.arrayContaining(["fonts", "THIRD-PARTY-NOTICES.txt", "LICENSE.txt"]),
    );
  });

  it("leaves the updater out of a normal build", () => {
    const base = json("src-tauri", "tauri.conf.json");
    expect((base.plugins as Record<string, unknown> | undefined)?.updater).toBeUndefined();
    expect((base.bundle as Record<string, unknown>).createUpdaterArtifacts).toBe(false);
  });

  it("keeps the updater's feed and key in the release configuration", () => {
    const release = json("src-tauri", "tauri.release.conf.json");
    const updater = (release.plugins as { updater: { endpoints: string[]; pubkey: string } }).updater;
    expect(updater.endpoints).toEqual(["https://github.com/funvill/Tidings/releases/latest/download/latest.json"]);
    expect(typeof updater.pubkey).toBe("string");
    expect((release.bundle as Record<string, unknown>).createUpdaterArtifacts).toBe(true);
  });
});
