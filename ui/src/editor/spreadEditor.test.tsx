// The spread editor after review: crop mode at its limits, text left empty,
// placing with the keyboard, and the pointer's edge cases. The first tests
// of the editor are in editing.test.tsx; these use the same set-up.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { StrictMode } from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newBook, type Book, type Frame } from "../book/model";
import { printedFrame } from "../book/printList";
import { useBook } from "../book/store";
import type { Measure } from "../book/textLayout";
import { Toasts } from "../controls";
import { photoRecord } from "../test/book";
import { useDrag } from "./dragStore";
import { BLEED } from "./space";
import { Stage } from "./Stage";

/** Five points a character. */
const five: Measure = (text) => Array.from(text).length * 5;
const lib = ["a", "b", "c", "d", "e", "x"].map((id) => photoRecord(`C:\\Photos\\${id}.jpg`, { id, width: 600, height: 400 }));

function frame(id: string, rect: Frame["rect"], photoId: string | null = null, caption = ""): Frame {
  return { id, rect, photoId, crop: null, caption, border: null };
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

// jsdom lays nothing out: every rect is at 0, 0, so a spread point p is at
// client p + the bleed. The stage's view is given a size, so drops count.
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
const book = () => useBook.getState().book!;

describe("crop mode", () => {
  const cropOf = () => book().spreads[2]!.frames[0]!.crop;
  const open = (f: Frame = frame("f1", { x: 100, y: 100, w: 200, h: 200 }, "a")) => {
    openWith([f]);
    render(<Stage measure={five} />);
    fireEvent.doubleClick(spreadEl(), client(150, 150));
    return document.querySelector(".td-crop") as HTMLElement;
  };

  it("does not slide the photo when the wheel turns past the widest zoom", async () => {
    const area = open();
    // The whole 3:2 photo starts 50 pt left of the frame: its left edge is at client 50 + bleed.
    fireEvent.wheel(area, { deltaY: 500, ...client(60, 150) });
    await userEvent.keyboard("{Enter}");
    expect(cropOf()).toBeNull();
    expect(useBook.getState().canUndo).toBe(false);
  });

  it("does not slide the photo when the wheel turns past the closest zoom", async () => {
    const area = open();
    fireEvent.change(screen.getByRole("slider", { name: "Zoom" }), { target: { value: "20" } });
    fireEvent.wheel(area, { deltaY: -500, ...client(110, 110) });
    await userEvent.keyboard("{Enter}");
    const c = cropOf()!;
    // Still centred, as the slider left it.
    expect(c.x).toBeCloseTo((1 - c.w) / 2, 9);
    expect(c.y).toBeCloseTo((1 - c.h) / 2, 9);
  });

  it("counts a wheel that reports lines as 16 px a line", async () => {
    const area = open();
    fireEvent.wheel(area, { deltaY: -3, deltaMode: 1, ...client(200, 200) });
    await userEvent.keyboard("{Enter}");
    // Cover fit is 2/3 of the width; 48 px zooms in by 1.15^0.48.
    expect(cropOf()!.w).toBeCloseTo(2 / 3 / Math.pow(1.15, 0.48), 6);
  });

  it("counts a wheel that reports pages as the crop area's height (100 px at least)", async () => {
    const area = open();
    // jsdom lays nothing out: the area is 0 px high, so a page counts as 100 px.
    fireEvent.wheel(area, { deltaY: -1, deltaMode: 2, ...client(200, 200) });
    await userEvent.keyboard("{Enter}");
    expect(cropOf()!.w).toBeCloseTo(2 / 3 / 1.15, 6);
  });

  it("ends a pan on pointercancel, on a move with no button down, and when crop mode closes", async () => {
    const area = open();
    const pan = (end: () => void) => {
      fireEvent.pointerDown(area, { button: 0, buttons: 1, pointerId: 1, isPrimary: true, ...client(150, 150) });
      end();
      fireEvent.pointerMove(window, { buttons: 1, pointerId: 1, isPrimary: true, ...client(190, 150) });
    };
    pan(() => fireEvent.pointerCancel(window, { pointerId: 1, isPrimary: true }));
    pan(() => fireEvent.pointerMove(window, { buttons: 0, pointerId: 1, isPrimary: true, ...client(150, 150) }));
    await userEvent.keyboard("{Enter}");
    expect(cropOf()).toBeNull();

    // A pan running as crop mode closes leaves nothing on the window.
    const adds = vi.spyOn(window, "addEventListener");
    const removes = vi.spyOn(window, "removeEventListener");
    const area2 = (fireEvent.doubleClick(spreadEl(), client(150, 150)), document.querySelector(".td-crop") as HTMLElement);
    fireEvent.pointerDown(area2, { button: 0, buttons: 1, pointerId: 2, isPrimary: true, ...client(150, 150) });
    await userEvent.keyboard("{Escape}");
    const moveAdds = adds.mock.calls.filter(([t]) => t === "pointermove").length;
    const moveRemoves = removes.mock.calls.filter(([t]) => t === "pointermove").length;
    expect(moveRemoves).toBe(moveAdds);
  });

  it("leaves Enter and Escape to a text field and to an open menu", async () => {
    openWith([frame("f1", { x: 100, y: 100, w: 200, h: 200 }, "a")]);
    render(
      <>
        <input aria-label="Field" />
        <Stage measure={five} />
      </>,
    );
    fireEvent.doubleClick(spreadEl(), client(150, 150));
    const field = screen.getByRole("textbox", { name: "Field" });
    field.focus();
    fireEvent.keyDown(field, { key: "Enter" });
    fireEvent.keyDown(field, { key: "Escape" });
    expect(screen.getByRole("toolbar", { name: "Crop" })).toBeInTheDocument();
    const menu = document.createElement("div");
    menu.setAttribute("role", "menu");
    document.body.append(menu);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.getByRole("toolbar", { name: "Crop" })).toBeInTheDocument();
    menu.remove();
  });

  it("shows clear only what prints: not the caption strip, not under the border", () => {
    const f = { ...frame("f1", { x: 100, y: 100, w: 200, h: 200 }, "a", "Kyoto"), border: true };
    open(f);
    const printed = printedFrame(book(), 2, book().spreads[2]!.frames[0]!, lib[0]).photo!.rect;
    expect(printed.h).toBeLessThan(200 - 14);
    const win = document.querySelector(".td-crop__window") as HTMLElement;
    const shown = [win.style.left, win.style.top, win.style.width, win.style.height].map((v) => parseFloat(v));
    [printed.x, printed.y, printed.w, printed.h].forEach((n, i) => expect(shown[i]).toBeCloseTo(n, 6));
    expect(within(screen.getByRole("toolbar", { name: "Crop" })).getByText(/DPI/)).toBeInTheDocument();
  });
});

