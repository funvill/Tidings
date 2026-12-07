// The Blurb test book: 20 pages and a cover that use what Blurb checks for
// (bleed, safe line, a panorama over the fold, black pages, small text) and
// nothing else. The photos are the ones the shell's make_test_photos writes.

import type { Color } from '../api/bindings/Color';
import type { CropFrac } from '../api/bindings/CropFrac';
import type { FontKey } from '../api/bindings/FontKey';
import type { PrintItem } from '../api/bindings/PrintItem';
import type { PrintJob } from '../api/bindings/PrintJob';
import type { PrintPage } from '../api/bindings/PrintPage';
import type { RectPt } from '../api/bindings/RectPt';
import { BLURB_12, coverPanels, coverSize, pageTrimBox, spinePt } from './blurb';

const TITLE = 'Tidings test book';
const PAGES = 20;
const INTER: FontKey = { family: 'Inter', bold: false };
const INTER_BOLD: FontKey = { family: 'Inter', bold: true };
const WHITE: Color = { Srgb: { r: 255, g: 255, b: 255 } };

/** Where the 3:1 panorama is in the photo list (the test photos' number 3). */
const PANORAMA = 2;

/** The shape (width / height) of test photo number n, as the shell makes them. */
function shapeOf(index: number): number {
  if (index === PANORAMA) return 3;
  return (index + 1) % 2 === 0 ? 2 / 3 : 3 / 2;
}

/** The part of a photo, centred, that fills a rectangle of the given shape. */
function fillCrop(photoShape: number, rect: RectPt): CropFrac {
  const want = rect.w / rect.h;
  if (want >= photoShape) {
    const h = photoShape / want;
    return { x: 0, y: (1 - h) / 2, w: 1, h };
  }
  const w = want / photoShape;
  return { x: (1 - w) / 2, y: 0, w, h: 1 };
}

function photo(photos: string[], index: number, rect: RectPt, crop?: CropFrac): PrintItem {
  const path = photos[index % photos.length]!;
  return { Photo: { path, rect, crop: crop ?? fillCrop(shapeOf(index % photos.length), rect) } };
}

function text(t: string, font: FontKey, size: number, color: Color, x: number, baseline: number): PrintItem {
  return { TextLine: { text: t, font, size, color, x, baseline, align: 'Centre', rotate: 'None' } };
}

function fill(rect: RectPt, color: Color): PrintItem {
  return { Fill: { rect, color } };
}

/** The photos for the places that are not the panorama, taken in turn. */
function ordinary(photos: string[]): () => number {
  let next = 0;
  return () => {
    let index = next++ % photos.length;
    if (index === PANORAMA && photos.length > PANORAMA + 1) index = next++ % photos.length;
    return index;
  };
}

/** The 20 pages. */
export function testBookPages(photos: string[]): PrintJob {
  const { pageW, pageH, safe } = BLURB_12;
  const nextPhoto = ordinary(photos);
  const pages: PrintPage[] = [];

  for (let n = 1; n <= PAGES; n++) {
    const trim = pageTrimBox(n);
    const centreX = trim.x + trim.w / 2;
    const items: PrintItem[] = [];
    let numberColor: Color = 'BlackInk';
    const bleedRect: RectPt = { x: 0, y: 0, w: pageW, h: pageH };

    if (n === 1) {
      items.push(text(TITLE, INTER_BOLD, 36, 'BlackInk', centreX, pageH / 2));
      items.push(text('Page 1', INTER, 10, 'BlackInk', centreX, trim.y + safe + 10));
    } else if (n === 2 || n === 3) {
      // One picture across the fold: each page carries the whole picture,
      // placed so that its own half falls on the page and the rest runs off.
      const spread: RectPt = { x: n === 2 ? 0 : -pageW, y: 0, w: 2 * pageW, h: pageH };
      items.push(photo(photos, PANORAMA, spread));
      numberColor = WHITE;
    } else if (n === PAGES) {
      items.push(text('That is the end of the test book.', INTER, 18, 'BlackInk', centreX, pageH / 2));
    } else {
      switch ((n - 4) % 3) {
        case 0:
          items.push(photo(photos, nextPhoto(), bleedRect));
          numberColor = WHITE;
          break;
        case 1: {
          const gap = safe;
          const cell = (trim.w - 2 * safe - gap) / 2;
          const caption = 14;
          for (let row = 0; row < 2; row++) {
            for (let col = 0; col < 2; col++) {
              const index = nextPhoto();
              const x = trim.x + safe + col * (cell + gap);
              const y = trim.y + safe + row * (cell + gap);
              items.push(photo(photos, index, { x, y, w: cell, h: cell - caption }));
              items.push(text(`Photo ${(index % photos.length) + 1}`, INTER, 10, 'BlackInk', x + cell / 2, y + cell - 3));
            }
          }
          break;
        }
        default: {
          items.push(fill(bleedRect, 'RichBlack'));
          const w = 540;
          const h = 360;
          items.push(photo(photos, nextPhoto(), { x: centreX - w / 2, y: trim.y + (trim.h - h) / 2, w, h }));
          numberColor = WHITE;
        }
      }
    }
    items.push(text(String(n), INTER, 10, numberColor, centreX, trim.y + trim.h - safe));
    pages.push({ width: pageW, height: pageH, trim, items });
  }
  return { title: TITLE, pages };
}

/** The cover: one photo across the whole sheet, a titled band, a line on the back. */
export function testBookCover(photos: string[]): PrintJob {
  const { safe } = BLURB_12;
  const spine = spinePt('standard', PAGES);
  const size = coverSize(spine);
  const panels = coverPanels(spine);
  const trim: RectPt = {
    x: panels.back.x,
    y: panels.back.y,
    w: panels.back.w + panels.spine.w + panels.front.w,
    h: panels.back.h,
  };
  const sheet: RectPt = { x: 0, y: 0, w: size.w, h: size.h };

  const { front, back } = panels;
  const band: RectPt = { x: front.x + safe, y: front.y + 280, w: front.w - 2 * safe, h: 120 };
  const items: PrintItem[] = [
    photo(photos, 0, sheet),
    fill(band, WHITE),
    // 36 pt text sits about 13 pt above its baseline's centre line.
    text(TITLE, INTER_BOLD, 36, 'BlackInk', band.x + band.w / 2, band.y + band.h / 2 + 13),
    text('Made with Tidings', INTER, 12, WHITE, back.x + back.w / 2, back.y + back.h - 40),
  ];
  return { title: `${TITLE} cover`, pages: [{ width: size.w, height: size.h, trim, items }] };
}
