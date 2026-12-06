import { describe, expect, it } from "vitest";
import { addFrame } from "../book/edit";
import { newBook, type Book } from "../book/model";
import { cancel, current, IDLE, move, moveDrag, press, release, resizeDrag, SNAP_PX } from "./pointer";

const at = (x: number, y: number) => ({ x, y });

describe("the pointer machine", () => {
  it("counts a press and release that moved under 4 px as a click, not a drag", () => {
    let p = press({ kind: "item", id: "f1", shift: false }, at(10, 10), 1, ["f1"]);
    expect(p.mode).toBe("pressed");
    p = move(p, at(12, 12));
    expect(p.mode).toBe("pressed");
    expect(current(p)).toBeNull();
    const { pointer, outcome } = release(p, at(13, 11));
    expect(pointer).toEqual(IDLE);
    expect(outcome).toEqual({ kind: "click", press: { kind: "item", id: "f1", shift: false } });
  });

  it("starts a drag at 4 px and ends a move drag in one commit with the total dx and dy", () => {
    let p = press({ kind: "item", id: "f1", shift: false }, at(10, 10), 2, ["f1", "t1"]);
    p = move(p, at(14, 10));
    expect(p.mode).toBe("dragging-move");
    p = move(p, at(30, 0));
    p = move(p, at(50, 30));
    const { outcome } = release(p, at(50, 30));
    // Screen pixels over the zoom: points.
    expect(outcome).toEqual({ kind: "move", ids: ["f1", "t1"], dx: 20, dy: 10, snap: true });
  });

  it("turns snapping off while Alt is held", () => {
    let p = press({ kind: "item", id: "f1", shift: false }, at(0, 0), 1, ["f1"]);
    p = move(p, at(40, 0), true);
    expect(current(p)).toMatchObject({ kind: "move", snap: false });
    expect(release(p, at(40, 0), true).outcome).toMatchObject({ kind: "move", snap: false });
  });

  it("cancels a drag on Escape with no commit", () => {
    let p = press({ kind: "item", id: "f1", shift: false }, at(0, 0), 1, ["f1"]);
    p = move(p, at(40, 0));
    const { pointer, outcome } = cancel(p);
    expect(pointer).toEqual(IDLE);
    expect(outcome).toBeNull();
  });

  it("makes a resize from a handle, a box from paper and a photo drag from the photo handle", () => {
    const drag = (pressed: Parameters<typeof press>[0]) =>
      release(move(press(pressed, at(0, 0), 1), at(10, 20)), at(10, 20)).outcome;
    expect(drag({ kind: "handle", id: "f1", handle: "se" })).toEqual({ kind: "resize", id: "f1", handle: "se", dx: 10, dy: 20, snap: true });
    expect(drag({ kind: "paper", shift: true })).toEqual({ kind: "box", start: at(0, 0), end: at(10, 20), add: true });
    expect(drag({ kind: "photo", frameId: "f1" })).toEqual({ kind: "photo", frameId: "f1", at: at(10, 20) });
  });

  it("ignores moves and releases when idle", () => {
    expect(move(IDLE, at(50, 50))).toEqual(IDLE);
    expect(release(IDLE, at(50, 50)).outcome).toBeNull();
  });
});

function bookWith(rects: { x: number; y: number; w: number; h: number }[]): { book: Book; ids: string[] } {
  const book = newBook("t", "premium-matte");
  const ids = rects.map((r) => addFrame(book, book.spreads[2]!.id, r, null));
  return { book, ids };
}

describe("snapping a drag", () => {
  it("snaps a moved frame's edge to a neighbour within 6 screen pixels, and draws the line", () => {
    const { book, ids } = bookWith([
      { x: 100, y: 100, w: 100, h: 100 },
      { x: 300, y: 400, w: 100, h: 100 },
    ]);
    // At zoom 2, 6 screen pixels are 3 points: a move of 197 lands 3 short of x = 300.
    const tol = SNAP_PX / 2;
    const snapped = moveDrag(book, 2, [ids[0]!], 97, 37, true, tol);
    expect(snapped.dx).toBe(100);
    expect(snapped.lines.some((l) => l.axis === "x" && l.at === 300)).toBe(true);
    const free = moveDrag(book, 2, [ids[0]!], 97, 37, false, tol);
    expect(free).toEqual({ dx: 97, dy: 37, lines: [] });
  });

  it("snaps the edge a handle drags, and turns the snapped rect back into the handle's move", () => {
    const { book, ids } = bookWith([
      { x: 100, y: 100, w: 100, h: 100 },
      { x: 300, y: 100, w: 100, h: 100 },
    ]);
    const r = resizeDrag(book, 2, ids[0]!, "e", 98, 0, true, 3);
    expect(r.dx).toBe(100);
    expect(r.lines).toHaveLength(1);
    expect(resizeDrag(book, 2, ids[0]!, "e", 98, 0, false, 3)).toEqual({ dx: 98, dy: 0, lines: [] });
  });
});
