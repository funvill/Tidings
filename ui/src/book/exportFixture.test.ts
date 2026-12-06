import { mkdirSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { newBook, pageCount, type Book, type Frame, type TextBox } from './model';
import { blurbPagesJob, plainJob, type PrintContext } from './printList';
import type { Measure } from './textLayout';

// A small fixture book exported through the real print list builders. With
// TIDINGS_EXPORT_BOOK_DIR set it also writes the jobs as JSON for the Rust
// side's `exports_the_fixture_book_both_ways` (src-tauri/tests/export.rs),
// which puts them through the real writer and `verify_pdf`.
//
// The photos are `p1`..`p4`, sized as `write_test_photos` makes photos 1 to 4
// (900 × 600, 600 × 900, 1800 × 600, 600 × 900); the Rust test swaps each id
// for the one the book gives that file. Line breaks come from this stand-in
// measure (half the size per character), not the canvas in the book fonts.
const measure: Measure = (text, style) => text.length * style.size * 0.5;

const sizes: [string, number, number][] = [
  ['p1', 900, 600],
  ['p2', 600, 900],
  ['p3', 1800, 600],
  ['p4', 600, 900],
];
const ctx: PrintContext = { photos: new Map(sizes.map(([id, width, height]) => [id, { id, width, height }])), measure };

function frame(photoId: string, x: number, y: number, w: number, h: number, caption = ''): Frame {
  return { id: crypto.randomUUID(), rect: { x, y, w, h }, photoId, crop: null, caption, border: null };
}

function textBox(text: string, x: number, y: number, w: number, h: number, black = true): TextBox {
  return {
    id: crypto.randomUUID(),
    rect: { x, y, w, h },
    text,
    style: { family: 'Inter', bold: false, size: 14, color: black ? { kind: 'black' } : { kind: 'srgb', r: 180, g: 40, b: 30 }, align: 'left' },
    role: 'free',
  };
}

/** 20 pages: a captioned photo on page 1, a panorama across pages 2 and 3, a black page 4 with text, a coloured caption on page 5. */
function fixtureBook(): Book {
  const book = newBook('Fixture: Kyoto & Nara, été 2026', 'premium-matte');
  const s = book.spreads;
  s[0]!.frames.push(frame('p1', 846 + 100, 100, 600, 400, 'Fushimi Inari, early morning'));
  s[1]!.frames.push(frame('p3', -9, 200, 1710, 570));
  s[2]!.paper.left = { kind: 'black' };
  s[2]!.frames.push(frame('p2', 100, 100, 400, 600));
  s[2]!.texts.push(textBox('A long line of text that the stand-in measure breaks over more than one line.', 520, 100, 280, 200));
  s[2]!.frames.push(frame('p4', 846 + 200, 100, 400, 600, 'Nara deer'));
  s[2]!.texts.push(textBox('Red words', 846 + 200, 750, 300, 40, false));
  return book;
}

describe('the export fixture book', () => {
  it('makes 20 Blurb pages and 20 plain ones with bleed', () => {
    const book = fixtureBook();
    expect(blurbPagesJob(book, ctx).pages).toHaveLength(pageCount(book));
    const plain = plainJob(book, ctx, { bleed: true, marks: true, covers: false });
    expect(plain.pages).toHaveLength(20);
    expect(JSON.stringify(plain)).not.toMatch(/BlackInk|RichBlack/);
    expect(JSON.stringify(blurbPagesJob(book, ctx))).toMatch(/RichBlack/);
  });
});

// Not a test: writes the jobs for the Rust side.
it.skipIf(!process.env.TIDINGS_EXPORT_BOOK_DIR)('writes the fixture jobs as JSON for the Rust side', () => {
  const dir = process.env.TIDINGS_EXPORT_BOOK_DIR!.replaceAll('\\', '/');
  const book = fixtureBook();
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/blurb.json`, JSON.stringify(blurbPagesJob(book, ctx)));
  writeFileSync(`${dir}/plain.json`, JSON.stringify(plainJob(book, ctx, { bleed: true, marks: true, covers: false })));
});
