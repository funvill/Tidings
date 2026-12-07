import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { describe, expect, it, vi } from "vitest";
import { api } from "../api";
import { useBook } from "../book/store";
import { seriousFindings } from "../test/axe";
import { BOOK_PATH, fake, makeBook, openInApp, photoPaths, placed } from "../test/book";
import { App } from "./App";
import { openBook } from "./session";

const OTHER = "C:\\Books\\Kyoto.tidings";
const rename = (title: string) =>
  act(() => useBook.getState().change("Rename", (d) => void (d.title = title)));
const ioProblem = (reason: string) => ({ kind: "Io", detail: JSON.stringify({ path: BOOK_PATH, reason }) });
const docOnDisk = async (path: string) => (JSON.parse(fake.control.readBook(path)!.docJson) as { title: string }).title;

describe("the book window", () => {
  it("shows the book's title, the save state and the three columns", async () => {
    await makeBook({ photos: photoPaths(2) });
    await openInApp();
    expect(screen.getByRole("heading", { level: 1, name: "Japan 2026" })).toBeInTheDocument();
    expect(screen.getByText("Saved")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Library" })).toBeInTheDocument();
    expect(screen.getByRole("main")).toHaveTextContent("Page 1 of 20");
    expect(screen.getByRole("navigation", { name: "Page strip" })).toBeInTheDocument();
    expect(screen.getByRole("complementary", { name: "Side panel" })).toBeInTheDocument();
    expect(screen.getAllByRole("separator", { name: /Resize/ })).toHaveLength(2);
  });

  it("opens the Export dialog from the top bar, and its keys stay in the dialog", async () => {
    await makeBook();
    await openInApp();
    await userEvent.click(screen.getByRole("button", { name: "Export" }));
    const dialog = await screen.findByRole("dialog", { name: "Export" });
    expect(within(dialog).getByRole("radio", { name: "Blurb" })).toBeChecked();
    // G toggles the guides behind it only when no dialog is open.
    const guides = useBook.getState().view.guides;
    await userEvent.keyboard("g");
    expect(useBook.getState().view.guides).toBe(guides);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Export" })).not.toBeInTheDocument());
  });

  it("shows Saving… after a change, then Saved", async () => {
    await makeBook();
    await openInApp();
    rename("Kyoto 2026");
    expect(screen.getByText("Saving…")).toBeInTheDocument();
    expect(await screen.findByText("Saved")).toBeInTheDocument();
    expect(api.bookSaveDoc).toHaveBeenCalledTimes(1);
  });

  it("shows a failed save with its reason, and Try again saves with no further edit", async () => {
    await makeBook();
    await openInApp();
    vi.mocked(api.bookSaveDoc).mockRejectedValueOnce(ioProblem("The disk is full."));
    rename("Kyoto 2026");
    expect(await screen.findByText("Couldn't save: The disk is full.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Saved")).toBeInTheDocument();
    expect(api.bookSaveDoc).toHaveBeenCalledTimes(2);
    expect(await docOnDisk(BOOK_PATH)).toBe("Kyoto 2026");
  });

  it("undoes and redoes with Ctrl+Z and Ctrl+Y", async () => {
    await makeBook();
    await openInApp();
    rename("Kyoto 2026");
    expect(screen.getByRole("heading", { level: 1, name: "Kyoto 2026" })).toBeInTheDocument();
    await userEvent.keyboard("{Control>}z{/Control}");
    expect(screen.getByRole("heading", { level: 1, name: "Japan 2026" })).toBeInTheDocument();
    await userEvent.keyboard("{Control>}y{/Control}");
    expect(screen.getByRole("heading", { level: 1, name: "Kyoto 2026" })).toBeInTheDocument();
  });

  it("renames the book from the menu", async () => {
    await makeBook();
    await openInApp();
    await userEvent.click(screen.getByRole("button", { name: "Book menu" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename…" }));
    const dialog = screen.getByRole("dialog", { name: "Rename the book" });
    const field = within(dialog).getByRole("textbox", { name: "Book name" });
    await userEvent.clear(field);
    await userEvent.type(field, "Osaka");
    await userEvent.click(within(dialog).getByRole("button", { name: "Rename" }));
    expect(screen.getByRole("heading", { level: 1, name: "Osaka" })).toBeInTheDocument();
  });

  it("saves a copy where the person picks", async () => {
    await makeBook();
    await openInApp();
    fake.control.queuePickNewBook("C:\\Books\\Japan copy.tidings");
    await userEvent.click(screen.getByRole("button", { name: "Book menu" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Save a copy…" }));
    await waitFor(() => expect(api.bookSaveCopy).toHaveBeenCalledWith("C:\\Books\\Japan copy.tidings"));
    expect(await screen.findByText("Saved a copy as Japan copy.tidings")).toBeInTheDocument();
  });

  it("does not save a copy where it cannot check for a file of that name", async () => {
    await makeBook();
    await openInApp();
    vi.mocked(api.filesExist).mockRejectedValueOnce({ kind: "Io", detail: "{}" });
    fake.control.queuePickNewBook("C:\\Books\\Japan copy.tidings");
    await userEvent.click(screen.getByRole("button", { name: "Book menu" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Save a copy…" }));
    expect(
      await screen.findByText("Couldn't check whether Japan copy.tidings is already there. Choose the place again."),
    ).toBeInTheDocument();
    expect(api.bookSaveCopy).not.toHaveBeenCalled();
  });

  it("saves the waiting edit, then closes the book and shows the start screen", async () => {
    await makeBook();
    await openInApp();
    rename("Last edit");
    await userEvent.click(screen.getByRole("button", { name: "Book menu" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Close book" }));
    expect(await screen.findByRole("heading", { name: "Make a photo book" })).toBeInTheDocument();
    expect(api.bookClose).toHaveBeenCalled();
    expect(await docOnDisk(BOOK_PATH)).toBe("Last edit");
  });

  it("asks before Close book loses an edit that could not be saved", async () => {
    await makeBook();
    await openInApp();
    vi.mocked(api.bookSaveDoc).mockRejectedValue(ioProblem("The disk is full."));
    rename("Lost");
    expect(await screen.findByText("Couldn't save: The disk is full.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Book menu" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Close book" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Couldn't save your last changes: The disk is full.")).toBeInTheDocument();
    expect(useBook.getState().book).not.toBeNull();
    await userEvent.click(within(dialog).getByRole("button", { name: "Close without saving" }));
    await waitFor(() => expect(useBook.getState().book).toBeNull());
  });

  it("never writes one book's edit into another book that opens", async () => {
    await makeBook();
    await makeBook({ title: "Kyoto", path: OTHER });
    await openInApp();
    rename("Japan edited");
    await act(async () => {
      await openBook(OTHER);
    });
    expect(screen.getByRole("heading", { level: 1, name: "Kyoto" })).toBeInTheDocument();
    await act(() => new Promise((r) => setTimeout(r, 60)));
    expect(await docOnDisk(OTHER)).toBe("Kyoto");
    expect(await docOnDisk(BOOK_PATH)).toBe("Japan edited");
  });

  it("opens a book and adds photos asked for by another launch", async () => {
    await makeBook();
    await makeBook({ title: "Kyoto", path: OTHER });
    await openInApp();
    act(() => fake.control.emitOpenRequest({ books: [OTHER], photos: photoPaths(2) }));
    expect(await screen.findByRole("heading", { level: 1, name: "Kyoto" })).toBeInTheDocument();
    expect(await screen.findByText("Added 2 photos")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Library" })).getAllByRole("option")).toHaveLength(2);
  });

  it("opens the book named on the first launch's command line", async () => {
    await makeBook();
    fake.control.setLaunchRequest({ books: [BOOK_PATH], photos: [] });
    render(<App autosaveDelayMs={20} />);
    expect(await screen.findByRole("heading", { level: 1, name: "Japan 2026" })).toBeInTheDocument();
  });

  it("keeps the open book and says why when another cannot be opened", async () => {
    await makeBook();
    await openInApp();
    act(() => fake.control.emitOpenRequest({ books: ["C:\\Books\\Nope.tidings"], photos: [] }));
    expect(await screen.findByText("Couldn't open Nope.tidings: The file is not there.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Japan 2026" })).toBeInTheDocument();
  });

  it("goes to the start screen when a failed open has left no book open", async () => {
    await makeBook();
    await openInApp();
    vi.mocked(api.bookOpen).mockImplementationOnce(async () => {
      await api.bookClose();
      throw { kind: "NotABook", detail: JSON.stringify({ path: "C:\\Books\\Odd.tidings" }) };
    });
    act(() => fake.control.emitOpenRequest({ books: ["C:\\Books\\Odd.tidings"], photos: [] }));
    expect(await screen.findByText("Couldn't open Odd.tidings: It is not a Tidings book.")).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "Make a photo book" })).toBeInTheDocument();
  });

  it("moves between the regions with F6", async () => {
    await makeBook({ photos: photoPaths(2) });
    await openInApp();
    const library = screen.getByRole("region", { name: "Library" });
    const stage = screen.getByRole("main");
    const strip = screen.getByRole("navigation", { name: "Page strip" });
    const side = screen.getByRole("complementary", { name: "Side panel" });
    await userEvent.keyboard("{F6}");
    expect(library.contains(document.activeElement)).toBe(true);
    await userEvent.keyboard("{F6}");
    expect(stage.contains(document.activeElement)).toBe(true);
    await userEvent.keyboard("{F6}");
    expect(document.activeElement).toBe(within(strip).getByRole("listbox", { name: "Pages" }));
    await userEvent.keyboard("{F6}");
    expect(side.contains(document.activeElement)).toBe(true);
  });

  it("hides and shows the guides with the top bar's toggle and with G", async () => {
    await makeBook();
    await openInApp();
    const toggle = screen.getByRole("button", { name: "Guides" });
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(document.querySelector(".td-guides")).not.toBeNull();
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(document.querySelector(".td-guides")).toBeNull();
    await userEvent.keyboard("g");
    expect(document.querySelector(".td-guides")).not.toBeNull();
  });

  it("draws the photos placed on the spread on screen, and turns the page with PageDown", async () => {
    await makeBook({
      photos: photoPaths(2),
      arrange: (book, ids) => {
        book.spreads[1]!.frames = [placed(ids.get("IMG_0002.jpg")!, 100)];
      },
    });
    await openInApp();
    expect(screen.getByRole("main")).toHaveTextContent("Page 1 of 20");
    await userEvent.keyboard("{PageDown}");
    expect(screen.getByRole("main")).toHaveTextContent("Pages 2–3 of 20");
    expect(screen.getByRole("main").querySelectorAll("[data-frame-id]")).toHaveLength(1);
    expect(screen.getByRole("main").querySelector("img")).not.toBeNull();
  });

  it("has no serious accessibility findings", async () => {
    await makeBook({ photos: photoPaths(3) });
    await openInApp();
    expect(await seriousFindings(document.body, { landmarks: true })).toEqual([]);
  });
});

describe("closing the window", () => {
  it("saves the waiting edit, then closes", async () => {
    await makeBook();
    await openInApp();
    rename("Closing edit");
    act(() => fake.control.emitCloseRequested());
    await waitFor(() => expect(api.windowCloseNow).toHaveBeenCalled());
    expect(await docOnDisk(BOOK_PATH)).toBe("Closing edit");
    expect(api.windowCloseKeep).not.toHaveBeenCalled();
  });

  it("stays open and shows the save error when the save fails", async () => {
    await makeBook();
    await openInApp();
    vi.mocked(api.bookSaveDoc).mockRejectedValue(ioProblem("The disk is full."));
    rename("Unsaved");
    act(() => fake.control.emitCloseRequested());
    await waitFor(() => expect(api.windowCloseKeep).toHaveBeenCalled());
    expect(api.windowCloseNow).not.toHaveBeenCalled();
    expect(await screen.findByText("Couldn't save: The disk is full.")).toBeInTheDocument();
  });

  it("asks what to do when the last changes cannot be saved, with Keep open focused", async () => {
    await makeBook();
    await openInApp();
    vi.mocked(api.bookSaveDoc).mockRejectedValue(ioProblem("The disk is full."));
    rename("Unsaved");
    act(() => fake.control.emitCloseRequested());
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Couldn't save your last changes: The disk is full.")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Keep open" })).toHaveFocus();
    expect(within(dialog).getByRole("button", { name: "Close without saving" })).toBeInTheDocument();
    expect(api.windowCloseNow).not.toHaveBeenCalled();
  });

  it("closes the window when Close without saving is chosen", async () => {
    await makeBook();
    await openInApp();
    vi.mocked(api.bookSaveDoc).mockRejectedValue(ioProblem("The disk is full."));
    rename("Unsaved");
    act(() => fake.control.emitCloseRequested());
    await userEvent.click(await screen.findByRole("button", { name: "Close without saving" }));
    await waitFor(() => expect(api.windowCloseNow).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("keeps the window open, and asks again at the next close, after Keep open", async () => {
    await makeBook();
    await openInApp();
    vi.mocked(api.bookSaveDoc).mockRejectedValue(ioProblem("The disk is full."));
    rename("Unsaved");
    act(() => fake.control.emitCloseRequested());
    await userEvent.click(await screen.findByRole("button", { name: "Keep open" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(api.windowCloseNow).not.toHaveBeenCalled();
    act(() => fake.control.emitCloseRequested());
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
  });

  it("does not ask when the save works", async () => {
    await makeBook();
    await openInApp();
    rename("Fine");
    act(() => fake.control.emitCloseRequested());
    await waitFor(() => expect(api.windowCloseNow).toHaveBeenCalled());
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("closes at once with no book open", async () => {
    render(<App autosaveDelayMs={20} />);
    await waitFor(() => expect(fake.control.listeners().closeRequested).toBe(1));
    act(() => fake.control.emitCloseRequested());
    await waitFor(() => expect(api.windowCloseNow).toHaveBeenCalled());
  });
});

describe("the session's guards", () => {
  it("listens once and saves once under StrictMode", async () => {
    await makeBook();
    render(
      <StrictMode>
        <App autosaveDelayMs={20} />
      </StrictMode>,
    );
    await act(async () => {
      await openBook(BOOK_PATH);
    });
    await waitFor(() =>
      expect(fake.control.listeners()).toEqual({ filesDropped: 1, openRequest: 1, closeRequested: 1 }),
    );
    rename("Once");
    expect(await screen.findByText("Saved")).toBeInTheDocument();
    await act(() => new Promise((r) => setTimeout(r, 60)));
    expect(api.bookSaveDoc).toHaveBeenCalledTimes(1);
  });

  it("does not add a launch's photos when its book fails to open", async () => {
    await makeBook();
    await openInApp();
    act(() => fake.control.emitOpenRequest({ books: ["C:\\Books\\Nope.tidings"], photos: photoPaths(2) }));
    expect(await screen.findByText(/Couldn't open Nope.tidings/)).toBeInTheDocument();
    await act(() => new Promise((r) => setTimeout(r, 30)));
    expect(api.photosAdd).not.toHaveBeenCalled();
  });

  it("opens a dropped book instead of adding it as a photo", async () => {
    await makeBook();
    await makeBook({ title: "Kyoto", path: OTHER });
    await openInApp();
    act(() => fake.control.emitFilesDropped({ paths: [OTHER], x: 10, y: 10 }));
    expect(await screen.findByRole("heading", { level: 1, name: "Kyoto" })).toBeInTheDocument();
    expect(api.photosAdd).not.toHaveBeenCalled();
  });

  it("ignores a drop while a dialog is open", async () => {
    await makeBook();
    await openInApp();
    await userEvent.click(screen.getByRole("button", { name: "Book menu" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename…" }));
    act(() => fake.control.emitFilesDropped({ paths: photoPaths(1), x: 10, y: 10 }));
    await act(() => new Promise((r) => setTimeout(r, 30)));
    expect(api.photosAdd).not.toHaveBeenCalled();
  });

  it("sends no save or photo command while another book is opening", async () => {
    await makeBook();
    await makeBook({ title: "Kyoto", path: OTHER });
    await openInApp();
    let release: () => void = () => {};
    const realOpen = vi.mocked(api.bookOpen).getMockImplementation()!;
    vi.mocked(api.bookOpen).mockImplementationOnce(
      (path) => new Promise((resolve) => (release = () => void realOpen(path).then(resolve))),
    );
    let opening: Promise<boolean> = Promise.resolve(true);
    act(() => {
      opening = openBook(OTHER);
    });
    await act(() => new Promise((r) => setTimeout(r, 10)));
    rename("During the switch");
    act(() => fake.control.emitFilesDropped({ paths: photoPaths(1), x: 10, y: 10 }));
    await act(() => new Promise((r) => setTimeout(r, 60)));
    expect(api.bookSaveDoc).not.toHaveBeenCalled();
    expect(api.photosAdd).not.toHaveBeenCalled();
    await act(async () => {
      release();
      await opening;
    });
    expect(screen.getByRole("heading", { level: 1, name: "Kyoto" })).toBeInTheDocument();
    expect(await docOnDisk(OTHER)).toBe("Kyoto");
  });

  it("keeps S, Delete and Ctrl+Z from the library while typing in a dialog", async () => {
    await makeBook({ photos: photoPaths(2) });
    await openInApp();
    rename("Before");
    await userEvent.click(screen.getByRole("option", { name: "IMG_0001.jpg" }));
    await userEvent.click(screen.getByRole("button", { name: "Book menu" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename…" }));
    await userEvent.keyboard("s{Delete}{Control>}z{/Control}");
    expect(api.photosSetFavourite).not.toHaveBeenCalled();
    expect(api.photosSetFavouriteMany).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(useBook.getState().book!.title).toBe("Before");
    expect(useBook.getState().book!.removed).toEqual([]);
  });
});
