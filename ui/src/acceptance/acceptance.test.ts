import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { PhotoRecord } from '../api/bindings/PhotoRecord';
import type { PrintJob } from '../api/bindings/PrintJob';
import { maxPages, pageCountProblem } from '../book/blurb';
import { printedDpi, LOW_DPI_ERROR, LOW_DPI_WARN } from '../book/dpi';
import { DEFAULT_DRAFT, type DraftOptions, type DraftPhoto } from '../book/draft';
import { bookSpine } from '../book/cover';
import { draftOptionsOf, startAgain } from '../book/draftUpdate';
import { BUILT_IN_LAYOUTS } from '../book/layouts';
import { newBook, pageCount, usedPhotoIds, type Book } from '../book/model';
import { blurbCoverJob, blurbPagesJob, plainJob, printedFrame, type PrintContext } from '../book/printList';
import type { Measure } from '../book/textLayout';
import { coverForRun } from './coverStep';

// Step 2 of the owner's acceptance test (docs/acceptance.md): the book made
// from the photos step 1 imported, with the page's own code, and its two
// print jobs written for step 3. Skipped, loudly, unless TIDINGS_ACCEPT_OUT
// (and TIDINGS_ACCEPT_PHOTOS, so the three steps share one set of variables)
// are set; it never runs in the gate.

const OUT = process.env.TIDINGS_ACCEPT_OUT ?? '';
const enabled = OUT !== '' && (process.env.TIDINGS_ACCEPT_PHOTOS ?? '') !== '';

if (!enabled) {
  process.stdout.write('\n*** ACCEPTANCE STEP 2 SKIPPED: TIDINGS_ACCEPT_PHOTOS and TIDINGS_ACCEPT_OUT are not set. See docs/acceptance.md. ***\n\n');
}

// ------------------------------------------------------------ font metrics

// The app measures text on a canvas in the book fonts, which Node has not
// got. This reads the same font files' advance widths (cmap and hmtx), so
// line breaks use the real fonts' metrics; it does not apply kerning, as
// the canvas and the PDF writer do, so lines may differ by a hair.

const FONT_FILES: Record<string, string> = {
  Inter: 'Inter',
  'Source Serif 4': 'SourceSerif4',
  Caveat: 'Caveat',
};

interface Metrics {
  unitsPerEm: number;
  advance(codePoint: number): number;
}

function readFont(path: string): Metrics {
  const buf = readFileSync(path);
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const tables = new Map<string, number>();
  const count = view.getUint16(4);
  for (let i = 0; i < count; i++) {
    const at = 12 + 16 * i;
    tables.set(buf.toString('latin1', at, at + 4), view.getUint32(at + 8));
  }
  const table = (tag: string): number => {
    const at = tables.get(tag);
    if (at === undefined) throw new Error(`${path} has no ${tag} table`);
    return at;
  };
  const unitsPerEm = view.getUint16(table('head') + 18);
  const hMetrics = view.getUint16(table('hhea') + 34);
  const hmtx = table('hmtx');
  const advanceOf = (glyph: number) => view.getUint16(hmtx + 4 * Math.min(glyph, hMetrics - 1));

  const cmap = table('cmap');
  let format4 = -1;
  let format12 = -1;
  for (let i = 0; i < view.getUint16(cmap + 2); i++) {
    const rec = cmap + 4 + 8 * i;
    const platform = view.getUint16(rec);
    const encoding = view.getUint16(rec + 2);
    const sub = cmap + view.getUint32(rec + 4);
    const format = view.getUint16(sub);
    if (format === 12 && (platform === 3 || platform === 0)) format12 = sub;
    if (format === 4 && ((platform === 3 && encoding === 1) || platform === 0)) format4 = sub;
  }
  const glyphOf = (cp: number): number => {
    if (format12 >= 0) {
      const groups = view.getUint32(format12 + 12);
      for (let g = 0; g < groups; g++) {
        const at = format12 + 16 + 12 * g;
        const start = view.getUint32(at);
        if (cp >= start && cp <= view.getUint32(at + 4)) return view.getUint32(at + 8) + (cp - start);
      }
      return 0;
    }
    if (format4 < 0 || cp > 0xffff) return 0;
    const segs = view.getUint16(format4 + 6) / 2;
    const ends = format4 + 14;
    const starts = ends + 2 * segs + 2;
    const deltas = starts + 2 * segs;
    const ranges = deltas + 2 * segs;
    for (let s = 0; s < segs; s++) {
      if (cp > view.getUint16(ends + 2 * s)) continue;
      const start = view.getUint16(starts + 2 * s);
      if (cp < start) return 0;
      const delta = view.getUint16(deltas + 2 * s);
      const range = view.getUint16(ranges + 2 * s);
      if (range === 0) return (cp + delta) & 0xffff;
      const g = view.getUint16(ranges + 2 * s + range + 2 * (cp - start));
      return g === 0 ? 0 : (g + delta) & 0xffff;
    }
    return 0;
  };
  return { unitsPerEm, advance: (cp) => advanceOf(glyphOf(cp)) };
}

