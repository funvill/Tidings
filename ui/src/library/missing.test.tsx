import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { api } from "../api";
import { useBook } from "../book/store";
import { openBook } from "../app/session";
import { fake, makeBook, openInApp, photoPaths } from "../test/book";

const warning = () => screen.queryByText(/can't be found\./);
const tile = (name: string | RegExp) => screen.getByRole("option", { name });
const OTHER = "C:\\Books\\Kyoto.tidings";
const gone = (n: number) => `C:\\Photos\\IMG_000${n}.jpg`;
const focusWindow = () => act(() => void window.dispatchEvent(new Event("focus")));

describe("the missing photos banner", () => {
  it("is not there when nothing is missing", async () => {
    await makeBook({ photos: photoPaths(2) });
    await openInApp();
    expect(warning()).not.toBeInTheDocument();
  });

  it("counts the photos that can't be found, and offers Find photos…", async () => {
    await makeBook({ photos: photoPaths(3) });
    fake.control.deleteFile(gone(1));
    fake.control.deleteFile(gone(2));
    await openInApp();
    expect(screen.getByText("2 photos can't be found. They may have moved.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Find photos…" })).toBeInTheDocument();
  });

  it("says it in the singular for one photo", async () => {
    await makeBook({ photos: photoPaths(2) });
    fake.control.deleteFile(gone(1));
    await openInApp();
    expect(screen.getByText("1 photo can't be found. It may have moved.")).toBeInTheDocument();
  });

  it("leaves a missing photo in its place with the Missing badge", async () => {
    await makeBook({ photos: photoPaths(3) });
    fake.control.deleteFile(gone(2));
    await openInApp();
    const names = within(screen.getByRole("region", { name: "Library" })).getAllByRole("option").map((t) => t.getAttribute("aria-label"));
    expect(names).toEqual(["IMG_0001.jpg", "IMG_0002.jpg, missing", "IMG_0003.jpg"]);
    expect(within(tile("IMG_0002.jpg, missing")).getByText("Missing")).toBeInTheDocument();
  });

  it("does not count a photo the book removed", async () => {
    const ids = await makeBook({
      photos: photoPaths(2),
      arrange: (book, made) => void (book.removed = [made.get("IMG_0001.jpg")!]),
    });
    fake.control.deleteFile(gone(1));
    await openInApp();
    expect(ids.size).toBe(2);
    // The purge at open takes the removed photo out, so nothing is missing.
    expect(warning()).not.toBeInTheDocument();
  });

  it("does not count a removed photo that is removed after the book opened", async () => {
    await makeBook({ photos: photoPaths(2) });
    fake.control.deleteFile(gone(1));
    await openInApp();
    expect(screen.getByText(/1 photo can't be found/)).toBeInTheDocument();
    const id = useBook.getState().library[0]!.id;
    act(() => useBook.getState().change("Remove", (d) => void (d.removed = [id])));
    expect(warning()).not.toBeInTheDocument();
  });
});

describe("Find photos…", () => {
  it("relinks what the folder holds, says so in a toast, and keeps the rest missing", async () => {
    await makeBook({ photos: photoPaths(3), favourites: ["IMG_0001.jpg"] });
    for (const n of [1, 2, 3]) fake.control.deleteFile(gone(n));
    fake.control.putFile("D:\\Backup\\2025\\IMG_0001.jpg");
    fake.control.putFile("D:\\Backup\\IMG_0002.jpg");
    vi.mocked(api.pickFolder).mockResolvedValueOnce("D:\\Backup");
    await openInApp();
    expect(screen.getByText("3 photos can't be found. They may have moved.")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Find photos…" }));

    expect(await screen.findByText("Found 2 photos. 1 is still missing.")).toBeInTheDocument();
    expect(api.photosFind).toHaveBeenCalledWith("D:\\Backup");
    expect(screen.getByText("1 photo can't be found. It may have moved.")).toBeInTheDocument();
    // Same places, same stars; only the missing one is marked.
    const names = within(screen.getByRole("region", { name: "Library" })).getAllByRole("option").map((t) => t.getAttribute("aria-label"));
    expect(names).toEqual(["IMG_0001.jpg, favourite", "IMG_0002.jpg", "IMG_0003.jpg, missing"]);
    expect(useBook.getState().missing).toEqual([useBook.getState().library[2]!.id]);
  });

  it("drops the banner when everything is found", async () => {
    await makeBook({ photos: photoPaths(1) });
    fake.control.deleteFile(gone(1));
    fake.control.putFile("D:\\Backup\\IMG_0001.jpg");
    vi.mocked(api.pickFolder).mockResolvedValueOnce("D:\\Backup");
    await openInApp();
    await userEvent.click(screen.getByRole("button", { name: "Find photos…" }));
    expect(await screen.findByText("Found 1 photo.")).toBeInTheDocument();
    expect(warning()).not.toBeInTheDocument();
  });

  it("says when nothing was found", async () => {
    await makeBook({ photos: photoPaths(2) });
    fake.control.deleteFile(gone(1));
    vi.mocked(api.pickFolder).mockResolvedValueOnce("D:\\Empty");
    await openInApp();
    await userEvent.click(screen.getByRole("button", { name: "Find photos…" }));
    expect(await screen.findByText("Found no photos there. 1 is still missing.")).toBeInTheDocument();
  });

  it("does nothing when the folder dialog is closed", async () => {
    await makeBook({ photos: photoPaths(2) });
    fake.control.deleteFile(gone(1));
    vi.mocked(api.pickFolder).mockResolvedValueOnce(null);
    await openInApp();
    await userEvent.click(screen.getByRole("button", { name: "Find photos…" }));
    expect(api.photosFind).not.toHaveBeenCalled();
  });

  it("reports a failure in a toast and leaves the banner", async () => {
    await makeBook({ photos: photoPaths(2) });
    fake.control.deleteFile(gone(1));
    vi.mocked(api.pickFolder).mockResolvedValueOnce("D:\\Backup");
    vi.mocked(api.photosFind).mockRejectedValueOnce({ kind: "Io", detail: JSON.stringify({ reason: "The disk is unplugged." }) });
    await openInApp();
    await userEvent.click(screen.getByRole("button", { name: "Find photos…" }));
    expect(await screen.findByText("Couldn't look for the photos: The disk is unplugged.")).toBeInTheDocument();
    expect(screen.getByText(/1 photo can't be found/)).toBeInTheDocument();
  });

  it("does not count a removed photo among those it found or those still missing", async () => {
    await makeBook({ photos: photoPaths(3) });
    for (const n of [1, 2, 3]) fake.control.deleteFile(gone(n));
    fake.control.putFile("D:\\Backup\\IMG_0001.jpg");
    vi.mocked(api.pickFolder).mockResolvedValueOnce("D:\\Backup");
    await openInApp();
    const [first, second] = useBook.getState().library;
    act(() => useBook.getState().change("Remove", (d) => void (d.removed = [first!.id, second!.id])));
    await userEvent.click(screen.getByRole("button", { name: "Find photos…" }));
    expect(await screen.findByText("Found no photos there. 1 is still missing.")).toBeInTheDocument();
  });
});

describe("checking when the window is used again", () => {
  it("looks again after the window regains focus, once for a burst of focus events", async () => {
    await makeBook({ photos: photoPaths(2) });
    await openInApp();
    expect(warning()).not.toBeInTheDocument();
    fake.control.deleteFile(gone(2));
    focusWindow();
    focusWindow();
    focusWindow();
    expect(await screen.findByText("1 photo can't be found. It may have moved.")).toBeInTheDocument();
    expect(api.photosCheckMissing).toHaveBeenCalledTimes(1);
  });

  it("clears the banner when the file is back", async () => {
    await makeBook({ photos: photoPaths(1) });
    fake.control.deleteFile(gone(1));
    await openInApp();
    expect(screen.getByText(/can't be found/)).toBeInTheDocument();
    vi.mocked(api.photosCheckMissing).mockResolvedValueOnce([]);
    focusWindow();
    await waitFor(() => expect(warning()).not.toBeInTheDocument());
  });

  it("sends nothing while a book is switching", async () => {
    await makeBook({ photos: photoPaths(1) });
    await makeBook({ path: OTHER });
    await openInApp();
    let release: () => void = () => {};
    const slow = new Promise<void>((r) => (release = r));
    const real = vi.mocked(api.bookOpen).getMockImplementation()!;
    vi.mocked(api.bookOpen).mockImplementationOnce(async (path) => {
      await slow;
      return real(path);
    });
    const opening = openBook(OTHER);
    await act(() => Promise.resolve());
    focusWindow();
    await act(() => new Promise((r) => setTimeout(r, 400)));
    expect(api.photosCheckMissing).not.toHaveBeenCalled();
    release();
    await act(async () => void (await opening));
  });

  it("discards a check that answers after a find, so a relinked photo is not marked missing again", async () => {
    await makeBook({ photos: photoPaths(1) });
    fake.control.deleteFile(gone(1));
    fake.control.putFile("D:\\Backup\\IMG_0001.jpg");
    vi.mocked(api.pickFolder).mockResolvedValueOnce("D:\\Backup");
    await openInApp();
    const id = useBook.getState().library[0]!.id;
    let answer: (ids: string[]) => void = () => {};
    vi.mocked(api.photosCheckMissing).mockImplementationOnce(() => new Promise((r) => (answer = r)));
    focusWindow();
    await waitFor(() => expect(api.photosCheckMissing).toHaveBeenCalledTimes(1));

    await userEvent.click(screen.getByRole("button", { name: "Find photos…" }));
    expect(await screen.findByText("Found 1 photo.")).toBeInTheDocument();
    await act(async () => answer([id])); // from before the find
    expect(useBook.getState().missing).toEqual([]);
    expect(warning()).not.toBeInTheDocument();
  });

  it("does not start a check while a find is running", async () => {
    await makeBook({ photos: photoPaths(1) });
    fake.control.deleteFile(gone(1));
    await openInApp();
    let release: (folder: string | null) => void = () => {};
    vi.mocked(api.photosFind).mockImplementationOnce(
      () => new Promise((r) => void (release = () => r({ relinked: [], still_missing: 1 }))),
    );
    vi.mocked(api.pickFolder).mockResolvedValueOnce("D:\\Backup");
    await userEvent.click(screen.getByRole("button", { name: "Find photos…" }));
    await waitFor(() => expect(api.photosFind).toHaveBeenCalled());
    focusWindow();
    await act(() => new Promise((r) => setTimeout(r, 400)));
    expect(api.photosCheckMissing).not.toHaveBeenCalled();
    release(null);
    await screen.findByText("Found no photos there. 1 is still missing.");
  });

  it("stops listening when the book window goes away", async () => {
    await makeBook({ photos: photoPaths(1) });
    const view = await openInApp();
    view.unmount();
    focusWindow();
    await act(() => new Promise((r) => setTimeout(r, 400)));
    expect(api.photosCheckMissing).not.toHaveBeenCalled();
  });
});
