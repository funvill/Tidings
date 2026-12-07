import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { seriousFindings } from "../test/axe";
import { makeBook, openInApp } from "../test/book";
import { resetAppMenu } from "./appMenu";
import { App } from "./App";

// The one place the version is kept: the workspace's Cargo.toml.
const toml = readFileSync(resolve(process.cwd(), "../Cargo.toml"), "utf8");
const VERSION = /\[workspace\.package\][\s\S]*?^version = "([^"]+)"/m.exec(toml)![1]!;

afterEach(() => resetAppMenu());

async function openAbout() {
  await userEvent.click(screen.getByRole("button", { name: "More" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "About Tidings" }));
  return screen.findByRole("dialog", { name: "About Tidings" });
}

describe("the About dialog", () => {
  it("shows the name, the version from the package, what Tidings is and its licence", async () => {
    render(<App />);
    const about = await openAbout();
    expect(await within(about).findByText(`Tidings ${VERSION}`)).toBeInTheDocument();
    expect(within(about).getByText("A photo book maker, and the companion to Owlbum")).toBeInTheDocument();
    expect(within(about).getByText(/MIT License/)).toBeInTheDocument();
    expect(await seriousFindings(about)).toEqual([]);
  });

  it("opens the notices in a selectable, scrollable dialog, and goes back to About", async () => {
    render(<App />);
    const about = await openAbout();
    await userEvent.click(within(about).getByRole("button", { name: "Licences of the software and fonts in Tidings" }));
    const notices = await screen.findByRole("dialog", { name: "Licences of the software and fonts in Tidings" });
    const text = await within(notices).findByRole("region", { name: "Licence texts" });
    expect(text).toHaveTextContent("Owlbum");
    expect(text).toHaveTextContent("Source Serif 4");
    // Reachable by the keyboard, so it can be scrolled and its text selected.
    expect(text).toHaveAttribute("tabindex", "0");
    expect(text).toHaveClass("td-notices__text");
    await userEvent.click(within(notices).getByRole("button", { name: "Back" }));
    expect(await screen.findByRole("dialog", { name: "About Tidings" })).toBeInTheDocument();
  });

  it("is in the book window's menu too, beside Check for updates", async () => {
    await makeBook();
    await openInApp();
    await userEvent.click(screen.getByRole("button", { name: "Book menu" }));
    expect(screen.getByRole("menuitem", { name: "Check for updates" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("menuitem", { name: "About Tidings" }));
    expect(await screen.findByRole("dialog", { name: "About Tidings" })).toBeInTheDocument();
  });
});