const fontsDir = resolve(import.meta.dirname, '../../../resources/fonts');
const fonts = new Map<string, Metrics>();

/** A Measure from the book fonts' own advance widths. */
const fontMeasure: Measure = (text, style) => {
  const key = `${FONT_FILES[style.family] ?? 'Inter'}-${style.bold ? 'Bold' : 'Regular'}`;
  let font = fonts.get(key);
  if (font === undefined) {
    font = readFont(resolve(fontsDir, `${key}.ttf`));
    fonts.set(key, font);
  }
  let units = 0;
  for (const ch of text) units += font.advance(ch.codePointAt(0) ?? 0);
  return (units / font.unitsPerEm) * style.size;
};

// -------------------------------------------------------------- the book

/** A library photo as the draft reads it: the Draft panel's own mapping (editor/draftState.ts draftPhoto). */
function draftPhoto(p: PhotoRecord): DraftPhoto {
  return { id: p.id, width: p.width, height: p.height, taken: p.taken, favourite: p.favourite, title: p.info.title, place: p.info.place };
}

/** The Draft panel's "Make the draft" (editor/draftState.ts runDraft), without the store and toasts. */
function makeTheDraft(book: Book, photos: DraftPhoto[]): Book {
  const settings: DraftOptions = { ...DEFAULT_DRAFT, seed: draftOptionsOf(book).seed };
  const withOptions: Book = { ...book, draft: settings };
  const next = startAgain(withOptions, photos, BUILT_IN_LAYOUTS, settings);
  return { ...book, spreads: next.spreads, draft: next.draft };
}

function tally(values: number[]): string {
  const counts = new Map<number, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([k, n]) => `${k}: ${n}`)
    .join(', ');
}

/** Distinct photos on each page of a job (a photo across the fold counts on both pages). */
function photosPerPage(job: PrintJob): number[] {
  return job.pages.map((p) => new Set(p.items.flatMap((it) => ('Photo' in it ? [it.Photo.path] : []))).size);
}

/** Photo items whose crop, in pixels, is not the shape of the rect they are drawn in, or reaches outside the photo. */
function stretched(job: PrintJob, sizes: Map<string, PhotoRecord>): string[] {
  const bad: string[] = [];
  job.pages.forEach((page, n) => {
    for (const it of page.items) {
      if (!('Photo' in it)) continue;
      const { path, crop, rect } = it.Photo;
      const p = sizes.get(path.replace(/^photo:/, ''));
      if (p === undefined) {
        bad.push(`page ${n + 1}: ${path} is not in the library`);
        continue;
      }
      const cropShape = (crop.w * p.width) / (crop.h * p.height);
      const rectShape = rect.w / rect.h;
      const off = Math.abs(Math.log(cropShape / rectShape));
      const e = 1e-6;
      const outside = crop.x < -e || crop.y < -e || crop.x + crop.w > 1 + e || crop.y + crop.h > 1 + e;
      if (off > 0.002 || outside) {
        bad.push(`page ${n + 1}: ${path} crop ${JSON.stringify(crop)} rect ${JSON.stringify(rect)} shape off by ${(off * 100).toFixed(2)}%${outside ? ', outside the photo' : ''}`);
      }
    }
  });
  return bad;
}

