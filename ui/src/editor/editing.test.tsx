import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newBook, type Book, type Frame } from "../book/model";
import { useBook } from "../book/store";
import type { Measure } from "../book/textLayout";
import { Toasts, useToasts } from "../controls";
import { photoRecord } from "../test/book";
import { seriousFindings } from "../test/axe";
import { useDrag } from "./dragStore";
import { BLEED } from "./space";
import { Stage } from "./Stage";

/** Five points a character. */
const five: Measure = (text) => Array.from(text).length * 5;
const lib = ["a", "b", "c", "d", "e", "x"].map((id) => photoRecord(`C:\\Photos\\${id}.jpg`, { id, width: 600, height: 400 }));

function frame(id: string, rect: Frame["rect"], photoId: string | null = null): Frame {
  return { id, rect, photoId, crop: null, caption: "", border: null };
}

/** Opens a book at spread 2, zoom 1, with these frames on it. */
function openWith(frames: Frame[], texts: Book["spreads"][number]["texts"] = []) {
  const book = newBook("T", "premium-matte");
  book.spreads[2]!.frames = frames;
  book.spreads[2]!.texts = texts;
  act(() => {
    useBook.getState().open("C:\\Books\\t.tidings", book, lib);
    useBook.getState().goToSpread(2);
    useBook.getState().setZoom(1);
  });
}

// jsdom lays nothing out: every rect is at 0, 0. The spread is drawn from
// there, so a spread point p is at client p + the bleed. The stage's view
// is given a size, so drops count as over it.
beforeEach(() => {
  const real = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains("td-stage__view")) return DOMRect.fromRect({ x: 0, y: 0, width: 3000, height: 2000 });
    return real.call(this);
  });
});
afterEach(() => vi.restoreAllMocks());

const client = (x: number, y: number) => ({ clientX: x + BLEED, clientY: y + BLEED });
const spreadEl = () => document.querySelector(".td-spread") as HTMLElement;
const frameEl = (id: string) => document.querySelector(`[data-frame-id='${id}']`) as HTMLElement;
const rectOf = (id: string) => useBook.getState().book!.spreads[2]!.frames.find((f) => f.id === id)!.rect;

function click(x: number, y: number, shift = false) {
  const target = document.elementFromPoint?.(x, y) ?? spreadEl();
  fireEvent.pointerDown(target, { button: 0, pointerId: 1, isPrimary: true, buttons: 1, shiftKey: shift, ...client(x, y) });
  fireEvent.pointerUp(window, { button: 0, pointerId: 1, isPrimary: true, shiftKey: shift, ...client(x, y) });
}

function drag(from: [number, number], to: [number, number], over: Partial<{ altKey: boolean }> = {}) {
  fireEvent.pointerDown(spreadEl(), { button: 0, pointerId: 1, isPrimary: true, buttons: 1, ...client(...from) });
  fireEvent.pointerMove(window, { pointerId: 1, isPrimary: true, buttons: 1, ...client(from[0] + 10, from[1] + 10), ...over });
  fireEvent.pointerMove(window, { pointerId: 1, isPrimary: true, buttons: 1, ...client(...to), ...over });
  fireEvent.pointerUp(window, { pointerId: 1, isPrimary: true, ...client(...to), ...over });
}

const selected = () => useBook.getState().selection.items;

