import { describe, expect, it } from 'vitest';
import { bookSpine, coverGeometry } from '../book/cover';
import { newBook } from '../book/model';
import { blurbCoverJob } from '../book/printList';
import { coverAfterDraft } from './coverStep';

describe('the acceptance run\'s cover', () => {
  it('keeps a cover that has a design, titled and moved to the book\'s spine', () => {
    const book = newBook('Old', 'premium-matte');
    const was = bookSpine(book).pt;
    const longer = { ...book, spreads: [...book.spreads, ...book.spreads, ...book.spreads] };
    const now = bookSpine(longer).pt;
    expect(now).not.toBe(was);
    const made = coverAfterDraft(longer, was, '2023');
    expect(made.title).toBe('2023');
    expect(made.cover.frames).toHaveLength(book.cover.frames.length);
    const g = coverGeometry(now);
    const right = Math.max(...made.cover.frames.map((f) => f.rect.x + f.rect.w));
    expect(right).toBe(g.trim.w);
    expect(longer.cover).toBe(book.cover);
  });

  it('gives a cover with no design the starting design for the book\'s spine', () => {
    const book = newBook('2023', 'premium-matte');
    const bare = { ...book, cover: { ...book.cover, frames: [], texts: [] } };
    const made = coverAfterDraft(bare, bookSpine(bare).pt, '2023');
    expect(made.cover.frames).toHaveLength(1);
    expect(made.cover.texts.some((t) => t.text === '2023')).toBe(true);
    const job = blurbCoverJob(made, { photos: new Map(), measure: () => 10 });
    expect(job.pages[0]?.width).toBe(1760 + bookSpine(made).pt);
    expect(job.pages[0]?.height).toBe(918);
    expect(job.pages[0]?.trim.x).toBe(22);
  });
});
