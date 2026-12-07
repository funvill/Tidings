import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { thumbUrl } from "../api";
import { newBook, type Book } from "../book/model";
import { useBook } from "../book/store";
import { useToasts } from "../controls";
import { seriousFindings } from "../test/axe";
import { photoRecord } from "../test/book";
import { PageStrip, STRIP_PAD, STRIP_SLOT } from "./PageStrip";

function openBook(book: Book = newBook("A", "premium-matte"), library = [photoRecord("C:\\Photos\\a.jpg", { id: "a" })]) {
  act(() => useBook.getState().open("C:\\Books\\a.tidings", book, library));
}

beforeEach(() => openBook());

const list = () => screen.getByRole("listbox", { name: "Pages" });
const tiles = () => within(list()).getAllByRole("option");
const ids = () => useBook.getState().book!.spreads.map((s) => s.id);
/** The middle of the tile of spread `index` (the cover's tile comes first). */
const tileX = (index: number) => STRIP_PAD + (index + 1) * STRIP_SLOT + STRIP_SLOT / 2;

async function openMenu() {
  await userEvent.click(screen.getByRole("button", { name: "Pages menu" }));
  return screen.getByRole("menu");
}

describe("PageStrip", () => {
  it("shows the cover first, then a tile per spread, and marks the current one", () => {
    render(<PageStrip />);
    const all = tiles();
    expect(all).toHaveLength(12);
    expect(all[0]).toHaveAccessibleName("Cover");
    expect(all[0]).not.toHaveAttribute("aria-disabled");
    expect(all[1]).toHaveAccessibleName("Page 1");
    expect(all[2]).toHaveAccessibleName("Pages 2–3");
    expect(all[11]).toHaveAccessibleName("Page 20");
    expect(all[1]).toHaveAttribute("aria-selected", "true");
    expect(all[1]).toHaveClass("td-strip__tile--current");
    expect(all[2]).toHaveAttribute("aria-selected", "false");
    expect(list()).toHaveAttribute("aria-activedescendant", all[1]!.id);
  });

  it("goes to a spread when its tile is clicked", async () => {
    render(<PageStrip />);
    await userEvent.click(tiles()[4]!);
    expect(useBook.getState().view.spreadIndex).toBe(3);
    expect(tiles()[4]).toHaveAttribute("aria-selected", "true");
  });

  it("moves through the spreads with the arrow keys, Home and End", async () => {
    render(<PageStrip />);
    list().focus();
    await userEvent.keyboard("{ArrowRight}{ArrowRight}");
    expect(useBook.getState().view.spreadIndex).toBe(2);
    await userEvent.keyboard("{ArrowLeft}");
    expect(useBook.getState().view.spreadIndex).toBe(1);
    await userEvent.keyboard("{End}");
    expect(useBook.getState().view.spreadIndex).toBe(10);
    // Home goes to the cover, before page 1.
    await userEvent.keyboard("{Home}");
    expect(useBook.getState().view.spreadIndex).toBe(-1);
  });

  it("draws each tile from small thumbnails", () => {
    const book = newBook("A", "premium-matte");
    book.spreads[1]!.frames = [
      { id: "f1", rect: { x: 100, y: 100, w: 200, h: 200 }, photoId: "a", crop: null, caption: "", border: null },
    ];
    openBook(book);
    render(<PageStrip />);
    const img = tiles()[2]!.querySelector("img");
    expect(img).toHaveAttribute("src", thumbUrl("a", 0));
    // Tiles scrolled out of sight load when they come near.
    expect(img).toHaveAttribute("loading", "lazy");
    expect(img!.style.backgroundImage).toBe("");
    // Drawn once, not once per page.
    expect(tiles()[2]!.querySelectorAll("img")).toHaveLength(1);
  });

  it("keeps fewer than 40 tiles in the page for a 240-page book", () => {
    const book = newBook("Big", "premium-matte");
    while (book.spreads.length < 121) book.spreads.splice(1, 0, { ...book.spreads[1]!, id: crypto.randomUUID() });
    openBook(book);
    render(<PageStrip />);
    expect(tiles().length).toBeLessThan(40);
    expect(tiles().length).toBeGreaterThan(5);
    act(() => useBook.getState().goToSpread(100));
    // The current tile is always drawn, so the list can point at it.
    const current = tiles().find((t) => t.getAttribute("aria-selected") === "true");
    expect(current).toHaveAccessibleName("Pages 200–201");
    expect(tiles().length).toBeLessThan(40);
  });

  it("refuses to delete pages from a 20-page book, and says why", async () => {
    act(() => useBook.getState().goToSpread(3));
    render(<PageStrip />);
    await openMenu();
    const row = screen.getByRole("menuitem", { name: "Delete pages" });
    expect(row).toHaveAttribute("aria-disabled", "true");
    expect(row).toHaveAccessibleDescription("A book needs at least 20 pages.");
    await userEvent.click(row);
    expect(useBook.getState().book!.spreads).toHaveLength(11);
  });

  it("refuses to delete the first pages, and says why", async () => {
    render(<PageStrip />);
    await openMenu();
    expect(screen.getByRole("menuitem", { name: "Delete pages" })).toHaveAccessibleDescription(
      "The first and last pages can't be deleted.",
    );
  });

  it("adds pages after the current spread and goes to them, in one undo step", async () => {
    act(() => useBook.getState().goToSpread(3));
    const before = ids();
    render(<PageStrip />);
    await openMenu();
    await userEvent.click(screen.getByRole("menuitem", { name: "Add pages after" }));
    expect(ids()).toHaveLength(12);
    expect(useBook.getState().view.spreadIndex).toBe(4);
    expect(ids()[3]).toBe(before[3]);
    act(() => useBook.getState().undo());
    expect(ids()).toEqual(before);
  });

  it("deletes the current pages once the book has more than 20", async () => {
    openBook();
    act(() => useBook.getState().change("Add pages", (d) => void d.spreads.splice(1, 0, { ...d.spreads[1]!, id: "extra" })));
    act(() => useBook.getState().goToSpread(1));
    render(<PageStrip />);
    await openMenu();
    await userEvent.click(screen.getByRole("menuitem", { name: "Delete pages" }));
    expect(ids()).not.toContain("extra");
    expect(ids()).toHaveLength(11);
    expect(useToasts.getState().toasts.map((t) => t.message)).toContain("Deleted Pages 2–3");
  });

  it("duplicates the current spread after it", async () => {
    act(() => useBook.getState().goToSpread(2));
    render(<PageStrip />);
    await openMenu();
    await userEvent.click(screen.getByRole("menuitem", { name: "Duplicate" }));
    expect(ids()).toHaveLength(12);
    expect(useBook.getState().view.spreadIndex).toBe(3);
  });

  it("locks and unlocks the current spread", async () => {
    act(() => useBook.getState().goToSpread(2));
    render(<PageStrip />);
    await openMenu();
    const lock = screen.getByRole("menuitemcheckbox", { name: "Lock pages" });
    expect(lock).toHaveAttribute("aria-checked", "false");
    await userEvent.click(lock);
    expect(useBook.getState().book!.spreads[2]!.locked).toBe(true);
    expect(tiles()[3]).toHaveAccessibleName("Pages 4–5, locked");
    await openMenu();
    await userEvent.click(screen.getByRole("menuitemcheckbox", { name: "Lock pages" }));
    expect(useBook.getState().book!.spreads[2]!.locked).toBe(false);
  });

  it("goes to a tile's spread and shows its page settings with Page settings", async () => {
    render(<PageStrip />);
    fireEvent.contextMenu(tiles()[5]!);
    await userEvent.click(screen.getByRole("menuitem", { name: "Page settings" }));
    expect(useBook.getState().view.spreadIndex).toBe(4);
    expect(useBook.getState().page).toBe("left");
  });

  it("opens the same menu for a tile with a right-click, on that tile's spread", async () => {
    render(<PageStrip />);
    fireEvent.contextMenu(tiles()[5]!);
    expect(useBook.getState().view.spreadIndex).toBe(4);
    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Duplicate" })).toBeInTheDocument();
  });

  it("opens the menu with Shift+F10", async () => {
    render(<PageStrip />);
    list().focus();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });

  it("reorders spreads by dragging a tile, but not the first or last", () => {
    const before = ids();
    render(<PageStrip />);
    const from = tiles()[3]!; // spread 2
    fireEvent.pointerDown(from, { button: 0, clientX: tileX(2), clientY: 20, pointerId: 1 });
    fireEvent.pointerMove(from, { clientX: tileX(4), clientY: 20, pointerId: 1 });
    expect(tiles()[5]).toHaveClass("td-strip__tile--drop");
    fireEvent.pointerUp(from, { clientX: tileX(5), clientY: 20, pointerId: 1 });
    const after = ids();
    expect(after[5]).toBe(before[2]);
    expect(after).toHaveLength(11);
    expect(useBook.getState().view.spreadIndex).toBe(5);

    // The first spread does not move, and nothing goes before it.
    const first = tiles()[1]!;
    fireEvent.pointerDown(first, { button: 0, clientX: tileX(0), clientY: 20, pointerId: 2 });
    fireEvent.pointerMove(first, { clientX: tileX(3), clientY: 20, pointerId: 2 });
    fireEvent.pointerUp(first, { clientX: tileX(3), clientY: 20, pointerId: 2 });
    expect(ids()).toEqual(after);
  });

  it("forgets a drag that ended off the tiles, so the next click still goes to its spread", async () => {
    render(<PageStrip />);
    const from = tiles()[3]!;
    fireEvent.pointerDown(from, { button: 0, clientX: tileX(2), clientY: 20, pointerId: 1 });
    fireEvent.pointerMove(from, { clientX: tileX(4), clientY: 20, pointerId: 1 });
    fireEvent.pointerUp(from, { clientX: tileX(4), clientY: 20, pointerId: 1 });
    // No click followed that drag. A press and click on the first tile is a plain click.
    const first = tiles()[1]!;
    fireEvent.pointerDown(first, { button: 0, clientX: tileX(0), clientY: 20, pointerId: 2 });
    fireEvent.click(first);
    expect(useBook.getState().view.spreadIndex).toBe(0);
  });

  it("drops a drag when the pointer capture is lost", () => {
    const before = ids();
    render(<PageStrip />);
    const from = tiles()[3]!;
    fireEvent.pointerDown(from, { button: 0, clientX: tileX(2), clientY: 20, pointerId: 1 });
    fireEvent.pointerMove(from, { clientX: tileX(4), clientY: 20, pointerId: 1 });
    fireEvent.lostPointerCapture(from, { pointerId: 1 });
    expect(document.querySelector(".td-strip__tile--drop")).toBeNull();
    fireEvent.pointerUp(from, { clientX: tileX(4), clientY: 20, pointerId: 1 });
    expect(ids()).toEqual(before);
  });

  it("brings the current tile into view when another book opens", () => {
    render(<PageStrip />);
    list().scrollLeft = 2000;
    openBook(newBook("B", "premium-matte"));
    // The first spread's tile starts at STRIP_PAD + STRIP_SLOT.
    expect(list().scrollLeft).toBeLessThanOrEqual(STRIP_PAD + STRIP_SLOT);
  });

  it("can't add pages after the last spread, and says why", async () => {
    act(() => useBook.getState().goToSpread(10));
    render(<PageStrip />);
    await openMenu();
    const add = screen.getByRole("menuitem", { name: "Add pages after" });
    expect(add).toHaveAttribute("aria-disabled", "true");
    expect(add).toHaveAccessibleDescription("The last page stays last: add pages after an earlier spread.");
  });

  it("moves a spread with Ctrl and the arrow keys", async () => {
    act(() => useBook.getState().goToSpread(2));
    const before = ids();
    render(<PageStrip />);
    list().focus();
    await userEvent.keyboard("{Control>}{ArrowRight}{/Control}");
    expect(ids()[3]).toBe(before[2]);
    expect(useBook.getState().view.spreadIndex).toBe(3);
  });

  it("has no serious accessibility findings", async () => {
    const { container } = render(<PageStrip />);
    expect(await seriousFindings(container)).toEqual([]);
  });
});