describe("selecting", () => {
  it("selects the page under a click on paper, and Escape goes back to nothing", () => {
    openWith([frame("f1", { x: 100, y: 100, w: 200, h: 200 }, "a")]);
    render(<Stage measure={five} />);
    click(1200, 400);
    expect(useBook.getState().page).toBe("right");
    click(150, 150);
    expect(useBook.getState().page).toBeNull();
    click(500, 600);
    expect(useBook.getState().page).toBe("left");
    fireEvent.keyDown(spreadEl(), { key: "Escape" });
    expect(useBook.getState().page).toBeNull();
    expect(selected()).toEqual([]);
  });

  it("picks a page with P: the one under the pointer, else the left; P again switches side, Escape goes back", () => {
    openWith([]);
    render(<Stage measure={five} />);
    spreadEl().focus();
    fireEvent.keyDown(spreadEl(), { key: "p" });
    expect(useBook.getState().page).toBe("left");
    fireEvent.keyDown(spreadEl(), { key: "p" });
    expect(useBook.getState().page).toBe("right");
    fireEvent.keyDown(spreadEl(), { key: "P" });
    expect(useBook.getState().page).toBe("left");
    fireEvent.keyDown(spreadEl(), { key: "Escape" });
    expect(useBook.getState().page).toBeNull();
    fireEvent.pointerMove(spreadEl(), { pointerId: 1, isPrimary: true, buttons: 0, ...client(1200, 400) });
    fireEvent.keyDown(spreadEl(), { key: "p" });
    expect(useBook.getState().page).toBe("right");
  });

  it("selects a frame with a click, adds a second with Shift, and clears on empty paper", () => {
    openWith([frame("f1", { x: 100, y: 100, w: 200, h: 200 }, "a"), frame("f2", { x: 400, y: 100, w: 200, h: 200 })]);
    render(<Stage measure={five} />);
    click(150, 150);
    expect(selected()).toEqual(["f1"]);
    expect(frameEl("f1")).toHaveClass("td-frame--selected");
    click(450, 150, true);
    expect(selected()).toEqual(["f1", "f2"]);
    click(450, 150, true);
    expect(selected()).toEqual(["f1"]);
    click(700, 600);
    expect(selected()).toEqual([]);
  });

  it("selects what a box drawn from empty paper touches, all with Ctrl+A, none with Escape", async () => {
    openWith([frame("f1", { x: 100, y: 100, w: 200, h: 200 }), frame("f2", { x: 400, y: 100, w: 200, h: 200 }), frame("f3", { x: 100, y: 500, w: 100, h: 100 })]);
    render(<Stage measure={five} />);
    drag([50, 50], [450, 150]);
    expect(selected()).toEqual(["f1", "f2"]);
    await userEvent.keyboard("{Escape}");
    expect(selected()).toEqual([]);
    spreadEl().focus();
    await userEvent.keyboard("{Control>}a{/Control}");
    expect(selected()).toEqual(["f1", "f2", "f3"]);
  });
});

describe("moving, resizing and deleting", () => {
  it("nudges the selected frame 1 pt with an arrow key and 9 pt with Shift", async () => {
    openWith([frame("f1", { x: 100, y: 100, w: 200, h: 200 })]);
    render(<Stage measure={five} />);
    click(150, 150);
    await userEvent.keyboard("{ArrowRight}");
    expect(rectOf("f1")).toMatchObject({ x: 101, y: 100 });
    await userEvent.keyboard("{Shift>}{ArrowDown}{/Shift}");
    expect(rectOf("f1")).toMatchObject({ x: 101, y: 109 });
  });

  it("moves a frame by dragging, in one undo step", () => {
    openWith([frame("f1", { x: 100, y: 100, w: 200, h: 200 })]);
    render(<Stage measure={five} />);
    // Alt: no snapping, the move is exactly the pointer's.
    drag([150, 150], [263, 171], { altKey: true });
    expect(rectOf("f1")).toMatchObject({ x: 213, y: 121 });
    act(() => useBook.getState().undo());
    expect(rectOf("f1")).toMatchObject({ x: 100, y: 100 });
    expect(useBook.getState().canUndo).toBe(false);
  });

  it("shows the move live, once a frame, without touching the book until release", async () => {
    openWith([frame("f1", { x: 100, y: 100, w: 200, h: 200 })]);
    render(<Stage measure={five} />);
    fireEvent.pointerDown(spreadEl(), { button: 0, pointerId: 1, isPrimary: true, buttons: 1, ...client(150, 150) });
    fireEvent.pointerMove(window, { pointerId: 1, isPrimary: true, buttons: 1, altKey: true, ...client(250, 150) });
    await act(() => new Promise<void>((done) => requestAnimationFrame(() => done())));
    expect(frameEl("f1").style.left).toBe("200px");
    expect(rectOf("f1").x).toBe(100);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(frameEl("f1").style.left).toBe("100px");
    expect(useBook.getState().canUndo).toBe(false);
  });

  it("leaves 18 pt of a frame on the spread when a drag would take it off", () => {
    openWith([frame("f1", { x: 100, y: 100, w: 200, h: 200 })]);
    render(<Stage measure={five} />);
    drag([150, 150], [-900, 150], { altKey: true });
    // The spread's bounds start at the left bleed, x = -9: 18 pt stays inside.
    expect(rectOf("f1").x + rectOf("f1").w).toBe(-9 + 18);
  });

  it("resizes a single selected frame by a handle", () => {
    openWith([frame("f1", { x: 100, y: 100, w: 200, h: 200 })]);
    render(<Stage measure={five} />);
    click(150, 150);
    const handle = document.querySelector("[data-handle='se']") as HTMLElement;
    expect(document.querySelectorAll("[data-handle]")).toHaveLength(8);
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, isPrimary: true, buttons: 1, ...client(300, 300) });
    fireEvent.pointerMove(window, { pointerId: 1, isPrimary: true, buttons: 1, altKey: true, ...client(320, 310) });
    fireEvent.pointerUp(window, { pointerId: 1, isPrimary: true, altKey: true, ...client(350, 330) });
    expect(rectOf("f1")).toEqual({ x: 100, y: 100, w: 250, h: 230 });
  });

  it("clears a frame's photo with Delete, then deletes the frame with a second", async () => {
    openWith([frame("f1", { x: 100, y: 100, w: 200, h: 200 }, "a")]);
    render(<Stage measure={five} />);
    click(150, 150);
    await userEvent.keyboard("{Delete}");
    expect(useBook.getState().book!.spreads[2]!.frames[0]!.photoId).toBeNull();
    await userEvent.keyboard("{Delete}");
    expect(useBook.getState().book!.spreads[2]!.frames).toHaveLength(0);
    expect(selected()).toEqual([]);
  });

  it("swaps two photos by dragging one by its handle onto the other", () => {
    openWith([frame("f1", { x: 100, y: 100, w: 200, h: 200 }, "a"), frame("f2", { x: 400, y: 100, w: 200, h: 200 }, "b")]);
    render(<Stage measure={five} />);
    const grip = frameEl("f1").querySelector("[data-photo-handle]") as HTMLElement;
    fireEvent.pointerDown(grip, { button: 0, pointerId: 1, isPrimary: true, buttons: 1, ...client(110, 110) });
    fireEvent.pointerMove(window, { pointerId: 1, isPrimary: true, buttons: 1, ...client(300, 120) });
    fireEvent.pointerUp(window, { pointerId: 1, isPrimary: true, ...client(450, 150) });
    const frames = useBook.getState().book!.spreads[2]!.frames;
    expect(frames.map((f) => f.photoId)).toEqual(["b", "a"]);
  });
});

