import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { api } from "../api";
import { addSpineTitle } from "../book/cover";
import { boundsFor, layoutOn, spacingPlan } from "../book/edit";
import { applyLayout, BUILT_IN_LAYOUTS, layoutFromPage, type LayoutDef } from "../book/layouts";
import { newBook, type Book, type Frame, type TextBox } from "../book/model";
import { useBook } from "../book/store";
import type { Measure } from "../book/textLayout";
import { Toasts } from "../controls";
import { seriousFindings } from "../test/axe";
import { fake, makeBook, openInApp, photoPaths, photoRecord } from "../test/book";
import { useSavedLayouts } from "./savedLayouts";
import { SidePanel } from "./SidePanel";
import { Stage } from "./Stage";

// The real edit operations, with the side panel's planning call counted.
vi.mock("../book/edit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../book/edit")>();
  return { ...actual, spacingPlan: vi.fn(actual.spacingPlan) };
});

/** Five points a character. */
const five: Measure = (text) => Array.from(text).length * 5;
const def = (id: string) => BUILT_IN_LAYOUTS.find((d) => d.id === id) as LayoutDef;
const lib = [
  photoRecord("C:\\Photos\\a.jpg", {
    id: "a",
    width: 4000,
    height: 3000,
    taken: "2026-04-14T09:30:00",
    info: { title: "Golden Pavilion", notes: "Early, before the crowds", keywords: [], people: [], place: "Kyoto", alt_text: "", rating: null },
  }),
  photoRecord("C:\\Photos\\b.jpg", { id: "b" }),
  photoRecord("C:\\Photos\\c.jpg", { id: "c" }),
  photoRecord("C:\\Photos\\d.jpg", { id: "d" }),
  photoRecord("C:\\Photos\\small.jpg", { id: "small", width: 250, height: 250 }),
  photoRecord("C:\\Photos\\e.jpg", {
    id: "e",
    info: { title: "Flight ✈ home", notes: "", keywords: [], people: [], place: "", alt_text: "", rating: null },
  }),
];

function frame(id: string, rect: Frame["rect"], photoId: string | null = null): Frame {
  return { id, rect, photoId, crop: null, caption: "", border: null };
}

/** Opens a book at spread 2 after `arrange` has had it. */
function openWith(arrange: (book: Book) => void = () => {}) {
  const book = newBook("T", "premium-matte");
  arrange(book);
  act(() => {
    useBook.getState().open("C:\\Books\\t.tidings", book, lib);
    useBook.getState().goToSpread(2);
  });
}

/** Lays spread `i`'s left page out with `id` holding these photos, as the draft leaves it. */
function laidOut(book: Book, i: number, id: string, photos: string[]) {
  const s = book.spreads[i]!;
  s.frames = photos.map((p, n) => frame(`${p}-${n}`, { x: 100 + n, y: 100, w: 100, h: 100 }, p));
  applyLayout(s, "left", def(id), book.settings);
  s.editedByHand = false;
}

const panel = () => screen.getByRole("complementary", { name: "Side panel" });
const book = () => useBook.getState().book!;

function renderPanel() {
  return render(
    <aside aria-label="Side panel">
      <SidePanel measure={five} />
      <Toasts />
    </aside>,
  );
}

