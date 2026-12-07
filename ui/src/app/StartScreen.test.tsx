import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { api } from "../api";
import { seriousFindings } from "../test/axe";
import { BOOK_PATH, fake, makeBook } from "../test/book";
import { App } from "./App";
import { drawTheme } from "./theme";
import { StartScreen } from "./StartScreen";

const GONE = "C:\\Old books\\Gone.tidings";

async function withRecent(...paths: string[]) {
  const settings = await api.settings.get();
  fake.control.setSettings({ ...settings, recent_books: paths });
}

describe("the start screen", () => {
  it("is an empty state with New book as its one primary button, and no accessibility failures", async () => {
    const { container } = render(<StartScreen />);
    expect(screen.getByRole("heading", { name: "Make a photo book" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New book" })).toHaveClass("td-button--primary");
    expect(screen.getByRole("button", { name: "Open…" })).not.toHaveClass("td-button--primary");
    expect(await screen.findByText("Books you make will be listed here.")).toBeInTheDocument();
    expect(await seriousFindings(container)).toEqual([]);
  });

  it("offers the theme as a choice of Same as Windows, Dark and Light", () => {
    render(<StartScreen />);
    expect(screen.getByRole("radiogroup", { name: "Theme" })).toBeInTheDocument();
    for (const name of ["Same as Windows", "Dark", "Light"]) {
      expect(screen.getByRole("radio", { name })).toBeInTheDocument();
    }
  });

  it("shows the theme read at startup and saves a new choice", async () => {
    drawTheme("light");
    render(<StartScreen />);
    expect(screen.getByRole("radio", { name: "Light", checked: true })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "Dark" }));
    expect(api.settings.setTheme).toHaveBeenCalledWith("dark");
  });

  it("keeps the Blurb test book in its … menu", async () => {
    render(<StartScreen />);
    expect(screen.queryByRole("button", { name: "Write the Blurb test book…" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "More" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Write the Blurb test book…" }));
    expect(screen.getByRole("dialog", { name: "Write the Blurb test book" })).toBeInTheDocument();
  });

  it("lists recent books by name and folder, marking the ones not found", async () => {
    await makeBook();
    await withRecent(BOOK_PATH, GONE);
    const { container } = render(<StartScreen />);
    const list = await screen.findByRole("list", { name: "Recent books" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(within(items[0]!).getByRole("button", { name: /Japan 2026/ })).toBeInTheDocument();
    expect(within(items[0]!).getByText("C:\\Books")).toBeInTheDocument();
    expect(within(items[0]!).queryByText("Not found")).not.toBeInTheDocument();
    expect(await within(items[1]!).findByText("Not found")).toBeInTheDocument();
    expect(within(items[1]!).getByText("Gone")).toBeInTheDocument();
    expect(await seriousFindings(container)).toEqual([]);
  });

  it("takes a book that is not found off the list", async () => {
    await withRecent(GONE);
    render(<StartScreen />);
    await userEvent.click(await screen.findByRole("button", { name: "Remove from list" }));
    expect(api.settings.forgetRecent).toHaveBeenCalledWith(GONE);
    expect(screen.queryByText("Gone")).not.toBeInTheDocument();
  });

  it("opens a recent book in the book window", async () => {
    await makeBook();
    await withRecent(BOOK_PATH);
    render(<App autosaveDelayMs={20} />);
    await userEvent.click(await screen.findByRole("button", { name: /Japan 2026/ }));
    expect(await screen.findByRole("heading", { level: 1, name: "Japan 2026" })).toBeInTheDocument();
  });

  it("opens a book chosen with Open…", async () => {
    await makeBook();
    fake.control.queuePickBook(BOOK_PATH);
    render(<App autosaveDelayMs={20} />);
    await userEvent.click(screen.getByRole("button", { name: "Open…" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Japan 2026" })).toBeInTheDocument();
  });
});
