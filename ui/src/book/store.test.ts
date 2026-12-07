import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PhotoRecord } from '../api/bindings/PhotoRecord';
import { newBook } from './model';
import { flushAutosave, retrySave, startAutosave, useBook } from './store';

function photo(id: string): PhotoRecord {
  return {
    id,
    source: { kind: 'File', path: `C:/p/${id}.jpg` },
    file_name: `${id}.jpg`,
    bytes: 1,
    modified: 0,
    width: 10,
    height: 10,
    taken: null,
    info: { title: '', notes: '', keywords: [], people: [], place: '', alt_text: '', rating: null },
    favourite: false,
  };
}

function openFresh() {
  useBook.getState().close();
  useBook.getState().open('C:/books/a.tidings', newBook('Start', 'premium-matte'), []);
}

const title = () => useBook.getState().book?.title;
const rename = (t: string) => useBook.getState().change('Rename', (d) => void (d.title = t));

describe('book store history', () => {
  beforeEach(openFresh);

  it('undoes a change and offers redo', () => {
    rename('Later');
    expect(title()).toBe('Later');
    expect(useBook.getState().canUndo).toBe(true);
    useBook.getState().undo();
    expect(title()).toBe('Start');
    expect(useBook.getState().canRedo).toBe(true);
    useBook.getState().redo();
    expect(title()).toBe('Later');
  });

  it('clears redo on a new change', () => {
    rename('One');
    useBook.getState().undo();
    rename('Two');
    expect(useBook.getState().canRedo).toBe(false);
  });

  it('keeps only 200 undo steps', () => {
    for (let i = 1; i <= 201; i++) rename(`T${i}`);
    for (let i = 0; i < 300; i++) useBook.getState().undo();
    expect(title()).toBe('T1');
    expect(useBook.getState().canUndo).toBe(false);
  });

  it('does not touch the previous book (structural clone)', () => {
    const before = useBook.getState().book;
    rename('Other');
    expect(before?.title).toBe('Start');
  });

  it('ignores a change that changes nothing', () => {
    const before = useBook.getState().book;
    const revision = useBook.getState().revision;
    useBook.getState().change('Nothing', () => {});
    expect(useBook.getState().book).toBe(before);
    expect(useBook.getState().canUndo).toBe(false);
    expect(useBook.getState().revision).toBe(revision);
  });

  it('does not make library changes undo steps', () => {
    useBook.getState().setLibrary([photo('p1')]);
    expect(useBook.getState().library).toEqual([photo('p1')]);
    expect(useBook.getState().canUndo).toBe(false);
  });

  it('keeps the selection and the missing photos, and forgets them on close', () => {
    useBook.getState().open('C:/books/m.tidings', newBook('M', 'premium-matte'), [photo('p1'), photo('p2')], ['p2']);
    expect(useBook.getState().missing).toEqual(['p2']);
    useBook.getState().select(['p1', 'p2']);
    expect(useBook.getState().selection.photos).toEqual(['p1', 'p2']);
    useBook.getState().close();
    expect(useBook.getState().selection.photos).toEqual([]);
    expect(useBook.getState().missing).toEqual([]);
  });

  it('close forgets the book and history', () => {
    rename('X');
    useBook.getState().close();
    expect(useBook.getState().book).toBeNull();
    expect(useBook.getState().path).toBeNull();
    expect(useBook.getState().canUndo).toBe(false);
  });
});

