import { describe, expect, it } from 'vitest';
import { checkSentence, withText } from '../text/checks';
import { checkBook, stopsShortOfTrim, type CheckPhoto, type Finding, type FontCoverage } from './checks';
import { coverDesign, spineTextBox } from './cover';
import { DEFAULT_DRAFT, makeDraft, type DraftPhoto } from './draft';
import { updateDraft } from './draftUpdate';
import { BUILT_IN_LAYOUTS } from './layouts';
import { framedPhotoIds, newBook, type Book, type Frame, type TextBox, type TextStyle } from './model';
import type { Measure } from './textLayout';

const measure: Measure = (text, style) => text.length * style.size * 0.5;
/** Basic Latin and Latin-1: no emoji. */
const COVERAGE: FontCoverage = { Inter: [[0x20, 0x7e], [0xa0, 0xff]], 'Source Serif 4': [[0x20, 0x7e]], Caveat: [[0x20, 0x7e]] };
const STYLE: TextStyle = { family: 'Inter', bold: false, size: 11, color: { kind: 'black' }, align: 'left' };

function photo(id: string, over: Partial<CheckPhoto> = {}): CheckPhoto {
  return { id, width: 6000, height: 4000, missing: false, fileName: `${id}.jpg`, ...over };
}

function frame(photoId: string | null, rect = { x: 900, y: 100, w: 300, h: 200 }, over: Partial<Frame> = {}): Frame {
  return { id: crypto.randomUUID(), rect, photoId, crop: null, caption: '', border: null, ...over };
}

function text(value: string, rect = { x: 900, y: 100, w: 300, h: 100 }, over: Partial<TextBox> = {}): TextBox {
  return { id: crypto.randomUUID(), rect, text: value, style: STYLE, role: 'free', ...over };
}

/** A 20-page Premium Matte book with a starting cover (title, and its frame filled with `cover`). */
function book(): Book {
  const b = newBook('Japan 2026', 'premium-matte');
  b.cover = coverDesign('front-photo-band', b);
  b.cover.frames[0]!.photoId = 'cover';
  return b;
}

const LIBRARY = [photo('cover'), photo('p1')];

/** The cover photo and every photo a frame holds: nothing left unplaced. */
const placedLibrary = (b: Book) => [...framedPhotoIds(b)].map((id) => photo(id));

function run(b: Book, library: CheckPhoto[] = placedLibrary(b), opts: { measure?: Measure | null; coverage?: FontCoverage | null; today?: string } = {}) {
  const findings = checkBook(b, library, opts.measure === undefined ? measure : opts.measure, opts.coverage === undefined ? COVERAGE : opts.coverage, opts.today);
  return withText(findings);
}

/** The checks of one code. */
const only = (checks: ReturnType<typeof run>, code: string) => checks.filter((c) => c.code === code);

