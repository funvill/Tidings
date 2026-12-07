import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../api";
import { hideSection, usePanelLayout } from "../editor/panelLayout";
import { seriousFindings } from "../test/axe";
import { fake, makeBook, openInApp } from "../test/book";
import { App } from "./App";
import { resetAppMenu } from "./appMenu";
import { drawTheme } from "./theme";

afterEach(() => {
  resetAppMenu();
  drawTheme("system");
});

const dialog = () => screen.getByRole("dialog", { name: "Settings" });

async function openFromStart() {
  render(<App />);
  await userEvent.click(await screen.findByRole("button", { name: "Settings" }));
  return dialog();
}

describe("Settings", () => {
  it("opens from the gear on the start screen and closes with Escape or Done", async () => {
    await openFromStart();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Settings" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "More" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Settings…" }));
    await userEvent.click(within(dialog()).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog", { name: "Settings" })).toBeNull();
  });

  it("opens from the gear in the book window's top bar and from its … menu", async () => {
    await makeBook();
    await openInApp();
    await userEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(dialog()).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("button", { name: "Book menu" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Settings…" }));
    expect(dialog()).toBeInTheDocument();
  });

  it("lists the themes in the book menu in the order Settings has", async () => {
    await makeBook();
    await openInApp();
    await userEvent.click(screen.getByRole("button", { name: "Book menu" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Theme" }));
    const themes = screen.getByRole("menu", { name: "Theme" });
    expect(within(themes).getAllByRole("menuitemcheckbox").map((r) => r.textContent)).toEqual(["Same as Windows", "Light", "Dark"]);
  });

  it("changes the theme at once, and the start screen's own choice follows", async () => {
    await openFromStart();
    await userEvent.click(within(dialog()).getByRole("radio", { name: "Dark" }));
    expect(api.settings.setTheme).toHaveBeenCalledWith("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("radio", { name: "Dark", checked: true })).toBeInTheDocument();
  });

  it("lists the hidden sections of every panel, shows one, all, or resets the layout", async () => {
    hideSection("photo", "place");
    hideSection("cover", "spine");
    await openFromStart();
    const list = within(dialog()).getByRole("list", { name: "Hidden sections" });
    expect(within(list).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      expect.stringContaining("Position and size, in inches"),
      expect.stringContaining("Spine width"),
    ]);
    await userEvent.click(within(list).getByRole("button", { name: "Show Spine width in the Cover panel" }));
    expect(usePanelLayout.getState().layouts.cover?.hidden).toEqual([]);
    await userEvent.click(within(dialog()).getByRole("button", { name: "Show all sections again" }));
    expect(within(dialog()).getByText("No sections are hidden.")).toBeInTheDocument();
    act(() => hideSection("text", "style"));
    await userEvent.click(within(dialog()).getByRole("button", { name: "Reset panel layout" }));
    expect(usePanelLayout.getState().layouts).toEqual({});
    // The buttons that went or turned disabled leave the focus in the dialog.
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Settings" })).toBeNull();
  });

  it("shows Blurb's colour profile and chooses another, saying why one can't be used", async () => {
    await openFromStart();
    expect(await within(dialog()).findByText("No profile chosen")).toBeInTheDocument();
    await userEvent.click(within(dialog()).getByRole("button", { name: "Choose profile…" }));
    expect(await within(dialog()).findByText("C:\\profiles\\Blurb_ICC_Profile.icc")).toBeInTheDocument();
    expect((await api.settings.get()).blurb_profile).toBe("C:\\profiles\\Blurb_ICC_Profile.icc");
    vi.mocked(fake.pickProfile).mockResolvedValueOnce("C:\\profiles\\sRGB Profile.icc");
    await userEvent.click(within(dialog()).getByRole("button", { name: "Choose profile…" }));
    expect(await within(dialog()).findByRole("alert")).toBeInTheDocument();
    expect((await api.settings.get()).blurb_profile).toBe("C:\\profiles\\Blurb_ICC_Profile.icc");
  });

  it("checks for updates as the menu does", async () => {
    await openFromStart();
    await userEvent.click(within(dialog()).getByRole("button", { name: "Check for updates" }));
    expect(api.updateCheck).toHaveBeenCalled();
  });

  it("forgets the recent books, and the start screen's list goes with them", async () => {
    const settings = await api.settings.get();
    fake.control.setSettings({ ...settings, recent_books: ["C:\\A.tidings", "C:\\B.tidings"] });
    await openFromStart();
    expect(await within(dialog()).findByText("2 books in the list.")).toBeInTheDocument();
    await userEvent.click(within(dialog()).getByRole("button", { name: "Forget the list" }));
    await waitFor(async () => expect((await api.settings.get()).recent_books).toEqual([]));
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Settings" })).toBeNull();
    await waitFor(() => expect(screen.queryByRole("list", { name: "Recent books" })).toBeNull());
  });

  it("shows what is left of the list when a book can't be forgotten", async () => {
    const settings = await api.settings.get();
    fake.control.setSettings({ ...settings, recent_books: ["C:\\A.tidings", "C:\\B.tidings"] });
    vi.mocked(api.settings.forgetRecent).mockRejectedValueOnce(new Error("The disk is full"));
    await openFromStart();
    await within(dialog()).findByText("2 books in the list.");
    await userEvent.click(within(dialog()).getByRole("button", { name: "Forget the list" }));
    expect(await within(dialog()).findByText("1 book in the list.")).toBeInTheDocument();
  });

  it("has no serious accessibility findings", async () => {
    hideSection("photo", "place");
    await openFromStart();
    expect(await seriousFindings(dialog())).toEqual([]);
  });
});