describe("text left empty", () => {
  const box = { id: "t1", rect: { x: 900, y: 100, w: 300, h: 100 }, text: "Hello", style: newBook("x", "premium-matte").settings.textStyle, role: "free" as const };

  it("leaves no box and no undo step when a box added with T is left empty", async () => {
    openWith([]);
    render(<Stage measure={five} />);
    spreadEl().focus();
    await userEvent.keyboard("t");
    expect(screen.getByRole("textbox", { name: "Text" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(book().spreads[2]!.texts).toEqual([]);
    expect(useBook.getState().canUndo).toBe(false);
  });

  it("deletes a box emptied by editing, as one undo step", async () => {
    openWith([], [box]);
    render(<Stage measure={five} />);
    fireEvent.doubleClick(spreadEl(), client(950, 150));
    await userEvent.clear(screen.getByRole("textbox", { name: "Text" }));
    await userEvent.keyboard("{Escape}");
    expect(book().spreads[2]!.texts).toEqual([]);
    act(() => useBook.getState().undo());
    expect(book().spreads[2]!.texts.map((t) => t.text)).toEqual(["Hello"]);
    expect(useBook.getState().canUndo).toBe(false);
  });

  it("keeps typing through an input method's Escape, and keeps what was typed when the editor goes", async () => {
    openWith([], [box]);
    render(<Stage measure={five} />);
    fireEvent.doubleClick(spreadEl(), client(950, 150));
    const area = screen.getByRole("textbox", { name: "Text" });
    fireEvent.keyDown(area, { key: "Escape", isComposing: true });
    expect(screen.getByRole("textbox", { name: "Text" })).toBeInTheDocument();
    fireEvent.change(area, { target: { value: "Hello there" } });
    // Another spread shown while typing: the text is kept on its own spread.
    act(() => useBook.getState().goToSpread(3));
    expect(book().spreads[2]!.texts[0]!.text).toBe("Hello there");
  });

  it("edits text and captions under StrictMode, which mounts effects twice", async () => {
    openWith([frame("f1", { x: 100, y: 100, w: 200, h: 200 }, "a")], [box]);
    render(
      <StrictMode>
        <Stage measure={five} />
      </StrictMode>,
    );
    fireEvent.doubleClick(spreadEl(), client(950, 150));
    await userEvent.type(screen.getByRole("textbox", { name: "Text" }), " there");
    await userEvent.keyboard("{Escape}");
    expect(book().spreads[2]!.texts[0]!.text).toBe("Hello there");
    spreadEl().focus();
    await userEvent.keyboard("t");
    await userEvent.type(screen.getByRole("textbox", { name: "Text" }), "New");
    await userEvent.keyboard("{Escape}");
    expect(book().spreads[2]!.texts.map((t) => t.text)).toEqual(["Hello there", "New"]);
    fireEvent.contextMenu(spreadEl(), client(150, 150));
    await userEvent.click(screen.getByRole("menuitem", { name: "Add caption" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Caption" }), "Kyoto");
    await userEvent.keyboard("{Escape}");
    expect(book().spreads[2]!.frames[0]!.caption).toBe("Kyoto");
  });

  it("keeps typed text out of another book opened while typing, and throws nothing", async () => {
    openWith([], [box]);
    render(<Stage measure={five} />);
    fireEvent.doubleClick(spreadEl(), client(950, 150));
    fireEvent.change(screen.getByRole("textbox", { name: "Text" }), { target: { value: "Hello there" } });
    const other = newBook("Other", "premium-matte");
    expect(() => act(() => useBook.getState().open("C:\\Books\\other.tidings", other, lib))).not.toThrow();
    expect(book().title).toBe("Other");
    expect(book().spreads.every((s) => s.texts.length === 0)).toBe(true);
    expect(useBook.getState().canUndo).toBe(false);
  });

  it("edits text and captions at print's line pitch, and hides a caption's lines while it is edited", async () => {
    openWith([frame("f1", { x: 100, y: 100, w: 200, h: 200 }, "a", "Kyoto")], [box]);
    render(<Stage measure={five} />);
    const captionLines = () => document.querySelectorAll(".td-spread__plane > .td-text-lines").length;
    expect(captionLines()).toBe(1);
    fireEvent.contextMenu(spreadEl(), client(150, 150));
    await userEvent.click(screen.getByRole("menuitem", { name: "Edit caption" }));
    const area = screen.getByRole("textbox", { name: "Caption" });
    expect(area.style.lineHeight).toBe("1.3");
    expect(captionLines()).toBe(0);
    await userEvent.keyboard("{Escape}");
    expect(captionLines()).toBe(1);
    fireEvent.doubleClick(spreadEl(), client(950, 150));
    expect(screen.getByRole("textbox", { name: "Text" }).style.lineHeight).toBe("1.3");
  });

  it("puts a box's Can't print mark inside it at the foot of the page, where the page would cut it off", async () => {
    const low = { ...box, id: "t2", rect: { x: 900, y: 780, w: 300, h: 60 }, text: "😀" };
    openWith([], [{ ...box, text: "😀" }, low]);
    render(<Stage measure={five} />);
    const marks = await screen.findAllByText(/Can't print/);
    const badges = marks.map((m) => m.closest(".td-badge")!);
    expect(badges.map((b) => b.classList.contains("td-badge--inside"))).toEqual([false, true]);
  });
});

describe("placing", () => {
  const dropAt = (ids: string[], x: number, y: number) => {
    act(() => useDrag.getState().start(ids, { x: 0, y: 0 }));
    fireEvent.pointerMove(window, { pointerId: 9, ...client(x, y) });
    fireEvent.pointerUp(window, { pointerId: 9, ...client(x, y) });
  };

  it("says how many photos found no empty frame, and names the step for those placed", () => {
    openWith([frame("f1", { x: 100, y: 100, w: 200, h: 200 }), frame("f2", { x: 400, y: 100, w: 200, h: 200 }, "a")]);
    render(
      <>
        <Stage measure={five} />
        <Toasts />
      </>,
    );
    const change = vi.spyOn(useBook.getState(), "change");
    dropAt(["x", "b", "c"], 150, 150);
    expect(book().spreads[2]!.frames.map((f) => f.photoId)).toEqual(["x", "a"]);
    expect(change).toHaveBeenCalledWith("Place photo", expect.any(Function));
    expect(screen.getByText("2 photos not placed: no empty frame")).toBeInTheDocument();
    dropAt(["d", "e"], 450, 150);
    expect(screen.getByText("1 photo not placed: no empty frame")).toBeInTheDocument();
  });
});

describe("the frame menu", () => {
  it("swaps a photo with the next and the previous in reading order on the spread", async () => {
    openWith([
      frame("f1", { x: 100, y: 100, w: 200, h: 200 }, "a"),
      frame("f2", { x: 400, y: 100, w: 200, h: 200 }),
      frame("f3", { x: 1000, y: 100, w: 200, h: 200 }, "c"),
    ]);
    render(<Stage measure={five} />);
    fireEvent.contextMenu(spreadEl(), client(150, 150));
    expect(screen.getByRole("menuitem", { name: /Swap with previous photo/ })).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(screen.getByRole("menuitem", { name: /Swap with next photo/ }));
    expect(book().spreads[2]!.frames.map((f) => f.photoId)).toEqual(["c", null, "a"]);
    fireEvent.contextMenu(spreadEl(), client(1050, 150));
    await userEvent.click(screen.getByRole("menuitem", { name: /Swap with previous photo/ }));
    expect(book().spreads[2]!.frames.map((f) => f.photoId)).toEqual(["a", null, "c"]);
  });

  it("names Delete for items, not a frame, when the selection holds a text box too", () => {
    const words = { id: "t1", rect: { x: 900, y: 100, w: 300, h: 100 }, text: "Hi", style: newBook("x", "premium-matte").settings.textStyle, role: "free" as const };
    openWith([frame("f1", { x: 100, y: 100, w: 200, h: 200 })], [words]);
    render(<Stage measure={five} />);
    act(() => useBook.getState().selectItems(["f1", "t1"]));
    fireEvent.contextMenu(spreadEl(), client(150, 150));
    expect(screen.getByRole("menuitem", { name: /Delete items/ })).toBeInTheDocument();
  });

  it("acts on the whole selection when the frame right-clicked is in it", async () => {
    openWith([frame("f1", { x: 100, y: 100, w: 200, h: 200 }, "a"), frame("f2", { x: 400, y: 100, w: 200, h: 200 }, "b")]);
    render(<Stage measure={five} />);
    act(() => useBook.getState().selectItems(["f1", "f2"]));
    fireEvent.contextMenu(spreadEl(), client(150, 150));
    await userEvent.click(screen.getByRole("menuitem", { name: /Remove photo/ }));
    expect(book().spreads[2]!.frames.map((f) => f.photoId)).toEqual([null, null]);
  });
});

describe("the pointer", () => {
  const down = (x: number, y: number, over: Record<string, unknown> = {}) =>
    fireEvent.pointerDown(spreadEl(), { button: 0, buttons: 1, pointerId: 1, isPrimary: true, ...client(x, y), ...over });
  const moveTo = (x: number, y: number, over: Record<string, unknown> = {}) =>
    fireEvent.pointerMove(window, { buttons: 1, pointerId: 1, isPrimary: true, altKey: true, ...client(x, y), ...over });

  it("opens no menu in the middle of a drag", () => {
    openWith([frame("f1", { x: 100, y: 100, w: 200, h: 200 }, "a")]);
    render(<Stage measure={five} />);
    down(150, 150);
    moveTo(200, 150);
    fireEvent.contextMenu(spreadEl(), client(200, 150));
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("follows only the pointer that pressed, and starts nothing for a second one", () => {
    openWith([frame("f1", { x: 100, y: 100, w: 200, h: 200 }, "a")]);
    render(<Stage measure={five} />);
    down(150, 150);
    down(150, 150, { pointerId: 2, isPrimary: false });
    moveTo(250, 150, { pointerId: 2 });
    fireEvent.pointerUp(window, { pointerId: 2, isPrimary: false, altKey: true, ...client(250, 150) });
    moveTo(200, 150);
    fireEvent.pointerUp(window, { pointerId: 1, isPrimary: true, altKey: true, ...client(200, 150) });
    expect(book().spreads[2]!.frames[0]!.rect.x).toBe(150);
  });

  it("ends a drag where it was last shown when a move comes with no button down (the release was missed)", () => {
    openWith([frame("f1", { x: 100, y: 100, w: 200, h: 200 }, "a")]);
    render(<Stage measure={five} />);
    down(150, 150);
    moveTo(200, 150);
    // The buttonless move is where the pointer came back, not where the drag was let go: it is not used.
    moveTo(260, 150, { buttons: 0 });
    expect(book().spreads[2]!.frames[0]!.rect.x).toBe(150);
    // Nothing follows the pointer after that.
    moveTo(400, 150);
    expect(book().spreads[2]!.frames[0]!.rect.x).toBe(150);
  });

  it("keeps touch and pen drags on the editor's spread from scrolling the page", () => {
    openWith([]);
    render(<Stage measure={five} />);
    expect(spreadEl()).toHaveClass("td-spread--editing");
    const css = readFileSync(resolve(__dirname, "SpreadView.css"), "utf8");
    expect(css).toMatch(/\.td-spread--editing\s*\{[^}]*touch-action:\s*none/);
  });

  it("shows the photo handle on the selected frame, not only on hover", () => {
    openWith([frame("f1", { x: 100, y: 100, w: 200, h: 200 }, "a")]);
    render(<Stage measure={five} />);
    act(() => useBook.getState().selectItems(["f1"]));
    expect(document.querySelector(".td-frame--selected .td-frame__grip")).not.toBeNull();
    const css = readFileSync(resolve(__dirname, "SpreadView.css"), "utf8");
    expect(css).toMatch(/\.td-frame--selected \.td-frame__grip\s*\{[^}]*opacity:\s*1/);
  });
});

describe("photos and text boxes", () => {
  const gripDrag = (frameId: string, from: [number, number], to: [number, number]) => {
    const grip = document.querySelector(`[data-frame-id='${frameId}'] [data-photo-handle]`) as HTMLElement;
    fireEvent.pointerDown(grip, { button: 0, buttons: 1, pointerId: 1, isPrimary: true, ...client(...from) });
    fireEvent.pointerMove(window, { buttons: 1, pointerId: 1, isPrimary: true, ...client(from[0] + 50, from[1]) });
    fireEvent.pointerUp(window, { pointerId: 1, isPrimary: true, ...client(...to) });
  };
  const apart = (a: Frame["rect"], b: Frame["rect"]) => a.x + a.w <= b.x || a.x >= b.x + b.w || a.y + a.h <= b.y || a.y >= b.y + b.h;
  const text = (rect: Frame["rect"]) => ({ id: "t1", rect, text: "Words", style: newBook("x", "premium-matte").settings.textStyle, role: "free" as const });

  it("moves a frame's photo dragged by its grip onto a text box to new frame beside the box, not over it", () => {
    const box = { x: 300, y: 400, w: 200, h: 60 };
    openWith([frame("f1", { x: 100, y: 100, w: 150, h: 150 }, "a")], [text(box)]);
    render(<Stage measure={five} />);
    gripDrag("f1", [110, 110], [400, 430]);
    const frames = book().spreads[2]!.frames;
    expect(frames).toHaveLength(2);
    expect(frames[1]!.photoId).toBe("a");
    expect(apart(frames[1]!.rect, box)).toBe(true);
  });

  it("keeps every new frame off a text box when several photos land beside it", () => {
    const box = { x: 300, y: 700, w: 200, h: 60 };
    openWith([], [text(box)]);
    render(<Stage measure={five} />);
    act(() => useDrag.getState().start(["a", "b", "c", "d"], { x: 0, y: 0 }));
    fireEvent.pointerMove(window, { pointerId: 9, ...client(400, 730) });
    fireEvent.pointerUp(window, { pointerId: 9, ...client(400, 730) });
    const frames = book().spreads[2]!.frames;
    expect(frames).toHaveLength(4);
    expect(frames.map((f) => apart(f.rect, box))).toEqual([true, true, true, true]);
  });

  it("swaps with the frame under a grip drop, even inside a narrow gap's wider band", () => {
    openWith([
      frame("f1", { x: 36, y: 36, w: 200, h: 200 }, "a"),
      frame("f2", { x: 245, y: 36, w: 200, h: 200 }, "b"),
      frame("f3", { x: 36, y: 245, w: 200, h: 200 }, "c"),
    ]);
    render(<Stage measure={five} />);
    // 246 is 1 pt inside f2, and inside the 12 px band about the 9 pt gap.
    gripDrag("f3", [46, 255], [246, 100]);
    expect(book().spreads[2]!.frames.map((f) => f.photoId)).toEqual(["a", "c", "b"]);
  });
});

describe("live drags", () => {
  it("draw at most once an animation frame", () => {
    const queued: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => queued.push(cb));
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
    openWith([frame("f1", { x: 100, y: 100, w: 200, h: 200 })]);
    render(<Stage measure={five} />);
    const left = () => (document.querySelector("[data-frame-id='f1']") as HTMLElement).style.left;
    fireEvent.pointerDown(spreadEl(), { button: 0, buttons: 1, pointerId: 1, isPrimary: true, ...client(150, 150) });
    for (const x of [200, 220, 250]) fireEvent.pointerMove(window, { buttons: 1, pointerId: 1, isPrimary: true, altKey: true, ...client(x, 150) });
    expect(queued).toHaveLength(1);
    expect(left()).toBe("100px");
    act(() => queued.shift()!(0));
    expect(left()).toBe("200px");
    fireEvent.pointerUp(window, { pointerId: 1, isPrimary: true, altKey: true, ...client(250, 150) });
  });
});
