// A book's title made safe to use as a file name on Windows and Linux.
// Pure: no React, DOM or Tauri in here.

/** The name used when a title leaves nothing usable. */
export const UNTITLED = 'Untitled book';

/** Longest name kept, before " pages.pdf"; well inside every file system's limit. */
const MAX_LENGTH = 150;

/** Names Windows keeps for devices, whatever follows the first dot. */
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/**
 * `title` as a file name: the characters Windows refuses (`<>:"/\|?*`) and
 * control characters become a dash, leading spaces and trailing dots and
 * spaces go, a device name Windows reserves (`CON`, `con.2024`, `LPT1` …)
 * gets an underscore, and an empty result is "Untitled book".
 */
export function safeFileName(title: string): string {
  // eslint-disable-next-line no-control-regex
  let name = title.replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, '-');
  name = name.slice(0, MAX_LENGTH).replace(/^\s+/, '').replace(/[.\s]+$/, '');
  if (name === '') return UNTITLED;
  const stem = name.split('.')[0]!.trim();
  if (RESERVED.test(stem)) name = name.replace(/^([^.\s]+)/, '$1_');
  return name;
}

/** The export's file name: Blurb's pages file, or the plain PDF. */
export function exportFileName(title: string, kind: 'pages' | 'plain'): string {
  const name = safeFileName(title);
  return kind === 'pages' ? `${name} pages.pdf` : `${name}.pdf`;
}
