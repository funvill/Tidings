import { describe, expect, it } from "vitest";
import { clientToSpread, spreadToClient } from "./geometry";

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