describe('checkBook, a book with nothing wrong', () => {
  it('has no checks at all', () => {
    const b = book();
    b.spreads[0]!.frames.push(frame('p1'));
    expect(run(b)).toEqual([]);
  });

  it('a drafted book of fixtures has no errors', () => {
    const photos: DraftPhoto[] = Array.from({ length: 140 }, (_, i) => ({
      id: `p${i}`,
      width: i % 3 === 0 ? 4000 : 6000,
      height: i % 3 === 0 ? 6000 : 4000,
      taken: `2026-04-${String(1 + (i % 20)).padStart(2, '0')}T10:00:00`,
      favourite: i % 17 === 0,
      title: `Photo ${i}`,
      place: 'Kyoto',
    }));
    const b = book();
    b.spreads = makeDraft(photos, b.settings, BUILT_IN_LAYOUTS, { ...DEFAULT_DRAFT, captionsFromTitles: true }, { title: b.title, subtitle: '' }).spreads;
    const library = [photo('cover'), ...photos.map((p) => photo(p.id, { width: p.width, height: p.height }))];
    const checks = run(b, library);
    expect(checks.filter((c) => c.level === 'error')).toEqual([]);
    expect(checks.filter((c) => c.level === 'warning')).toEqual([]);
  });

  it('the draft and Update draft never put a small photo where it prints below the blocking DPI (I6)', () => {
    const day = (d: number, h = 10) => `2026-04-${String(d).padStart(2, '0')}T${String(h).padStart(2, '0')}:00:00`;
    const photos: DraftPhoto[] = Array.from({ length: 60 }, (_, i) => ({
      id: `p${i}`,
      width: 6000,
      height: 4000,
      taken: day(1 + (i % 6), 8 + (i % 10)),
      favourite: false,
      title: '',
      place: '',
    }));
    const small = { favourite: false, title: '', place: '' };
    // A small favourite, a small photo alone on its day, a small panorama, a small one in a crowd.
    photos.push({ ...small, id: 'fav', width: 800, height: 600, taken: day(2, 23), favourite: true });
    photos.push({ ...small, id: 'lone', width: 800, height: 600, taken: day(15) });
    photos.push({ ...small, id: 'pano', width: 1800, height: 600, taken: day(3, 23) });
    photos.push({ ...small, id: 'crowd', width: 500, height: 400, taken: day(4, 23) });
    const library = (list: DraftPhoto[]) => [photo('cover'), ...list.map((p) => photo(p.id, { width: p.width, height: p.height }))];
    for (const seed of [1, 2, 3]) {
      const b = book();
      b.spreads = makeDraft(photos, b.settings, BUILT_IN_LAYOUTS, { ...DEFAULT_DRAFT, seed }, { title: b.title, subtitle: '' }).spreads;
      b.draft = { ...DEFAULT_DRAFT, seed };
      expect(only(run(b, library(photos)), 'very-low-dpi'), `seed ${seed}`).toEqual([]);
      // A lone small photo gets a frame it prints well in, not just one that does not block.
      const loneFrames = new Set(b.spreads.flatMap((s) => s.frames.filter((f) => f.photoId === 'lone').map((f) => f.id)));
      expect(only(run(b, library(photos)), 'low-dpi').filter((c) => loneFrames.has(c.itemId ?? '')), `seed ${seed}`).toEqual([]);
      for (const id of ['fav', 'lone', 'pano', 'crowd']) expect(framedPhotoIds(b).has(id), `seed ${seed} ${id}`).toBe(true);
      // Update draft with more small photos: on a page with room, and on a new day.
      const more: DraftPhoto[] = [
        { ...small, id: 'late1', width: 640, height: 480, taken: day(1, 23) },
        { ...small, id: 'late2', width: 640, height: 480, taken: day(20) },
      ];
      const updated = updateDraft(b, [...photos, ...more], BUILT_IN_LAYOUTS).book;
      expect(only(run(updated, library([...photos, ...more])), 'very-low-dpi'), `seed ${seed} update`).toEqual([]);
    }
  });
});

