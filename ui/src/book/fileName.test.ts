import { describe, expect, it } from 'vitest';
import { exportFileName, safeFileName } from './fileName';

describe('safeFileName', () => {
  it('keeps an ordinary title as it is', () => {
    expect(safeFileName('Japan 2026')).toBe('Japan 2026');
    expect(safeFileName('Café & friends, été')).toBe('Café & friends, été');
  });

  it('replaces the characters Windows refuses and control characters', () => {
    expect(safeFileName('a<b>c:d"e/f\\g|h?i*j')).toBe('a-b-c-d-e-f-g-h-i-j');
    expect(safeFileName('tab\there\nnew')).toBe('tab-here-new');
  });

  it('drops trailing dots and spaces, and leading spaces', () => {
    expect(safeFileName('  Summer...  ')).toBe('Summer');
    expect(safeFileName('Trip. . .')).toBe('Trip');
  });

  it('gives an empty or all-refused title a name', () => {
    expect(safeFileName('')).toBe('Untitled book');
    expect(safeFileName('   ')).toBe('Untitled book');
    expect(safeFileName('...')).toBe('Untitled book');
  });

  it('changes a name Windows reserves, judged before the first dot and in any case', () => {
    for (const reserved of ['CON', 'con', 'Prn', 'AUX', 'nul', 'COM1', 'com9', 'LPT1', 'lpt9', 'con.2024', 'NUL .x']) {
      const safe = safeFileName(reserved);
      expect(safe).not.toBe(reserved);
      expect(/^(con|prn|aux|nul|com\d|lpt\d)(\.|$| )/i.test(safe)).toBe(false);
    }
    expect(safeFileName('Console')).toBe('Console');
    expect(safeFileName('COM10')).toBe('COM10');
  });

  it('treats the console names and the superscript ports as reserved too', () => {
    for (const reserved of ['CONIN$', 'conout$', 'Conin$.txt', 'COM¹', 'com²', 'COM³', 'LPT¹', 'lpt²', 'LPT³.x']) {
      const safe = safeFileName(reserved);
      expect(safe, reserved).not.toBe(reserved);
      expect(safe.split('.')[0]!.trim().endsWith('_'), reserved).toBe(true);
    }
    expect(safeFileName('CONIN')).toBe('CONIN');
    expect(safeFileName('COM⁴')).toBe('COM⁴');
  });

  it('keeps a long title to a length every file system takes', () => {
    expect(safeFileName('x'.repeat(400)).length).toBeLessThanOrEqual(150);
  });

  it('cuts a long title between characters, never inside one', () => {
    // Each emoji is two UTF-16 code units; the limit counts code units.
    expect(safeFileName(`${'x'.repeat(149)}${'😀'.repeat(10)}`)).toBe('x'.repeat(149));
    expect(safeFileName(`${'x'.repeat(148)}${'😀'.repeat(10)}`)).toBe(`${'x'.repeat(148)}😀`);
    const emoji = safeFileName('😀'.repeat(200));
    expect(emoji).toBe('😀'.repeat(75));
    // No lone half of a surrogate pair is left.
    expect(Array.from(emoji).every((ch) => ch === '😀')).toBe(true);
  });
});

describe('exportFileName', () => {
  it('names the Blurb pages file and the plain PDF', () => {
    expect(exportFileName('Japan 2026', 'pages')).toBe('Japan 2026 pages.pdf');
    expect(exportFileName('Japan 2026', 'plain')).toBe('Japan 2026.pdf');
    expect(exportFileName('Japan 2026', 'cover')).toBe('Japan 2026 cover.pdf');
    expect(exportFileName('', 'pages')).toBe('Untitled book pages.pdf');
    expect(exportFileName('con', 'plain')).not.toMatch(/^con\./i);
    expect(exportFileName('con.2024', 'pages')).not.toMatch(/^con[. ]/i);
  });
});