describe("dropping photos", () => {
  const dropAt = (ids: string[], x: number, y: number) => {
    act(() => useDrag.getState().start(ids, { x: 0, y: 0 }));
    fireEvent.pointerMove(window, { pointerId: 9, ...client(x, y) });
    fireEvent.pointerUp(window, { pointerId: 9, ...client(x, y) });
  };

  it("places a library photo on the frame it is dropped on, and shows the frame as the target first", () => {
    openWith([frame("f1", { x: 100, y: 100, w: 200, h: 200 })]);
    render(<Stage measure={five} />);
    act(() => useDrag.getState().start(["x"], { x: 0, y: 0 }));
    fireEvent.pointerMove(window, { pointerId: 9, ...client(150, 150) });
    expect(document.querySelector(".td-drop-target")).not.toBeNull();
    fireEvent.pointerUp(window, { pointerId: 9, ...client(150, 150) });
    expect(useBook.getState().book!.spreads[2]!.frames[0]!.photoId).toBe("x");
    expect(useDrag.getState().drag).toBeNull();
    expect(document.querySelector(".td-drop-target")).toBeNull();
  });

  it("inserts into the gap of a full page and says a photo moved to Not placed", () => {
    openWith([
      frame("f1", { x: 36, y: 36, w: 200, h: 200 }, "a"),
      frame("f2", { x: 245, y: 36, w: 200, h: 200 }, "b"),
      frame("f3", { x: 36, y: 245, w: 200, h: 200 }, "c"),
    ]);
    render(
      <>
        <Stage measure={five} />
        <Toasts />
      </>,
    );
    dropAt(["x"], 240, 100);
    expect(useBook.getState().book!.spreads[2]!.frames.map((f) => f.photoId)).toEqual(["a", "x", "b"]);
    expect(screen.getByText("1 photo moved to Not placed")).toBeInTheDocument();
    expect(useToasts.getState().toasts).toHaveLength(1);
  });

  it("adds a new frame on empty paper, and leaves everything alone when dropped off the stage", () => {
    openWith([]);
    render(<Stage measure={five} />);
    dropAt(["x"], 1200, 400);
    const frames = useBook.getState().book!.spreads[2]!.frames;
    expect(frames).toHaveLength(1);
    expect(frames[0]!.photoId).toBe("x");
    dropAt(["a"], 5000, 5000);
    expect(useBook.getState().book!.spreads[2]!.frames).toHaveLength(1);
  });
});

