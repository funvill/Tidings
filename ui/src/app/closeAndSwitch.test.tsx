// Closing the window, closing the book and opening another: none of them
// loses text still being typed, an edit a failed save kept, or a file an
// export is writing.

import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { api } from "../api";
import { COVER_INDEX } from "../book/cover";
import { useBook } from "../book/store";
import { BOOK_PATH, fake, makeBook, openInApp } from "../test/book";
import { exportStarted } from "./exportRun";
import { App } from "./App";
import { closeBook, createBook, handleOpenRequest, openBook } from "./session";

const OTHER = "C:\\Books\\Kyoto.tidings";
const ioProblem = (reason: string) => ({ kind: "Io", detail: JSON.stringify({ path: BOOK_PATH, reason }) });
const titleOnDisk = (path: string) => (JSON.parse(fake.control.readBook(path)!.docJson) as { title: string }).title;

/**
 * A field that, like the spread's text editor, puts what was typed into the
 * book only when it loses the focus. Returns it focused.
 */
function typingInto(title: string): HTMLInputElement {
  const field = document.createElement("input");
  field.addEventListener("blur", () => useBook.getState().change("Type", (d) => void (d.title = title)));
  document.body.append(field);
  field.focus();
  expect(document.activeElement).toBe(field);
  return field;
}

async function otherBook() {
  await makeBook({ path: OTHER, title: "Kyoto" });
}

describe("text still being typed", () => {
  it("is saved when the window closes from its title bar", async () => {
    await makeBook();
    await openInApp();
    const field = typingInto("Typed before closing");
    act(() => fake.control.emitCloseRequested());
    await waitFor(() => expect(api.windowCloseNow).toHaveBeenCalled());
    expect(titleOnDisk(BOOK_PATH)).toBe("Typed before closing");
    field.remove();
  });

  it("is saved from the cover's spine width field when the window closes with no blur", async () => {
    await makeBook();
    await openInApp();
    act(() => useBook.getState().goToSpread(COVER_INDEX));
    const field = await screen.findByRole("textbox", { name: "Blurb's spine width (pt)" });
    await userEvent.click(field);
    await userEvent.type(field, "40");
    expect(field).toHaveFocus();
    act(() => fake.control.emitCloseRequested());
    await waitFor(() => expect(api.windowCloseNow).toHaveBeenCalled());
    const saved = JSON.parse(fake.control.readBook(BOOK_PATH)!.docJson) as { settings: { spineOverride: number | null } };
    expect(saved.settings.spineOverride).toBe(40);
  });

  it("is saved when the book is closed", async () => {
    await makeBook();
    await openInApp();
    const field = typingInto("Typed before Close book");
    await act(() => closeBook());
    expect(useBook.getState().book).toBeNull();
    expect(titleOnDisk(BOOK_PATH)).toBe("Typed before Close book");
    field.remove();
  });

  it("is saved when another book is opened", async () => {
    await otherBook();
    await makeBook();
    await openInApp();
    const field = typingInto("Typed before opening another");
    await act(() => openBook(OTHER));
    expect(useBook.getState().path).toBe(OTHER);
    expect(titleOnDisk(BOOK_PATH)).toBe("Typed before opening another");
    field.remove();
  });
});

