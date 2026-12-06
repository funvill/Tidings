import { describe, expect, it } from "vitest";
import { api } from ".";
import { createFakeApi, RAW_OR_VIDEO, type FakeApi } from "./fake";
import type { Api } from "./types";

// A fake that stops satisfying the interface fails the type check here.
const fake = createFakeApi() satisfies Api;

describe("the fake shell", () => {
  it("is what the page gets from the api module under Vitest", () => {
    expect(api).toHaveProperty("control");
  });

  it("round-trips a book: new, add photos, open", async () => {
    const f: FakeApi = createFakeApi();
    await f.bookNew("C:\\books\\trip.tidings", '{"title":"Trip"}', true);
    const added = await f.photosAdd(["C:\\p\\a.jpg", "C:\\p\\b.PNG", "C:\\p\\c.cr2", "C:\\p\\d.txt"]);
    expect(added.added.map((p) => p.file_name)).toEqual(["a.jpg", "b.PNG"]);
    expect(added.refused).toEqual([
      { name: "c.cr2", reason: RAW_OR_VIDEO },
      { name: "d.txt", reason: "This is not a picture" },
    ]);
    await f.bookClose();
    f.control.deleteFile("C:\\p\\b.PNG");
    const opened = await f.bookOpen("C:\\books\\trip.tidings");
    expect(opened.doc_json).toBe('{"title":"Trip"}');
    expect(opened.photos).toHaveLength(2);
    expect(opened.missing).toEqual([added.added[1]?.id]);
    expect((await f.settings.get()).recent_books).toEqual(["C:\\books\\trip.tidings"]);
  });

  it("reports a path added again as already there", async () => {
    await fake.bookNew("a.tidings", "{}", true);
    const first = await fake.photosAdd(["C:\\p\\a.jpg"]);
    const again = await fake.photosAdd(["c:/p/A.JPG"]);
    expect(again.added).toEqual([]);
    expect(again.already).toEqual([first.added[0]?.id]);
  });

  it("rejects adding with no book open, as the shell does", async () => {
    await expect(createFakeApi().photosAdd(["a.jpg"])).rejects.toMatchObject({ kind: "NoBookOpen" });
  });

  it("gives queued paste results in order, then NothingToPaste", async () => {
    const f = createFakeApi();
    await f.bookNew("a.tidings", "{}", true);
    const [photo] = (await f.photosAdd(["x.jpg"])).added;
    f.control.queuePaste({ added: [], already: [photo?.id ?? ""], refused: [] });
    expect((await f.photosPaste()).already).toEqual([photo?.id]);
    await expect(f.photosPaste()).rejects.toMatchObject({ kind: "NothingToPaste" });
  });

  it("hands out queued picks and sends events to listeners until they stop", async () => {
    const f = createFakeApi();
    f.control.queuePickPhotos(["a.jpg"]);
    expect(await f.pickPhotos()).toEqual(["a.jpg"]);
    expect(await f.pickPhotos()).toEqual([]);
    expect(await f.pickBook()).toBeNull();
    const seen: number[] = [];
    const stop = await f.onFilesDropped((d) => seen.push(d.x));
    f.control.emitFilesDropped({ paths: ["a.jpg"], x: 1, y: 2 });
    stop();
    f.control.emitFilesDropped({ paths: ["a.jpg"], x: 3, y: 4 });
    expect(seen).toEqual([1]);
    f.control.setLaunchRequest({ books: ["a.tidings"], photos: [] });
    expect((await f.openRequestTake()).books).toEqual(["a.tidings"]);
    expect((await f.openRequestTake()).books).toEqual([]);
  });

  it("keeps the open book open when another cannot be opened", async () => {
    const f = createFakeApi();
    await f.bookNew("a.tidings", "{}", true);
    await expect(f.bookOpen("nothing.tidings")).rejects.toMatchObject({ kind: "Io" });
    await expect(f.photosAdd(["x.jpg"])).resolves.toMatchObject({ added: [{ file_name: "x.jpg" }] });
  });

  it("replaces a book that is not open, and refuses to replace the one that is", async () => {
    const f = createFakeApi();
    await f.bookNew("old.tidings", '{"old":1}', true);
    await f.bookNew("b.tidings", "{}", true);
    await f.bookNew("old.tidings", '{"new":1}', true);
    await f.bookClose();
    expect((await f.bookOpen("old.tidings")).doc_json).toBe('{"new":1}');
    await expect(f.bookNew("old.tidings", "{}", true)).rejects.toMatchObject({ kind: "Io" });
  });

  it("sorts what it adds and refuses, once each, like the shell", async () => {
    const f = createFakeApi();
    await f.bookNew("a.tidings", "{}", true);
    const r = await f.photosAdd(["C:/p/z.jpg", "C:/p/b.txt", "C:/p/a.jpg", "C:/p/a.jpg", "C:/p/a.cr2"]);
    expect(r.added.map((p) => p.file_name)).toEqual(["a.jpg", "z.jpg"]);
    expect(r.refused.map((x) => x.name)).toEqual(["a.cr2", "b.txt"]);
  });

  it("refuses a picture whose file is gone", async () => {
    const f = createFakeApi();
    await f.bookNew("a.tidings", "{}", true);
    f.control.deleteFile("C:/p/gone.jpg");
    const r = await f.photosAdd(["C:/p/gone.jpg"]);
    expect(r.added).toEqual([]);
    expect(r.refused).toEqual([{ name: "gone.jpg", reason: "The file is not there any more." }]);
  });

  it("forgets everything on reset, and the shared api is reset after each test", async () => {
    const f = createFakeApi();
    await f.bookNew("a.tidings", "{}", true);
    f.control.queuePickBook("x");
    f.control.reset();
    expect(f.control.openBook()).toBeNull();
    expect(await f.pickBook()).toBeNull();
    expect((await f.settings.get()).recent_books).toEqual([]);
  });

  it("starts each test with the shared api empty (part one: leave something behind)", async () => {
    await (api as FakeApi).bookNew("leak.tidings", "{}", true);
    expect((api as FakeApi).control.openBook()).not.toBeNull();
  });

  it("starts each test with the shared api empty (part two: it is gone)", () => {
    expect((api as FakeApi).control.openBook()).toBeNull();
  });

  it("tells which book is open, and closes the book first when the same one is reopened", async () => {
    const f = createFakeApi();
    expect(await f.bookCurrent()).toBeNull();
    await f.bookNew("a.tidings", "{}", true);
    await f.bookNew("b.tidings", "{}", true);
    await expect(f.bookOpen("missing.tidings")).rejects.toMatchObject({ kind: "Io" });
    expect(await f.bookCurrent()).toBe("b.tidings");
    f.control.corrupt("b.tidings");
    await expect(f.bookOpen("b.tidings")).rejects.toMatchObject({ kind: "Io" });
    expect(await f.bookCurrent()).toBeNull();
  });
});

