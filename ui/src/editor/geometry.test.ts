import { describe, expect, it } from "vitest";
import { addFrame, addTextBox } from "../book/edit";
import { newBook, type Book } from "../book/model";
import { clientToSpread, dropTargetAt, gapAt, hitTest, itemsIn, newFrameRect, sideAt, spreadToClient } from "./geometry";

describe("clientToSpread", () => {
  it("takes away the spread's place on screen, then the zoom, then the bleed margin", () => {
    // The spread drawn at (40, 30) at zoom 0.5: the trim corner is 4.5 px further in.
    expect(clientToSpread({ x: 44.5, y: 34.5 }, { left: 40, top: 30 }, 0.5)).toEqual({ x: 0, y: 0 });
    expect(clientToSpread({ x: 144.5, y: 84.5 }, { left: 40, top: 30 }, 0.5)).toEqual({ x: 200, y: 100 });
  });

  it("follows the stage's scroll, which moves the spread's client rect", () => {
    // Scrolled 300 px right and 120 down, the same spread starts at (-260, -90).
    const scrolled = { left: 40 - 300, top: 30 - 120 };
    expect(clientToSpread({ x: 144.5 - 300, y: 84.5 - 120 }, scrolled, 0.5)).toEqual({ x: 200, y: 100 });
  });

  it("is undone by spreadToClient", () => {
    const box = { left: 12, top: -40 };
    const pt = clientToSpread({ x: 333, y: 222 }, box, 1.75);
    const back = spreadToClient(pt, box, 1.75);
    expect(back.x).toBeCloseTo(333, 9);
    expect(back.y).toBeCloseTo(222, 9);
  });
});

const R = (x: number, y: number, w = 200, h = 200) => ({ x, y, w, h });

function spreadWith(rects: ReturnType<typeof R>[], index = 2): { book: Book; ids: string[] } {
  const book = newBook("t", "premium-matte");
  const ids = rects.map((r) => addFrame(book, book.spreads[index]!.id, r, null));
  return { book, ids };
}

describe("hitTest", () => {
  it("finds the topmost item under a point, text boxes above frames, later above earlier", () => {
    const { book, ids } = spreadWith([R(100, 100), R(150, 150)]);
    const t = addTextBox(book, book.spreads[2]!.id, R(180, 180, 50, 50));
    expect(hitTest(book, 2, { x: 120, y: 120 })).toEqual({ kind: "frame", id: ids[0] });
    expect(hitTest(book, 2, { x: 160, y: 160 })).toEqual({ kind: "frame", id: ids[1] });
    expect(hitTest(book, 2, { x: 200, y: 200 })).toEqual({ kind: "text", id: t });
  });

  it("calls the rest of a page, bleed included, paper; beyond it is outside", () => {
    const { book } = spreadWith([]);
    expect(hitTest(book, 2, { x: 500, y: 500 })).toEqual({ kind: "paper", side: "left" });
    expect(hitTest(book, 2, { x: 900, y: -5 })).toEqual({ kind: "paper", side: "right" });
    expect(hitTest(book, 2, { x: 900, y: -20 })).toEqual({ kind: "outside" });
    // The first spread has no left page.
    expect(sideAt(book, 0, { x: 500, y: 500 })).toBeNull();
    expect(hitTest(book, 0, { x: 500, y: 500 })).toEqual({ kind: "outside" });
  });
});

describe("gapAt and dropTargetAt", () => {
  it("finds the gap between two frames on a page, with the index the photo goes in at", () => {
    // Two in a row, one under them: reading order is 0, 1, 2.
    const { book, ids } = spreadWith([R(36, 36), R(245, 36), R(36, 245)]);
    const between = gapAt(book, 2, { x: 240, y: 100 }, 12);
    expect(between).toEqual({ side: "left", index: 1, rect: { x: 236, y: 36, w: 9, h: 200 } });
    const under = gapAt(book, 2, { x: 100, y: 240 }, 12);
    expect(under).toEqual({ side: "left", index: 2, rect: { x: 36, y: 236, w: 200, h: 9 } });
    expect(gapAt(book, 2, { x: 600, y: 600 }, 12)).toBeNull();
    expect(dropTargetAt(book, 2, { x: 100, y: 100 }, 12)).toEqual({ kind: "frame", id: ids[0] });
    expect(dropTargetAt(book, 2, { x: 240, y: 100 }, 12)).toMatchObject({ kind: "gap", index: 1 });
    expect(dropTargetAt(book, 2, { x: 600, y: 600 }, 12)).toEqual({ kind: "paper", side: "left" });
    expect(dropTargetAt(book, 2, { x: 600, y: -100 }, 12)).toBeNull();
  });

  it("finds no gap wider than the reach", () => {
    const { book } = spreadWith([R(36, 36), R(300, 36)]);
    expect(gapAt(book, 2, { x: 260, y: 100 }, 12)).toBeNull();
  });

  it("takes a narrow gap from a band at least as wide as asked, about its middle", () => {
    // A 9 pt gap from 236 to 245; asked for 24 pt, the band is 228.5 to 252.5.
    const { book, ids } = spreadWith([R(36, 36), R(245, 36), R(36, 245)]);
    expect(dropTargetAt(book, 2, { x: 230, y: 100 }, 12, 24)).toMatchObject({ kind: "gap", index: 1 });
    expect(dropTargetAt(book, 2, { x: 251, y: 100 }, 12, 24)).toMatchObject({ kind: "gap", index: 1 });
    expect(dropTargetAt(book, 2, { x: 226, y: 100 }, 12, 24)).toEqual({ kind: "frame", id: ids[0] });
    // With no band asked for, only the gap itself.
    expect(dropTargetAt(book, 2, { x: 230, y: 100 }, 12)).toEqual({ kind: "frame", id: ids[0] });
  });

  it("drops on the frame under a text box, or on the paper beside the box, never on the box", () => {
    const { book, ids } = spreadWith([R(100, 100)]);
    const spread = book.spreads[2]!;
    addTextBox(book, spread.id, R(150, 150, 100, 40));
    addTextBox(book, spread.id, R(300, 400, 200, 60));
    expect(dropTargetAt(book, 2, { x: 160, y: 160 }, 12)).toEqual({ kind: "frame", id: ids[0] });
    const beside = dropTargetAt(book, 2, { x: 400, y: 430 }, 12);
    expect(beside).toMatchObject({ kind: "paper", side: "left" });
    // A new frame there, a third of a page on its long side, keeps off the box.
    const at = (beside as { at: { x: number; y: number } }).at;
    const made = newFrameRect(null, at);
    const box = R(300, 400, 200, 60);
    const apart = made.x + made.w <= box.x || made.x >= box.x + box.w || made.y + made.h <= box.y || made.y >= box.y + box.h;
    expect(apart).toBe(true);
  });
});

describe("itemsIn and newFrameRect", () => {
  it("lists every item a box touches", () => {
    const { book, ids } = spreadWith([R(100, 100), R(400, 100), R(100, 500)]);
    expect(itemsIn(book, 2, { x: 250, y: 50, w: 200, h: 100 })).toEqual([ids[0], ids[1]]);
  });

  it("makes a new frame a third of a page on its long side, the photo's shape, centred on the point", () => {
    expect(newFrameRect({ width: 600, height: 400 }, { x: 400, y: 300 })).toEqual({ x: 259, y: 206, w: 282, h: 188 });
    expect(newFrameRect(null, { x: 400, y: 300 })).toEqual({ x: 259, y: 159, w: 282, h: 282 });
  });
});
