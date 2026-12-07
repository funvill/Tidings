import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { newBook, pageCount, type Book, type Frame, type TextBox } from './model';
import { coverDesign, spineTextBox } from './cover';
import { blurbCoverJob, blurbPagesJob, plainJob, type PrintContext } from './printList';
import type { Measure } from './textLayout';

// A small fixture book exported through the real print list builders. Its
// jobs are committed as JSON in src-tauri/tests/fixtures/export, which the
// Rust side's `exports_the_fixture_book_both_ways` (src-tauri/tests/export.rs)
// puts through the real writer and `verify_pdf` on every gate. The test below
// fails when the committed files are no longer what the builders make; run it
// with TIDINGS_UPDATE_FIXTURES=1 to write them again.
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

// Fixed ids, so the committed jobs do not change from run to run.
let nextId = 0;
const id = () => `fixture-${++nextId}`;

function frame(photoId: string, x: number, y: number, w: number, h: number, caption = ''): Frame {
  return { id: id(), rect: { x, y, w, h }, photoId, crop: null, caption, border: null };
}

function textBox(text: string, x: number, y: number, w: number, h: number, black = true): TextBox {
  return {
    id: id(),
    rect: { x, y, w, h },
    text,
    style: { family: 'Inter', bold: false, size: 14, color: black ? { kind: 'black' } : { kind: 'srgb', r: 180, g: 40, b: 30 }, align: 'left' },
    role: 'free',
  };
}

/** 20 pages: a captioned photo on page 1, a panorama across pages 2 and 3, a black page 4 with text, a coloured caption on page 5. */
function fixtureBook(): Book {
  nextId = 0;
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

const fixtures = resolve(import.meta.dirname, '../../../src-tauri/tests/fixtures/export');

function fixtureJobs(): Record<string, string> {
  const book = fixtureBook();
  const json = (job: unknown) => `${JSON.stringify(job, null, 2)}\n`;
  return {
    'blurb.json': json(blurbPagesJob(book, ctx)),
    'plain.json': json(plainJob(book, ctx, { bleed: true, marks: true, covers: false })),
    'cover.json': json(blurbCoverJob(fixtureCoverBook(), ctx)),
  };
}

/**
 * The fixture book with a cover: a photo wrapping the whole sheet, the title
 * on the front, a line on the back and the title down the spine. The spine is
 * typed in at 41 pt (20 pages alone give 33 pt, too narrow for text).
 */
function fixtureCoverBook(): Book {
  const book = fixtureBook();
  book.settings.spineOverride = 41;
  book.cover = coverDesign('wrap-photo', book);
  book.cover.frames = book.cover.frames.map((f) => ({ ...f, id: id(), photoId: 'p3' }));
  book.cover.texts = book.cover.texts.map((t) => ({ ...t, id: id() }));
  const back = textBox('Made with Tidings', 100, 760, 400, 40);
  back.style = { ...back.style, color: { kind: 'white' } };
  book.cover.texts.push(back, { ...spineTextBox(book, 41), id: id() });
  return book;
}

describe('the fixture cover', () => {
  it('is one 1801 × 918 page with the title turned down the spine', () => {
    const job = blurbCoverJob(fixtureCoverBook(), ctx);
    expect(job.pages).toHaveLength(1);
    expect([job.pages[0]!.width, job.pages[0]!.height]).toEqual([1801, 918]);
    const turned = job.pages[0]!.items.flatMap((it) => ('TextLine' in it && it.TextLine.rotate === 'Clockwise90' ? [it.TextLine.text] : []));
    expect(turned).toEqual(['Fixture: Kyoto & Nara, été 2026']);
  });
});

describe('the committed fixture jobs', () => {
  it('are what the print list builders make now', () => {
    const jobs = fixtureJobs();
    if (process.env.TIDINGS_UPDATE_FIXTURES) {
      mkdirSync(fixtures, { recursive: true });
      for (const [name, json] of Object.entries(jobs)) writeFileSync(resolve(fixtures, name), json);
    }
    for (const [name, json] of Object.entries(jobs)) {
      const path = resolve(fixtures, name);
      expect(existsSync(path), `${name} is missing; run with TIDINGS_UPDATE_FIXTURES=1`).toBe(true);
      const committed = readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
      expect(committed, `${name} is stale; run with TIDINGS_UPDATE_FIXTURES=1`).toBe(json);
    }
  });
});