describe("after a failed save", () => {
  it("Close book stops and asks, and closes only after Close without saving", async () => {
    await makeBook();
    await openInApp();
    vi.mocked(api.bookSaveDoc).mockRejectedValue(ioProblem("The disk is full."));
    act(() => useBook.getState().change("Rename", (d) => void (d.title = "Unsaved")));
    await act(() => closeBook());
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Couldn't save your last changes: The disk is full.")).toBeInTheDocument();
    expect(useBook.getState().book).not.toBeNull();
    expect(api.bookClose).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole("button", { name: "Close without saving" }));
    await waitFor(() => expect(useBook.getState().book).toBeNull());
    expect(api.windowCloseNow).not.toHaveBeenCalled();
  });

  it("Keep open after Close book leaves the book open", async () => {
    await makeBook();
    await openInApp();
    vi.mocked(api.bookSaveDoc).mockRejectedValue(ioProblem("The disk is full."));
    act(() => useBook.getState().change("Rename", (d) => void (d.title = "Unsaved")));
    await act(() => closeBook());
    await userEvent.click(await screen.findByRole("button", { name: "Keep open" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(useBook.getState().path).toBe(BOOK_PATH);
    expect(api.bookClose).not.toHaveBeenCalled();
  });

  it("opening another book stops and asks, and opens it only after Close without saving", async () => {
    await otherBook();
    await makeBook();
    await openInApp();
    vi.mocked(api.bookSaveDoc).mockRejectedValue(ioProblem("The disk is full."));
    act(() => useBook.getState().change("Rename", (d) => void (d.title = "Unsaved")));
    vi.mocked(api.bookOpen).mockClear();
    expect(await act(() => openBook(OTHER))).toBe(false);
    expect(useBook.getState().path).toBe(BOOK_PATH);
    expect(api.bookOpen).not.toHaveBeenCalled();
    vi.mocked(api.bookSaveDoc).mockReset();
    await userEvent.click(await screen.findByRole("button", { name: "Close without saving" }));
    await waitFor(() => expect(useBook.getState().path).toBe(OTHER));
    expect(api.windowCloseNow).not.toHaveBeenCalled();
  });
});

describe("New book after a failed save", () => {
  const NEW = "C:\\Books\\Osaka.tidings";

  it("stops and asks, and Keep open leaves the book open and makes nothing", async () => {
    await makeBook();
    await openInApp();
    vi.mocked(api.bookSaveDoc).mockRejectedValue(ioProblem("The disk is full."));
    act(() => useBook.getState().change("Rename", (d) => void (d.title = "Unsaved")));
    let made: Promise<boolean> | undefined;
    act(() => void (made = createBook(NEW, "Osaka", "premium-matte")));
    const dialog = await screen.findByRole("alertdialog");
    expect(api.bookNew).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole("button", { name: "Keep open" }));
    expect(await made).toBe(false);
    expect(useBook.getState().path).toBe(BOOK_PATH);
    expect(api.bookNew).not.toHaveBeenCalled();
  });

  it("makes the book only after Close without saving", async () => {
    await makeBook();
    await openInApp();
    vi.mocked(api.bookSaveDoc).mockRejectedValue(ioProblem("The disk is full."));
    act(() => useBook.getState().change("Rename", (d) => void (d.title = "Unsaved")));
    let made: Promise<boolean> | undefined;
    act(() => void (made = createBook(NEW, "Osaka", "premium-matte")));
    const dialog = await screen.findByRole("alertdialog");
    vi.mocked(api.bookSaveDoc).mockReset();
    await userEvent.click(within(dialog).getByRole("button", { name: "Close without saving" }));
    expect(await made).toBe(true);
    expect(useBook.getState().path).toBe(NEW);
    expect(api.windowCloseNow).not.toHaveBeenCalled();
  });
});

describe("the focus", () => {
  it("goes back where it was after Keep open", async () => {
    await makeBook();
    await openInApp();
    vi.mocked(api.bookSaveDoc).mockRejectedValue(ioProblem("The disk is full."));
    act(() => useBook.getState().change("Rename", (d) => void (d.title = "Unsaved")));
    const menu = screen.getByRole("button", { name: "Book menu" });
    act(() => menu.focus());
    await act(() => closeBook());
    await userEvent.click(await screen.findByRole("button", { name: "Keep open" }));
    await waitFor(() => expect(menu).toHaveFocus());
  });

  it("goes back to the recent book after it fails to open from the start screen", async () => {
    await makeBook();
    fake.control.corrupt(BOOK_PATH);
    const settings = await api.settings.get();
    fake.control.setSettings({ ...settings, recent_books: [BOOK_PATH] });
    render(<App autosaveDelayMs={20} />);
    const entry = await screen.findByRole("button", { name: /^Japan 2026, in / });
    await userEvent.click(entry);
    await waitFor(() => expect(api.bookOpen).toHaveBeenCalled());
    await waitFor(() => expect(entry).toHaveFocus());
  });
});

describe("closing the window during an export", () => {
  it("says the export is being stopped first, and closes once it has", async () => {
    await makeBook();
    await openInApp();
    const finished = exportStarted(vi.fn());
    act(() => fake.control.emitCloseRequested());
    expect(await screen.findByText("Stopping the export first. Tidings closes once it has stopped.")).toBeInTheDocument();
    expect(api.windowCloseNow).not.toHaveBeenCalled();
    finished();
    await waitFor(() => expect(api.windowCloseNow).toHaveBeenCalled());
  });
});

describe("a second launch asking for another book", () => {
  it("stops an export under way before the other book opens", async () => {
    await otherBook();
    await makeBook();
    await openInApp();
    let finish: () => void = () => {};
    const cancel = vi.fn(() => setTimeout(() => finish(), 10));
    finish = exportStarted(cancel);
    const opening = handleOpenRequest({ books: [OTHER], photos: [] });
    await waitFor(() => expect(cancel).toHaveBeenCalledOnce());
    await act(() => opening);
    expect(useBook.getState().path).toBe(OTHER);
  });

  it("closes a dialog left open over the book before", async () => {
    await otherBook();
    await makeBook();
    await openInApp();
    await userEvent.click(screen.getByRole("button", { name: "Book menu" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename…" }));
    expect(screen.getByRole("dialog", { name: "Rename the book" })).toBeInTheDocument();
    await act(() => handleOpenRequest({ books: [OTHER], photos: [] }));
    expect(useBook.getState().path).toBe(OTHER);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Rename the book" })).not.toBeInTheDocument());
  });
});
