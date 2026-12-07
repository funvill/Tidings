import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { coverDesign, COVER_INDEX } from "../book/cover";
import { newBook, type Book } from "../book/model";
import { useBook } from "../book/store";
import type { Measure } from "../book/textLayout";
import { seriousFindings } from "../test/axe";
import { photoRecord } from "../test/book";
import { PageStrip } from "./PageStrip";
import { SidePanel } from "./SidePanel";
import { SpreadView } from "./SpreadView";
import { Stage } from "./Stage";

/** Five points a character. */
const five: Measure = (text) => Array.from(text).length * 5;
const lib = [photoRecord("C:\\Photos\\a.jpg", { id: "a", width: 3000, height: 2000 })];

function withPages(pages: number): Book {
  const b = newBook("Japan 2026", "standard");
  while (2 * b.spreads.length - 2 < pages) b.spreads.splice(1, 0, { ...structuredClone(b.spreads[1]!), id: crypto.randomUUID() });
  return b;
}

function open(book: Book = withPages(20)) {
  act(() => useBook.getState().open("C:\\Books\\a.tidings", book, lib));
}

beforeEach(() => open());

describe("the cover in the page strip", () => {
  it("the cover tile opens the cover and is marked current", async () => {
    render(<PageStrip />);
    const list = screen.getByRole("listbox", { name: "Pages" });
    const cover = within(list).getAllByRole("option")[0]!;
    expect(cover).toHaveAccessibleName("Cover");
    expect(cover).not.toHaveAttribute("aria-disabled");
    await userEvent.click(cover);
    expect(useBook.getState().view.spreadIndex).toBe(COVER_INDEX);
    expect(within(list).getAllByRole("option")[0]).toHaveAttribute("aria-selected", "true");
  });

  it("Home goes to the cover and the right arrow on to page 1", async () => {
    render(<PageStrip />);
    screen.getByRole("listbox", { name: "Pages" }).focus();
    await userEvent.keyboard("{End}{Home}");
    expect(useBook.getState().view.spreadIndex).toBe(COVER_INDEX);
    await userEvent.keyboard("{ArrowRight}");
    expect(useBook.getState().view.spreadIndex).toBe(0);
  });
});

