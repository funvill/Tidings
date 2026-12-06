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

  it('keeps a long title to a length every file system takes', () => {
    expect(safeFileName('x'.repeat(400)).length).toBeLessThanOrEqual(150);
  });
});

describe('exportFileName', () => {
  it('names the Blurb pages file and the plain PDF', () => {
    expect(exportFileName('Japan 2026', 'pages')).toBe('Japan 2026 pages.pdf');
    expect(exportFileName('Japan 2026', 'plain')).toBe('Japan 2026.pdf');
    expect(exportFileName('', 'pages')).toBe('Untitled book pages.pdf');
    expect(exportFileName('con', 'plain')).not.toMatch(/^con\./i);
    expect(exportFileName('con.2024', 'pages')).not.toMatch(/^con[. ]/i);
  });
});