describe('book store view and item selection', () => {
  beforeEach(openFresh);

  it('starts on the first spread, fitted, with the guides on and nothing selected', () => {
    expect(useBook.getState().view).toEqual({ spreadIndex: 0, zoom: 'fit', guides: true });
    expect(useBook.getState().selection).toEqual({ photos: [], items: [] });
  });

  it('moves between spreads inside the book, and is no undo step or edit', () => {
    const revision = useBook.getState().revision;
    useBook.getState().goToSpread(3);
    expect(useBook.getState().view.spreadIndex).toBe(3);
    useBook.getState().goToSpread(99);
    expect(useBook.getState().view.spreadIndex).toBe(10);
    useBook.getState().goToSpread(-4);
    // -1 is the cover, before the first spread
    expect(useBook.getState().view.spreadIndex).toBe(-1);
    expect(useBook.getState().canUndo).toBe(false);
    expect(useBook.getState().revision).toBe(revision);
  });

  it('forgets the selected items on another spread, but keeps the selected photos', () => {
    useBook.getState().select(['p1']);
    useBook.getState().selectItems(['f1', 't1']);
    expect(useBook.getState().selection).toEqual({ photos: ['p1'], items: ['f1', 't1'] });
    useBook.getState().select(['p2']);
    expect(useBook.getState().selection.items).toEqual(['f1', 't1']);
    useBook.getState().goToSpread(2);
    expect(useBook.getState().selection).toEqual({ photos: ['p2'], items: [] });
  });

  it('sets the zoom and the guides', () => {
    useBook.getState().setZoom(1.5);
    expect(useBook.getState().view.zoom).toBe(1.5);
    useBook.getState().setZoom('fit');
    expect(useBook.getState().view.zoom).toBe('fit');
    useBook.getState().setGuides(false);
    expect(useBook.getState().view.guides).toBe(false);
    expect(useBook.getState().canUndo).toBe(false);
  });

  it('stays on a spread the book has after an undo takes spreads away', () => {
    useBook.getState().change('Add', (d) => void d.spreads.splice(5, 0, { ...d.spreads[5]!, id: 'extra' }));
    useBook.getState().goToSpread(11);
    useBook.getState().undo();
    expect(useBook.getState().view.spreadIndex).toBe(10);
  });

  it('drops selected items that are no longer on the spread on screen after a change, undo or redo', () => {
    const frame = (id: string) => ({ id, rect: { x: 100, y: 100, w: 100, h: 100 }, photoId: null, crop: null, caption: '', border: null });
    useBook.getState().goToSpread(2);
    useBook.getState().change('Add', (d) => void d.spreads[2]!.frames.push(frame('f1'), frame('f2')));
    useBook.getState().selectItems(['f1', 'f2']);
    useBook.getState().change('Delete', (d) => void (d.spreads[2]!.frames = d.spreads[2]!.frames.filter((f) => f.id !== 'f2')));
    expect(useBook.getState().selection.items).toEqual(['f1']);
    useBook.getState().undo();
    useBook.getState().selectItems(['f1', 'f2']);
    useBook.getState().undo();
    expect(useBook.getState().selection.items).toEqual([]);
    useBook.getState().redo();
    useBook.getState().selectItems(['f1', 'f2']);
    // Moving the spread away takes its items off the screen.
    useBook.getState().change('Move', (d) => void d.spreads.splice(4, 0, ...d.spreads.splice(2, 1)));
    expect(useBook.getState().selection.items).toEqual([]);
  });

  it('goes back to the first spread and fit on open and close, and forgets the items', () => {
    useBook.getState().goToSpread(4);
    useBook.getState().setZoom(2);
    useBook.getState().selectItems(['f1']);
    useBook.getState().open('C:/books/b.tidings', newBook('B', 'premium-matte'), []);
    expect(useBook.getState().view.spreadIndex).toBe(0);
    expect(useBook.getState().view.zoom).toBe('fit');
    expect(useBook.getState().selection.items).toEqual([]);
    useBook.getState().goToSpread(4);
    useBook.getState().close();
    expect(useBook.getState().view.spreadIndex).toBe(0);
  });
});

