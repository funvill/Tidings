import { describe, expect, it, vi } from "vitest";
import { api } from "../api";
import { fake } from "../test/book";
import {
  hiddenSections,
  hideSection,
  loadPanelLayout,
  moveSectionBy,
  orderOf,
  parsePanels,
  placedAt,
  resetPanelLayout,
  showAllSections,
  showSection,
  toggleFolded,
  usePanelLayout,
} from "./panelLayout";

const saved = () => JSON.parse(vi.mocked(api.settings.setPanels).mock.lastCall![0]) as unknown;

describe("the panel layout", () => {
  it("shows a panel's sections in their own order until moved", () => {
    expect(orderOf("cover", {})).toEqual(["cover", "designs", "spine", "layouts"]);
  });

  it("keeps the saved order of the sections it knows, drops ids it doesn't, and puts new ones at their own place", () => {
    expect(orderOf("cover", { cover: { order: ["layouts", "gone", "cover", "layouts"], folded: [], hidden: [] } })).toEqual([
      "layouts",
      "designs",
      "spine",
      "cover",
    ]);
  });

  it("moves a section among the shown ones, leaving a hidden one where it was", () => {
    expect(placedAt(["a", "b", "c", "d"], ["b"], "d", 0)).toEqual(["d", "b", "a", "c"]);
    expect(placedAt(["a", "b", "c", "d"], [], "a", 9)).toEqual(["b", "c", "d", "a"]);
  });

  it("reads a saved layout leniently: anything that is not one is no layout", () => {
    expect(parsePanels("")).toEqual({});
    expect(parsePanels("{ not json")).toEqual({});
    expect(parsePanels('{"photo":{"order":["place",3],"folded":"x"},"nonsense":{}}')).toEqual({
      photo: { order: ["place"], folded: [], hidden: [] },
    });
  });

  it("saves each change to the program's settings, for every book", async () => {
    toggleFolded("photo", "place");
    expect(usePanelLayout.getState().layouts.photo?.folded).toEqual(["place"]);
    moveSectionBy("photo", "place", -1);
    hideSection("cover", "spine");
    expect(saved()).toEqual({
      photo: { order: ["place", "photo"], folded: ["place"], hidden: [] },
      cover: { order: ["cover", "designs", "spine", "layouts"], folded: [], hidden: ["spine"] },
    });
    expect((await fake.settings.get()).panels).toBe(JSON.stringify(saved()));
  });

  it("lists the hidden sections of every panel, and shows one, or all of them again", () => {
    hideSection("cover", "spine");
    hideSection("photo", "place");
    expect(hiddenSections(usePanelLayout.getState().layouts)).toEqual([
      { kind: "photo", id: "place", title: "Position and size, in inches" },
      { kind: "cover", id: "spine", title: "Spine width" },
    ]);
    showSection("photo", "place");
    expect(usePanelLayout.getState().layouts.photo?.hidden).toEqual([]);
    showAllSections();
    expect(hiddenSections(usePanelLayout.getState().layouts)).toEqual([]);
  });

  it("forgets every panel's layout with Reset", () => {
    hideSection("cover", "spine");
    resetPanelLayout();
    expect(usePanelLayout.getState().layouts).toEqual({});
    expect(saved()).toEqual({});
  });

  it("reads the saved layout once, and a change made before it comes is not undone by it", async () => {
    await fake.settings.setPanels(JSON.stringify({ page: { order: ["layouts", "page"], folded: [], hidden: [] } }));
    await loadPanelLayout();
    expect(orderOf("page", usePanelLayout.getState().layouts)).toEqual(["layouts", "page"]);
    vi.mocked(api.settings.get).mockClear();
    await loadPanelLayout();
    expect(api.settings.get).not.toHaveBeenCalled();
  });

  it("keeps a change made while the saved layout is still being read", async () => {
    await fake.settings.setPanels(JSON.stringify({ page: { order: ["layouts", "page"], folded: [], hidden: [] } }));
    const reading = loadPanelLayout();
    toggleFolded("text", "style");
    await reading;
    expect(usePanelLayout.getState().layouts).toEqual({ text: { order: ["text", "style"], folded: ["style"], hidden: [] } });
  });
});
