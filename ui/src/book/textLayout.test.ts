import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ASCENT,
  INVISIBLE_RANGES,
  LINE_HEIGHT,
  breakLines,
  cleanText,
  layoutText,
  unsupportedChars,
  type Measure,
} from './textLayout';
import type { TextStyle } from './model';

/** The repository root: this file is ui/src/book/. */
const repo = resolve(import.meta.dirname, '../../..');

const style: TextStyle = { family: 'Inter', bold: false, size: 10, color: { kind: 'black' }, align: 'left' };
/** Five points a character. */
const five: Measure = (text) => Array.from(text).length * 5;

describe('breakLines', () => {
  it('breaks at a space when the next word does not fit', () => {
    expect(breakLines('aaa bbb ccc', 35, style, five)).toEqual(['aaa bbb', 'ccc']);
  });

  it('keeps a text that fits on one line', () => {
    expect(breakLines('aaa bbb', 35, style, five)).toEqual(['aaa bbb']);
    expect(breakLines('', 35, style, five)).toEqual(['']);
  });

  it('always breaks at a newline and keeps an empty line', () => {
    expect(breakLines('a\n\nb', 100, style, five)).toEqual(['a', '', 'b']);
    expect(breakLines('a\r\nb\rc\u2028d\u2029e', 100, style, five)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(breakLines('a\n', 100, style, five)).toEqual(['a', '']);
  });

  it('breaks after a hyphen', () => {
    expect(breakLines('well-known fact', 55, style, five)).toEqual(['well-known', 'fact']);
    expect(breakLines('well-known', 30, style, five)).toEqual(['well-', 'known']);
  });

  it('splits a word wider than the box by character', () => {
    expect(breakLines('a'.repeat(20), 50, style, five)).toEqual(['a'.repeat(10), 'a'.repeat(10)]);
    expect(breakLines('a'.repeat(25), 50, style, five)).toEqual(['a'.repeat(10), 'a'.repeat(10), 'a'.repeat(5)]);
  });

  it('starts the long word on a new line when the line already has words', () => {
    expect(breakLines('ab ' + 'c'.repeat(12), 50, style, five)).toEqual(['ab', 'c'.repeat(10), 'cc']);
  });

  it('does not count trailing spaces toward the width', () => {
    expect(breakLines('aaaaaaa     bbb', 35, style, five)).toEqual(['aaaaaaa', 'bbb']);
    expect(breakLines('aaaaaaa      ', 35, style, five)).toEqual(['aaaaaaa']);
  });

  it('puts a character wider than the box on its own line instead of looping', () => {
    expect(breakLines('abc', 2, style, five)).toEqual(['a', 'b', 'c']);
    expect(breakLines('abc', 0, style, five)).toEqual(['a', 'b', 'c']);
  });

  it('does not split an emoji', () => {
    expect(breakLines('😀😀😀', 10, style, five)).toEqual(['😀😀', '😀']);
  });

  it('measures with the style it was given', () => {
    const seen: string[] = [];
    breakLines('a b', 100, { ...style, family: 'Caveat', bold: true, size: 18 }, (t, s) => {
      seen.push(`${s.family}/${s.bold}/${s.size}`);
      return t.length;
    });
    expect(new Set(seen)).toEqual(new Set(['Caveat/true/18']));
  });
});

describe('cleanText: the same characters the PDF writer drops', () => {
  it('turns a tab into a space and removes control and invisible characters', () => {
    expect(cleanText('a\tb')).toBe('a b');
    expect(cleanText('ab\u0000\u007f\u0085')).toBe('ab');
    expect(cleanText('co\u00adop\u200b\ufeff')).toBe('coop');
    expect(cleanText('a\nb')).toBe('a\nb');
    expect(cleanText('a\r\nb\rc\u2028d\u2029e')).toBe('a\nb\nc\nd\ne');
  });

  it('does not measure what is stripped: a soft hyphen adds no width', () => {
    expect(breakLines('co\u00adop', 100, style, five)).toEqual(['coop']);
  });

  it('lists the same invisible characters as is_invisible in print/text.rs', () => {
    const rust = readFileSync(resolve(repo, 'crates/tidings-core/src/print/text.rs'), 'utf8');
    const body = /fn is_invisible\(c: char\) -> bool \{([\s\S]*?)\n\}/.exec(rust)?.[1] ?? '';
    const cps = (lit: string) => parseInt(lit, 16);
    const fromRust = new Set<number>();
    for (const m of body.matchAll(/'\\u\{([0-9a-f]+)\}'(?:\.\.='\\u\{([0-9a-f]+)\}')?/g)) {
      const a = cps(m[1] as string);
      const b = m[2] === undefined ? a : cps(m[2]);
      for (let c = a; c <= b; c++) fromRust.add(c);
    }
    const fromTs = new Set<number>();
    for (const [a, b] of INVISIBLE_RANGES) for (let c = a; c <= b; c++) fromTs.add(c);
    expect(fromRust.size).toBeGreaterThan(20);
    expect([...fromTs].sort((x, y) => x - y)).toEqual([...fromRust].sort((x, y) => x - y));
  });
});

describe('layoutText', () => {
  const rect = { x: 100, y: 50, w: 200, h: 100 };

  it('anchors each alignment at the left edge, the middle or the right edge', () => {
    const at = (align: TextStyle['align']) => layoutText(rect, 'hi', { ...style, align }, five).lines[0]?.x;
    expect(at('left')).toBe(100);
    expect(at('centre')).toBe(200);
    expect(at('right')).toBe(300);
    expect(layoutText(rect, 'hi', { ...style, align: 'centre' }, five).lines[0]?.align).toBe('centre');
  });

  it('puts line i baseline at y + i x size x 1.3 + size x ASCENT', () => {
    const { lines } = layoutText(rect, 'a\nb\nc', style, five);
    expect(lines).toHaveLength(3);
    expect(lines[2]?.baseline).toBeCloseTo(50 + 2 * 10 * LINE_HEIGHT + 10 * ASCENT.Inter, 9);
    expect(lines[0]?.baseline).toBeCloseTo(50 + 10 * ASCENT.Inter, 9);
    expect(LINE_HEIGHT).toBe(1.3);
  });

  it('uses the family ascent', () => {
    const base = (family: TextStyle['family']) => layoutText(rect, 'a', { ...style, family }, five).lines[0]?.baseline;
    expect(base('Caveat')).toBeCloseTo(50 + 10 * ASCENT.Caveat, 9);
    expect(base('Source Serif 4')).toBeCloseTo(50 + 10 * ASCENT['Source Serif 4'], 9);
  });

  it('wraps to the box width and keeps the cleaned text of each line', () => {
    const { lines } = layoutText({ ...rect, w: 35 }, 'aaa\tbbb ccc', style, five);
    expect(lines.map((l) => l.text)).toEqual(['aaa bbb', 'ccc']);
  });

  it('overflows when the lines need more height than the box has', () => {
    const three = 'a\nb\nc';
    expect(layoutText({ ...rect, h: 30 }, three, style, five).overflows).toBe(true);
    expect(layoutText({ ...rect, h: 40 }, three, style, five).overflows).toBe(false);
  });
});

describe('unsupportedChars', () => {
  const latin: Array<[number, number]> = [
    [0x20, 0x7e],
    [0xa0, 0x17f],
  ];

  it('lists each character the coverage lacks once, in order', () => {
    expect(unsupportedChars('Hi 😀 你', latin)).toEqual(['😀', '你']);
    expect(unsupportedChars('你好你😀😀', latin)).toEqual(['你', '好', '😀']);
  });

  it('always allows spaces, tabs and newlines, and what the PDF writer drops', () => {
    expect(unsupportedChars('a b\tc\nd\r\ne\u200bf\u00ad', [[0x61, 0x66]])).toEqual([]);
  });

  it('finds characters in the middle of ranges and at their ends', () => {
    expect(unsupportedChars('é~\u017f\u0180', latin)).toEqual(['\u0180']);
  });
});

describe('ASCENT comes from the font files', () => {
  
  /** hhea ascender and descender and the em, read straight from the font's tables. */
  function metrics(file: string) {
    const b = readFileSync(resolve(repo, 'resources/fonts', file));
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const tables = new Map<string, number>();
    for (let i = 0; i < v.getUint16(4); i++) {
      const rec = 12 + i * 16;
      tables.set(b.toString('latin1', rec, rec + 4), v.getUint32(rec + 8));
    }
    const hhea = tables.get('hhea') as number;
    const head = tables.get('head') as number;
    const em = v.getUint16(head + 18);
    return { ascent: v.getInt16(hhea + 4) / em, descent: -v.getInt16(hhea + 6) / em, gap: v.getInt16(hhea + 8) };
  }

  const files: Record<TextStyle['family'], string> = {
    Inter: 'Inter',
    'Source Serif 4': 'SourceSerif4',
    Caveat: 'Caveat',
  };

  for (const family of Object.keys(files) as Array<TextStyle['family']>) {
    it(`matches the ${family} files: the baseline in a ${LINE_HEIGHT} line, content centred`, () => {
      for (const weight of ['Regular', 'Bold']) {
        const m = metrics(`${files[family]}-${weight}.ttf`);
        expect(m.gap).toBe(0);
        // The line's extra height is shared above and below the ascent and descent.
        const expected = (LINE_HEIGHT + m.ascent - m.descent) / 2;
        expect(ASCENT[family]).toBeCloseTo(expected, 4);
      }
    });
  }
});