describe("crop mode", () => {
  const cropOf = () => useBook.getState().book!.spreads[2]!.frames[0]!.crop;

  it("opens on a double-click, commits with Enter in one step", async () => {
    openWith([frame("f1", { x: 100, y: 100, w: 200, h: 200 }, "a")]);
    render(<Stage measure={five} />);
    fireEvent.doubleClick(spreadEl(), client(150, 150));
    const bar = screen.getByRole("toolbar", { name: "Crop" });
    expect(within(bar).getByText(/DPI/)).toBeInTheDocument();
    fireEvent.change(within(bar).getByRole("slider", { name: "Zoom" }), { target: { value: "2" } });
    await userEvent.keyboard("{Enter}");
    expect(screen.queryByRole("toolbar", { name: "Crop" })).toBeNull();
    // A 3:2 photo in a square at twice the cover zoom shows a third of its width.
    expect(cropOf()!.w).toBeCloseTo(1 / 3, 6);
    act(() => useBook.getState().undo());
    expect(cropOf()).toBeNull();
  });

  it("discards with Escape", async () => {
    openWith([frame("f1", { x: 100, y: 100, w: 200, h: 200 }, "a")]);
    render(<Stage measure={five} />);
    fireEvent.doubleClick(spreadEl(), client(150, 150));
    fireEvent.change(screen.getByRole("slider", { name: "Zoom" }), { target: { value: "3" } });
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("toolbar", { name: "Crop" })).toBeNull();
    expect(cropOf()).toBeNull();
    expect(useBook.getState().canUndo).toBe(false);
  });
});

describe("modes whose item goes", () => {
  it("leaves crop mode when the frame's photo goes, and the spread answers again", () => {
    openWith([frame("f1", { x: 100, y: 100, w: 200, h: 200 }, "a"), frame("f2", { x: 400, y: 100, w: 200, h: 200 })]);
    render(<Stage measure={five} />);
    fireEvent.doubleClick(spreadEl(), client(150, 150));
    expect(screen.getByRole("toolbar", { name: "Crop" })).toBeInTheDocument();
    act(() => useBook.getState().change("Remove", (d) => void (d.spreads[2]!.frames[0]!.photoId = null)));
    expect(screen.queryByRole("toolbar", { name: "Crop" })).toBeNull();
    click(450, 150);
    expect(selected()).toEqual(["f2"]);
  });

  it("leaves crop mode, keeping nothing of it, when a re-lay moves its frame, and does not come back on undo", () => {
    openWith([frame("f1", { x: 100, y: 100, w: 200, h: 200 }, "a")]);
    render(<Stage measure={five} />);
    fireEvent.doubleClick(spreadEl(), client(150, 150));
    expect(screen.getByRole("toolbar", { name: "Crop" })).toBeInTheDocument();
    act(() => useBook.getState().change("Margin", (d) => void (d.spreads[2]!.frames[0]!.rect = { x: 120, y: 120, w: 180, h: 180 })));
    expect(screen.queryByRole("toolbar", { name: "Crop" })).toBeNull();
    expect(useBook.getState().book!.spreads[2]!.frames[0]!.crop).toBeNull();
    act(() => useBook.getState().undo());
    expect(screen.queryByRole("toolbar", { name: "Crop" })).toBeNull();
  });

  it("survives an undo that takes away the item being dragged", () => {
    openWith([]);
    render(<Stage measure={five} />);
    act(() => useBook.getState().change("Add", (d) => void d.spreads[2]!.frames.push(frame("f9", { x: 100, y: 100, w: 200, h: 200 }))));
    fireEvent.pointerDown(spreadEl(), { button: 0, pointerId: 1, isPrimary: true, buttons: 1, ...client(150, 150) });
    fireEvent.pointerMove(window, { pointerId: 1, isPrimary: true, buttons: 1, ...client(200, 150) });
    // Ctrl+Z during a drag is kept from the window's undo.
    const key = new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true });
    window.dispatchEvent(key);
    expect(key.defaultPrevented).toBe(true);
    // The top bar's Undo still can: the drag carries on without the item, and commits nothing.
    act(() => useBook.getState().undo());
    expect(() => fireEvent.pointerMove(window, { pointerId: 1, isPrimary: true, buttons: 1, ...client(260, 150) })).not.toThrow();
    expect(() => fireEvent.pointerUp(window, { pointerId: 1, isPrimary: true, ...client(260, 150) })).not.toThrow();
    expect(useBook.getState().book!.spreads[2]!.frames).toHaveLength(0);
    expect(useBook.getState().canRedo).toBe(true);
  });
});