describe('autosave', () => {
  let stop: () => void = () => {};
  beforeEach(() => {
    vi.useFakeTimers();
    openFresh();
  });
  afterEach(() => {
    stop();
    vi.useRealTimers();
  });

  it('saves once, 1000 ms after the last of three quick changes', async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    stop = startAutosave(save);
    rename('A');
    await vi.advanceTimersByTimeAsync(400);
    rename('B');
    await vi.advanceTimersByTimeAsync(400);
    rename('C');
    expect(useBook.getState().saveState).toBe('waiting');
    await vi.advanceTimersByTimeAsync(999);
    expect(save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(save).toHaveBeenCalledTimes(1);
    expect(JSON.parse(save.mock.calls[0]![1] as string).title).toBe('C');
    expect(useBook.getState().saveState).toBe('saved');
  });

  it('sets failed on a rejected save and retries on the next change', async () => {
    const save = vi.fn().mockRejectedValueOnce(new Error('disk')).mockResolvedValue(undefined);
    stop = startAutosave(save, 100);
    rename('A');
    await vi.advanceTimersByTimeAsync(100);
    expect(useBook.getState().saveState).toBe('failed');
    rename('B');
    await vi.advanceTimersByTimeAsync(100);
    expect(save).toHaveBeenCalledTimes(2);
    expect(useBook.getState().saveState).toBe('saved');
  });

  it('keeps the reason a save failed', async () => {
    const save = vi.fn().mockRejectedValueOnce({ kind: 'Io', detail: '{}' });
    stop = startAutosave(save, 100);
    rename('A');
    await vi.advanceTimersByTimeAsync(100);
    expect(useBook.getState().saveError).toEqual({ kind: 'Io', detail: '{}' });
  });

  it('retries a failed save with no further edit', async () => {
    const save = vi.fn().mockRejectedValueOnce(new Error('disk')).mockResolvedValue(undefined);
    stop = startAutosave(save, 100);
    rename('A');
    await vi.advanceTimersByTimeAsync(100);
    expect(useBook.getState().saveState).toBe('failed');
    await retrySave();
    expect(save).toHaveBeenCalledTimes(2);
    expect(JSON.parse(save.mock.calls[1]![1] as string).title).toBe('A');
    expect(useBook.getState().saveState).toBe('saved');
    expect(useBook.getState().saveError).toBeNull();
  });

  it('tries a failed save again when the book closes', async () => {
    const save = vi.fn().mockRejectedValueOnce(new Error('disk')).mockResolvedValue(undefined);
    stop = startAutosave(save, 100);
    rename('A');
    await vi.advanceTimersByTimeAsync(100);
    useBook.getState().close();
    await vi.advanceTimersByTimeAsync(0);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1]![0]).toBe('C:/books/a.tidings');
  });

  it('reports a save that fails after its book has closed', async () => {
    const lost = vi.fn();
    let fail: (e: unknown) => void = () => {};
    const save = vi.fn(() => new Promise<void>((_, reject) => (fail = reject)));
    stop = startAutosave(save, 100, { onLost: lost });
    rename('A');
    await vi.advanceTimersByTimeAsync(100);
    useBook.getState().close();
    fail({ kind: 'Io', detail: '{}' });
    await vi.advanceTimersByTimeAsync(0);
    expect(lost).toHaveBeenCalledWith('C:/books/a.tidings', { kind: 'Io', detail: '{}' });
  });

  it('does not report a failed save of the open book as lost', async () => {
    const lost = vi.fn();
    const save = vi.fn().mockRejectedValue(new Error('disk'));
    stop = startAutosave(save, 100, { onLost: lost });
    rename('A');
    await vi.advanceTimersByTimeAsync(100);
    expect(lost).not.toHaveBeenCalled();
  });

  it('does not save after stop', async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    stop = startAutosave(save, 100);
    rename('A');
    stop();
    await vi.advanceTimersByTimeAsync(500);
    expect(save).not.toHaveBeenCalled();
  });

  it('writes the edit when the book closes mid-wait', async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    stop = startAutosave(save);
    rename('Last');
    await vi.advanceTimersByTimeAsync(300);
    useBook.getState().close();
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]![0]).toBe('C:/books/a.tidings');
    expect(JSON.parse(save.mock.calls[0]![1] as string).title).toBe('Last');
    await vi.advanceTimersByTimeAsync(2000);
    expect(save).toHaveBeenCalledTimes(1);
    expect(useBook.getState().saveState).toBe('saved');
  });

  it('writes the old book to the old path when another book opens mid-wait', async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    stop = startAutosave(save);
    rename('Old edit');
    useBook.getState().open('C:/books/b.tidings', newBook('B', 'premium-matte'), []);
    await vi.advanceTimersByTimeAsync(2000);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]![0]).toBe('C:/books/a.tidings');
    expect(JSON.parse(save.mock.calls[0]![1] as string).title).toBe('Old edit');
  });

  it('exports flush to save at once', async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    stop = startAutosave(save);
    rename('Now');
    await flushAutosave();
    expect(save).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('serialises saves so they finish in order', async () => {
    const order: string[] = [];
    const releases: (() => void)[] = [];
    const save = vi.fn((_p: string, json: string) => {
      order.push(`start ${JSON.parse(json).title}`);
      return new Promise<void>((resolve) =>
        releases.push(() => {
          order.push(`end ${JSON.parse(json).title}`);
          resolve();
        }),
      );
    });
    stop = startAutosave(save, 100);
    rename('One');
    await vi.advanceTimersByTimeAsync(100);
    rename('Two');
    await vi.advanceTimersByTimeAsync(100);
    expect(save).toHaveBeenCalledTimes(1);
    releases[0]!();
    await vi.advanceTimersByTimeAsync(0);
    expect(save).toHaveBeenCalledTimes(2);
    releases[1]!();
    await vi.advanceTimersByTimeAsync(0);
    expect(order).toEqual(['start One', 'end One', 'start Two', 'end Two']);
    expect(useBook.getState().saveState).toBe('saved');
  });

  it('ignores a late result after the book closes', async () => {
    let fail: (e: Error) => void = () => {};
    const save = vi.fn(() => new Promise<void>((_, reject) => (fail = reject)));
    stop = startAutosave(save, 100);
    rename('A');
    await vi.advanceTimersByTimeAsync(100);
    useBook.getState().close();
    fail(new Error('late'));
    await vi.advanceTimersByTimeAsync(0);
    expect(useBook.getState().saveState).toBe('saved');
  });

  it('keeps the earlier book queued edit when a later book queues behind a slow save', async () => {
    const calls: { path: string; title: string }[] = [];
    const releases: (() => void)[] = [];
    const save = vi.fn((path: string, json: string) => {
      calls.push({ path, title: JSON.parse(json).title });
      return new Promise<void>((resolve) => releases.push(resolve));
    });
    stop = startAutosave(save, 100);
    rename('A1');
    await vi.advanceTimersByTimeAsync(100);
    expect(calls).toEqual([{ path: 'C:/books/a.tidings', title: 'A1' }]);
    rename('A2');
    useBook.getState().open('C:/books/b.tidings', newBook('B', 'premium-matte'), []);
    rename('B1');
    await vi.advanceTimersByTimeAsync(100);
    for (let i = 0; i < 3; i++) {
      releases[i]?.();
      await vi.advanceTimersByTimeAsync(0);
    }
    expect(calls).toEqual([
      { path: 'C:/books/a.tidings', title: 'A1' },
      { path: 'C:/books/a.tidings', title: 'A2' },
      { path: 'C:/books/b.tidings', title: 'B1' },
    ]);
  });

  it('does not strand a flush that lands right after the queue drains', async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    stop = startAutosave(save, 100);
    rename('A');
    const first = flushAutosave();
    rename('B');
    const second = flushAutosave();
    await Promise.all([first, second]);
    expect(save).toHaveBeenCalledTimes(2);
    expect(JSON.parse(save.mock.calls[1]![1] as string).title).toBe('B');
  });
});

