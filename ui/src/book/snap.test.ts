import { describe, expect, it } from 'vitest';
import { newBook } from './model';
import { pageGuides, snapMove, snapResize } from './snap';

const none = { xs: [], ys: [] };

describe('snapMove', () => {
  const other = { x: 100, y: 100, w: 200, h: 100 };

  it('aligns a left edge within tolerance and draws one line', () => {
    const moving = { x: 104, y: 400, w: 50, h: 50 };
    const r = snapMove(moving, [other], none, 6);
    expect(r.dx).toBe(-4);
    expect(r.dy).toBe(0);
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0]?.axis).toBe('x');
    expect(r.lines[0]?.at).toBe(100);
  });

  it('does nothing outside tolerance', () => {
    const r = snapMove({ x: 120, y: 400, w: 50, h: 50 }, [other], none, 6);
    expect(r).toEqual({ dx: 0, dy: 0, lines: [] });
  });

  it('snaps the centre to the fold', () => {
    // centre at 850, fold at 846
    const r = snapMove({ x: 800, y: 400, w: 100, h: 50 }, [], { xs: [846], ys: [] }, 6);
    expect(r.dx).toBe(-4);
    expect(r.lines[0]).toMatchObject({ axis: 'x', at: 846 });
  });

  it('snaps on both axes and takes the nearer candidate', () => {
    const r = snapMove({ x: 103, y: 98, w: 50, h: 50 }, [other], none, 6);
    expect(r.dx).toBe(-3);
    expect(r.dy).toBe(2);
    expect(r.lines).toHaveLength(2);
  });
});

describe('snapResize', () => {
  it('moves only the dragged edge', () => {
    const rect = { x: 300, y: 300, w: 98, h: 100 };
    const r = snapResize(rect, 'e', [{ x: 400, y: 0, w: 50, h: 50 }], none, 6);
    expect(r.rect).toEqual({ x: 300, y: 300, w: 100, h: 100 });
    expect(r.lines).toHaveLength(1);
  });

  it('snaps the west edge to a guide, keeping the right edge', () => {
    const r = snapResize({ x: 53, y: 10, w: 100, h: 50 }, 'w', [], { xs: [50], ys: [] }, 6);
    expect(r.rect.x).toBe(50);
    expect(r.rect.x + r.rect.w).toBe(153);
  });

  it('does not snap below 18 pt', () => {
    const r = snapResize({ x: 100, y: 10, w: 20, h: 50 }, 'e', [], { xs: [116], ys: [] }, 6);
    expect(r.rect.w).toBe(20);
    expect(r.lines).toEqual([]);
  });

  it('leaves a rect alone out of tolerance', () => {
    const rect = { x: 0, y: 0, w: 100, h: 100 };
    expect(snapResize(rect, 'se', [], { xs: [500], ys: [500] }, 6)).toEqual({ rect, lines: [] });
  });
});

describe('pageGuides', () => {
  it('has trim, margins, page centres and the fold on a middle spread', () => {
    const book = newBook('t', 'premium-matte');
    const g = pageGuides(3, book);
    expect(g.xs).toEqual([0, 36, 423, 810, 846, 882, 1269, 1656, 1692]);
    expect(g.ys).toEqual([0, 36, 423, 810, 846]);
  });

  it('has only the right page on the first spread', () => {
    const g = pageGuides(0, newBook('t', 'premium-matte'));
    expect(g.xs).toEqual([846, 882, 1269, 1656, 1692]);
  });

  it('has only the left page on the last spread', () => {
    const book = newBook('t', 'premium-matte');
    const g = pageGuides(book.spreads.length - 1, book);
    expect(g.xs).toEqual([0, 36, 423, 810, 846]);
  });
});
