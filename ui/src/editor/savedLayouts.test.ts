import { describe, expect, it, vi } from "vitest";
import { api } from "../api";
import { layoutFromPage } from "../book/layouts";
import { newBook } from "../book/model";
import { loadSavedLayouts, readLayout, useSavedLayouts } from "./savedLayouts";

const layout = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({ id: "saved-1", name: "Pair", scope: "page", frames: [{ x: 0, y: 0, w: 0.5, h: 1 }], ...extra });

describe("readLayout", () => {
  it("reads a saved layout", () => {
    expect(readLayout(layout())).toMatchObject({ id: "saved-1", name: "Pair", builtIn: false });
  });

  it("skips a layout with an id the shell would refuse", () => {
    for (const id of ["", "../x", "a b", "x".repeat(101)]) expect(readLayout(layout({ id }))).toBeNull();
  });

  it("pulls fractions a little outside the page back inside it, and skips a frame that can't be read", () => {
    const [f] = readLayout(layout({ frames: [{ x: -0.03, y: 0, w: 0.5, h: 1.02 }] }))!.frames;
    expect([f!.x, f!.y, f!.w, f!.h].map((v) => Math.round(v * 1e6) / 1e6)).toEqual([0, 0, 0.47, 1]);
    expect(readLayout(layout({ frames: [{ x: 0.6, y: 0, w: 0.5, h: 1 }] }))!.frames[0]!.w).toBeCloseTo(0.4);
    for (const f of [{ x: 0, y: 0, w: 0, h: 1 }, { x: 1.2, y: 0, w: 0.5, h: 1 }, { x: 0, y: 0, w: "a", h: 1 }, { x: 0, y: 0, w: null, h: 1 }]) {
      expect(readLayout(layout({ frames: [f] }))).toBeNull();
    }
  });
});

describe("a layout saved from a page", () => {
  it("is read back even when a frame reached into the margin", () => {
    const book = newBook("T", "premium-matte");
    const s = book.spreads[2]!;
    s.frames = [{ id: "f", rect: { x: 10, y: 10, w: 300, h: 300 }, photoId: null, crop: null, caption: "", border: null }];
    const def = layoutFromPage(s, "left", "Corner", book.settings, null);
    expect(readLayout(JSON.stringify(def))).not.toBeNull();
  });
});

describe("loadSavedLayouts", () => {
  it("tries again after a failed read", async () => {
    vi.mocked(api.layoutsList).mockRejectedValueOnce(new Error("busy"));
    await loadSavedLayouts();
    expect(useSavedLayouts.getState().layouts).toEqual([]);
    vi.mocked(api.layoutsList).mockResolvedValueOnce([layout()]);
    await loadSavedLayouts();
    expect(useSavedLayouts.getState().layouts.map((d) => d.id)).toEqual(["saved-1"]);
  });
});
