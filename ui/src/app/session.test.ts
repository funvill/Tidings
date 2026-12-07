import { describe, expect, it, vi } from "vitest";
import { api } from "../api";
import type { FakeApi } from "../api/fake";
import { newBook } from "../book/model";
import { flushAutosave, useBook } from "../book/store";
import { createBook, openBook, resetSession, startSession } from "./session";
import { exportStarted } from "./exportRun";
import { setShellBook, shellBook } from "./shellBook";

const fake = api as FakeApi;

describe("a failed open", () => {
  it("keeps the book on screen when the shell kept it open", async () => {
    resetSession();
    await createBook("C:/books/a.tidings", "A", "standard");
    expect(await openBook("C:/books/missing.tidings")).toBe(false);
    expect(useBook.getState().path).toBe("C:/books/a.tidings");
  });

  it("goes back to the start when the shell has no book open any more", async () => {
    resetSession();
    await createBook("C:/books/a.tidings", "A", "standard");
    await api.bookClose();
    expect(await openBook("C:/books/missing.tidings")).toBe(false);
    expect(useBook.getState().book).toBeNull();
  });
});

describe("overlapping opens", () => {
  it("keeps saving when a second open fails after the first succeeded", async () => {
    resetSession();
    await createBook("C:/books/a.tidings", "A", "standard");
    await api.bookNew("C:/books/b.tidings", JSON.stringify(newBook("B", "standard")), true);
    await api.bookClose();
    await api.bookOpen("C:/books/a.tidings");
    vi.mocked(api.bookSaveDoc).mockClear();
    const stop = startSession({ delayMs: 10 });
    try {
      const [one, two] = await Promise.all([openBook("C:/books/b.tidings"), openBook("C:/books/missing.tidings")]);
      expect([one, two]).toEqual([true, false]);
      expect(useBook.getState().path).toBe("C:/books/b.tidings");
      expect(shellBook()).toBe("C:/books/b.tidings");
      useBook.getState().change("Rename", (d) => void (d.title = "B edited"));
      await flushAutosave();
      expect(api.bookSaveDoc).toHaveBeenCalledTimes(1);
      expect(JSON.parse(fake.control.readBook("C:/books/b.tidings")!.docJson).title).toBe("B edited");
    } finally {
      stop();
    }
  });

  it("runs opens one after the other", async () => {
    resetSession();
    await api.bookNew("C:/books/a.tidings", JSON.stringify(newBook("A", "standard")), true);
    await api.bookNew("C:/books/b.tidings", JSON.stringify(newBook("B", "standard")), true);
    await api.bookClose();
    let running = 0;
    let most = 0;
    const real = vi.mocked(api.bookOpen).getMockImplementation()!;
    vi.mocked(api.bookOpen).mockImplementation(async (path) => {
      most = Math.max(most, ++running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      return real(path);
    });
    await Promise.all([openBook("C:/books/a.tidings"), openBook("C:/books/b.tidings")]);
    expect(most).toBe(1);
    expect(useBook.getState().path).toBe("C:/books/b.tidings");
  });

  it("takes the shell's word for which book is open after a failed open", async () => {
    resetSession();
    await createBook("C:/books/a.tidings", "A", "standard");
    setShellBook(null); // the page lost track
    expect(await openBook("C:/books/missing.tidings")).toBe(false);
    expect(shellBook()).toBe("C:/books/a.tidings");
  });
});

describe("purging removed photos at open", () => {
  const doc = (removed: unknown[], used: string[]) => {
    const book = newBook("P", "standard");
    for (const id of used) {
      book.spreads[2]!.frames.push({ id: `f-${id}`, rect: { x: 0, y: 0, w: 10, h: 10 }, photoId: id, crop: null, caption: "", border: null });
    }
    return JSON.stringify({ ...book, removed });
  };

  it("leaves a photo a frame still uses, and ignores entries that are not ids", async () => {
    resetSession();
    await api.bookNew("C:/books/p.tidings", "{}", true);
    const { added } = await api.photosAdd(["C:\\p\\a.jpg", "C:\\p\\b.jpg"]);
    const [a, b] = added;
    await api.bookSaveDoc(doc([a!.id, 7, null, { x: 1 }, b!.id], [b!.id]));
    await api.bookClose();
    vi.mocked(api.photosRemove).mockClear();

    expect(await openBook("C:/books/p.tidings")).toBe(true);

    expect(api.photosRemove).toHaveBeenCalledWith([a!.id]);
    expect(useBook.getState().library.map((p) => p.id)).toEqual([b!.id]);
    // The used one is no longer listed as removed, so it shows again.
    expect(useBook.getState().book!.removed).toEqual([]);
  });

  it("asks the shell for nothing when every entry is unusable", async () => {
    resetSession();
    await api.bookNew("C:/books/p.tidings", doc([1, null], []), true);
    await api.bookClose();
    vi.mocked(api.photosRemove).mockClear();
    expect(await openBook("C:/books/p.tidings")).toBe(true);
    expect(api.photosRemove).not.toHaveBeenCalled();
    expect(useBook.getState().book!.removed).toEqual([]);
  });
});

describe("closing the window during an export", () => {
  it("cancels the export and waits for it to stop before the window closes", async () => {
    resetSession();
    await createBook("C:/books/e.tidings", "E", "standard");
    const stop = startSession();
    await Promise.resolve();
    const cancel = vi.fn();
    const finished = exportStarted(cancel);
    fake.control.emitCloseRequested();
    await vi.waitFor(() => expect(cancel).toHaveBeenCalledOnce());
    await new Promise((r) => setTimeout(r, 20));
    expect(api.windowCloseNow).not.toHaveBeenCalled();
    finished();
    await vi.waitFor(() => expect(api.windowCloseNow).toHaveBeenCalledOnce());
    stop();
  });

  it("closes at once when no export is running", async () => {
    resetSession();
    await createBook("C:/books/f.tidings", "F", "standard");
    const stop = startSession();
    await Promise.resolve();
    exportStarted(vi.fn())();
    fake.control.emitCloseRequested();
    await vi.waitFor(() => expect(api.windowCloseNow).toHaveBeenCalledOnce());
    stop();
  });
});
