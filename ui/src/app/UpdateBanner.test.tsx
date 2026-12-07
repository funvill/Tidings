import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useToasts } from "../controls/toastQueue";
import { seriousFindings } from "../test/axe";
import { useBook } from "../book/store";
import { fake, makeBook, openInApp } from "../test/book";
import { resetAppMenu } from "./appMenu";
import { App } from "./App";
import { checkForUpdates } from "./updates";

const failure = { kind: "Other", detail: JSON.stringify({ reason: "The network is down." }) };
const toastTexts = () => useToasts.getState().toasts.map((t) => t.message);

afterEach(() => resetAppMenu());

describe("the update banner", () => {
  it("shows when the check at startup finds a newer version, with Restart and update and Later", async () => {
    fake.control.setUpdateCheck({ kind: "found", version: "0.2.0" });
    const { container } = render(<App />);
    expect(await screen.findByText("Tidings 0.2.0 is ready")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Restart and update" })).toHaveClass("td-button--primary");
    expect(screen.getByRole("button", { name: "Later" })).toBeInTheDocument();
    expect(fake.updateCheck).toHaveBeenCalledTimes(1);
    expect(await seriousFindings(container)).toEqual([]);
  });

  it("goes away for the session after Later", async () => {
    fake.control.setUpdateCheck({ kind: "found", version: "0.2.0" });
    render(<App />);
    await userEvent.click(await screen.findByRole("button", { name: "Later" }));
    expect(screen.queryByText("Tidings 0.2.0 is ready")).not.toBeInTheDocument();
    // A quiet check again finds the same version and keeps it hidden.
    await act(() => checkForUpdates({ manual: false }));
    expect(screen.queryByText("Tidings 0.2.0 is ready")).not.toBeInTheDocument();
  });

  it("says nothing when the check at startup fails or the build cannot update itself", async () => {
    fake.control.setUpdateCheck(failure);
    render(<App />);
    await waitFor(() => expect(fake.updateCheck).toHaveBeenCalled());
    await act(() => checkForUpdates({ manual: false }));
    fake.control.setUpdateCheck({ kind: "off" });
    await act(() => checkForUpdates({ manual: false }));
    fake.control.setUpdateCheck({ kind: "not_published" });
    await act(() => checkForUpdates({ manual: false }));
    expect(toastTexts()).toEqual([]);
    expect(screen.queryByRole("button", { name: "Restart and update" })).not.toBeInTheDocument();
  });

  it("answers Check for updates in the menu with a toast", async () => {
    render(<App />);
    const check = async () => {
      useToasts.setState({ toasts: [] });
      await userEvent.click(screen.getByRole("button", { name: "More" }));
      await userEvent.click(screen.getByRole("menuitem", { name: "Check for updates" }));
    };

    fake.control.setUpdateCheck(failure);
    await check();
    await waitFor(() => expect(toastTexts()).toEqual(["Tidings could not check for updates. The network is down."]));

    fake.control.setUpdateCheck({ kind: "up_to_date" });
    await check();
    await waitFor(() => expect(toastTexts()[0]).toMatch(/^You have the newest version of Tidings \(\d+\.\d+\.\d+\)\.$/));

    fake.control.setUpdateCheck({ kind: "off" });
    await check();
    await waitFor(() =>
      expect(toastTexts()).toEqual(["This copy of Tidings can't update itself; it wasn't built as a published release."]),
    );

    // A feed with no release (none published, or a broken feed) is never "the newest version".
    fake.control.setUpdateCheck({ kind: "not_published" });
    await check();
    await waitFor(() => expect(toastTexts()).toEqual(["No published version of Tidings was found."]));
    expect(useToasts.getState().toasts[0]?.kind).toBe("info");

    fake.control.setUpdateCheck({ kind: "found", version: "0.3.0" });
    await check();
    expect(await screen.findByText("Tidings 0.3.0 is ready")).toBeInTheDocument();
  });

  it("brings the banner back from the menu after Later", async () => {
    fake.control.setUpdateCheck({ kind: "found", version: "0.2.0" });
    render(<App />);
    await userEvent.click(await screen.findByRole("button", { name: "Later" }));
    await userEvent.click(screen.getByRole("button", { name: "More" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Check for updates" }));
    expect(await screen.findByText("Tidings 0.2.0 is ready")).toBeInTheDocument();
  });

  it("installs on Restart and update, and says so when it cannot", async () => {
    fake.control.setUpdateCheck({ kind: "found", version: "0.2.0" });
    render(<App />);
    vi.mocked(fake.updateInstall).mockRejectedValueOnce(failure);
    await userEvent.click(await screen.findByRole("button", { name: "Restart and update" }));
    await waitFor(() => expect(fake.updateInstall).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(toastTexts()).toEqual(["Tidings could not update. The network is down."]));
    // The banner stays, so it can be tried again.
    expect(within(document.body).getByRole("button", { name: "Restart and update" })).toBeInTheDocument();
  });

  it("does not update while the open book's last changes will not save", async () => {
    fake.control.setUpdateCheck({ kind: "found", version: "0.2.0" });
    await makeBook();
    await openInApp();
    vi.mocked(fake.bookSaveDoc).mockRejectedValue(failure);
    act(() => useBook.getState().change("Rename", (d) => void (d.title = "Changed")));
    await userEvent.click(await screen.findByRole("button", { name: "Restart and update" }));
    await waitFor(() =>
      expect(toastTexts()).toContain("Tidings did not update, because the book's last changes could not be saved."),
    );
    expect(fake.updateInstall).not.toHaveBeenCalled();
  });
});
