import { describe, expect, it } from "vitest";
import { photoRecord } from "../test/book";
import { newBook } from "./model";
import { visibleLibrary, visibleMissing } from "./library";

const records = () => ["a", "b", "c"].map((n) => photoRecord(`C:\\P\\${n}.jpg`, { id: n }));

describe("the library as the person sees it", () => {
  it("is every photo when none is removed", () => {
    const library = records();
    expect(visibleLibrary({ library, book: newBook("A", "standard") })).toBe(library);
  });

  it("leaves out the photos the book removed, and keeps the rest in order", () => {
    const book = newBook("A", "standard");
    book.removed = ["b"];
    expect(visibleLibrary({ library: records(), book }).map((p) => p.id)).toEqual(["a", "c"]);
  });

  it("is the same list again for the same inputs, so a subscriber does not redraw", () => {
    const library = records();
    const book = newBook("A", "standard");
    book.removed = ["b"];
    expect(visibleLibrary({ library, book })).toBe(visibleLibrary({ library, book }));
  });

  it("is empty with no book", () => {
    expect(visibleLibrary({ library: records(), book: null })).toEqual([]);
  });

  it("counts a removed photo's missing file as nothing", () => {
    const book = newBook("A", "standard");
    book.removed = ["b"];
    expect(visibleMissing({ library: records(), book, missing: ["b", "c", "gone"] })).toEqual(["c"]);
  });
});
