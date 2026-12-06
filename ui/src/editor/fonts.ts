// The book's six font files on the page, under names of their own so they
// never collide with fonts installed on the computer. They are the same files
// the PDF writer embeds (resources/fonts): Vite serves them from there in
// development and copies them into the build.

import type { TextStyle } from '../book/model';
import caveatBold from '../../../resources/fonts/Caveat-Bold.ttf?url';
import caveatRegular from '../../../resources/fonts/Caveat-Regular.ttf?url';
import interBold from '../../../resources/fonts/Inter-Bold.ttf?url';
import interRegular from '../../../resources/fonts/Inter-Regular.ttf?url';
import serifBold from '../../../resources/fonts/SourceSerif4-Bold.ttf?url';
import serifRegular from '../../../resources/fonts/SourceSerif4-Regular.ttf?url';

type Family = TextStyle['family'];

/** The family name CSS and the canvas use for each book family. */
export const CSS_FAMILY: Record<Family, string> = {
  Inter: 'Tidings Inter',
  'Source Serif 4': 'Tidings Source Serif 4',
  Caveat: 'Tidings Caveat',
};

export interface BookFontFile {
  family: Family;
  bold: boolean;
  url: string;
}

export const BOOK_FONT_FILES: readonly BookFontFile[] = [
  { family: 'Inter', bold: false, url: interRegular },
  { family: 'Inter', bold: true, url: interBold },
  { family: 'Source Serif 4', bold: false, url: serifRegular },
  { family: 'Source Serif 4', bold: true, url: serifBold },
  { family: 'Caveat', bold: false, url: caveatRegular },
  { family: 'Caveat', bold: true, url: caveatBold },
];

/** The CSS `font` shorthand for a style: weight, size in CSS pixels, family. */
export function cssFont(style: { family: string; bold: boolean; size: number }): string {
  const family = CSS_FAMILY[style.family as Family] ?? style.family;
  return `${style.bold ? 700 : 400} ${style.size}px "${family}"`;
}

/** What loading needs from the browser; the page passes `document.fonts` and `FontFace`. */
export interface FontHost {
  FontFace: typeof FontFace;
  fonts: { add(face: FontFace): unknown };
}

/**
 * Loads the six files and adds them to the document, so the page and the
 * canvas can use them. Rejects if any file cannot be loaded: text must not be
 * measured in a stand-in font and then printed in another.
 */
export async function loadBookFonts(host: FontHost = { FontFace, fonts: document.fonts }): Promise<void> {
  await Promise.all(
    BOOK_FONT_FILES.map(async (file) => {
      const face = new host.FontFace(CSS_FAMILY[file.family], `url(${JSON.stringify(file.url)})`, {
        weight: file.bold ? '700' : '400',
        style: 'normal',
      });
      host.fonts.add(await face.load());
    }),
  );
}