describe("the Book panel", () => {
  it("shows with nothing selected, and a new title shows in the top bar as it is typed, in one undo step", async () => {
    await makeBook({ photos: photoPaths(2) });
    await openInApp();
    const side = panel();
    expect(within(side).getByRole("heading", { level: 2, name: "Book" })).toBeInTheDocument();
    const field = within(side).getByRole("textbox", { name: "Title" });
    await userEvent.clear(field);
    await userEvent.type(field, "Kyoto 2026");
    expect(screen.getByRole("heading", { level: 1, name: "Kyoto 2026" })).toBeInTheDocument();
    await userEvent.tab();
    act(() => useBook.getState().undo());
    expect(screen.getByRole("heading", { level: 1, name: "Japan 2026" })).toBeInTheDocument();
    expect(useBook.getState().canUndo).toBe(false);
  });

  it("a title and subtitle typed here reach the printed cover and the spine, in one undo step each (UI I3)", async () => {
    await makeBook();
    await openInApp();
    act(() => useBook.getState().change("Spine", (d) => void (d.settings.spineOverride = 41)));
    act(() => useBook.getState().change("Spine title", (d) => void addSpineTitle(d)));
    const title = within(panel()).getByRole("textbox", { name: "Title" });
    await userEvent.clear(title);
    await userEvent.type(title, "Kyoto 2026");
    await userEvent.tab();
    const subtitle = within(panel()).getByRole("textbox", { name: "Subtitle" });
    await userEvent.type(subtitle, "Spring");
    await userEvent.tab();
    const texts = () => book().cover.texts.map((t) => t.text);
    expect(texts().filter((t) => t === "Kyoto 2026")).toHaveLength(2);
    expect(texts()).toContain("Spring");
    expect(texts()).not.toContain("Japan 2026");
    act(() => useBook.getState().undo());
    expect(texts()).not.toContain("Spring");
    act(() => useBook.getState().undo());
    expect(texts().filter((t) => t === "Japan 2026")).toHaveLength(2);
  });

  it("Rename… in the book menu renames the cover and the spine too (UI I3)", async () => {
    await makeBook();
    await openInApp();
    act(() => useBook.getState().change("Spine", (d) => void (d.settings.spineOverride = 41)));
    act(() => useBook.getState().change("Spine title", (d) => void addSpineTitle(d)));
    await userEvent.click(screen.getByRole("button", { name: "Book menu" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename…" }));
    const dialog = screen.getByRole("dialog", { name: "Rename the book" });
    const field = within(dialog).getByRole("textbox", { name: "Book name" });
    await userEvent.clear(field);
    await userEvent.type(field, "Osaka");
    await userEvent.click(within(dialog).getByRole("button", { name: "Rename" }));
    expect(book().cover.texts.filter((t) => t.text === "Osaka")).toHaveLength(2);
    expect(book().cover.texts.map((t) => t.text)).not.toContain("Japan 2026");
  });

  it("puts the title back when the field is left empty, leaving no undo step", async () => {
    await makeBook();
    await openInApp();
    const field = within(panel()).getByRole("textbox", { name: "Title" });
    await userEvent.click(field);
    await userEvent.keyboard("{End}{Backspace>12/}");
    expect(field).toHaveValue("");
    expect(within(panel()).getByText("Give the book a name first.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "J" })).toBeInTheDocument();
    await userEvent.tab();
    expect(screen.getByRole("heading", { level: 1, name: "Japan 2026" })).toBeInTheDocument();
    expect(useBook.getState().canUndo).toBe(false);
  });

  it("lays out again the layout pages when the margin moves, leaves a page edited by hand alone, and is one undo step", () => {
    openWith((b) => {
      laidOut(b, 2, "grid-2x2", ["a", "b", "c", "d"]);
      laidOut(b, 3, "grid-2x2", ["a", "b", "c", "d"]);
      b.spreads[3]!.editedByHand = true;
    });
    const hand = book().spreads[3]!.frames.map((f) => f.rect);
    renderPanel();
    const slider = screen.getByRole("slider", { name: "Margin" });
    expect(within(panel()).getByText("0.50 in")).toBeInTheDocument();
    fireEvent.input(slider, { target: { value: "45" } });
    fireEvent.input(slider, { target: { value: "54" } });
    fireEvent.change(slider, { target: { value: "54" } });
    expect(within(panel()).getByText("0.75 in")).toBeInTheDocument();
    expect(book().settings.margin).toBe(54);
    const xs = book().spreads[2]!.frames.map((f) => f.rect.x);
    expect(Math.min(...xs)).toBeCloseTo(54);
    expect(book().spreads[3]!.frames.map((f) => f.rect)).toEqual(hand);
    act(() => useBook.getState().undo());
    expect(book().settings.margin).toBe(36);
    expect(useBook.getState().canUndo).toBe(false);
  });

  it("finds the pages to lay out again once per slider run, and afresh after a cancelled drag", () => {
    openWith((b) => laidOut(b, 2, "grid-2x2", ["a", "b", "c", "d"]));
    renderPanel();
    const slider = screen.getByRole("slider", { name: "Margin" });
    vi.mocked(spacingPlan).mockClear();
    for (const v of ["40", "45", "50"]) fireEvent.input(slider, { target: { value: v } });
    fireEvent.change(slider, { target: { value: "50" } });
    expect(spacingPlan).toHaveBeenCalledTimes(1);
    for (const v of ["55", "60"]) fireEvent.input(slider, { target: { value: v } });
    fireEvent.pointerCancel(slider);
    fireEvent.input(slider, { target: { value: "65" } });
    fireEvent.change(slider, { target: { value: "65" } });
    expect(spacingPlan).toHaveBeenCalledTimes(3);
    expect(book().settings.margin).toBe(65);
  });

  it("makes a second drag of the same slider a step of its own, settled by the release wherever it happens", () => {
    openWith();
    renderPanel();
    const slider = screen.getByRole("slider", { name: "Margin" });
    fireEvent.input(slider, { target: { value: "45" } });
    fireEvent.change(slider, { target: { value: "45" } });
    fireEvent.input(slider, { target: { value: "54" } });
    fireEvent.change(slider, { target: { value: "54" } });
    act(() => useBook.getState().undo());
    expect(book().settings.margin).toBe(45);
  });

  it("undoes with Ctrl+Z while the slider still has the focus", async () => {
    await makeBook();
    await openInApp();
    const slider = within(panel()).getByRole("slider", { name: "Margin" });
    slider.focus();
    fireEvent.input(slider, { target: { value: "54" } });
    fireEvent.change(slider, { target: { value: "54" } });
    expect(book().settings.margin).toBe(54);
    await userEvent.keyboard("{Control>}z{/Control}");
    expect(book().settings.margin).toBe(36);
  });

  it("lays out again the caption-line pages when the caption size moves, restyles their caption line, in one undo step", () => {
    openWith((b) => laidOut(b, 2, "grid-3x2-text", ["a", "b", "c", "d", "e", "small"]));
    renderPanel();
    const captions = within(panel()).getByRole("group", { name: "Captions" });
    const size = within(captions).getByRole("slider", { name: "Size" });
    fireEvent.input(size, { target: { value: "14" } });
    fireEvent.input(size, { target: { value: "18" } });
    fireEvent.change(size, { target: { value: "18" } });
    const s = book().spreads[2]!;
    const footer = s.texts.find((t) => t.role === "footer")!;
    expect(footer.style.size).toBe(18);
    expect(footer.rect.h).toBeCloseTo(18 * 1.6);
    expect(layoutOn(s, "left", book().settings, BUILT_IN_LAYOUTS, null)?.id).toBe("grid-3x2-text");
    act(() => useBook.getState().undo());
    expect(book().settings.captionStyle.size).toBe(9);
    expect(useBook.getState().canUndo).toBe(false);
  });

  it("keeps the frames (their ids) while the margin moves", () => {
    openWith((b) => laidOut(b, 2, "grid-2x2", ["a", "b", "c", "d"]));
    const ids = book().spreads[2]!.frames.map((f) => f.id);
    renderPanel();
    const slider = screen.getByRole("slider", { name: "Margin" });
    expect(slider).toHaveAttribute("aria-valuetext", "0.50 in");
    fireEvent.input(slider, { target: { value: "45" } });
    fireEvent.input(slider, { target: { value: "54" } });
    fireEvent.change(slider, { target: { value: "54" } });
    expect(book().spreads[2]!.frames.map((f) => f.id)).toEqual(ids);
    expect(slider).toHaveAttribute("aria-valuetext", "0.75 in");
  });

  it("trims the title when the field is left", async () => {
    openWith();
    renderPanel();
    const field = screen.getByRole("textbox", { name: "Title" });
    await userEvent.clear(field);
    await userEvent.type(field, "  Kyoto  ");
    await userEvent.tab();
    expect(book().title).toBe("Kyoto");
    expect(field).toHaveValue("Kyoto");
    act(() => useBook.getState().undo());
    expect(book().title).toBe("T");
  });

  it("shows the paper's page limit", () => {
    openWith();
    renderPanel();
    expect(screen.getByRole("combobox", { name: "Paper" })).toHaveValue("premium-matte");
    expect(screen.getByText("A book on this paper has 20 to 240 pages.")).toBeInTheDocument();
  });

  it("has no serious accessibility findings", async () => {
    openWith();
    const { container } = renderPanel();
    expect(await seriousFindings(container)).toEqual([]);
  });
});

describe("the Page panel", () => {
  it("shows when the paper is clicked on the stage, and Escape goes back to the Book", async () => {
    openWith();
    act(() => useBook.getState().selectPage("left"));
    renderPanel();
    expect(within(panel()).getByRole("heading", { level: 2, name: "Page 4" })).toBeInTheDocument();
    act(() => useBook.getState().selectItems([]));
    expect(within(panel()).getByRole("heading", { level: 2, name: "Book" })).toBeInTheDocument();
  });

  it("goes back to the Book with Escape from the page strip's Page settings and from a control in the panel", async () => {
    await makeBook({ photos: photoPaths(2) });
    await openInApp();
    await userEvent.click(screen.getByRole("button", { name: "Pages menu" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Page settings" }));
    expect(within(panel()).getByRole("heading", { level: 2, name: /^Page/ })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(within(panel()).getByRole("heading", { level: 2, name: "Book" })).toBeInTheDocument();
    act(() => useBook.getState().selectPage(useBook.getState().view.spreadIndex === 0 ? "right" : "left"));
    within(panel()).getByRole("checkbox", { name: "Lock pages" }).focus();
    await userEvent.keyboard("{Escape}");
    expect(within(panel()).getByRole("heading", { level: 2, name: "Book" })).toBeInTheDocument();
  });

  it("applies a layout with fewer frames, says how many photos moved to Not placed, and undo puts them back", async () => {
    await makeBook({
      photos: photoPaths(6),
      arrange: (b, ids) => {
        const s = b.spreads[1]!;
        s.frames = [...ids.values()].map((p, n) => frame(`f${n}`, { x: 100 + n, y: 100, w: 100, h: 100 }, p));
        applyLayout(s, "left", def("grid-2x3"), b.settings);
      },
    });
    await openInApp();
    act(() => {
      useBook.getState().goToSpread(1);
      useBook.getState().selectPage("left");
    });
    const library = screen.getByRole("region", { name: "Library" });
    expect(within(library).getByRole("radio", { name: "Not placed 0" })).toBeInTheDocument();
    const gallery = within(panel()).getByRole("group", { name: "Layouts" });
    expect(within(gallery).getByRole("button", { name: "2 × 3 grid" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(within(gallery).getByRole("button", { name: "2 × 2 grid" }));
    expect(await screen.findByText("2 photos moved to Not placed")).toBeInTheDocument();
    expect(useBook.getState().book!.spreads[1]!.frames).toHaveLength(4);
    await userEvent.click(within(library).getByRole("radio", { name: "Not placed 2" }));
    expect(within(library).getAllByRole("option")).toHaveLength(2);
    act(() => useBook.getState().undo());
    expect(within(library).getByRole("radio", { name: "Not placed 0" })).toBeInTheDocument();
    expect(useBook.getState().book!.spreads[1]!.frames).toHaveLength(6);
  });

  it("saves the page as a layout, which then shows in the gallery and can be deleted", async () => {
    openWith((b) => laidOut(b, 2, "side-by-side", ["a", "b"]));
    act(() => useBook.getState().selectPage("left"));
    renderPanel();
    await userEvent.click(screen.getByRole("button", { name: "Save as layout…" }));
    const dialog = await screen.findByRole("dialog", { name: "Save as layout" });
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Layout name" }), "Our pair");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save layout" }));
    const gallery = within(panel()).getByRole("group", { name: "Layouts" });
    expect(await within(gallery).findByRole("button", { name: "Our pair" })).toBeInTheDocument();
    expect(api.layoutsSave).toHaveBeenCalledTimes(1);
    const [id, json] = vi.mocked(api.layoutsSave).mock.calls[0]!;
    expect(id).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(JSON.parse(json)).toMatchObject({ id, name: "Our pair", scope: "page", builtIn: false, frames: expect.any(Array) });
    expect(JSON.parse((await fake.layoutsList())[0]!)).toMatchObject({ name: "Our pair" });

    await userEvent.click(within(gallery).getByRole("button", { name: "Layout menu for Our pair" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Delete layout" }));
    await userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete layout" }));
    await waitFor(() => expect(within(gallery).queryByRole("button", { name: "Our pair" })).toBeNull());
    expect(api.layoutsDelete).toHaveBeenCalledWith(id);
  });

  it("sets the page's own colour from the book's custom one when Custom is chosen", async () => {
    openWith((b) => void (b.settings.paperColor = { kind: "srgb", r: 10, g: 20, b: 30 }));
    act(() => useBook.getState().selectPage("left"));
    renderPanel();
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Paper colour for this page" }), "custom");
    expect(book().spreads[2]!.paper.left).toEqual({ kind: "srgb", r: 10, g: 20, b: 30 });
  });

  it("says why Edge to edge can't be used on a page arranged by hand or already full-bleed", () => {
    openWith((b) => void (b.spreads[2]!.frames = [frame("f1", { x: 100, y: 100, w: 200, h: 200 }, "a")]));
    act(() => useBook.getState().selectPage("left"));
    const { unmount } = renderPanel();
    expect(screen.getByRole("checkbox", { name: "Edge to edge" })).toBeDisabled();
    expect(screen.getByText("Edge to edge works on a page that follows a layout; this one was arranged by hand.")).toBeInTheDocument();
    unmount();
    openWith((b) => laidOut(b, 2, "full-page", ["a"]));
    act(() => useBook.getState().selectPage("left"));
    renderPanel();
    expect(screen.getByRole("checkbox", { name: "Edge to edge" })).toBeDisabled();
    expect(screen.getByText("This page's layout already runs to the edge of the paper.")).toBeInTheDocument();
  });

  it("does nothing when the layout the page has is chosen again", async () => {
    openWith((b) => laidOut(b, 2, "grid-2x2", ["a", "b", "c", "d"]));
    act(() => useBook.getState().selectPage("left"));
    renderPanel();
    await userEvent.click(within(panel()).getByRole("button", { name: "2 × 2 grid" }));
    expect(useBook.getState().canUndo).toBe(false);
  });

  it("does nothing either when the pressed layout of an edge-to-edge page is chosen", async () => {
    openWith((b) => laidOut(b, 2, "grid-2x2", ["a", "b", "c", "d"]));
    act(() => useBook.getState().selectPage("left"));
    renderPanel();
    await userEvent.click(screen.getByRole("checkbox", { name: "Edge to edge" }));
    const rects = book().spreads[2]!.frames.map((f) => ({ ...f.rect }));
    act(() => useBook.getState().settle());
    const tile = within(panel()).getByRole("button", { name: "2 × 2 grid" });
    expect(tile).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(tile);
    expect(book().spreads[2]!.frames.map((f) => f.rect)).toEqual(rects);
    act(() => useBook.getState().undo());
    expect(useBook.getState().canUndo).toBe(false);
  });

  it("counts for Tidy only the photos whose centre is on the page, as Tidy does", () => {
    openWith((b) => void (b.spreads[2]!.frames = [frame("f1", { x: 800, y: 100, w: 200, h: 200 }, "a")]));
    act(() => useBook.getState().selectPage("left"));
    renderPanel();
    expect(screen.getByRole("button", { name: "Tidy page" })).toHaveAttribute("aria-disabled", "true");
  });

  it("trims a new layout's name, holds it to 60 characters and refuses a name in use", async () => {
    openWith((b) => laidOut(b, 2, "side-by-side", ["a", "b"]));
    act(() => {
      useSavedLayouts.setState({ layouts: [{ ...layoutFromPage(book().spreads[2]!, "left", "Our pair", book().settings, null), id: "saved-1" }], loaded: true });
      useBook.getState().selectPage("left");
    });
    renderPanel();
    await userEvent.click(screen.getByRole("button", { name: "Save as layout…" }));
    const dialog = await screen.findByRole("dialog", { name: "Save as layout" });
    const name = within(dialog).getByRole("textbox", { name: "Layout name" });
    await userEvent.type(name, "  our pair ");
    expect(within(dialog).getByText("There is already a layout called our pair. Choose another name.")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Save layout" }));
    expect(api.layoutsSave).not.toHaveBeenCalled();
    await userEvent.clear(name);
    await userEvent.type(name, "x".repeat(70));
    expect(name).toHaveValue("x".repeat(60));
  });

  it("keeps the save dialog open until the save is done, and shows a failure in it", async () => {
    openWith((b) => laidOut(b, 2, "side-by-side", ["a", "b"]));
    act(() => useBook.getState().selectPage("left"));
    vi.mocked(api.layoutsSave).mockRejectedValueOnce(new Error("The disk is full"));
    renderPanel();
    await userEvent.click(screen.getByRole("button", { name: "Save as layout…" }));
    const dialog = await screen.findByRole("dialog", { name: "Save as layout" });
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Layout name" }), " Pair ");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save layout" }));
    expect(await within(dialog).findByText(/Couldn't save the layout/)).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Save as layout" })).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Save layout" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Save as layout" })).toBeNull());
    expect(JSON.parse(vi.mocked(api.layoutsSave).mock.calls[1]![1])).toMatchObject({ name: "Pair" });
  });

  it("asks before deleting a saved layout, naming it", async () => {
    openWith((b) => laidOut(b, 2, "side-by-side", ["a", "b"]));
    act(() => {
      useSavedLayouts.setState({ layouts: [{ ...layoutFromPage(book().spreads[2]!, "left", "Our pair", book().settings, null), id: "saved-1" }], loaded: true });
      useBook.getState().selectPage("left");
    });
    renderPanel();
    await userEvent.click(screen.getByRole("button", { name: "Layout menu for Our pair" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Delete layout" }));
    const ask = await screen.findByRole("alertdialog", { name: "Delete the layout Our pair?" });
    expect(api.layoutsDelete).not.toHaveBeenCalled();
    await userEvent.click(within(ask).getByRole("button", { name: "Keep" }));
    expect(api.layoutsDelete).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Layout menu for Our pair" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Delete layout" }));
    await userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete layout" }));
    expect(api.layoutsDelete).toHaveBeenCalledWith("saved-1");
  });

  it("reads the saved layouts again when the gallery shows after a failed read", async () => {
    const saved = JSON.stringify({ id: "saved-9", name: "Later pair", scope: "page", frames: [{ x: 0, y: 0, w: 0.5, h: 1 }] });
    vi.mocked(api.layoutsList).mockRejectedValueOnce(new Error("busy")).mockResolvedValueOnce([saved]);
    openWith((b) => laidOut(b, 2, "side-by-side", ["a", "b"]));
    renderPanel();
    await waitFor(() => expect(api.layoutsList).toHaveBeenCalledTimes(1));
    act(() => useBook.getState().selectPage("left"));
    const gallery = within(panel()).getByRole("group", { name: "Layouts" });
    expect(await within(gallery).findByRole("button", { name: "Later pair" })).toBeInTheDocument();
  });

  it("has no serious accessibility findings", async () => {
    openWith((b) => laidOut(b, 2, "grid-2x2", ["a", "b", "c", "d"]));
    act(() => useBook.getState().selectPage("left"));
    const { container } = renderPanel();
    expect(await seriousFindings(container)).toEqual([]);
  });
});

describe("the Photo panel", () => {
  it("offers the photo's title, notes, date and place, and a chip adds its words to the caption", async () => {
    openWith((b) => void (b.spreads[2]!.frames = [frame("f1", { x: 100, y: 100, w: 300, h: 200 }, "a")]));
    act(() => useBook.getState().selectItems(["f1"]));
    renderPanel();
    expect(within(panel()).getByRole("heading", { level: 2, name: "Photo" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Notes: Early, before the crowds" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Place: Kyoto" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Title: Golden Pavilion" }));
    await userEvent.click(screen.getByRole("button", { name: "Date: 14 April 2026" }));
    const caption = book().spreads[2]!.frames[0]!.caption;
    expect(caption).toBe("Golden Pavilion · 14 April 2026");
    expect(screen.getByRole("textbox", { name: "Caption" })).toHaveValue(caption);
  });

  it("starts crop mode on the stage with Crop, and removes the photo with Remove photo", async () => {
    openWith((b) => void (b.spreads[2]!.frames = [frame("f1", { x: 100, y: 100, w: 300, h: 200 }, "a")]));
    act(() => useBook.getState().selectItems(["f1"]));
    render(
      <>
        <Stage measure={five} />
        <aside aria-label="Side panel">
          <SidePanel measure={five} />
        </aside>
      </>,
    );
    await userEvent.click(within(panel()).getByRole("button", { name: "Crop" }));
    expect(screen.getByRole("toolbar", { name: "Crop" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await userEvent.click(within(panel()).getByRole("button", { name: "Remove photo" }));
    expect(book().spreads[2]!.frames[0]!.photoId).toBeNull();
    expect(within(panel()).getByRole("heading", { level: 2, name: "Empty frame" })).toBeInTheDocument();
  });

  it("moves the frame by a typed position in inches, in one undo step, when the field is left", async () => {
    openWith((b) => void (b.spreads[2]!.frames = [frame("f1", { x: 900, y: 100, w: 300, h: 200 }, "a")]));
    act(() => useBook.getState().selectItems(["f1"]));
    renderPanel();
    const left = screen.getByRole("textbox", { name: "From the left" });
    expect(left).toHaveValue("0.75");
    await userEvent.clear(left);
    await userEvent.type(left, "1.5");
    expect(book().spreads[2]!.frames[0]!.rect.x).toBe(900);
    await userEvent.tab();
    expect(book().spreads[2]!.frames[0]!.rect.x).toBe(846 + 108);
    act(() => useBook.getState().undo());
    expect(book().spreads[2]!.frames[0]!.rect.x).toBe(900);
  });

  it("shows no chip for info the photo lacks", () => {
    openWith((b) => void (b.spreads[2]!.frames = [frame("f1", { x: 100, y: 100, w: 300, h: 200 }, "b")]));
    act(() => useBook.getState().selectItems(["f1"]));
    renderPanel();
    expect(screen.queryByRole("button", { name: /^(Title|Notes|Date|Place):/ })).toBeNull();
  });

  it("warns of low resolution with the printed DPI under 150", () => {
    openWith((b) => void (b.spreads[2]!.frames = [frame("f1", { x: 100, y: 100, w: 200, h: 200 }, "small")]));
    act(() => useBook.getState().selectItems(["f1"]));
    renderPanel();
    expect(within(panel()).getByText("Low resolution: 90 DPI. It may print blurry.")).toBeInTheDocument();
  });

  it("says why a photo at the edge of the page shows no border", () => {
    openWith((b) => void (b.spreads[2]!.frames = [frame("f1", { x: 0, y: 100, w: 200, h: 200 }, "a")]));
    act(() => useBook.getState().selectItems(["f1"]));
    renderPanel();
    expect(within(panel()).getByText("A photo that reaches the edge of the page prints no border.")).toBeInTheDocument();
  });

  it("flags the characters the caption font can't print, in the caption and in the suggestions", async () => {
    openWith((b) => void (b.spreads[2]!.frames = [{ ...frame("f1", { x: 100, y: 100, w: 300, h: 200 }, "e"), caption: "Up 😀" }]));
    act(() => useBook.getState().selectItems(["f1"]));
    renderPanel();
    expect(await within(panel()).findByText("The font can't print these characters: 😀")).toBeInTheDocument();
    expect(within(panel()).getByText("Some suggestions hold characters the font can't print: ✈")).toBeInTheDocument();
  });

  it("refuses an exponent in an inch field, and holds the width to the spread", async () => {
    openWith((b) => void (b.spreads[2]!.frames = [frame("f1", { x: 900, y: 100, w: 300, h: 200 }, "a")]));
    act(() => useBook.getState().selectItems(["f1"]));
    renderPanel();
    const width = screen.getByRole("textbox", { name: "Width" });
    await userEvent.clear(width);
    await userEvent.type(width, "1e3");
    expect(screen.getByText("Type a number of inches.")).toBeInTheDocument();
    await userEvent.clear(width);
    await userEvent.type(width, "100");
    await userEvent.tab();
    const bounds = boundsFor(book(), 2);
    expect(book().spreads[2]!.frames[0]!.rect.w).toBeCloseTo(bounds.x + bounds.w - 900);
  });

  it("shows its sections as the program's settings left them, for any book", async () => {
    await fake.settings.setPanels(JSON.stringify({ photo: { order: ["place", "photo"], folded: [], hidden: ["place"] } }));
    openWith((b) => void (b.spreads[2]!.frames = [frame("f1", { x: 100, y: 100, w: 300, h: 200 }, "a")]));
    act(() => useBook.getState().selectItems(["f1"]));
    renderPanel();
    expect(await within(panel()).findByText("1 hidden")).toBeInTheDocument();
    expect(within(panel()).queryByRole("textbox", { name: "From the left" })).toBeNull();
    await userEvent.click(within(panel()).getByRole("button", { name: "Show…" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Position and size, in inches" }));
    const groups = within(panel()).getAllByRole("group").filter((g) => g.hasAttribute("data-section"));
    expect(groups.map((g) => g.getAttribute("data-section"))).toEqual(["place", "photo"]);
  });

  it("has no serious accessibility findings", async () => {
    openWith((b) => void (b.spreads[2]!.frames = [frame("f1", { x: 100, y: 100, w: 200, h: 200 }, "small")]));
    act(() => useBook.getState().selectItems(["f1"]));
    const { container } = renderPanel();
    expect(await seriousFindings(container)).toEqual([]);
  });
});

describe("the Text panel", () => {
  const text = (value: string): TextBox => ({
    id: "t1",
    rect: { x: 100, y: 100, w: 100, h: 20 },
    text: value,
    style: { family: "Inter", bold: false, size: 11, color: { kind: "black" }, align: "left" },
    role: "free",
  });

  it("lists the characters the font can't print", async () => {
    openWith((b) => void (b.spreads[2]!.texts = [text("Hi 😀 there ✈")]));
    act(() => useBook.getState().selectItems(["t1"]));
    renderPanel();
    expect(within(panel()).getByRole("heading", { level: 2, name: "Text" })).toBeInTheDocument();
    expect(await within(panel()).findByText("The font can't print these characters: 😀 ✈")).toBeInTheDocument();
  });

  it("deletes a box emptied in its text field when the field is left, in the typing's undo step", async () => {
    openWith((b) => void (b.spreads[2]!.texts = [text("Hello")]));
    act(() => useBook.getState().selectItems(["t1"]));
    renderPanel();
    const field = within(panel()).getByRole("textbox", { name: "Text" });
    await userEvent.clear(field);
    expect(useBook.getState().book!.spreads[2]!.texts).toHaveLength(1);
    act(() => field.blur());
    expect(useBook.getState().book!.spreads[2]!.texts).toEqual([]);
    act(() => useBook.getState().undo());
    expect(useBook.getState().book!.spreads[2]!.texts.map((t) => t.text)).toEqual(["Hello"]);
    expect(useBook.getState().canUndo).toBe(false);
  });

  it("says when the text doesn't fit its box", () => {
    openWith((b) => void (b.spreads[2]!.texts = [text("one two three four five six seven eight nine ten")]));
    act(() => useBook.getState().selectItems(["t1"]));
    renderPanel();
    expect(within(panel()).getByText("Text doesn't fit its box")).toBeInTheDocument();
  });

  it("has no serious accessibility findings", async () => {
    openWith((b) => void (b.spreads[2]!.texts = [text("Hello")]));
    act(() => useBook.getState().selectItems(["t1"]));
    const { container } = renderPanel();
    expect(await seriousFindings(container)).toEqual([]);
  });
});
