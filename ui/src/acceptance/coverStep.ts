import { bookSpine, coverDesign, reflowCover } from '../book/cover';
import type { Book } from '../book/model';

/**
 * The drafted book's cover, as the acceptance run prints it: titled, and with
 * a design. The draft leaves the cover alone, so a cover that has a design
 * moves with the spine as the page does when pages are added (`reflowCover`,
 * from the spine the book had before the draft); one with nothing on it gets
 * the starting design for the book's spine. The book given is not changed.
 */
export function coverAfterDraft(book: Book, spineBefore: number, title: string): Book {
  const next: Book = { ...structuredClone(book), title };
  if (next.cover.frames.length === 0 && next.cover.texts.length === 0) {
    next.cover = coverDesign('front-photo-band', next);
  } else {
    reflowCover(next.cover, spineBefore, bookSpine(next).pt);
  }
  return next;
}
