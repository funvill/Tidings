import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { api } from "../api";
import { seriousFindings } from "../test/axe";
import { BOOK_PATH, fake, makeBook } from "../test/book";
import { App } from "./App";

const NEW_PATH = "C:\\Books\\Osaka.tidings";

async function openDialog() {
  render(<App autosaveDelayMs={20} />);
  await userEvent.click(screen.getByRole("button", { name: "New book" }));
  return screen.getByRole("dialog", { name: "New book" });
}

const create = (dialog: HTMLElement) => within(dialog).getByRole("button", { name: "Create book" });

describe("the New book dialog", () => {
  it("keeps Create book disabled with a reason until the book has a name", async () => {
    const dialog = await openDialog();
    expect(create(dialog)).toHaveAttribute("aria-disabled", "true");
    await userEvent.hover(create(dialog));
    expect(await screen.findByRole("tooltip", {}, { timeout: 2000 })).toHaveTextContent("Give the book a name first.");
    await userEvent.click(create(dialog));
    expect(api.bookNew).not.toHaveBeenCalled();
  });

  it("preselects Premium Matte paper and shows the place chosen", async () => {
    const dialog = await openDialog();
    expect(within(dialog).getByRole("combobox", { name: "Paper" })).toHaveValue("premium-matte");
    expect(within(dialog).getByText("No place chosen")).toBeInTheDocument();
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Name" }), "Osaka");
    fake.control.queuePickNewBook(NEW_PATH);
    await userEvent.click(within(dialog).getByRole("button", { name: "Choose where to save…" }));
    expect(api.pickNewBook).toHaveBeenCalledWith("Osaka");
    expect(await within(dialog).findByText(NEW_PATH)).toBeInTheDocument();
  });

  it("makes the book with a name and a place and shows the book window", async () => {
    const dialog = await openDialog();
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Name" }), "Osaka");
    await userEvent.selectOptions(within(dialog).getByRole("combobox", { name: "Paper" }), "premium-lustre");
    fake.control.queuePickNewBook(NEW_PATH);
    await userEvent.click(within(dialog).getByRole("button", { name: "Choose where to save…" }));
    await within(dialog).findByText(NEW_PATH);
    await userEvent.click(create(dialog));
    expect(await screen.findByRole("heading", { level: 1, name: "Osaka" })).toBeInTheDocument();
    expect(api.bookNew).toHaveBeenCalledTimes(1);
    const [path, json, overwrite] = vi.mocked(api.bookNew).mock.calls[0]!;
    expect(path).toBe(NEW_PATH);
    expect(overwrite).toBe(false);
    expect(JSON.parse(json)).toMatchObject({ title: "Osaka", settings: { paper: "premium-lustre" } });
  });

  it("refuses a file name that is taken", async () => {
    await makeBook();
    const dialog = await openDialog();
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Name" }), "Japan 2026");
    fake.control.queuePickNewBook(BOOK_PATH);
    await userEvent.click(within(dialog).getByRole("button", { name: "Choose where to save…" }));
    expect(
      await within(dialog).findByText("There is already a file named Japan 2026.tidings there. Choose another name."),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("No place chosen")).toBeInTheDocument();
    expect(create(dialog)).toHaveAttribute("aria-disabled", "true");
  });

  it("refuses the place when it cannot check whether the name is taken", async () => {
    const dialog = await openDialog();
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Name" }), "Osaka");
    vi.mocked(api.filesExist).mockRejectedValueOnce({ kind: "Io", detail: "{}" });
    fake.control.queuePickNewBook(NEW_PATH);
    await userEvent.click(within(dialog).getByRole("button", { name: "Choose where to save…" }));
    expect(
      await within(dialog).findByText("Couldn't check whether Osaka.tidings is already there. Choose the place again."),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("No place chosen")).toBeInTheDocument();
    expect(create(dialog)).toHaveAttribute("aria-disabled", "true");
  });

  it("says why when the book cannot be made, and stays open", async () => {
    const dialog = await openDialog();
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Name" }), "Osaka");
    fake.control.queuePickNewBook(NEW_PATH);
    await userEvent.click(within(dialog).getByRole("button", { name: "Choose where to save…" }));
    await within(dialog).findByText(NEW_PATH);
    vi.mocked(api.bookNew).mockRejectedValueOnce({
      kind: "Io",
      detail: JSON.stringify({ path: NEW_PATH, reason: "Access is denied." }),
    });
    await userEvent.click(create(dialog));
    expect(await within(dialog).findByText("Couldn't make Osaka.tidings: Access is denied.")).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "New book" })).toBeInTheDocument();
  });

  it("has no serious accessibility findings", async () => {
    const dialog = await openDialog();
    expect(await seriousFindings(dialog)).toEqual([]);
  });
});
