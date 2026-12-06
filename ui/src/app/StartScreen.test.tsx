import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import type { ExportApi, Settings } from "../api/tauri";
import { seriousFindings } from "../test/axe";
import { drawTheme } from "./theme";
import { StartScreen } from "./StartScreen";

/** An api whose only working part is the settings, kept in memory. */
function settingsApi(theme = "system") {
  let settings: Settings = { theme, recent_books: [], last_folder: null };
  const set = vi.fn(async (s: Settings) => {
    settings = s;
  });
  const setTheme = vi.fn(async (t: string) => {
    settings = { ...settings, theme: t };
  });
  return {
    api: { settings: { get: async () => settings, set, setTheme } } as unknown as ExportApi,
    setTheme,
  };
}

async function expectNoSeriousAxeFindings(container: HTMLElement) {
  expect(await seriousFindings(container)).toEqual([]);
}

it("is an empty state with a heading and no accessibility failures", async () => {
  const { container } = render(<StartScreen api={settingsApi().api} />);
  expect(screen.getByRole("heading", { name: "Make a photo book" })).toBeInTheDocument();
  await expectNoSeriousAxeFindings(container);
});

it("offers the theme as a choice of Same as Windows, Dark and Light", () => {
  render(<StartScreen api={settingsApi().api} />);
  const group = screen.getByRole("radiogroup", { name: "Theme" });
  expect(group).toBeInTheDocument();
  for (const name of ["Same as Windows", "Dark", "Light"]) {
    expect(screen.getByRole("radio", { name })).toBeInTheDocument();
  }
});

it("opens the Blurb test book dialog from its button", async () => {
  render(<StartScreen api={settingsApi().api} />);
  await userEvent.click(screen.getByRole("button", { name: "Write the Blurb test book…" }));
  expect(screen.getByRole("dialog", { name: "Write the Blurb test book" })).toBeInTheDocument();
});

it("shows the theme read at startup on the first render and saves a new choice", async () => {
  const { api, setTheme } = settingsApi("light");
  drawTheme("light");
  render(<StartScreen api={api} />);
  expect(screen.getByRole("radio", { name: "Light", checked: true })).toBeInTheDocument();
  await userEvent.click(screen.getByRole("radio", { name: "Dark" }));
  expect(setTheme).toHaveBeenCalledWith("dark");
});
