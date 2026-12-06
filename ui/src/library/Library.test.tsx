import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { api } from "../api";
import { RAW_OR_VIDEO } from "../api/fake";
import { App } from "../app/App";
import { closeBook, openBook } from "../app/session";
import { useBook } from "../book/store";
import { BOOK_PATH, fake, makeBook, openInApp, photoPaths, photoRecord, placed } from "../test/book";
import { seriousFindings } from "../test/axe";

/** The library's tiles (the page strip has options of its own). */
const tiles = () => within(screen.getByRole("region", { name: "Library" })).queryAllByRole("option");
const tile = (name: string | RegExp) => screen.getByRole("option", { name });
const grid = () => screen.getByRole("listbox", { name: "Photos" });

describe("the library", () => {
  it("shows a tile per photo and the three counts", async () => {
    await makeBook({
      photos: photoPaths(3),
      favourites: ["IMG_0002.jpg"],
      arrange: (book, ids) => book.spreads[2]!.frames.push(placed(ids.get("IMG_0001.jpg")!)),
    });
    await openInApp();
    expect(tiles()).toHaveLength(3);
    expect(screen.getByRole("radio", { name: "All 3" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Not placed 2" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Favourites 1" })).toBeInTheDocument();
  });

  it("shows only favourites under Favourites, and only unplaced photos under Not placed", async () => {
    await makeBook({
      photos: photoPaths(3),
      favourites: ["IMG_0002.jpg"],
      arrange: (book, ids) => book.spreads[2]!.frames.push(placed(ids.get("IMG_0001.jpg")!)),
    });
    await openInApp();
    await userEvent.click(screen.getByRole("radio", { name: "Favourites 1" }));
    expect(tiles().map((t) => t.getAttribute("aria-label"))).toEqual(["IMG_0002.jpg, favourite"]);
    await userEvent.click(screen.getByRole("radio", { name: "Not placed 2" }));
    expect(tiles()).toHaveLength(2);
    expect(screen.queryByRole("option", { name: /IMG_0001/ })).not.toBeInTheDocument();
  });

  it("marks a photo used more than once, and a photo whose file is gone", async () => {
    await makeBook({
      photos: photoPaths(2),
      arrange: (book, ids) => {
        const id = ids.get("IMG_0001.jpg")!;
        book.spreads[2]!.frames.push(placed(id), placed(id, 900));
      },
    });
    fake.control.deleteFile("C:\\Photos\\IMG_0002.jpg");
    await openInApp();
    expect(tile("IMG_0001.jpg, used 2 times")).toBeInTheDocument();
    const gone = tile("IMG_0002.jpg, missing");
    expect(within(gone).getByText("Missing")).toBeInTheDocument();
  });

  it("toggles the star of the selected photo with S and tells the shell", async () => {
    const ids = await makeBook({ photos: photoPaths(2) });
    await openInApp();
    await userEvent.click(tile("IMG_0001.jpg"));
    expect(tile("IMG_0001.jpg")).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("s");
    expect(api.photosSetFavouriteMany).toHaveBeenCalledWith([ids.get("IMG_0001.jpg")], true);
    expect(await screen.findByRole("option", { name: "IMG_0001.jpg, favourite" })).toBeInTheDocument();
    await userEvent.keyboard("s");
    expect(api.photosSetFavouriteMany).toHaveBeenLastCalledWith([ids.get("IMG_0001.jpg")], false);
    expect(await screen.findByRole("option", { name: "IMG_0001.jpg" })).toBeInTheDocument();
  });

  it("selects with Ctrl-click, Shift-click, Ctrl+A and the arrow keys", async () => {
    await makeBook({ photos: photoPaths(4) });
    await openInApp();
    const user = userEvent.setup();
    const selected = () => tiles().filter((t) => t.getAttribute("aria-selected") === "true").length;
    await user.click(tile("IMG_0001.jpg"));
    await user.keyboard("{Control>}");
    await user.click(tile("IMG_0003.jpg"));
    await user.keyboard("{/Control}");
    expect(selected()).toBe(2);
    await user.click(tile("IMG_0001.jpg"));
    await user.keyboard("{Shift>}");
    await user.click(tile("IMG_0003.jpg"));
    await user.keyboard("{/Shift}");
    expect(selected()).toBe(3);
    await user.keyboard("{Control>}a{/Control}");
    expect(selected()).toBe(4);
    await user.click(tile("IMG_0001.jpg"));
    await user.keyboard("{ArrowRight}");
    expect(tile("IMG_0002.jpg")).toHaveAttribute("aria-selected", "true");
    expect(selected()).toBe(1);
  });

  it("adds two pasted photos with Ctrl+V and says so", async () => {
    await makeBook({ photos: photoPaths(1) });
    await openInApp();
    fake.control.queuePaste({
      added: [photoRecord("C:\\Photos\\A.jpg"), photoRecord("C:\\Photos\\B.jpg")],
      already: [],
      refused: [],
    });
    await userEvent.keyboard("{Control>}v{/Control}");
    expect(await screen.findByText("Added 2 photos")).toBeInTheDocument();
    expect(tiles()).toHaveLength(3);
  });

  it("selects a photo added again and says it was already in the book", async () => {
    await makeBook({ photos: photoPaths(3) });
    await openInApp();
    fake.control.queuePickPhotos(["c:\\photos\\img_0002.JPG"]);
    await userEvent.click(screen.getByRole("button", { name: "Add photos…" }));
    expect(await screen.findByText("1 was already in the book")).toBeInTheDocument();
    expect(tiles()).toHaveLength(3);
    expect(tile("IMG_0002.jpg")).toHaveAttribute("aria-selected", "true");
  });

  it("scrolls to a photo added again far down the grid, under All and from Favourites", async () => {
    await makeBook({ photos: photoPaths(1000), favourites: ["IMG_0001.jpg"] });
    await openInApp();
    fake.control.queuePickPhotos(["C:\\Photos\\IMG_0900.jpg"]);
    await userEvent.click(screen.getByRole("button", { name: "Add photos…" }));
    expect(await screen.findByRole("option", { name: "IMG_0900.jpg" })).toHaveAttribute("aria-selected", "true");

    await userEvent.click(screen.getByRole("radio", { name: "Favourites 1" }));
    fake.control.queuePickPhotos(["C:\\Photos\\IMG_0800.jpg"]);
    await userEvent.click(screen.getByRole("button", { name: "Add photos…" }));
    expect(await screen.findByRole("option", { name: "IMG_0800.jpg" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("radio", { name: "All 1000" })).toBeChecked();
  });

  it("acts only on selected photos the filter shows", async () => {
    await makeBook({ photos: photoPaths(3), favourites: ["IMG_0001.jpg", "IMG_0002.jpg"] });
    await openInApp();
    await userEvent.click(screen.getByRole("radio", { name: "Favourites 2" }));
    await userEvent.click(tile("IMG_0001.jpg, favourite"));
    await userEvent.keyboard("s");
    await waitFor(() => expect(tiles()).toHaveLength(1));
    await userEvent.keyboard("{Delete}");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(api.photosRemove).not.toHaveBeenCalled();
    expect(screen.queryByRole("region", { name: "Photo details" })).not.toBeInTheDocument();
  });

  it("lists refused files and their reasons behind Show", async () => {
    await makeBook({ photos: photoPaths(1) });
    await openInApp();
    fake.control.queuePickPhotos(["C:\\Photos\\clip.mp4", "C:\\Photos\\IMG_0009.jpg"]);
    await userEvent.click(screen.getByRole("button", { name: "Add photos…" }));
    expect(await screen.findByText("Added 1 photo")).toBeInTheDocument();
    expect(screen.getByText("1 file was not added")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show" }));
    const dialog = screen.getByRole("dialog", { name: "Files not added" });
    expect(within(dialog).getByText("clip.mp4")).toBeInTheDocument();
    expect(within(dialog).getByText(RAW_OR_VIDEO)).toBeInTheDocument();
  });

  it("says there is nothing to paste when the clipboard holds no photos", async () => {
    await makeBook();
    await openInApp();
    await userEvent.keyboard("{Control>}v{/Control}");
    expect(await screen.findByText("Nothing to paste: copy photos in Owlbum first")).toBeInTheDocument();
  });

  it("adds files dropped on the window", async () => {
    await makeBook({ photos: photoPaths(1) });
    await openInApp();
    act(() => fake.control.emitFilesDropped({ paths: photoPaths(2, 5), x: 40, y: 200 }));
    expect(await screen.findByText("Added 2 photos")).toBeInTheDocument();
    expect(tiles()).toHaveLength(3);
  });

  it("keeps only the visible rows of 1,000 photos in the page", async () => {
    await makeBook({ photos: photoPaths(1000) });
    await openInApp();
    expect(screen.getByRole("radio", { name: "All 1000" })).toBeInTheDocument();
    expect(tiles().length).toBeGreaterThan(0);
    expect(tiles().length).toBeLessThan(200);
    expect(tiles()[0]).toHaveAttribute("aria-setsize", "1000");
  });

  it("asks before removing placed photos, and Keep changes nothing", async () => {
    await makeBook({
      photos: photoPaths(3),
      arrange: (book, ids) => {
        book.spreads[2]!.frames.push(placed(ids.get("IMG_0001.jpg")!));
        book.spreads[6]!.frames.push(placed(ids.get("IMG_0002.jpg")!));
      },
    });
    await openInApp();
    const before = useBook.getState().book;
    await userEvent.click(tile(/IMG_0001/));
    await userEvent.keyboard("{Control>}a{/Control}{Delete}");
    const dialog = screen.getByRole("alertdialog", { name: "Remove 3 photos from the book?" });
    expect(within(dialog).getByText("2 are on pages and will leave empty frames.")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Keep" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(tiles()).toHaveLength(3);
    expect(api.photosRemove).not.toHaveBeenCalled();
    expect(useBook.getState().book).toBe(before);
  });

  it("removes placed photos after asking and leaves their frames empty", async () => {
    const ids = await makeBook({
      photos: photoPaths(2),
      arrange: (book, ids) => book.spreads[2]!.frames.push(placed(ids.get("IMG_0001.jpg")!)),
    });
    await openInApp();
    await userEvent.click(tile("IMG_0001.jpg"));
    await userEvent.keyboard("{Delete}");
    const dialog = screen.getByRole("alertdialog", { name: "Remove 1 photo from the book?" });
    expect(within(dialog).getByText("1 is on a page and will leave an empty frame.")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Remove from book" }));
    await waitFor(() => expect(tiles()).toHaveLength(1));
    expect(api.photosRemove).not.toHaveBeenCalled();
    expect(useBook.getState().book!.spreads[2]!.frames[0]!.photoId).toBeNull();
    expect(useBook.getState().book!.removed).toEqual([ids.get("IMG_0001.jpg")]);
    expect(screen.getByRole("radio", { name: "All 1" })).toBeInTheDocument();
  });

  it("brings a removed photo and its frame back with undo", async () => {
    const ids = await makeBook({
      photos: photoPaths(2),
      arrange: (book, ids) => book.spreads[2]!.frames.push(placed(ids.get("IMG_0001.jpg")!)),
    });
    await openInApp();
    await userEvent.click(tile("IMG_0001.jpg"));
    await userEvent.keyboard("{Delete}");
    await userEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Remove from book" }));
    await waitFor(() => expect(tiles()).toHaveLength(1));
    await userEvent.keyboard("{Control>}z{/Control}");
    expect(tiles()).toHaveLength(2);
    expect(useBook.getState().book!.spreads[2]!.frames[0]!.photoId).toBe(ids.get("IMG_0001.jpg"));
    expect(useBook.getState().book!.removed).toEqual([]);
  });

  it("takes removed photos out of the file when the book is next opened", async () => {
    const ids = await makeBook({
      photos: photoPaths(2),
      arrange: (book, ids) => void (book.removed = [ids.get("IMG_0002.jpg")!]),
    });
    await openInApp();
    expect(tiles()).toHaveLength(1);
    expect(api.photosRemove).toHaveBeenCalledWith([ids.get("IMG_0002.jpg")]);
    await waitFor(() =>
      expect(JSON.parse(fake.control.readBook(BOOK_PATH)!.docJson).removed).toEqual([]),
    );
    expect(fake.control.readBook(BOOK_PATH)!.photos).toHaveLength(1);
    expect(useBook.getState().canUndo).toBe(false);
  });

  it("takes removed photos out before adding the photos waiting for the book", async () => {
    const ids = await makeBook({
      photos: photoPaths(2),
      arrange: (book, ids) => void (book.removed = [ids.get("IMG_0002.jpg")!]),
    });
    render(<App autosaveDelayMs={20} />);
    await waitFor(() => expect(fake.control.listeners().openRequest).toBe(1));
    act(() => fake.control.emitOpenRequest({ books: [], photos: ["C:\\Photos\\IMG_0002.jpg"] }));
    await act(async () => {
      await openBook(BOOK_PATH);
    });
    expect(await screen.findByText("Added 1 photo")).toBeInTheDocument();
    expect(tiles()).toHaveLength(2);
    const onDisk = fake.control.readBook(BOOK_PATH)!.photos.map((p) => p.file_name);
    expect(onDisk.sort()).toEqual(["IMG_0001.jpg", "IMG_0002.jpg"]);
    expect(useBook.getState().library.some((p) => p.id === ids.get("IMG_0002.jpg"))).toBe(false);
  });

  it("restores a removed photo that is added again, as one added photo", async () => {
    await makeBook({ photos: photoPaths(2) });
    await openInApp();
    await userEvent.click(tile("IMG_0002.jpg"));
    await userEvent.keyboard("{Delete}");
    await waitFor(() => expect(tiles()).toHaveLength(1));
    fake.control.queuePickPhotos(["C:\\Photos\\IMG_0002.jpg"]);
    await userEvent.click(screen.getByRole("button", { name: "Add photos…" }));
    expect(await screen.findByText("Added 1 photo")).toBeInTheDocument();
    expect(tiles()).toHaveLength(2);
    expect(useBook.getState().book!.removed).toEqual([]);
    expect(tile("IMG_0002.jpg")).toHaveAttribute("aria-selected", "true");
  });

  it("drops the question about removing when another book opens", async () => {
    await makeBook({
      photos: photoPaths(1),
      arrange: (book, ids) => book.spreads[2]!.frames.push(placed(ids.get("IMG_0001.jpg")!)),
    });
    await makeBook({ title: "Kyoto", path: "C:\\Books\\Kyoto.tidings", photos: photoPaths(1) });
    await openInApp();
    await userEvent.click(tile("IMG_0001.jpg"));
    await userEvent.keyboard("{Delete}");
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    await act(async () => {
      await openBook("C:\\Books\\Kyoto.tidings");
    });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(useBook.getState().book!.removed).toEqual([]);
  });

  it("does not remove with Backspace", async () => {
    await makeBook({ photos: photoPaths(2) });
    await openInApp();
    await userEvent.click(tile("IMG_0002.jpg"));
    await userEvent.keyboard("{Backspace}");
    expect(tiles()).toHaveLength(2);
  });

  it("drops photos the new filter hides from the selection", async () => {
    await makeBook({ photos: photoPaths(2), favourites: ["IMG_0002.jpg"] });
    await openInApp();
    await userEvent.click(tile("IMG_0001.jpg"));
    await userEvent.click(screen.getByRole("radio", { name: "Favourites 1" }));
    expect(useBook.getState().selection.photos).toEqual([]);
  });

  it("stars a whole selection in one call", async () => {
    await makeBook({ photos: photoPaths(3) });
    await openInApp();
    await userEvent.click(tile("IMG_0001.jpg"));
    await userEvent.keyboard("{Control>}a{/Control}s");
    await waitFor(() => expect(screen.getByRole("radio", { name: "Favourites 3" })).toBeInTheDocument());
    expect(api.photosSetFavouriteMany).toHaveBeenCalledTimes(1);
    expect(vi.mocked(api.photosSetFavouriteMany).mock.calls[0]![0]).toHaveLength(3);
  });

  it("scrolls a tile the arrow keys reach off screen into view", async () => {
    await makeBook({ photos: photoPaths(1000) });
    await openInApp();
    await userEvent.click(tile("IMG_0001.jpg"));
    await userEvent.keyboard("{ArrowDown>30/}");
    expect(screen.getByRole("option", { name: "IMG_0061.jpg" })).toHaveAttribute("aria-selected", "true");
    expect(grid()).toHaveAttribute("aria-activedescendant", expect.stringContaining("td-tile-"));
  });

  it("marks a photo missing when Read info again finds its file gone", async () => {
    await makeBook({ photos: photoPaths(2) });
    await openInApp();
    fake.control.deleteFile("C:\\Photos\\IMG_0001.jpg");
    await userEvent.click(tile("IMG_0001.jpg"));
    await userEvent.click(screen.getByRole("button", { name: "Read info again" }));
    expect(await screen.findByRole("option", { name: "IMG_0001.jpg, missing" })).toBeInTheDocument();
  });

  it("asks for a thumbnail that failed again once, and again after the book reopens", async () => {
    await makeBook({ photos: photoPaths(1) });
    await openInApp();
    const picture = () => tile("IMG_0001.jpg").querySelector("img");
    const away = async () => {
      await userEvent.click(screen.getByRole("radio", { name: "Favourites 0" }));
      await userEvent.click(screen.getByRole("radio", { name: "All 1" }));
    };
    fireEvent.error(picture()!);
    expect(picture()).toBeNull();
    await away();
    expect(picture()).not.toBeNull();
    fireEvent.error(picture()!);
    await away();
    expect(picture()).toBeNull();
    await act(async () => {
      await closeBook();
      await openBook(BOOK_PATH);
    });
    expect(picture()).not.toBeNull();
  });

  it("removes a photo on no page at once", async () => {
    await makeBook({ photos: photoPaths(2) });
    await openInApp();
    await userEvent.click(tile("IMG_0002.jpg"));
    await userEvent.keyboard("{Delete}");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    await waitFor(() => expect(tiles()).toHaveLength(1));
  });

  it("shows the selected photo's details and where it is used", async () => {
    await makeBook({
      photos: photoPaths(2),
      arrange: (book, ids) => {
        book.spreads[2]!.frames.push(placed(ids.get("IMG_0001.jpg")!)); // page 4
        book.spreads[6]!.frames.push(placed(ids.get("IMG_0001.jpg")!)); // page 12
      },
    });
    await openInApp();
    await userEvent.click(tile(/IMG_0001/));
    const details = screen.getByRole("region", { name: "Photo details" });
    expect(within(details).getByText("Used on pages 4, 12")).toBeInTheDocument();
    expect(within(details).getByText("600 × 400 px")).toBeInTheDocument();
    expect(within(details).getByText("No date")).toBeInTheDocument();
    await userEvent.click(tile("IMG_0002.jpg"));
    expect(within(screen.getByRole("region", { name: "Photo details" })).getByText("Not placed")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Favourite" }));
    expect(await screen.findByRole("option", { name: "IMG_0002.jpg, favourite" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Read info again" }));
    expect(api.photosReadInfoAgain).toHaveBeenCalled();
  });

  it("has no serious accessibility findings with photos in it", async () => {
    await makeBook({ photos: photoPaths(5), favourites: ["IMG_0001.jpg"] });
    await openInApp();
    await userEvent.click(tile(/IMG_0001/));
    expect(await seriousFindings(document.body)).toEqual([]);
  });

  it("points to the ways in when it is empty", async () => {
    await makeBook();
    await openInApp(BOOK_PATH);
    expect(screen.getByRole("heading", { name: "No photos yet" })).toBeInTheDocument();
    expect(grid).toThrow();
  });
});
