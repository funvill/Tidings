// Text in a box: where each line breaks and where its baseline goes. Pure: the
// width of a piece of text comes in as a function (the editor's is
// ../editor/measure.ts, which asks the browser to measure the same font files
// the PDF writer shapes with). No React, DOM or Tauri in here.

import type { Rect, TextStyle } from './model';

/** Width in points of `text` set in `style`. */
export type Measure = (text: string, style: { family: string; bold: boolean; size: number }) => number;

/** The line pitch, times the font size. */
export const LINE_HEIGHT = 1.3;

/**
 * Baseline offset from the top of a line, as a fraction of the font size. A
 * line is LINE_HEIGHT tall and the font's ascent plus descent (hhea) sit
 * centred in it, as CSS lays out `line-height: 1.3`, so the editor's text and
 * the printed text start at the same place: (LINE_HEIGHT + ascent - descent) / 2.
 * Computed from resources/fonts (hhea ascender and descender over the em; the
 * line gap is 0); textLayout.test.ts reads the files and fails if these drift.
 *   Inter           1984 / 2048 ascent,  494 / 2048 descent
 *   Source Serif 4  1036 / 1000 ascent,  335 / 1000 descent
 *   Caveat           960 / 1000 ascent,  300 / 1000 descent
 */
export const ASCENT: Record<TextStyle['family'], number> = {
  Inter: 1.01377,
  'Source Serif 4': 1.0005,
  Caveat: 0.98,
};

/**
 * Code points the PDF writer takes out before shaping, besides control
 * characters: `is_invisible` in crates/tidings-core/src/print/text.rs. Keep the
 * two in step; textLayout.test.ts compares them.
 */
export const INVISIBLE_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0xad, 0xad],
  [0x34f, 0x34f],
  [0x200b, 0x200f],
  [0x202a, 0x202e],
  [0x2060, 0x2064],
  [0xfe00, 0xfe0f],
  [0xfeff, 0xfeff],
];

function isInvisible(cp: number): boolean {
  return INVISIBLE_RANGES.some(([a, b]) => cp >= a && cp <= b);
}

/** A control character: C0, DEL and C1, as Rust's `char::is_control`. */
function isControl(cp: number): boolean {
  return cp <= 0x1f || (cp >= 0x7f && cp <= 0x9f);
}

/**
 * The text as the PDF writer will shape it, with line breaks kept as `\n`:
 * a line break (`\r\n` as one) or a line or paragraph separator becomes `\n`,
 * a tab becomes one space, and other control and invisible characters go
 * (`strip_controls` in print/text.rs; there a line break is one space because
 * the page has already split the text into lines).
 */
export function cleanText(text: string): string {
  let out = '';
  const chars = Array.from(text);
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i] as string;
    const cp = c.codePointAt(0) as number;
    if (c === '\r') {
      if (chars[i + 1] === '\n') i++;
      out += '\n';
    } else if (c === '\n' || c === ' ' || c === ' ') out += '\n';
    else if (c === '\t') out += ' ';
    else if (isControl(cp) || isInvisible(cp)) continue;
    else out += c;
  }
  return out;
}

const segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter() : null;

/** The characters a person sees: a letter and its accent stay together. */
function characters(word: string): string[] {
  return segmenter ? Array.from(segmenter.segment(word), (s) => s.segment) : Array.from(word);
}

/** Spaces, or a piece of a word ending at a hyphen, or a piece with none. */
const TOKENS = /[ ]+|[^ -]*-+|[^ -]+/g;

type Style = Parameters<Measure>[1];

function breakParagraph(paragraph: string, maxWidth: number, style: Style, measure: Measure): string[] {
  const lines: string[] = [];
  let line = '';
  let pending = '';
  let wrapped = false;
  const fits = (s: string) => measure(s, style) <= maxWidth;
  for (const token of paragraph.match(TOKENS) ?? []) {
    if (token.startsWith(' ')) {
      pending += token;
      continue;
    }
    for (;;) {
      // Spaces that start a line after a break are dropped; those that start
      // the paragraph are an indent and stay.
      const sep = line === '' && wrapped ? '' : pending;
      if (fits(line + sep + token)) {
        line += sep + token;
        break;
      }
      if (line !== '') {
        lines.push(line);
        line = '';
        wrapped = true;
        pending = '';
        continue;
      }
      if (sep !== '') {
        pending = '';
        continue;
      }
      // A word wider than the box, alone on its line: break it by character.
      let piece = '';
      for (const ch of characters(token)) {
        if (piece === '' || fits(piece + ch)) piece += ch;
        else {
          lines.push(piece);
          piece = ch;
        }
      }
      line = piece;
      wrapped = true;
      break;
    }
    pending = '';
  }
  lines.push(line);
  return lines;
}

/**
 * Breaks `text` into lines no wider than `maxWidth`: at spaces and after
 * hyphens, always at a newline (an empty line is kept), and a single word wider
 * than the box by character. Spaces at the end of a line do not count toward
 * its width and are dropped. The text is cleaned the way the PDF writer will
 * (see cleanText), so what is measured is what is printed.
 */
export function breakLines(text: string, maxWidth: number, style: Style, measure: Measure): string[] {
  return cleanText(text)
    .split('\n')
    .flatMap((paragraph) => breakParagraph(paragraph, maxWidth, style, measure));
}

export interface PlacedLine {
  text: string;
  /** The anchor for the alignment: the left edge, the middle or the right edge of the box. */
  x: number;
  baseline: number;
  align: 'left' | 'centre' | 'right';
}

/** Lays `text` out in `rect`; `overflows` when the lines need more height than the box has. */
export function layoutText(
  rect: Rect,
  text: string,
  style: TextStyle,
  measure: Measure,
): { lines: PlacedLine[]; overflows: boolean } {
  const x = style.align === 'left' ? rect.x : style.align === 'centre' ? rect.x + rect.w / 2 : rect.x + rect.w;
  const texts = breakLines(text, rect.w, style, measure);
  const lines = texts.map((t, i) => ({
    text: t,
    x,
    baseline: rect.y + i * style.size * LINE_HEIGHT + style.size * ASCENT[style.family],
    align: style.align,
  }));
  return { lines, overflows: texts.length * style.size * LINE_HEIGHT > rect.h + 1e-9 };
}

/** Whether `cp` is inside one of the sorted, non-overlapping ranges. */
function covered(cp: number, ranges: Array<[number, number]>): boolean {
  let lo = 0;
  let hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const [a, b] = ranges[mid] as [number, number];
    if (cp < a) hi = mid - 1;
    else if (cp > b) lo = mid + 1;
    else return true;
  }
  return false;
}

/**
 * The distinct characters of `text`, in order of appearance, that the font's
 * `coverage` (inclusive code point ranges, sorted) cannot draw. Spaces, tabs
 * and line breaks are always supported, and so is what the PDF writer takes out.
 */
export function unsupportedChars(text: string, coverage: Array<[number, number]>): string[] {
  const out: string[] = [];
  for (const c of new Set(Array.from(text))) {
    const cp = c.codePointAt(0) as number;
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === ' ' || c === ' ') continue;
    if (isControl(cp) || isInvisible(cp) || covered(cp, coverage)) continue;
    out.push(c);
  }
  return out;
}