describe("text", () => {
  it("adds a caption from the menu, edited over the caption strip, in one step", async () => {
    openWith([frame("f1", { x: 100, y: 100, w: 200, h: 200 }, "a")]);
    render(<Stage measure={five} />);
    fireEvent.contextMenu(spreadEl(), client(150, 150));
    await userEvent.click(screen.getByRole("menuitem", { name: "Add caption" }));
    const area = screen.getByRole("textbox", { name: "Caption" });
    // A 9 pt caption line is 14.4 pt, at the foot of the frame.
    const box = area.parentElement as HTMLElement;
    expect([box.style.top, box.style.height]).toEqual(["285.6px", "14.4px"]);
    await userEvent.type(area, "Kyoto");
    await userEvent.keyboard("{Escape}");
    expect(useBook.getState().book!.spreads[2]!.frames[0]!.caption).toBe("Kyoto");
    act(() => useBook.getState().undo());
    expect(useBook.getState().book!.spreads[2]!.frames[0]!.caption).toBe("");
  });

  const box = { id: "t1", rect: { x: 900, y: 100, w: 300, h: 100 }, text: "Hello", style: newBook("x", "premium-matte").settings.textStyle, role: "free" as const };

  it("edits text in place on a double-click, commits on Escape, and names characters the font lacks", async () => {
    openWith([], [box]);
    render(<Stage measure={five} />);
    fireEvent.doubleClick(spreadEl(), client(950, 150));
    const area = screen.getByRole("textbox", { name: "Text" });
    await userEvent.type(area, " 😀");
    expect(await screen.findByText(/Can't print: 😀/)).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(useBook.getState().book!.spreads[2]!.texts[0]!.text).toBe("Hello 😀");
    // The mark stays on the box.
    expect(await screen.findByText(/Can't print: 😀/)).toBeInTheDocument();
  });

  it("adds a text box with T and locks the spread with L", async () => {
    openWith([]);
    render(<Stage measure={five} />);
    spreadEl().focus();
    await userEvent.keyboard("t");
    // The box joins the book once text is typed in it.
    await userEvent.keyboard("Hi");
    await userEvent.keyboard("{Escape}");
    expect(useBook.getState().book!.spreads[2]!.texts.map((t) => t.text)).toEqual(["Hi"]);
    spreadEl().focus();
    await userEvent.keyboard("l");
    expect(useBook.getState().book!.spreads[2]!.locked).toBe(true);
  });
});

describe("the context menu", () => {
  it("lists the frame's commands on a right-click, and opens with Shift+F10", async () => {
    openWith([frame("f1", { x: 100, y: 100, w: 200, h: 200 }, "a")]);
    render(<Stage measure={five} />);
    fireEvent.contextMenu(spreadEl(), client(150, 150));
    const names = within(screen.getByRole("menu")).getAllByRole("menuitem").map((m) => m.querySelector(".td-menu__label")!.textContent);
    expect(names).toEqual([
      "Crop",
      "Swap with previous photo",
      "Swap with next photo",
      "Remove photo",
      "Delete frame",
      "Add caption",
      "Turn border off",
      "Bring to front",
      "Send to back",
    ]);
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(spreadEl());
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    expect(screen.getByRole("menu")).toBeInTheDocument();
    // A contextmenu event that follows the key, even over paper, keeps the frame's menu.
    fireEvent.contextMenu(spreadEl(), client(1200, 400));
    expect(screen.getByRole("menuitem", { name: "Remove photo" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("menuitem", { name: "Remove photo" }));
    expect(useBook.getState().book!.spreads[2]!.frames[0]!.photoId).toBeNull();
  });

  it("offers Page settings, Add text and Paste on the paper", async () => {
    openWith([]);
    render(<Stage measure={five} />);
    fireEvent.contextMenu(spreadEl(), client(1200, 400));
    const names = within(screen.getByRole("menu")).getAllByRole("menuitem").map((m) => m.querySelector(".td-menu__label")!.textContent);
    expect(names).toEqual(["Page settings", "Add text", "Paste"]);
    await userEvent.click(screen.getByRole("menuitem", { name: "Page settings" }));
    expect(useBook.getState().page).toBe("right");
    fireEvent.contextMenu(spreadEl(), client(1200, 400));
    await userEvent.click(screen.getByRole("menuitem", { name: "Add text" }));
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Text" })).toBeInTheDocument());
  });
});

describe("the spread editor", () => {
  it("has no serious accessibility findings with a selection", async () => {
    openWith([frame("f1", { x: 100, y: 100, w: 200, h: 200 }, "a")]);
    const { container } = render(<Stage measure={five} />);
    click(150, 150);
    expect(await seriousFindings(container)).toEqual([]);
  });
});
