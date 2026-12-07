import { describe, expect, it } from 'vitest';
import { bookSpine, isSpineText } from '../book/cover';
import { newBook, type Book } from '../book/model';
import { blurbCoverJob } from '../book/printList';
import { bestCoverPhoto, coverForRun, type CoverPhoto } from './coverStep';

const ctxOf = (photos: CoverPhoto[]) => ({ photos: new Map(photos.map((p) => [p.id, p])), measure: () => 10 });

function withPages(pages: number): Book {
  const book = newBook('Old', 'premium-matte');
  while (2 * book.spreads.length - 2 < pages) book.spreads.push({ ...structuredClone(book.spreads[1]!), id: crypto.randomUUID() });
  return book;
}

describe('the acceptance run\'s cover', () => {
  const photos: CoverPhoto[] = [
    { id: 'tall', width: 4000, height: 6000, favourite: true },
    { id: 'small-wide', width: 1600, height: 1000, favourite: false },
    { id: 'big-wide', width: 6000, height: 4000, favourite: false },
    { id: 'fav-wide', width: 4500, height: 3000, favourite: true },
  ];

  it('picks a landscape photo: a favourite first, then the one that prints sharpest on the wrap', () => {
    expect(bestCoverPhoto(photos, 41)?.id).toBe('fav-wide');
    expect(bestCoverPhoto(photos.filter((p) => p.id !== 'fav-wide'), 41)?.id).toBe('big-wide');
    expect(bestCoverPhoto([photos[0]!], 41)).toBeUndefined();
  });

  it('gives the cover the wrap-photo design with that photo, the title, and the title down the spine', () => {
    const book = withPages(120);
    const { book: made, photoId, spineTitle } = coverForRun(book, photos, '2023');
    expect(photoId).toBe('fav-wide');
    expect(spineTitle).toBe(true);
    expect(made.title).toBe('2023');
    expect(made.cover.frames).toHaveLength(1);
    expect(made.cover.frames[0]!.photoId).toBe('fav-wide');
    const spine = bookSpine(made).pt;
    expect(made.cover.texts.filter((t) => t.text === '2023' && isSpineText(t, spine))).toHaveLength(1);
    expect(made.cover.texts.filter((t) => t.text === '2023' && !isSpineText(t, spine))).toHaveLength(1);
    expect(book.cover.frames[0]!.photoId).toBeNull();

    const job = blurbCoverJob(made, ctxOf(photos));
    const items = job.pages[0]!.items;
    expect(items.filter((it) => 'Photo' in it)).toHaveLength(1);
    // The spine title prints, turned to read down the spine.
    expect(items.filter((it) => 'TextLine' in it && it.TextLine.rotate === 'Clockwise90').length).toBeGreaterThan(0);
    expect(job.pages[0]?.width).toBe(1760 + spine);
    expect(job.pages[0]?.height).toBe(918);
  });

  it('leaves the spine plain, and says so, when it is too narrow for text', () => {
    const { book: made, spineTitle } = coverForRun(withPages(20), photos, '2023');
    expect(spineTitle).toBe(false);
    expect(made.cover.texts.filter((t) => isSpineText(t, bookSpine(made).pt))).toEqual([]);
  });
});