describe('checkBook, one test per code', () => {
  it('missing-photo: a placed photo whose file is missing', () => {
    const b = book();
    const f = frame('p1');
    b.spreads[6]!.frames.push(f);
    const checks = run(b, [photo('cover'), photo('p1', { missing: true, fileName: 'IMG_1234.jpg' })]);
    expect(checks).toEqual([{ level: 'error', code: 'missing-photo', spreadIndex: 6, itemId: f.id, text: "A photo on page 13 can't be found: IMG_1234.jpg" }]);
  });

  it('missing-photo: a photo only in the library is not a check, and a missing cover photo is', () => {
    const b = book();
    const checks = run(b, [photo('cover', { missing: true, fileName: 'C.jpg' }), photo('p9', { missing: true })]);
    expect(only(checks, 'missing-photo')).toEqual([
      { level: 'error', code: 'missing-photo', spreadIndex: 'cover', itemId: b.cover.frames[0]!.id, text: "A photo on the cover can't be found: C.jpg" },
    ]);
  });

  it('a removed photo, or one with no record, prints as an empty frame', () => {
    const b = book();
    b.spreads[1]!.frames.push(frame('gone', { x: 100, y: 100, w: 200, h: 200 }), frame('nowhere', { x: 400, y: 100, w: 200, h: 200 }));
    b.removed = ['gone'];
    const checks = run(b, [...LIBRARY, photo('gone', { missing: true })]);
    expect(only(checks, 'missing-photo')).toEqual([]);
    expect(only(checks, 'empty-frame').map((c) => c.text)).toEqual(['Page 2 has 2 empty frames.']);
  });

  it('page-count-too-many: more pages than the paper allows', () => {
    const b = book();
    while (b.spreads.length < 122) b.spreads.push({ ...structuredClone(b.spreads[1]!), id: crypto.randomUUID() });
    expect(run(b)).toEqual([{ level: 'error', code: 'page-count-too-many', spreadIndex: null, itemId: null, text: 'The book has 242 pages; Premium Matte allows up to 240.' }]);
  });

  it('page-count-too-few: fewer than 20 pages', () => {
    const b = book();
    b.spreads.splice(1, 2);
    expect(only(run(b), 'page-count-too-few').map((c) => c.text)).toEqual(['The book has 16 pages; Blurb needs at least 20.']);
  });

  it('page-count-odd: the sentence (a book of spreads always has an even count, so only the formatter is reachable)', () => {
    const f: Finding = { level: 'error', code: 'page-count-odd', spreadIndex: null, itemId: null, pages: 21, paper: 'standard', min: 20, max: 440 };
    expect(checkSentence(f)).toBe('The book has 21 pages; Blurb needs an even number.');
  });

  it('very-low-dpi: under 100 DPI is an error', () => {
    const b = book();
    const f = frame('p1', { x: 100, y: 100, w: 720, h: 540 }, { border: false });
    b.spreads[6]!.frames.push(f);
    // 800 px over 10 in.
    const checks = run(b, [photo('cover'), photo('p1', { width: 800, height: 600 })]);
    expect(checks).toEqual([
      { level: 'error', code: 'very-low-dpi', spreadIndex: 6, itemId: f.id, text: 'A photo on page 12 would print at 80 DPI. Make its frame smaller or use a larger photo.' },
    ]);
  });

  it('low-dpi: under 150 DPI is a warning, rounded down as the Photo panel shows it', () => {
    const b = book();
    const f = frame('p1', { x: 100, y: 100, w: 720, h: 480 });
    b.spreads[6]!.frames.push(f);
    const checks = run(b, [photo('cover'), photo('p1', { width: 1309, height: 873 })]);
    expect(checks).toEqual([{ level: 'warning', code: 'low-dpi', spreadIndex: 6, itemId: f.id, text: 'A photo on page 12 would print at 130 DPI.' }]);
    // 150 DPI exactly is fine.
    expect(run(b, [photo('cover'), photo('p1', { width: 1500, height: 1000 })])).toEqual([]);
  });

  it('bleed-gap: a printed edge just inside an outer trim edge', () => {
    const outer = { top: 0, bottom: 846, left: 0, right: 1692 };
    expect(stopsShortOfTrim({ x: 100, y: 0.5, w: 100, h: 100 }, outer)).toBe(true);
    expect(stopsShortOfTrim({ x: 100, y: 0, w: 100, h: 100 }, outer)).toBe(false);
    expect(stopsShortOfTrim({ x: 100, y: 9, w: 100, h: 100 }, outer)).toBe(true);
    expect(stopsShortOfTrim({ x: 100, y: 12, w: 100, h: 100 }, outer)).toBe(false);
    expect(stopsShortOfTrim({ x: 100, y: 100, w: 100, h: 742 }, outer)).toBe(true);
    expect(stopsShortOfTrim({ x: 1590, y: 100, w: 100, h: 100 }, outer)).toBe(true);
    // No outside edge at the fold.
    expect(stopsShortOfTrim({ x: 700, y: 100, w: 144, h: 100 }, { ...outer, right: null })).toBe(false);
  });

  it('bleed-gap: a frame 0.5 pt inside the trim warns; at the trim or 12 pt inside it does not', () => {
    const b = book();
    const f = frame('p1', { x: 900, y: 0.5, w: 300, h: 200 }, { border: false });
    b.spreads[6]!.frames.push(f);
    expect(run(b)).toEqual([
      { level: 'warning', code: 'bleed-gap', spreadIndex: 6, itemId: f.id, text: 'A photo on page 13 stops between the trim and the bleed edge; a sliver of paper may show.' },
    ]);
    f.rect = { ...f.rect, y: 0 };
    expect(run(b)).toEqual([]);
    f.rect = { ...f.rect, y: 12 };
    expect(run(b)).toEqual([]);
  });

  it('bleed-gap: a bordered frame 2 pt from the trim warns, and the fold never counts', () => {
    const b = book();
    const f = frame('p1', { x: 1692 - 302, y: 300, w: 300, h: 200 });
    b.spreads[6]!.frames.push(f);
    expect(only(run(b), 'bleed-gap').map((c) => c.itemId)).toEqual([f.id]);
    f.rect = { x: 846 - 301, y: 300, w: 300, h: 200 };
    expect(only(run(b), 'bleed-gap')).toEqual([]);
  });

  it('bleed-gap: the border fill is what leaves the sliver', () => {
    const b = book();
    b.settings.border.width = 10;
    // A 10 pt border 2 pt from the outside trim: the photo is 12 pt in, the border 2 pt.
    const f = frame('p1', { x: 1692 - 302, y: 300, w: 300, h: 200 });
    b.spreads[6]!.frames.push(f);
    expect(only(run(b), 'bleed-gap').map((c) => c.itemId)).toEqual([f.id]);
    // A 1 pt border 8.5 pt from it: the photo is 9.5 pt in, the border 8.5 pt.
    b.settings.border.width = 1;
    f.rect = { x: 1692 - 308.5, y: 300, w: 300, h: 200 };
    expect(only(run(b), 'bleed-gap').map((c) => c.itemId)).toEqual([f.id]);
  });

  it('bleed-gap: a caption line kept at the foot on purpose does not count', () => {
    const b = book();
    b.settings.captionStyle = { ...b.settings.captionStyle, size: 5 };
    const f = frame('p1', { x: 900, y: 400, w: 300, h: 446 }, { caption: 'Kyoto' });
    b.spreads[6]!.frames.push(f);
    expect(only(run(b), 'bleed-gap')).toEqual([]);
  });

  it('bleed-gap: a cover photo just inside the trim warns; one at the trim runs into the wrap', () => {
    const b = book();
    const f = b.cover.frames[0]!;
    f.rect = { ...f.rect, y: 3 };
    expect(only(run(b), 'bleed-gap').map((c) => c.text)).toEqual(['A photo on the cover stops between the trim and the bleed edge; a sliver of paper may show.']);
    f.rect = { ...f.rect, y: -10 };
    expect(only(run(b), 'bleed-gap')).toEqual([]);
  });

  it('text-near-edge: a line outside the 18 pt safe line, judged by the lines and not the box', () => {
    const b = book();
    const t = text('Kyoto', { x: 1660, y: 400, w: 200, h: 40 });
    b.spreads[6]!.texts.push(t);
    expect(run(b)).toEqual([{ level: 'warning', code: 'text-near-edge', spreadIndex: 6, itemId: t.id, text: 'Text on page 13 is outside the safe area.' }]);
    // A box past the edge whose short line stays inside is fine.
    t.rect = { x: 1500, y: 400, w: 400, h: 40 };
    expect(run(b)).toEqual([]);
  });

  it('text-near-edge: 36 pt from the fold; a caption at the default margin is fine, text 30 pt from the fold is not', () => {
    const b = book();
    const f = frame('p1', { x: 846 + 36, y: 400, w: 300, h: 200 }, { caption: 'Kyoto' });
    b.spreads[6]!.frames.push(f);
    expect(run(b)).toEqual([]);
    const t = text('Kyoto', { x: 846 + 30, y: 100, w: 200, h: 40 });
    b.spreads[6]!.texts.push(t);
    expect(only(run(b), 'text-near-edge')).toEqual([{ level: 'warning', code: 'text-near-edge', spreadIndex: 6, itemId: t.id, text: 'Text on page 13 is outside the safe area.' }]);
  });

  it('text-near-edge on the cover: inside the back and front panels by the cover safe line, never across a spine fold', () => {
    const b = book();
    const title = b.cover.texts[0]!;
    expect(run(b)).toEqual([]);
    const near = text('Back cover words', { x: 5, y: 400, w: 300, h: 40 });
    const across = text('Across the spine', { x: 858 - 20, y: 400, w: 200, h: 40 });
    b.cover.texts.push(near, across);
    expect(only(run(b), 'text-near-edge')).toEqual([
      { level: 'warning', code: 'text-near-edge', spreadIndex: 'cover', itemId: near.id, text: 'Text on the cover is outside the safe area.' },
      { level: 'warning', code: 'text-near-edge', spreadIndex: 'cover', itemId: across.id, text: 'Text on the cover is outside the safe area.' },
    ]);
    expect(title.id).toBeTruthy();
  });

  it('text-overflow: text that needs more height than its box', () => {
    const b = book();
    const t = text('one two three four five six seven eight nine ten', { x: 1000, y: 400, w: 60, h: 20 });
    b.spreads[6]!.texts.push(t);
    expect(only(run(b), 'text-overflow')).toEqual([{ level: 'warning', code: 'text-overflow', spreadIndex: 6, itemId: t.id, text: "Text on page 13 doesn't fit its box." }]);
  });

  it('text-overflow and text-near-edge wait for the fonts', () => {
    const b = book();
    b.spreads[6]!.texts.push(text('one two three four five six seven eight nine ten', { x: 1600, y: 400, w: 60, h: 20 }));
    expect(run(b, undefined, { measure: null })).toEqual([]);
  });

  it('unsupported-character: a character the font does not have', () => {
    const b = book();
    const t = text('Hello 😀');
    b.spreads[6]!.texts.push(t);
    expect(run(b)).toEqual([
      { level: 'error', code: 'unsupported-character', spreadIndex: 6, itemId: t.id, text: 'Text on page 13 uses “😀”, which the font Inter doesn\'t have.' },
    ]);
  });

  it('unsupported-character: captions count, and unknown coverage checks nothing', () => {
    const b = book();
    const f = frame('p1', { x: 100, y: 100, w: 300, h: 200 }, { caption: 'Tea ✓ and 😀' });
    b.spreads[6]!.frames.push(f);
    expect(only(run(b), 'unsupported-character').map((c) => [c.itemId, c.text])).toEqual([
      [f.id, 'Text on page 12 uses “✓” and “😀”, which the font Inter doesn\'t have.'],
    ]);
    expect(only(run(b, undefined, { coverage: null }), 'unsupported-character')).toEqual([]);
    expect(only(run(b, undefined, { coverage: { Caveat: [[0x20, 0x7e]] } }), 'unsupported-character')).toEqual([]);
  });

  it('empty-frame: a page with an empty frame, once per page', () => {
    const b = book();
    const f = frame(null);
    b.spreads[6]!.frames.push(f);
    expect(run(b)).toEqual([{ level: 'warning', code: 'empty-frame', spreadIndex: 6, itemId: f.id, text: 'Page 13 has an empty frame.' }]);
  });

  it('across-fold: a photo across the fold is a note naming both pages', () => {
    const b = book();
    const f = frame('p1', { x: 700, y: 100, w: 300, h: 200 });
    b.spreads[6]!.frames.push(f);
    expect(run(b)).toEqual([
      { level: 'note', code: 'across-fold', spreadIndex: 6, itemId: f.id, text: 'A photo runs across the fold on pages 12–13; a little of it is lost in the binding.' },
    ]);
  });

  it('spine-text: title on a spine too narrow for text', () => {
    const b = book();
    // 20 pages on Premium Matte: a 33 pt spine.
    const t = text('Japan 2026', { x: 858 + 4, y: 100, w: 25, h: 600 }, { role: 'heading' });
    b.cover.texts.push(t);
    expect(only(run(b), 'spine-text')).toEqual([
      { level: 'warning', code: 'spine-text', spreadIndex: 'cover', itemId: t.id, text: "The spine is too narrow for text; the spine text won't be printed." },
    ]);
  });

  it('spine-text that will not print gives only spine-text, so it can never block an export', () => {
    const b = book();
    const t = text('Japan 😀 2026 with a long long long long long long long title', { x: 858 + 4, y: 100, w: 25, h: 60 }, { role: 'heading' });
    b.cover.texts.push(t);
    expect(run(b).filter((c) => c.itemId === t.id).map((c) => c.code)).toEqual(['spine-text']);
  });

  it('spine text that fits is laid out along the spine, so a title that fits is not said to overflow', () => {
    const b = book();
    b.settings.spineOverride = 66;
    const t = spineTextBox(b, 66);
    b.cover.texts.push(t);
    expect(run(b).filter((c) => c.itemId === t.id)).toEqual([]);
    // Too long: it overflows, and its wrapped lines turn onto the back, off the spine.
    t.text = 'A title much longer than the spine. '.repeat(4);
    expect(run(b).filter((c) => c.itemId === t.id).map((c) => c.code)).toEqual(['text-overflow', 'text-near-edge']);
  });

  it('text-near-edge on the spine: a turned line keeps 9 pt inside the spine, so a widened box warns', () => {
    const b = book();
    b.settings.spineOverride = 41;
    const t = spineTextBox(b, 41);
    b.cover.texts.push(t);
    expect(run(b).filter((c) => c.itemId === t.id)).toEqual([]);
    // Widened to nearly the whole spine: its line is laid at the box's top, which turns to the front fold.
    t.rect = { ...t.rect, x: 858 + 2, w: 37 };
    expect(run(b).filter((c) => c.itemId === t.id).map((c) => c.code)).toEqual(['text-near-edge']);
  });

  it('spine-override: a spine typed in by hand', () => {
    const b = book();
    b.settings.spineOverride = 41;
    // The cover as it is laid out for that spine (the editor reflows it when the spine changes).
    b.cover = coverDesign('front-photo-band', b);
    b.cover.frames[0]!.photoId = 'cover';
    expect(run(b)).toEqual([{ level: 'note', code: 'spine-override', spreadIndex: 'cover', itemId: null, text: 'The spine width was typed in by hand (41 pt).' }]);
  });

  it('spine-table-old: the built-in table more than a year old', () => {
    const b = book();
    expect(run(b, undefined, { today: '2027-12-06' })).toEqual([]);
    expect(run(b, undefined, { today: '2027-12-07' })).toEqual([
      { level: 'note', code: 'spine-table-old', spreadIndex: 'cover', itemId: null, text: "Tidings' spine table is from 2026-12-06. Check the width with Blurb's calculator." },
    ]);
  });

  it('not-placed: photos in the library on no page, singular and plural', () => {
    const b = book();
    expect(run(b, LIBRARY)).toEqual([{ level: 'note', code: 'not-placed', spreadIndex: null, itemId: null, text: "1 photo is in the book's library but on no page." }]);
    const many = [photo('cover'), ...Array.from({ length: 14 }, (_, i) => photo(`q${i}`))];
    expect(run(b, many).map((c) => c.text)).toEqual(["14 photos are in the book's library but on no page."]);
    b.removed = ['q0'];
    expect(run(b, many).map((c) => c.text)).toEqual(["13 photos are in the book's library but on no page."]);
  });

  it('not-placed: a photo only in a frame that does not print counts as not placed', () => {
    const b = book();
    b.spreads[0]!.frames.push(frame('inside', { x: 100, y: 100, w: 300, h: 200 }));
    expect(run(b, [photo('cover'), photo('inside')]).map((c) => c.text)).toEqual(["1 photo is in the book's library but on no page."]);
  });

  it('cover-empty: no photo and no title on the cover', () => {
    const b = newBook('Japan 2026', 'premium-matte');
    b.cover.frames = [];
    b.cover.texts = [];
    b.spreads[0]!.frames.push(frame('p1'));
    expect(run(b, [photo('p1')])).toEqual([{ level: 'warning', code: 'cover-empty', spreadIndex: 'cover', itemId: null, text: 'The cover has no photo or title.' }]);
  });

  it('cover-empty: spine text that will not print does not count as a title', () => {
    const b = newBook('Japan 2026', 'premium-matte');
    b.cover.frames = [];
    b.cover.texts = [text('Japan 2026', { x: 858 + 4, y: 100, w: 25, h: 600 }, { role: 'heading' })];
    b.spreads[0]!.frames.push(frame('p1'));
    expect(run(b, [photo('p1')]).map((c) => c.code).sort()).toEqual(['cover-empty', 'spine-text']);
  });

  it('cover-empty replaces the empty-frame warning for the cover', () => {
    const b = newBook('Japan 2026', 'premium-matte');
    b.cover.texts = [];
    b.spreads[0]!.frames.push(frame('p1'));
    expect(run(b, [photo('p1')]).map((c) => c.code)).toEqual(['cover-empty']);
  });
});

