// The token file against the table below: every token has the dark and light
// value the table gives, the layers keep their order, and the contrast table
// still holds for the values in the file, in both themes. The values are
// Owlbum's, so that Tidings and Owlbum look like one family; a change to a
// token is a change to this table too, made on purpose.

import { describe, expect, it } from "vitest";
import { declarations, firstBlock, read, sourceFiles, srcDir, tokenFile } from "../test/sources";
import { join } from "node:path";

const css = read(tokenFile);
const dark = declarations(firstBlock(css));
const lightBlock = /:root\[data-theme="light"\] \{([^}]*)\}/.exec(css);
const light = declarations(lightBlock?.[1] ?? "");
const everyDeclared = declarations(css);

/** Whether a token value is a colour. */
const isColour = (value: string) => /^(#[0-9a-f]{6}|rgba?\()/i.test(value);

/** Each token: its name, its dark value, and its light value (null: the same in both themes). */
const tokenTable: [name: string, darkValue: string, lightValue: string | null][] = [
  ["--bg", "#161618", "#f4f3f0"],
  ["--stage", "#111113", "#e9e8e4"],
  ["--panel", "#1d1d20", "#ffffff"],
  ["--panel-2", "#242428", "#f3f2ee"],
  ["--panel-3", "#2d2d32", "#e6e4df"],
  ["--line", "#333338", "#d2d0ca"],
  ["--line-soft", "#2a2a2f", "#e2e0da"],
  ["--line-strong", "#72727a", "#86847e"],
  ["--backdrop", "rgba(0,0,0,0.55)", "rgba(0,0,0,0.35)"],
  ["--shadow", "0 8px 28px rgba(0,0,0,0.5)", "0 8px 28px rgba(0,0,0,0.18)"],
  ["--text", "#ecebe7", "#1d1c1a"],
  ["--muted", "#9b988f", "#605d56"],
  ["--disabled", "#6f6d67", "#a09d96"],
  ["--accent", "#e7a65f", "#9a560a"],
  ["--accent-strong", "#f2b871", "#824707"],
  ["--accent-ink", "#1b1309", "#ffffff"],
  ["--focus", "#f2b871", "#824707"],
  ["--focus-gap", "#111113", "#ffffff"],
  ["--select", "#6aa7ff", "#1b66d6"],
  ["--ok", "#6fc28d", "#1f7a43"],
  ["--warn", "#e9c45f", "#855f00"],
  ["--error", "#ef6e5e", "#bf3526"],
  ["--info-soft", "#293344", "#e4edfa"],
  ["--ok-soft", "#2a3731", "#e4efe8"],
  ["--warn-soft", "#3e382a", "#f0ece0"],
  ["--error-soft", "#3f2a2a", "#f7e7e5"],
  ["--preview-bg", "#111113", "#e9e8e4"],
  ["--preview-text", "#ffffff", "#1d1c1a"],
  ["--seg-bg", "#222226", "#e6e4df"],
  ["--seg-line", "#3a3a3e", "#c4c2bb"],
  ["--viewer-bg", "#000000", "#000000"],
  ["--viewer-text", "#ffffff", "#ffffff"],
  ["--viewer-muted", "#b8b5ad", "#b8b5ad"],
  ["--viewer-panel", "rgba(20,20,22,0.88)", "rgba(20,20,22,0.88)"],
  ["--viewer-bar", "rgba(0,0,0,0.7)", "rgba(0,0,0,0.7)"],
  ["--badge-bg", "rgba(0,0,0,0.65)", "rgba(0,0,0,0.65)"],
  ["--badge-text", "#ffffff", "#ffffff"],
  ["--star", "#ffc83d", "#ffc83d"],
  ["--crop-line", "rgba(255,255,255,0.9)", "rgba(255,255,255,0.9)"],
  ["--crop-shade", "rgba(0,0,0,0.55)", "rgba(0,0,0,0.55)"],
  ["--paper-edge", "#62626a", "#807e78"],
  ["--guide-trim", "#7a7a7a", "#7a7a7a"],
  ["--guide-safe", "#7a7a7a", "#7a7a7a"],
  ["--guide-fold", "#7a7a7a", "#7a7a7a"],
  ["--guide-bleed-shade", "rgba(17,17,19,0.6)", "rgba(233,232,228,0.6)"],
  ["--guide-snap", "#db2f84", "#db2f84"],
  ["--drop-target", "rgba(45,45,50,0.6)", "rgba(230,228,223,0.6)"],
  ["--font", "'Inter Variable', system-ui, sans-serif", null],
  ["--text-xs", "600 11px/16px var(--font)", null],
  ["--text-sm", "400 12px/16px var(--font)", null],
  ["--text-md", "400 13px/19px var(--font)", null],
  ["--text-lg", "600 15px/20px var(--font)", null],
  ["--text-xl", "600 20px/26px var(--font)", null],
  ["--text-num", "700 22px/26px var(--font)", null],
  ["--weight-text", "400", null],
  ["--weight-medium", "500", null],
  ["--weight-heading", "600", null],
  ["--weight-number", "700", null],
  ["--tracking-heading", "-0.01em", null],
  ["--tracking-caps", "0.06em", null],
  ["--space-1", "2px", null],
  ["--space-2", "4px", null],
  ["--space-3", "8px", null],
  ["--space-4", "12px", null],
  ["--space-5", "16px", null],
  ["--space-6", "24px", null],
  ["--space-7", "32px", null],
  ["--space-8", "48px", null],
  ["--size-bar", "48px", null],
  ["--size-bar-tall", "64px", null],
  ["--size-control", "30px", null],
  ["--size-control-sm", "26px", null],
  ["--size-icon-button", "28px", null],
  ["--size-target", "24px", null],
  ["--size-icon", "16px", null],
  ["--size-icon-sm", "14px", null],
  ["--size-icon-lg", "20px", null],
  ["--size-check", "16px", null],
  ["--size-track", "4px", null],
  ["--size-thumb", "14px", null],
  ["--size-chip", "22px", null],
  ["--size-badge", "18px", null],
  ["--size-badge-min", "24px", null],
  ["--size-badge-stack", "20px", null],
  ["--size-badge-stack-min", "28px", null],
  ["--size-menu-min", "220px", null],
  ["--size-progress", "6px", null],
  ["--size-progress-max", "420px", null],
  ["--size-splitter", "6px", null],
  ["--size-dialog", "440px", null],
  ["--size-dialog-wide", "620px", null],
  ["--size-dialog-xl", "860px", null],
  ["--size-tooltip-max", "280px", null],
  ["--size-focus", "2px", null],
  ["--size-select", "2px", null],
  ["--size-tile-min", "96px", null],
  ["--size-strip", "84px", null],
  ["--radius-sm", "4px", null],
  ["--radius-md", "6px", null],
  ["--radius-lg", "8px", null],
  ["--radius-xl", "12px", null],
  ["--radius-full", "999px", null],
  ["--motion-fast", "100ms", null],
  ["--motion-base", "160ms", null],
  ["--motion-slow", "240ms", null],
  ["--ease", "cubic-bezier(0.2, 0, 0, 1)", null],
  ["--motion-travel", "4px", null],
  ["--motion-press", "1px", null],
  ["--progress-unknown-width", "25%", null],
  ["--progress-unknown-stripes", "none", null],
  ["--z-base", "0", null],
  ["--z-raised", "10", null],
  ["--z-bar", "100", null],
  ["--z-popover", "200", null],
  ["--z-viewer", "300", null],
  ["--z-dialog", "400", null],
  ["--z-menu", "500", null],
  ["--z-toast", "600", null],
  ["--z-tooltip", "700", null],
];

const tokens = tokenTable.map(([name, darkValue, lightValue]) => ({ name, darkValue, lightValue }));
const lightTokens = tokens.filter((t) => t.lightValue !== null);

describe("design tokens", () => {
  it("has the table of tokens", () => {
    expect(tokens.length).toBeGreaterThan(90);
    expect(lightTokens.length).toBeGreaterThan(30);
  });

  it.each(tokens)("defines $name as $darkValue in the dark theme", ({ name, darkValue }) => {
    expect(dark.get(name)).toBe(darkValue);
  });

  it.each(lightTokens)("defines $name as $lightValue in the light theme", ({ name, lightValue }) => {
    expect(light.get(name)).toBe(lightValue);
  });

  it("declares nothing the table does not list", () => {
    const listed = new Set(tokens.map((t) => t.name));
    expect([...dark.keys()].filter((name) => !listed.has(name))).toEqual([]);
    expect([...light.keys()].filter((name) => !listed.has(name))).toEqual([]);
  });

  it("holds the font stack, led by the bundled Inter", () => {
    expect(dark.get("--font")).toMatch(/^'Inter Variable', system-ui, sans-serif$/);
  });

  it("chooses the dark theme on the root element until the setting is read", () => {
    expect(css).toMatch(/:root\[data-theme="dark"\]/);
    expect(firstBlock(css)).toMatch(/color-scheme: dark;/);
    expect(read(join(srcDir, "..", "index.html"))).toMatch(/<html lang="en" data-theme="dark">/);
  });

  it("has a light block that sets the light colour scheme", () => {
    expect(lightBlock).not.toBeNull();
    expect(lightBlock![1]).toMatch(/color-scheme: light;/);
  });

  it("gives every colour token a light value and nothing else", () => {
    const colours = [...dark].filter(([, value]) => isColour(value)).map(([name]) => name);
    const extra = [...light.keys()].filter((name) => !dark.has(name));
    expect(colours.filter((name) => !light.has(name))).toEqual([]);
    expect(extra).toEqual([]);
  });

  it("stacks the layers in the documented order", () => {
    const order = ["base", "raised", "bar", "popover", "viewer", "dialog", "menu", "toast", "tooltip"];
    const values = order.map((name) => Number(dark.get(`--z-${name}`)));
    expect(values.every((v) => Number.isInteger(v))).toBe(true);
    expect([...values].sort((a, b) => a - b)).toEqual(values);
    expect(new Set(values).size).toBe(values.length);
  });

  it("sets every duration and travel to zero when the system asks for reduced motion", () => {
    const block = /@media \(prefers-reduced-motion: reduce\)\s*\{\s*:root\s*\{([^}]*)\}/.exec(css);
    expect(block).not.toBeNull();
    const reduced = declarations(block![1]!);
    for (const name of ["--motion-fast", "--motion-base", "--motion-slow"]) {
      expect(reduced.get(name)).toBe("0ms");
    }
    for (const name of ["--motion-travel", "--motion-press"]) {
      expect(reduced.get(name)).toBe("0px");
    }
  });

  it("uses system colours for borders and the focus ring in forced-colours mode", () => {
    const block = /@media \(forced-colors: active\)\s*\{\s*:root\s*\{([^}]*)\}/.exec(css);
    expect(block).not.toBeNull();
    const forced = declarations(block![1]!);
    expect(forced.get("--focus")).toBe("Highlight");
    expect(forced.get("--line-strong")).toBe("CanvasText");
  });

  it("defines every custom property the page uses", () => {
    const used = new Set<string>();
    for (const file of sourceFiles([".css", ".tsx", ".ts"])) {
      if (file.endsWith(".test.ts") || file.endsWith(".test.tsx")) continue;
      for (const match of read(join(srcDir, file)).matchAll(/var\((--[a-z0-9-]+)/g)) {
        used.add(match[1]!);
      }
    }
    // Custom properties a component sets for itself start with `--_`.
    const missing = [...used].filter((name) => !name.startsWith("--_") && !everyDeclared.has(name));
    expect(missing).toEqual([]);
  });
});

/** WCAG relative luminance of a `#rrggbb` colour. */
function luminance(hex: string): number {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * The contrast table: a token on a token, with the ratio measured in each
 * theme. Text needs 4.5:1; a `3` in the last column marks an icon, a
 * control edge, an outline or a focus ring, which need 3:1.
 */
const contrastTable: [fg: string, bg: string, darkRatio: number, lightRatio: number, least: 4.5 | 3][] = [
  ["--text", "--bg", 15.2, 15.4, 4.5],
  ["--text", "--stage", 15.8, 13.9, 4.5],
  ["--text", "--panel", 14.1, 17.0, 4.5],
  ["--text", "--panel-2", 13.0, 15.2, 4.5],
  ["--text", "--panel-3", 11.5, 13.4, 4.5],
  ["--muted", "--bg", 6.3, 5.9, 4.5],
  ["--muted", "--panel", 5.8, 6.6, 4.5],
  ["--muted", "--panel-2", 5.4, 5.9, 4.5],
  ["--muted", "--panel-3", 4.8, 5.2, 4.5],
  ["--accent-ink", "--accent", 8.8, 5.7, 4.5],
  ["--accent-ink", "--accent-strong", 10.4, 7.4, 4.5],
  ["--accent", "--panel", 8.0, 5.7, 4.5],
  ["--accent", "--stage", 9.0, 4.6, 4.5],
  ["--ok", "--panel", 7.8, 5.4, 4.5],
  ["--warn", "--panel", 10.0, 5.8, 4.5],
  ["--error", "--panel", 5.7, 5.6, 4.5],
  ["--error", "--panel-2", 5.2, 5.0, 4.5],
  ["--select", "--stage", 7.7, 4.4, 3],
  ["--focus", "--panel", 9.5, 7.4, 3],
  ["--line-strong", "--panel-2", 3.2, 3.3, 3],
  ["--text", "--info-soft", 10.7, 14.4, 4.5],
  ["--text", "--warn-soft", 9.8, 14.4, 4.5],
  ["--text", "--error-soft", 11.2, 14.2, 4.5],
  ["--viewer-muted", "--viewer-bg", 10.3, 10.3, 4.5],
  ["--paper-edge", "--stage", 3.1, 3.3, 3],
  ["--guide-trim", "--stage", 4.4, 3.5, 3],
];

const pairs = contrastTable.map(([fg, bg, ratio, lightRatio, least]) => ({ fg, bg, ratio, lightRatio, least }));

/** `fg` over `rgba(0,0,0,alpha)` over a white photo: the worst case for a light mark on a badge. */
function onBadgeOverWhite(fg: string, badge: string): number {
  const alpha = Number(/^rgba\(0,0,0,([\d.]+)\)$/.exec(badge)![1]);
  const grey = Math.round(255 * (1 - alpha)).toString(16).padStart(2, "0");
  return contrast(fg, `#${grey}${grey}${grey}`);
}

describe("contrast", () => {
  it("draws the badge text clearly over any photo, in both themes", () => {
    for (const theme of [dark, light]) {
      expect(onBadgeOverWhite(theme.get("--badge-text")!, theme.get("--badge-bg")!)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("draws the gold star on a badge clearly over any photo, in both themes", () => {
    for (const theme of [dark, light]) {
      const star = theme.get("--star")!;
      expect(onBadgeOverWhite(star, theme.get("--badge-bg")!)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(star, "#000000")).toBeGreaterThanOrEqual(4.5);
    }
    expect(dark.get("--star")).not.toBe(dark.get("--accent"));
  });

  // The guides and the snap line are drawn on the paper, which is the book's
  // colour and not the theme's: they are checked against white and black
  // paper. No single colour can also reach 3:1 on mid-grey paper (it would
  // need a luminance both above 0.75 and below 0.04), so that case is left
  // to the line's shape: solid, dashed or dotted.
  it("draws the guides and the snap line clearly on white and on black paper, in both themes", () => {
    for (const theme of [dark, light]) {
      for (const name of ["--guide-trim", "--guide-safe", "--guide-fold", "--guide-snap"]) {
        expect(contrast(theme.get(name)!, "#ffffff")).toBeGreaterThanOrEqual(3);
        expect(contrast(theme.get(name)!, "#000000")).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("gives the snap line a hue of its own, not the accent or the selection", () => {
    for (const theme of [dark, light]) {
      const snap = theme.get("--guide-snap")!;
      expect([theme.get("--accent"), theme.get("--select"), theme.get("--focus")]).not.toContain(snap);
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(snap.slice(i, i + 2), 16)) as [number, number, number];
      expect(r).toBeGreaterThan(g + 80);
      expect(b).toBeGreaterThan(g);
    }
  });

  it("has the contrast table", () => {
    expect(pairs.length).toBeGreaterThan(20);
  });

  it.each(pairs)("$fg on $bg measures $ratio in the dark theme, at least $least", ({ fg, bg, ratio, least }) => {
    const measured = contrast(dark.get(fg)!, dark.get(bg)!);
    expect(Math.abs(measured - ratio)).toBeLessThan(0.15);
    expect(measured).toBeGreaterThanOrEqual(least);
  });

  it.each(pairs)("$fg on $bg measures $lightRatio in the light theme, at least $least", ({ fg, bg, lightRatio, least }) => {
    const measured = contrast(light.get(fg)!, light.get(bg)!);
    expect(Math.abs(measured - lightRatio)).toBeLessThan(0.15);
    expect(measured).toBeGreaterThanOrEqual(least);
  });
});
