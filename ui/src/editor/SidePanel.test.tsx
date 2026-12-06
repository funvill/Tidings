import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { api } from "../api";
import { applyLayout, BUILT_IN_LAYOUTS, type LayoutDef } from "../book/layouts";
import { newBook, type Book, type Frame, type TextBox } from "../book/model";
import { useBook } from "../book/store";
import type { Measure } from "../book/textLayout";
import { Toasts } from "../controls";
import { seriousFindings } from "../test/axe";
import { fake, makeBook, openInApp, photoPaths, photoRecord } from "../test/book";
import { SidePanel } from "./SidePanel";
import { Stage } from "./Stage";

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
    expect(within(side).getByRole("heading", { name: "Book" })).toBeInTheDocument();
    const field = within(side).getByRole("textbox", { name: "Title" });
    await userEvent.clear(field);
    await userEvent.type(field, "Kyoto 2026");
    expect(screen.getByRole("heading", { level: 1, name: "Kyoto 2026" })).toBeInTheDocument();
    await userEvent.tab();
    act(() => useBook.getState().undo());
    expect(screen.getByRole("heading", { level: 1, name: "Japan 2026" })).toBeInTheDocument();
    expect(useBook.getState().canUndo).toBe(false);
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
    expect(within(panel()).getByRole("heading", { name: "Page 4" })).toBeInTheDocument();
    act(() => useBook.getState().selectItems([]));
    expect(within(panel()).getByRole("heading", { name: "Book" })).toBeInTheDocument();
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
    await waitFor(() => expect(within(gallery).queryByRole("button", { name: "Our pair" })).toBeNull());
    expect(api.layoutsDelete).toHaveBeenCalledWith(id);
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
    expect(within(panel()).getByRole("heading", { name: "Photo" })).toBeInTheDocument();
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
    expect(within(panel()).getByRole("heading", { name: "Empty frame" })).toBeInTheDocument();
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
    expect(within(panel()).getByRole("heading", { name: "Text" })).toBeInTheDocument();
    expect(await within(panel()).findByText("The font can't print these characters: 😀 ✈")).toBeInTheDocument();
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
