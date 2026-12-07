import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { App } from "../app/App";
import { addSpineTitle } from "../book/cover";
import { layoutOn, spacingPlan } from "../book/edit";
import { applyLayout, BUILT_IN_LAYOUTS, type LayoutDef } from "../book/layouts";
import { newBook, type Book, type Frame } from "../book/model";
import { useBook } from "../book/store";
import { Toasts } from "../controls";
import { seriousFindings } from "../test/axe";
import { fake, makeBook, openInApp, photoPaths, photoRecord } from "../test/book";
import { BookSettingsDialog } from "./BookSettingsDialog";
import { openBookSettings, useBookSettings } from "./bookSettingsState";
import { SidePanel } from "./SidePanel";

// The real edit operations, with the dialog's planning call counted.
vi.mock("../book/edit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../book/edit")>();
  return { ...actual, spacingPlan: vi.fn(actual.spacingPlan) };
});

const def = (id: string) => BUILT_IN_LAYOUTS.find((d) => d.id === id) as LayoutDef;
const lib = ["a", "b", "c", "d", "e", "small"].map((id) => photoRecord(`C:\\Photos\\${id}.jpg`, { id }));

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

const dlg = () => screen.getByRole("dialog", { name: "Book settings" });
const panel = () => screen.getByRole("complementary", { name: "Side panel" });
const book = () => useBook.getState().book!;

function renderDialog() {
  act(() => openBookSettings());
  return render(
    <>
      <BookSettingsDialog />
      <Toasts />
    </>,
  );
}

/** Opens the app on the made book, then Book settings from the top bar. */
async function openInWindow() {
  await openInApp();
  await userEvent.click(screen.getByRole("button", { name: "Book settings" }));
  return dlg();
}

describe("the Book panel", () => {
  it("shows with nothing selected as a summary: pages and paper, photos placed, and Book settings…", async () => {
    await makeBook({
      photos: photoPaths(3),
      arrange: (b, ids) => void (b.spreads[1]!.frames = [frame("f1", { x: 100, y: 100, w: 100, h: 100 }, [...ids.values()][0]!)]),
    });
    await openInApp();
    const side = panel();
    expect(within(side).getByRole("heading", { level: 2, name: "Book" })).toBeInTheDocument();
    expect(within(side).getByText(/^\d+ pages on Premium Matte$/)).toBeInTheDocument();
    expect(within(side).getByText("1 of 3 photos placed")).toBeInTheDocument();
    expect(within(side).queryByRole("slider", { name: "Margin" })).toBeNull();
    expect(within(side).queryByRole("combobox", { name: "Paper colour" })).toBeNull();
    // The summary is the panel itself: no second "Book" heading, nothing to hide.
    expect(within(side).getAllByRole("heading", { name: "Book" })).toHaveLength(1);
    expect(within(side).queryByRole("button", { name: /^Section menu/ })).toBeNull();
    await userEvent.click(within(side).getByRole("button", { name: "Book settings…" }));
    expect(dlg()).toBeInTheDocument();
  });

  it("has no serious accessibility findings", async () => {
    openWith();
    const { container } = render(
      <aside aria-label="Side panel">
        <SidePanel />
      </aside>,
    );
    expect(await seriousFindings(container)).toEqual([]);
  });
});

