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
    await f.bookNew("C:\\books\\trip.tidings", '{"title":"Trip"}');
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
    await fake.bookNew("a.tidings", "{}");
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
    await f.bookNew("a.tidings", "{}");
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
});