describe('book store page selection and run-on changes', () => {
  beforeEach(openFresh);

  it('selects a page apart from items, and forgets it for items, another spread, open and close', () => {
    useBook.getState().goToSpread(2);
    useBook.getState().selectPage('left');
    expect(useBook.getState().page).toBe('left');
    expect(useBook.getState().selection.items).toEqual([]);
    useBook.getState().selectItems(['f1']);
    expect(useBook.getState().page).toBeNull();
    useBook.getState().selectPage('right');
    expect(useBook.getState().selection.items).toEqual([]);
    useBook.getState().selectItems([]);
    expect(useBook.getState().page).toBeNull();
    useBook.getState().selectPage('right');
    useBook.getState().goToSpread(3);
    expect(useBook.getState().page).toBeNull();
    useBook.getState().selectPage('left');
    useBook.getState().open('C:/books/b.tidings', newBook('B', 'premium-matte'), []);
    expect(useBook.getState().page).toBeNull();
    expect(useBook.getState().canUndo).toBe(false);
  });

  it('forgets the page when the spread on screen goes or the view moves, and keeps it through an edit there', () => {
    const st = () => useBook.getState();
    st().goToSpread(2);
    st().selectPage('left');
    st().change('Rename', (d) => void (d.title = 'Kept'));
    expect(st().page).toBe('left');
    st().change('Delete', (d) => void d.spreads.splice(2, 1));
    expect(st().page).toBeNull();
    st().selectPage('right');
    st().undo();
    expect(st().page).toBeNull();
    const last = st().book!.spreads.length - 1;
    st().goToSpread(last);
    st().selectPage('left');
    st().change('Delete last', (d) => void d.spreads.splice(last, 1));
    expect(st().view.spreadIndex).toBe(last - 1);
    expect(st().page).toBeNull();
  });

  it('makes one undo step of changes with the same key until settled', () => {
    for (const t of ['K', 'Ky', 'Kyo']) useBook.getState().change('Title', (d) => void (d.title = t), 'title');
    expect(title()).toBe('Kyo');
    useBook.getState().settle();
    useBook.getState().change('Title', (d) => void (d.title = 'Kyoto'), 'title');
    useBook.getState().undo();
    expect(title()).toBe('Kyo');
    useBook.getState().undo();
    expect(title()).toBe('Start');
    expect(useBook.getState().canUndo).toBe(false);
  });

  it('starts a new step for another key, a plain change, or after an undo', () => {
    useBook.getState().change('Title', (d) => void (d.title = 'A'), 'title');
    useBook.getState().change('Subtitle', (d) => void (d.subtitle = 'S'), 'subtitle');
    useBook.getState().change('Title', (d) => void (d.title = 'B'), 'title');
    rename('C');
    useBook.getState().change('Title', (d) => void (d.title = 'D'), 'title');
    useBook.getState().undo();
    expect(title()).toBe('C');
    useBook.getState().change('Title', (d) => void (d.title = 'E'), 'title');
    useBook.getState().undo();
    expect(title()).toBe('C');
    useBook.getState().undo();
    expect(title()).toBe('B');
    useBook.getState().undo();
    expect(useBook.getState().book?.subtitle).toBe('S');
  });
});

