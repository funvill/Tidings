import { describe, expect, it, vi } from 'vitest';
import { BOOK_FONT_FILES, CSS_FAMILY, cssFont, loadBookFonts } from './fonts';

describe('the book fonts on the page', () => {
  it('names the three families so they never collide with fonts installed on the computer', () => {
    expect(CSS_FAMILY).toEqual({
      Inter: 'Tidings Inter',
      'Source Serif 4': 'Tidings Source Serif 4',
      Caveat: 'Tidings Caveat',
    });
  });

  it('has the six files, a regular and a bold of each family', () => {
    expect(BOOK_FONT_FILES.map((f) => `${f.family}/${f.bold ? 700 : 400}`)).toEqual([
      'Inter/400',
      'Inter/700',
      'Source Serif 4/400',
      'Source Serif 4/700',
      'Caveat/400',
      'Caveat/700',
    ]);
    for (const f of BOOK_FONT_FILES) expect(f.url).toMatch(/\.ttf(\?|$)/);
    expect(new Set(BOOK_FONT_FILES.map((f) => f.url)).size).toBe(6);
  });

  it('gives the CSS font shorthand for a style', () => {
    expect(cssFont({ family: 'Source Serif 4', bold: true, size: 12 })).toBe('700 12px "Tidings Source Serif 4"');
    expect(cssFont({ family: 'Inter', bold: false, size: 9.5 })).toBe('400 9.5px "Tidings Inter"');
  });

  it('loads every file under its CSS family name and weight, then adds it', async () => {
    const made: Array<{ family: string; source: string; weight: string | undefined }> = [];
    const added: unknown[] = [];
    class FakeFace {
      constructor(
        readonly family: string,
        readonly source: string,
        descriptors?: { weight?: string },
      ) {
        made.push({ family, source, weight: descriptors?.weight });
      }
      load = vi.fn(async () => this);
    }
    await loadBookFonts({ FontFace: FakeFace as unknown as typeof FontFace, fonts: { add: (f) => void added.push(f) } });
    expect(added).toHaveLength(6);
    expect(made.map((m) => `${m.family}/${m.weight}`)).toEqual([
      'Tidings Inter/400',
      'Tidings Inter/700',
      'Tidings Source Serif 4/400',
      'Tidings Source Serif 4/700',
      'Tidings Caveat/400',
      'Tidings Caveat/700',
    ]);
    expect(made.every((m) => m.source.startsWith('url('))).toBe(true);
  });

  it('rejects when a font file cannot be loaded, so nothing is measured with a stand-in', async () => {
    class BadFace {
      load = async () => {
        throw new Error('no file');
      };
    }
    await expect(
      loadBookFonts({ FontFace: BadFace as unknown as typeof FontFace, fonts: { add: () => {} } }),
    ).rejects.toThrow('no file');
  });
});
