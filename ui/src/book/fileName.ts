// A book's title made safe to use as a file name on Windows and Linux.
// Pure: no React, DOM or Tauri in here.

/** The name used when a title leaves nothing usable. */
export const UNTITLED = 'Untitled book';

/** Longest name kept, before " pages.pdf"; well inside every file system's limit. */
const MAX_LENGTH = 150;

/**
 * Names Windows keeps for devices, whatever follows the first dot: the
 * consoles, and the ports with a digit or a superscript one to three.
 */
const RESERVED = /^(con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])$/i;

/**
 * `title` as a file name: the characters Windows refuses (`<>:"/\|?*`) and
 * control characters become a dash, leading spaces and trailing dots and
 * spaces go, a device name Windows reserves (`CON`, `con.2024`, `LPT1` …)
 * gets an underscore, and an empty result is "Untitled book". At most
 * 150 UTF-16 code units are kept.
 */
export function safeFileName(title: string): string {
  // eslint-disable-next-line no-control-regex
  let name = title.replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, '-');
  name = cut(name, MAX_LENGTH).replace(/^\s+/, '').replace(/[.\s]+$/, '');
  if (name === '') return UNTITLED;
  const stem = name.split('.')[0]!.trim();
  if (RESERVED.test(stem)) name = name.replace(/^([^.\s]+)/, '$1_');
  return name;
}

/**
 * At most `max` UTF-16 code units of `text` (what Windows counts), cut
 * between characters (code points), never inside a surrogate pair.
 */
function cut(text: string, max: number): string {
  let kept = '';
  for (const ch of text) {
    if (kept.length + ch.length > max) break;
    kept += ch;
  }
  return kept;
}

/** The export's file name: Blurb's pages or cover file, or the plain PDF. */
export function exportFileName(title: string, kind: 'pages' | 'cover' | 'plain'): string {
  const name = safeFileName(title);
  return kind === 'plain' ? `${name}.pdf` : `${name} ${kind}.pdf`;
}