describe("Book settings", () => {
  it("opens from the top bar and from the book menu, and closes with Escape or Done", async () => {
    await makeBook();
    await openInWindow();
    await userEvent.click(within(dlg()).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog", { name: "Book settings" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Book menu" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Book settings…" }));
    expect(dlg()).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Book settings" })).toBeNull();
  });

  it("opens once by itself for a book just made with New book", async () => {
    fake.control.queuePickNewBook("C:\\Books\\Kyoto.tidings");
    render(<App />);
    await userEvent.click(await screen.findByRole("button", { name: "New book" }));
    const ask = screen.getByRole("dialog", { name: "New book" });
    await userEvent.type(within(ask).getByRole("textbox", { name: "Name" }), "Kyoto");
    await userEvent.click(within(ask).getByRole("button", { name: "Choose where to save…" }));
    await userEvent.click(within(ask).getByRole("button", { name: "Create book" }));
    const settings = await screen.findByRole("dialog", { name: "Book settings" });
    expect(within(settings).getByRole("textbox", { name: "Title" })).toHaveValue("Kyoto");
    await userEvent.keyboard("{Escape}");
    expect(useBookSettings.getState().open).toBe(false);
  });

  it("a new title shows in the top bar as it is typed, in one undo step", async () => {
    await makeBook({ photos: photoPaths(2) });
    const d = await openInWindow();
    const field = within(d).getByRole("textbox", { name: "Title" });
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
    await userEvent.click(screen.getByRole("button", { name: "Book settings" }));
    const title = within(dlg()).getByRole("textbox", { name: "Title" });
    await userEvent.clear(title);
    await userEvent.type(title, "Kyoto 2026");
    await userEvent.tab();
    const subtitle = within(dlg()).getByRole("textbox", { name: "Subtitle" });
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
    const d = await openInWindow();
    const field = within(d).getByRole("textbox", { name: "Title" });
    await userEvent.click(field);
    await userEvent.keyboard("{End}{Backspace>12/}");
    expect(field).toHaveValue("");
    expect(within(d).getByText("Give the book a name first.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "J" })).toBeInTheDocument();
    await userEvent.tab();
    expect(screen.getByRole("heading", { level: 1, name: "Japan 2026" })).toBeInTheDocument();
    expect(useBook.getState().canUndo).toBe(false);
  });

  it("puts the title back too when the dialog is closed with Escape while the field is empty", async () => {
    await makeBook();
    const d = await openInWindow();
    const field = within(d).getByRole("textbox", { name: "Title" });
    await userEvent.click(field);
    await userEvent.keyboard("{End}{Backspace>12/}");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Book settings" })).toBeNull();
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
    renderDialog();
    const slider = screen.getByRole("slider", { name: "Margin" });
    expect(within(dlg()).getByText("0.50 in")).toBeInTheDocument();
    fireEvent.input(slider, { target: { value: "45" } });
    fireEvent.input(slider, { target: { value: "54" } });
    fireEvent.change(slider, { target: { value: "54" } });
    expect(within(dlg()).getByText("0.75 in")).toBeInTheDocument();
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
    renderDialog();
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
    renderDialog();
    const slider = screen.getByRole("slider", { name: "Margin" });
    fireEvent.input(slider, { target: { value: "45" } });
    fireEvent.change(slider, { target: { value: "45" } });
    fireEvent.input(slider, { target: { value: "54" } });
    fireEvent.change(slider, { target: { value: "54" } });
    act(() => useBook.getState().undo());
    expect(book().settings.margin).toBe(45);
  });

  it("undoes and redoes with Ctrl+Z and Ctrl+Y while the slider in the dialog has the focus", async () => {
    await makeBook();
    const d = await openInWindow();
    const slider = within(d).getByRole("slider", { name: "Margin" });
    slider.focus();
    fireEvent.input(slider, { target: { value: "54" } });
    fireEvent.change(slider, { target: { value: "54" } });
    expect(book().settings.margin).toBe(54);
    await userEvent.keyboard("{Control>}z{/Control}");
    expect(book().settings.margin).toBe(36);
    await userEvent.keyboard("{Control>}y{/Control}");
    expect(book().settings.margin).toBe(54);
  });

  it("lays out again the caption-line pages when the caption size moves, restyles their caption line, in one undo step", () => {
    openWith((b) => laidOut(b, 2, "grid-3x2-text", ["a", "b", "c", "d", "e", "small"]));
    renderDialog();
    const captions = within(dlg()).getByRole("group", { name: "Captions" });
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
    renderDialog();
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
    renderDialog();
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
    renderDialog();
    expect(screen.getByRole("combobox", { name: "Paper" })).toHaveValue("premium-matte");
    expect(screen.getByText("A book on this paper has 20 to 240 pages.")).toBeInTheDocument();
  });

  it("has no serious accessibility findings", async () => {
    openWith();
    renderDialog();
    expect(await seriousFindings(dlg())).toEqual([]);
  });
});