describe('checkBook, what prints', () => {
  it('skips items wholly on the inside cover', () => {
    const b = book();
    b.spreads[0]!.frames.push(frame(null, { x: 100, y: 100, w: 300, h: 200 }));
    b.spreads[0]!.texts.push(text('😀', { x: 100, y: 400, w: 300, h: 40 }));
    expect(run(b)).toEqual([]);
  });

  it('names the page by the side the item\'s centre is on', () => {
    const b = book();
    b.spreads[3]!.frames.push(frame(null, { x: 500, y: 100, w: 400, h: 200 }), frame(null, { x: 800, y: 300, w: 400, h: 200 }));
    expect(only(run(b), 'empty-frame').map((c) => c.text)).toEqual(['Page 6 has an empty frame.', 'Page 7 has an empty frame.']);
  });

  it('the cover has its own empty-frame sentence', () => {
    const b = book();
    b.cover.frames[0]!.photoId = null;
    expect(only(run(b), 'empty-frame').map((c) => c.text)).toEqual(['The cover has an empty frame.']);
  });
});

describe('checkBook, speed', () => {
  it('checks a drafted 240-page book well under 100 ms', () => {
    const photos: DraftPhoto[] = Array.from({ length: 1000 }, (_, i) => ({
      id: `p${i}`,
      width: 6000,
      height: 4000,
      taken: `2026-0${1 + (i % 9)}-${String(1 + (i % 28)).padStart(2, '0')}T10:00:00`,
      favourite: false,
      title: `Photo number ${i}`,
      place: '',
    }));
    const b = book();
    b.spreads = makeDraft(photos, b.settings, BUILT_IN_LAYOUTS, { ...DEFAULT_DRAFT, targetPages: 240, captionsFromTitles: true }, { title: b.title, subtitle: '' }).spreads;
    const library = [photo('cover'), ...photos.map((p) => photo(p.id))];
    run(b, library);
    const times: number[] = [];
    for (let i = 0; i < 5; i++) {
      const t0 = performance.now();
      run(b, library);
      times.push(performance.now() - t0);
    }
    const best = Math.min(...times);
    console.info(`checkBook on ${b.spreads.length * 2 - 2} pages: best ${best.toFixed(1)} ms of ${times.map((t) => t.toFixed(1)).join(', ')}`);
    expect(best).toBeLessThan(100);
  });
});