describe("the fake's new book without overwrite", () => {
  it("refuses a file that is there and leaves it", async () => {
    const f = createFakeApi();
    await f.bookNew("old.tidings", '{"old":1}', false);
    await f.bookClose();
    await expect(f.bookNew("old.tidings", '{"new":1}', false)).rejects.toMatchObject({ kind: "Io" });
    expect(f.control.readBook("old.tidings")?.docJson).toBe('{"old":1}');
  });
});

describe("the fake's saved layouts", () => {
  it("saves, lists in id order, replaces and deletes; refuses an unsafe id", async () => {
    const f = createFakeApi();
    await f.layoutsSave("b", '{"id":"b"}');
    await f.layoutsSave("a", '{"id":"a"}');
    expect(await f.layoutsList()).toEqual(['{"id":"a"}', '{"id":"b"}']);
    await f.layoutsSave("a", '{"id":"a","v":2}');
    await f.layoutsDelete("b");
    await f.layoutsDelete("b");
    expect(await f.layoutsList()).toEqual(['{"id":"a","v":2}']);
    await expect(f.layoutsSave("../x", "{}")).rejects.toMatchObject({ kind: "Other" });
    await expect(f.layoutsDelete("a/b")).rejects.toMatchObject({ kind: "Other" });
  });
});