describe.skipIf(!enabled)('acceptance step 2: the book from the imported photos', () => {
  it('drafts the book and writes its two print jobs', () => {
    const photosJson = resolve(OUT, 'photos.json');
    expect(existsSync(photosJson), `${photosJson} is missing; run step 1 first`).toBe(true);
    const records = JSON.parse(readFileSync(photosJson, 'utf8')) as PhotoRecord[];
    const byId = new Map(records.map((p) => [p.id, p]));

    const started = performance.now();
    const drafted = makeTheDraft(newBook('2023', 'premium-matte'), records.map(draftPhoto));
    const draftMs = performance.now() - started;
    // The cover, after the draft (which leaves it alone): titled "2023", the
    // wrap-photo design with the book's best landscape photo, and the title
    // down the spine when the spine is wide enough.
    const covered = coverForRun(drafted, records, '2023');
    const book = covered.book;

    const ctx: PrintContext = {
      photos: new Map(records.map((p) => [p.id, { id: p.id, width: p.width, height: p.height }])),
      measure: fontMeasure,
    };
    const pagesJob = blurbPagesJob(book, ctx);
    const coverJob = blurbCoverJob(book, ctx);
    // With the cover pages, as the app's Export dialog does when asked to.
    const plain = plainJob(book, ctx, { bleed: false, marks: false, covers: true });
    writeFileSync(resolve(OUT, 'book.json'), JSON.stringify(book));
    writeFileSync(resolve(OUT, 'pages-job.json'), JSON.stringify(pagesJob));
    writeFileSync(resolve(OUT, 'plain-job.json'), JSON.stringify(plain));
    writeFileSync(resolve(OUT, 'cover-job.json'), JSON.stringify(coverJob));

    // Where each photo went.
    const used = usedPhotoIds(book);
    const placed = records.filter((p) => used.has(p.id));
    // On the pages more than once. The cover photo may also be on a page (design section 8 allows a photo used twice).
    const onPages = usedPhotoIds({ ...book, cover: { ...book.cover, frames: [] } });
    const twice = [...onPages.entries()].filter(([, n]) => n > 1);
    const notPlaced = records.filter((p) => !used.has(p.id));
    const strangers = [...used.keys()].filter((id) => !byId.has(id));

    // Print resolution, as the Photo panel works it out.
    const dpis: number[] = [];
    book.spreads.forEach((spread, i) => {
      for (const frame of spread.frames) {
        const p = frame.photoId === null ? undefined : byId.get(frame.photoId);
        if (p === undefined) continue;
        const printed = printedFrame(book, i, frame, p).photo;
        if (printed !== null) dpis.push(printedDpi(p, printed.crop, printed.rect));
      }
    });
    dpis.sort((a, b) => a - b);

    const coverItems = coverJob.pages[0]?.items ?? [];
    const coverPhotos = coverItems.filter((it) => 'Photo' in it).length;
    const coverTurned = coverItems.filter((it) => 'TextLine' in it && it.TextLine.rotate === 'Clockwise90').length;
    const perPage = photosPerPage(pagesJob);
    const pages = pageCount(book);
    const lines = [
      '',
      '=== ACCEPTANCE STEP 2: draft and print jobs ===',
      `photos in the library: ${records.length}`,
      `draft made in ${draftMs.toFixed(0)} ms (Draft panel "Make the draft": startAgain, DEFAULT_DRAFT, built-in layouts)`,
      `draft settings kept in the book: ${JSON.stringify(book.draft)}`,
      `pages: ${pages} (paper premium-matte, at most ${maxPages('premium-matte')}; problem: ${pageCountProblem('premium-matte', pages) ?? 'none'})`,
      `spreads: ${book.spreads.length}`,
      `photos placed: ${placed.length}, not placed: ${notPlaced.length}, on the pages more than once: ${twice.length}, unknown ids: ${strangers.length}`,
      `frames with a photo: ${dpis.length}, empty frames: ${book.spreads.reduce((n, s) => n + s.frames.filter((f) => f.photoId === null).length, 0)}`,
      `photos per page (pages job): ${tally(perPage)}`,
      `feature pages (one photo): ${perPage.filter((n) => n === 1).length}, pages with no photo: ${perPage.filter((n) => n === 0).length}`,
      `spreads with a photo across the fold: ${book.spreads.filter((s) => s.frames.some((f) => f.photoId !== null && f.rect.x < 846 && f.rect.x + f.rect.w > 846)).length}`,
      `text boxes: ${book.spreads.reduce((n, s) => n + s.texts.length, 0)} (${[...new Set(book.spreads.flatMap((s) => s.texts.map((t) => t.role)))].join(', ') || 'none'})`,
      `print resolution: min ${dpis[0]?.toFixed(0)}, median ${dpis[Math.floor(dpis.length / 2)]?.toFixed(0)}, max ${dpis[dpis.length - 1]?.toFixed(0)} DPI`,
      `frames under ${LOW_DPI_WARN} DPI: ${dpis.filter((d) => d < LOW_DPI_WARN).length}, under ${LOW_DPI_ERROR} DPI: ${dpis.filter((d) => d < LOW_DPI_ERROR).length}`,
      `pages job: ${pagesJob.pages.length} pages of ${pagesJob.pages[0]?.width} x ${pagesJob.pages[0]?.height} pt`,
      `plain job: ${plain.pages.length} pages (the front cover, the ${pages} pages, the back cover) of ${plain.pages[1]?.width} x ${plain.pages[1]?.height} pt`,
      `cover job: ${coverJob.pages.length} page of ${coverJob.pages[0]?.width} x ${coverJob.pages[0]?.height} pt, trim ${JSON.stringify(coverJob.pages[0]?.trim)}, spine ${bookSpine(book).pt} pt`,
      `cover design: wrap-photo, photo ${covered.photoId ?? 'none (no landscape photo)'}${covered.photoId !== null && (onPages.get(covered.photoId) ?? 0) > 0 ? ' (also on a page)' : ''}; spine title: ${covered.spineTitle ? 'yes' : `no, the ${bookSpine(book).pt} pt spine is too narrow for it`}`,
      `cover job: ${coverPhotos} photo item(s), ${coverTurned} turned (spine) text line(s)`,
      `cover: ${book.cover.frames.length} frames (${book.cover.frames.filter((f) => f.photoId !== null).length} with a photo), ${book.cover.texts.length} text boxes (${book.cover.texts.map((t) => JSON.stringify(t.text)).join(', ')})`,
      `measure: book fonts' advance widths (no kerning)`,
    ];
    for (const id of notPlaced.map((p) => p.id)) lines.push(`  not placed: ${id}`);
    const bad = [...stretched(pagesJob, byId).map((s) => `pages job ${s}`), ...stretched(plain, byId).map((s) => `plain job ${s}`), ...stretched(coverJob, byId).map((s) => `cover job ${s}`)];
    lines.push(`photo items drawn out of shape or outside the photo: ${bad.length}`);
    for (const b of bad.slice(0, 40)) lines.push(`  ${b}`);
    // Straight to stdout: the test setup keeps console output quiet.
    process.stdout.write(`${lines.join('\n')}\n\n`);
    writeFileSync(resolve(OUT, 'step2-summary.txt'), `${lines.join('\n')}\n`);

    expect(pages % 2).toBe(0);
    expect(pageCountProblem('premium-matte', pages)).toBeNull();
    expect(twice).toEqual([]);
    expect(strangers).toEqual([]);
    expect(pagesJob.pages).toHaveLength(pages);
    expect(plain.pages).toHaveLength(pages + 2);
    expect(coverJob.pages).toHaveLength(1);
    expect(coverJob.pages[0]?.width).toBe(1760 + bookSpine(book).pt);
    expect(coverJob.pages[0]?.height).toBe(918);
    // The run exercises a photo cover and, where the spine allows, spine text.
    expect(covered.photoId, 'the library has no landscape photo for the cover').not.toBeNull();
    expect(coverPhotos).toBe(1);
    if (covered.spineTitle) expect(coverTurned).toBeGreaterThan(0);
  }, 600_000);
});
