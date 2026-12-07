import { addSpineTitle, bookSpine, chooseCoverDesign, coverGeometry, setBookTitle, spineTextFits, spineTextStyle } from '../book/cover';
import { dpiIn } from '../book/draft';
import { placePhoto } from '../book/edit';
import type { Book } from '../book/model';

/** What the run knows of a photo for the cover. */
export interface CoverPhoto {
  id: string;
  width: number;
  height: number;
  favourite: boolean;
}

/**
 * The book's best landscape photo for a wrap cover on this spine: a
 * favourite first, then the one that prints at the most DPI over the whole
 * cover, then by id, so the run is the same every time. Undefined when there
 * is no landscape photo.
 */
export function bestCoverPhoto(photos: readonly CoverPhoto[], spine: number): CoverPhoto | undefined {
  const trim = coverGeometry(spine).trim;
  const wide = photos.filter((p) => p.width > p.height);
  return [...wide].sort(
    (a, b) => Number(b.favourite) - Number(a.favourite) || dpiIn(b, trim) - dpiIn(a, trim) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  )[0];
}

/**
 * The acceptance run's cover, made after the draft (which leaves the cover
 * alone) with the app's own cover edits: titled, the wrap-photo design with
 * the book's best landscape photo in it, and the title down the spine when
 * the spine is wide enough for it (`spineTitle` says whether it was). The
 * photo may also be on a page: design section 8 allows a photo used more
 * than once. The book given is not changed.
 */
export function coverForRun(book: Book, photos: readonly CoverPhoto[], title: string): { book: Book; photoId: string | null; spineTitle: boolean } {
  const next = structuredClone(book);
  setBookTitle(next, 'title', title);
  chooseCoverDesign(next, 'wrap-photo');
  const spine = bookSpine(next).pt;
  const best = bestCoverPhoto(photos, spine);
  const frame = next.cover.frames[0];
  if (best !== undefined && frame !== undefined) placePhoto(next, frame.id, best);
  const spineTitle = spineTextFits(spine, spineTextStyle(next));
  if (spineTitle) addSpineTitle(next);
  return { book: next, photoId: best?.id ?? null, spineTitle };
}