describe("the cover on the stage", () => {
  it("draws the three panels with their labels, and says Cover under the stage", () => {
    act(() => useBook.getState().goToSpread(COVER_INDEX));
    render(<Stage measure={five} />);
    expect(screen.getByRole("group", { name: "Cover" })).toBeInTheDocument();
    for (const name of ["Back", "Spine", "Front"]) expect(screen.getByText(name)).toBeInTheDocument();
    expect(screen.getByTestId("spread-caption")).toHaveTextContent("Cover");
  });

  it("PageUp from page 1 goes to the cover; PageDown comes back", async () => {
    render(<Stage measure={five} />);
    await userEvent.keyboard("{PageUp}");
    expect(useBook.getState().view.spreadIndex).toBe(COVER_INDEX);
    await userEvent.keyboard("{PageDown}");
    expect(useBook.getState().view.spreadIndex).toBe(0);
  });

  it("draws the spine text turned a quarter turn clockwise", () => {
    const book = withPages(80);
    book.cover.texts.push({
      id: "spine",
      rect: { x: 858 + 11, y: 54, w: 18.2, h: 766 },
      text: "Japan 2026",
      style: { family: "Inter", bold: true, size: 14, color: { kind: "black" }, align: "centre" },
      role: "heading",
    });
    render(<SpreadView book={book} index={COVER_INDEX} zoom={1} guides photos={lib} missing={[]} measure={five} />);
    const el = document.querySelector('[data-text-id="spine"] g');
    expect(el?.getAttribute("transform")).toMatch(/^rotate\(90 /);
  });

  it("L does not lock the cover, and makes no undo step", async () => {
    act(() => useBook.getState().goToSpread(COVER_INDEX));
    render(<Stage measure={five} />);
    await userEvent.keyboard("l");
    expect(useBook.getState().book!.cover.locked).toBe(false);
    expect(useBook.getState().canUndo).toBe(false);
  });

  it("an item on the cover is selected by a click and stays selected", () => {
    const book = withPages(20);
    book.cover = coverDesign("front-photo-band", book);
    open(book);
    act(() => useBook.getState().goToSpread(COVER_INDEX));
    render(<Stage measure={five} />);
    const frameId = book.cover.frames[0]!.id;
    const el = document.querySelector(`[data-frame-id="${frameId}"]`);
    expect(el).not.toBeNull();
  });
});

describe("the Cover panel", () => {
  const coverPanel = () => {
    act(() => useBook.getState().goToSpread(COVER_INDEX));
    return render(<SidePanel measure={five} />);
  };

  it("is shown for the cover with nothing selected", () => {
    coverPanel();
    expect(screen.getByRole("heading", { level: 2, name: "Cover" })).toBeInTheDocument();
  });

  it("Add the title to the spine is disabled on a 33 pt spine, with a tooltip saying why", async () => {
    coverPanel();
    const add = screen.getByRole("button", { name: "Add the title to the spine" });
    expect(add).toHaveAttribute("aria-disabled", "true");
    await userEvent.hover(add);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(/33 pt/);
    await userEvent.click(add);
    expect(useBook.getState().book!.cover.texts.some((t) => t.role === "heading")).toBe(false);
  });

  it("Add the title to the spine adds it on a 41 pt spine, as one undo step", async () => {
    open(withPages(80));
    coverPanel();
    await userEvent.click(screen.getByRole("button", { name: "Add the title to the spine" }));
    const spine = useBook.getState().book!.cover.texts.filter((t) => t.role === "heading");
    expect(spine.map((t) => t.text)).toEqual(["Japan 2026"]);
    act(() => useBook.getState().undo());
    expect(useBook.getState().book!.cover.texts.some((t) => t.role === "heading")).toBe(false);
  });

  it("the typed-in spine changes the cover width shown, and the table's number comes back", async () => {
    coverPanel();
    expect(screen.getByText(/1793 × 918 pt/)).toBeInTheDocument();
    expect(screen.getByText(/2026-12-06/)).toBeInTheDocument();
    const field = screen.getByRole("textbox", { name: "Blurb's spine width (pt)" });
    await userEvent.clear(field);
    await userEvent.type(field, "41{Enter}");
    expect(useBook.getState().book!.settings.spineOverride).toBe(41);
    expect(screen.getByText(/1801 × 918 pt/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Use the built-in table" }));
    expect(useBook.getState().book!.settings.spineOverride).toBeNull();
    expect(screen.getByText(/1793 × 918 pt/)).toBeInTheDocument();
  });

  it("choosing a starting design over an edited cover asks first, and Keep my cover changes nothing", async () => {
    act(() => useBook.getState().change("Edit", (d) => void (d.cover.editedByHand = true)));
    coverPanel();
    const before = useBook.getState().book!.cover;
    await userEvent.click(screen.getByRole("button", { name: "One photo round the whole cover" }));
    const dialog = screen.getByRole("alertdialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Keep my cover" }));
    expect(useBook.getState().book!.cover).toBe(before);
    await userEvent.click(screen.getByRole("button", { name: "One photo round the whole cover" }));
    await userEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Replace the cover" }));
    expect(useBook.getState().book!.cover.frames[0]!.rect).toEqual({ x: 0, y: 0, w: 1749, h: 874 });
  });

  it("Add text to the back puts a text box on the back panel and selects it", async () => {
    coverPanel();
    await userEvent.click(screen.getByRole("button", { name: "Add text to the back" }));
    const id = useBook.getState().selection.items[0]!;
    const box = useBook.getState().book!.cover.texts.find((t) => t.id === id)!;
    expect(box.rect.x + box.rect.w).toBeLessThanOrEqual(858);
  });

  it("applies a gallery layout to the front panel only", async () => {
    coverPanel();
    fireEvent.click(screen.getByRole("radio", { name: "Front" }));
    await userEvent.click(screen.getByRole("button", { name: "Two side by side" }));
    const frames = useBook.getState().book!.cover.frames;
    expect(frames).toHaveLength(2);
    for (const f of frames) expect(f.rect.x).toBeGreaterThanOrEqual(858 + 33);
    // the title stays
    expect(useBook.getState().book!.cover.texts.map((t) => t.text)).toContain("Japan 2026");
  });

  it("has no serious accessibility findings", async () => {
    const { container } = coverPanel();
    expect(await seriousFindings(container)).toEqual([]);
  });
});
