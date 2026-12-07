import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { declarations, firstBlock, read, srcDir, tokenFile } from "../test/sources";
import { GAP, PAD, TILE_MIN, gridLayout, scrollToShow, tileOrigin, visibleRange } from "./gridLayout";

describe("the library grid's numbers", () => {
  const tokens = declarations(firstBlock(read(tokenFile)));
  const px = (name: string) => Number(/^(\d+)px$/.exec(tokens.get(name) ?? "")?.[1]);

  it("match the tokens they stand for", () => {
    expect(GAP).toBe(px("--space-3"));
    expect(PAD).toBe(px("--space-3"));
    expect(TILE_MIN).toBe(px("--size-tile-min"));
  });

  it("draw the selection ring at the token's width, not a literal size", () => {
    const css = read(join(srcDir, "library", "Library.css"));
    const rule = /\.td-tile--selected \.td-tile__outline \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(rule).toMatch(/outline: var\(--size-select\) solid var\(--select\)/);
    expect(rule).not.toMatch(/\d+px/);
  });
});

describe("the library grid's layout", () => {
  it("fits as many tiles of at least 96 px as the width allows, squares filling the row", () => {
    const l = gridLayout(280, 10);
    expect(l.columns).toBe(2);
    expect(l.side).toBe(128); // (280 - 2 * 8 - 8) / 2
    expect(l.rows).toBe(5);
    expect(l.height).toBe(8 + 5 * 128 + 4 * 8 + 8);
    expect(gridLayout(500, 10).columns).toBe(4);
    expect(gridLayout(40, 10).columns).toBe(1);
  });

  it("places a tile by its row and column", () => {
    const l = gridLayout(280, 10);
    expect(tileOrigin(l, 0)).toEqual({ x: 8, y: 8 });
    expect(tileOrigin(l, 3)).toEqual({ x: 8 + 128 + 8, y: 8 + 136 });
  });

  it("keeps only the rows in view, and two either side", () => {
    const l = gridLayout(280, 1000); // 500 rows of 136 px
    expect(visibleRange(l, 0, 600)).toEqual({ first: 0, last: 2 * (5 + 2) - 1 });
    const { first, last } = visibleRange(l, 136 * 100, 600);
    expect(first).toBe(2 * 97);
    expect(last).toBe(2 * 107 - 1);
    expect(visibleRange(gridLayout(280, 0), 0, 600)).toEqual({ first: 0, last: -1 });
  });

  it("scrolls only as far as needed to show a tile", () => {
    const l = gridLayout(280, 1000);
    expect(scrollToShow(l, 0, 0, 600)).toBe(0);
    expect(scrollToShow(l, 40, 0, 600)).toBe(8 + 20 * 136 + 128 + 8 - 600);
    expect(scrollToShow(l, 0, 5000, 600)).toBe(0);
  });
});