describe('book store taking back a run', () => {
  beforeEach(openFresh);

  it('takes back the open run of a key as if it never was, and nothing else', () => {
    rename('A');
    for (const t of ['A', '', 'J']) useBook.getState().change('Title', (d) => void (d.title = t || 'x'), 'title');
    useBook.getState().revertRun('title');
    expect(title()).toBe('A');
    expect(useBook.getState().canRedo).toBe(false);
    useBook.getState().undo();
    expect(title()).toBe('Start');
    useBook.getState().change('Title', (d) => void (d.title = 'B'), 'title');
    useBook.getState().settle();
    useBook.getState().revertRun('title');
    expect(title()).toBe('B');
  });
});

describe('the cover in the store', () => {
  beforeEach(openFresh);

  const frame = (id: string, x: number) => ({ id, rect: { x, y: 100, w: 100, h: 100 }, photoId: null, crop: null, caption: '', border: null });
  /** Adds spreads up to `pages` pages in one change. */
  const growTo = (pages: number) =>
    useBook.getState().change('Add', (d) => {
      while (2 * d.spreads.length - 2 < pages) d.spreads.splice(1, 0, { ...d.spreads[1]!, id: crypto.randomUUID() });
    });

  it('shows the cover at index -1 and keeps its selected items through a change, undo and redo', () => {
    useBook.getState().goToSpread(-1);
    expect(useBook.getState().view.spreadIndex).toBe(-1);
    useBook.getState().change('Add', (d) => void d.cover.frames.push(frame('c1', 100)));
    useBook.getState().selectItems(['c1']);
    useBook.getState().change('Rename', (d) => void (d.title = 'Other'));
    expect(useBook.getState().selection.items).toEqual(['c1']);
    expect(useBook.getState().view.spreadIndex).toBe(-1);
    useBook.getState().undo();
    expect(useBook.getState().view.spreadIndex).toBe(-1);
    expect(useBook.getState().selection.items).toEqual(['c1']);
  });

  it('keeps the page picked on the cover through a change', () => {
    useBook.getState().goToSpread(-1);
    useBook.getState().selectPage('right');
    useBook.getState().change('Rename', (d) => void (d.title = 'Other'));
    expect(useBook.getState().page).toBe('right');
  });

  it('moves the front of the cover with the spine when the page count changes it, in the same undo step (Review Focus 4)', () => {
    useBook.getState().change('Add', (d) => void d.cover.frames.push(frame('back', 100), frame('front', 1000)));
    growTo(52); // premium: 33 pt up to 50 pages, 41 pt from 52
    const cover = () => useBook.getState().book!.cover;
    expect(cover().frames.find((f) => f.id === 'front')!.rect.x).toBe(1008);
    expect(cover().frames.find((f) => f.id === 'back')!.rect.x).toBe(100);
    useBook.getState().undo();
    expect(cover().frames.find((f) => f.id === 'front')!.rect.x).toBe(1000);
  });

  it('leaves the cover alone when the spine is typed in (Review Focus 4)', () => {
    useBook.getState().change('Add', (d) => {
      d.cover.frames.push(frame('front', 1000));
      d.settings.spineOverride = 33;
    });
    growTo(52);
    expect(useBook.getState().book!.cover.frames.find((f) => f.id === 'front')!.rect.x).toBe(1000);
  });
});
