import { mkdirSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { PrintItem } from '../api/bindings/PrintItem';
import type { PrintJob } from '../api/bindings/PrintJob';
import { exportProblemSentence } from '../text/export';
import { testBookCover, testBookPages } from './testBook';

const photos = (n: number) => Array.from({ length: n }, (_, i) => `C:\\photos\\photo-${String(i + 1).padStart(2, '0')}.jpg`);

type Photo = Extract<PrintItem, { Photo: unknown }>['Photo'];
type Text = Extract<PrintItem, { TextLine: unknown }>['TextLine'];
type Fill = Extract<PrintItem, { Fill: unknown }>['Fill'];

// The print list's items are externally tagged: { Photo: {...} }.
const photoOf = (it: PrintItem): Photo | undefined => ('Photo' in it ? it.Photo : undefined);
const textOf = (it: PrintItem): Text | undefined => ('TextLine' in it ? it.TextLine : undefined);
const fillOf = (it: PrintItem): Fill | undefined => ('Fill' in it ? it.Fill : undefined);
const photosOn = (job: PrintJob, page: number) => job.pages[page]!.items.map(photoOf).filter((p) => p !== undefined);
const textsOn = (job: PrintJob, page: number) => job.pages[page]!.items.map(textOf).filter((t) => t !== undefined);

describe('the test book pages', () => {
  it('makes 20 pages of the right size with the trim on the binding side', () => {
    const job = testBookPages(photos(24));
    expect(job.pages).toHaveLength(20);
    expect(job.pages.every((p) => p.width === 855 && p.height === 864)).toBe(true);
    expect(job.pages[0]!.trim).toEqual({ x: 0, y: 9, w: 846, h: 846 });
    expect(job.pages[1]!.trim).toEqual({ x: 9, y: 9, w: 846, h: 846 });
  });

  it('runs the panorama across pages 2 and 3', () => {
    const job = testBookPages(photos(24));
    const a = photosOn(job, 1)[0]!;
    const b = photosOn(job, 2)[0]!;
    expect(a.path).toBe(b.path);
    expect(a.rect.x + a.rect.w).toBeGreaterThan(855); // runs off page 2's binding edge
    expect(b.rect.x).toBeLessThan(0); // and onto page 3 from its binding edge
    // the same picture, one page-width further along on page 3
    expect(b.rect).toEqual({ ...a.rect, x: a.rect.x - 855 });
    expect(b.crop).toEqual(a.crop);
  });

  it('gives each page its number in Inter Regular 10, 18 pt inside the trim', () => {
    const job = testBookPages(photos(24));
    job.pages.forEach((page, i) => {
      const number = textsOn(job, i).find((t) => t.text === String(i + 1))!;
      expect(number).toBeDefined();
      expect(number.font).toEqual({ family: 'Inter', bold: false });
      expect(number.size).toBe(10);
      expect(number.baseline).toBe(page.trim.y + page.trim.h - 18);
    });
  });

  it('puts the title on page 1 and a black ink line on page 20', () => {
    const job = testBookPages(photos(24));
    const title = textsOn(job, 0).find((t) => t.text === 'Tidings test book')!;
    expect(title.font).toEqual({ family: 'Inter', bold: true });
    expect(title.size).toBe(36);
    expect(title.align).toBe('Centre');
    expect(textsOn(job, 0).some((t) => t.text === 'Page 1' && t.size === 10)).toBe(true);
    expect(textsOn(job, 19).some((t) => t.color === 'BlackInk' && t.size > 10)).toBe(true);
  });

  it('alternates full bleed, a captioned 2 x 2 grid, and a black page with one photo', () => {
    const job = testBookPages(photos(24));
    // page 4: full bleed to the page edges
    expect(photosOn(job, 3)).toHaveLength(1);
    expect(photosOn(job, 3)[0]!.rect).toEqual({ x: 0, y: 0, w: 855, h: 864 });
    // page 5: four photos inside the safe line, each with a caption
    const grid = photosOn(job, 4);
    const trim = job.pages[4]!.trim;
    expect(grid).toHaveLength(4);
    for (const p of grid) {
      expect(p.rect.x).toBeGreaterThanOrEqual(trim.x + 18);
      expect(p.rect.y).toBeGreaterThanOrEqual(trim.y + 18);
      expect(p.rect.x + p.rect.w).toBeLessThanOrEqual(trim.x + trim.w - 18);
      expect(p.rect.y + p.rect.h).toBeLessThanOrEqual(trim.y + trim.h - 18);
    }
    expect(textsOn(job, 4).filter((t) => t.text.startsWith('Photo '))).toHaveLength(4);
    // page 6: rich black to the bleed, one photo
    const fill = job.pages[5]!.items.map(fillOf).find((f) => f !== undefined)!;
    expect(fill.color).toBe('RichBlack');
    expect(fill.rect).toEqual({ x: 0, y: 0, w: 855, h: 864 });
    expect(photosOn(job, 5)).toHaveLength(1);
  });

  it('crops every photo to the shape of its place, so none is stretched', () => {
    // The test photos are 3:2 (odd numbers), 2:3 (even) and 3:1 (number 3).
    const shape = (n: number) => (n === 3 ? 3 : n % 2 === 0 ? 2 / 3 : 3 / 2);
    const job = testBookPages(photos(24));
    job.pages.forEach((_, i) => {
      for (const p of photosOn(job, i)) {
        const n = Number(/photo-(\d+)\.jpg$/.exec(p.path)![1]);
        const seen = (p.crop.w * shape(n)) / p.crop.h;
        expect(seen).toBeCloseTo(p.rect.w / p.rect.h, 3);
        expect(p.crop.x).toBeGreaterThanOrEqual(0);
        expect(p.crop.y).toBeGreaterThanOrEqual(0);
        expect(p.crop.x + p.crop.w).toBeLessThanOrEqual(1.000001);
        expect(p.crop.y + p.crop.h).toBeLessThanOrEqual(1.000001);
      }
    });
  });

  it('works with fewer photos than places by using them again', () => {
    expect(testBookPages(photos(5)).pages).toHaveLength(20);
  });
});

describe('the test book cover', () => {
  it('sizes the cover from the spine', () => {
    const c = testBookCover(photos(24)).pages[0]!;
    expect([c.width, c.height]).toEqual([1793, 918]);
    expect(c.trim).toEqual({ x: 22, y: 22, w: 1749, h: 874 });
  });

  it('has one photo over the whole sheet, a titled band on the front and a line on the back', () => {
    const job = testBookCover(photos(24));
    expect(job.pages).toHaveLength(1);
    const items = job.pages[0]!.items;
    expect(items.map(photoOf).find((p) => p !== undefined)!.rect).toEqual({ x: 0, y: 0, w: 1793, h: 918 });
    const band = items.map(fillOf).find((f) => f !== undefined)!;
    expect(band.color).toEqual({ Srgb: { r: 255, g: 255, b: 255 } });
    // front panel: x 913..1771; the band is inside its 18 pt safe inset
    expect(band.rect.x).toBeGreaterThanOrEqual(913 + 18);
    expect(band.rect.x + band.rect.w).toBeLessThanOrEqual(1771 - 18);
    const texts = items.map(textOf).filter((t) => t !== undefined);
    const title = texts.find((t) => t.text === 'Tidings test book')!;
    expect(title).toMatchObject({ font: { family: 'Inter', bold: true }, size: 36, color: 'BlackInk', align: 'Centre' });
    expect(title.x).toBe(band.rect.x + band.rect.w / 2);
    const back = texts.find((t) => t.text === 'Made with Tidings')!;
    expect(back).toMatchObject({ font: { family: 'Inter', bold: false }, size: 12, color: { Srgb: { r: 255, g: 255, b: 255 } } });
    expect(back.x).toBeLessThan(880); // on the back panel, left of the spine
    expect(texts).toHaveLength(2); // no spine text
  });
});

describe('exportProblemSentence', () => {
  const sentence = (kind: string, detail: object) => exportProblemSentence({ kind, detail: JSON.stringify(detail) });

  it('says what went wrong in a sentence', () => {
    expect(sentence('MissingGlyph', { ch: '😀', family: 'Inter', page: 3 })).toBe(
      "Couldn't write the PDF: the font Inter has no character “😀”, used on page 3.",
    );
  });

  it('says a colour profile cannot be used, and where to get one', () => {
    expect(sentence('ProfileUnusable', { reason: 'the file is not an ICC profile' })).toBe(
      "The colour profile can't be used: the file is not an ICC profile. Choose the profile Blurb gives you to download.",
    );
  });

  it('names a photo by its file name, whichever way its folder is written', () => {
    expect(sentence('PhotoMissing', { path: 'C:\\a\\b\\IMG 1.jpg' })).toBe(
      "Couldn't write the PDF: the photo IMG 1.jpg is not there any more.",
    );
    expect(sentence('PhotoUnreadable', { path: '/a/b/IMG 2.jpg', reason: 'bad data' })).toBe(
      "Couldn't write the PDF: the photo IMG 2.jpg can't be read (bad data).",
    );
  });

  it('covers the other problems', () => {
    expect(sentence('FontMissing', { family: 'Inter', bold: true })).toBe(
      "Couldn't write the PDF: the font Inter is not installed with Tidings.",
    );
    expect(sentence('Write', { path: 'C:\\out\\book.pdf', reason: 'disk full' })).toBe("Couldn't write book.pdf: disk full.");
    expect(sentence('Verify', { reason: 'it has 3 pages' })).toBe(
      "The PDF was written but didn't pass Tidings' own check: it has 3 pages.",
    );
    expect(sentence('Cancelled', {})).toBe('');
  });

  it('says the profile could not be read, and does not name an empty file', () => {
    expect(sentence('ProfileUnreadable', { path: 'C:/p/Blurb_ICC_Profile.icc', reason: 'access denied' })).toBe(
      "Couldn't read the colour profile Blurb_ICC_Profile.icc: access denied.",
    );
    expect(sentence('Other', { reason: 'task failed' })).toBe("Couldn't write the PDF: task failed.");
    expect(sentence('Write', { path: '', reason: 'boom' })).toBe("Couldn't write the PDF: boom.");
  });

  it('says another export is still running, and a locked file is open elsewhere', () => {
    expect(sentence('ExportRunning', {})).toBe('Another export is still running. Wait for it to finish, then try again.');
    expect(
      sentence('Write', {
        path: 'C:\\out\\Japan pages.pdf',
        reason: 'it is open in another program. Close it and export again',
      }),
    ).toBe("Couldn't write Japan pages.pdf: it is open in another program. Close it and export again.");
  });

  it('still says something for a problem it does not know', () => {
    expect(exportProblemSentence({ kind: 'Strange', detail: 'not json' })).toMatch(/^Couldn't write the PDF/);
  });
});

// Not a test: with TIDINGS_TEST_BOOK_DIR set, writes the two jobs as JSON for
// the Rust side's ignored `write_the_test_book_to_look_at` (src-tauri/tests/export.rs).
it.skipIf(!process.env.TIDINGS_TEST_BOOK_DIR)('writes the jobs as JSON for the Rust side', () => {
  const dir = process.env.TIDINGS_TEST_BOOK_DIR!.replaceAll('\\', '/');
  const files = photos(24).map((_, i) => `${dir}/photos/photo-${String(i + 1).padStart(2, '0')}.jpg`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/pages.json`, JSON.stringify(testBookPages(files)));
  writeFileSync(`${dir}/cover.json`, JSON.stringify(testBookCover(files)));
});
