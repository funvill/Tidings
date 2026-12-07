import { produce } from "immer";
import { describe, expect, it } from "vitest";
import { addFrame } from "../book/edit";
import { newBook, type Book } from "../book/model";
import { useBook } from "../book/store";
import { photoRecord } from "../test/book";
import { dropPhotos, firstEmptyFrame, movePhotoToPaper } from "./drop";
import { placeOnThisPage } from "./place";

const photo = (id: string) => ({ id, width: 600, height: 400 });
const R = (x: number, y: number, w = 200, h = 200) => ({ x, y, w, h });

function book4(fill: (string | null)[]): { book: Book; ids: string[] } {
  const book = newBook("t", "premium-matte");
  const at = [R(36, 36), R(245, 36), R(36, 245), R(245, 245)];
  const ids = fill.map((p, i) => addFrame(book, book.spreads[2]!.id, at[i]!, p === null ? null : photo(p)));
  return { book, ids };
}

const photosOf = (b: Book) => b.spreads[2]!.frames.map((f) => f.photoId);

describe("dropPhotos", () => {
  it("fills a frame, and the following empty frames with the rest", () => {
    const { book, ids } = book4(["a", null, "c", null]);
    const next = produce(book, (d) => void dropPhotos(d, 2, { kind: "frame", id: ids[0]! }, [photo("x"), photo("y"), photo("z")], { x: 0, y: 0 }));
    expect(photosOf(next)).toEqual(["x", "y", "c", "z"]);
  });

  it("inserts into a gap and says which photos were pushed off a full page", () => {
    const { book } = book4(["a", "b", "c", "d"]);
    let out: string[] = [];
    const next = produce(book, (d) => {
      out = dropPhotos(d, 2, { kind: "gap", side: "left", index: 1, rect: R(0, 0) }, [photo("x")], { x: 0, y: 0 }).pushedOut;
    });
    expect(photosOf(next)).toEqual(["a", "x", "b", "c"]);
    expect(out).toEqual(["d"]);
  });

  it("adds a new frame of a sensible size on empty paper, one for each photo", () => {
    const { book } = book4([]);
    const next = produce(book, (d) => void dropPhotos(d, 2, { kind: "paper", side: "right" }, [photo("x"), photo("y")], { x: 1200, y: 400 }));
    const frames = next.spreads[2]!.frames;
    expect(frames.map((f) => f.photoId)).toEqual(["x", "y"]);
    expect(frames[0]!.rect).toEqual({ x: 1059, y: 306, w: 282, h: 188 });
    expect(frames[1]!.rect.x).toBe(1077);
  });
});

describe("movePhotoToPaper", () => {
  it("moves a frame's photo and caption into a new frame there, and leaves the old one empty", () => {
    const { book, ids } = book4(["a"]);
    const withCaption = produce(book, (d) => void (d.spreads[2]!.frames[0]!.caption = "Kyoto"));
    const next = produce(withCaption, (d) => void movePhotoToPaper(d, 2, ids[0]!, photo("a"), { x: 1200, y: 400 }));
    const [old, made] = next.spreads[2]!.frames;
    expect(old!.photoId).toBeNull();
    expect(made).toMatchObject({ photoId: "a", caption: "Kyoto", rect: { x: 1059, y: 306, w: 282, h: 188 } });
  });
});

describe("Place on this page", () => {
  /** Spread 2 with an empty frame on each page. */
  function bothPages(): { book: Book; left: string; right: string } {
    const book = newBook("t", "premium-matte");
    const left = addFrame(book, book.spreads[2]!.id, R(100, 100), null);
    const right = addFrame(book, book.spreads[2]!.id, R(1000, 100), null);
    return { book, left, right };
  }

  it("finds the first empty frame from the page asked for, then the other", () => {
    const { book, left, right } = bothPages();
    expect(firstEmptyFrame(book, 2)).toBe(left);
    expect(firstEmptyFrame(book, 2, "right")).toBe(right);
    const full = produce(book, (d) => void (d.spreads[2]!.frames.find((f) => f.id === right)!.photoId = "a"));
    expect(firstEmptyFrame(full, 2, "right")).toBe(left);
  });

  it("starts at the selected page", () => {
    const { book, right } = bothPages();
    useBook.getState().open("C:/Books/t.tidings", book, [photoRecord("C:/Photos/x.jpg", { id: "x" })]);
    useBook.getState().goToSpread(2);
    useBook.getState().selectPage("right");
    placeOnThisPage(["x"]);
    expect(useBook.getState().book!.spreads[2]!.frames.find((f) => f.id === right)!.photoId).toBe("x");
  });
});
