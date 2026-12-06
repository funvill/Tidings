import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { api } from "../api";
import { useBook } from "../book/store";
import { seriousFindings } from "../test/axe";
import { BOOK_PATH, fake, makeBook, openInApp, photoPaths } from "../test/book";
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
    expect(screen.getByRole("main")).toHaveTextContent("Pages come next");
    expect(screen.getByRole("complementary", { name: "Side panel" })).toBeInTheDocument();
    expect(screen.getAllByRole("separator", { name: /Resize/ })).toHaveLength(2);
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

  it("tells the person when an edit could not be saved before the book closed", async () => {
    await makeBook();
    await openInApp();
    vi.mocked(api.bookSaveDoc).mockRejectedValue(ioProblem("The disk is full."));
    rename("Lost");
    expect(await screen.findByText("Couldn't save: The disk is full.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Book menu" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Close book" }));
    expect(
      await screen.findByText("The last changes to Japan 2026.tidings were not saved: The disk is full."),
    ).toBeInTheDocument();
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
    expect(screen.getAllByRole("option")).toHaveLength(2);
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
    const side = screen.getByRole("complementary", { name: "Side panel" });
    await userEvent.keyboard("{F6}");
    expect(library.contains(document.activeElement)).toBe(true);
    await userEvent.keyboard("{F6}");
    expect(stage.contains(document.activeElement)).toBe(true);
    await userEvent.keyboard("{F6}");
    expect(side.contains(document.activeElement)).toBe(true);
  });

  it("has no serious accessibility findings", async () => {
    await makeBook({ photos: photoPaths(3) });
    await openInApp();
    expect(await seriousFindings(document.body, { landmarks: true })).toEqual([]);
  });
});
