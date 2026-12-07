import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Toasts } from "./Toasts";
import { showToast, useToasts } from "./toastQueue";
import { toastMs } from "./timing";
import { layerRoot } from "./layers";
import { seriousFindings } from "../test/axe";

beforeEach(() => {
  vi.useFakeTimers();
  useToasts.setState({ toasts: [] });
});

afterEach(() => {
  vi.useRealTimers();
});

const user = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

describe("Toasts", () => {
  it("announces info and success politely and errors at once, in the layer root", () => {
    render(<Toasts />);
    act(() => {
      showToast({ kind: "info", message: "Copied 3 photos." });
      showToast({ kind: "error", message: "The file could not be moved." });
    });
    const status = screen.getByRole("status");
    const alert = screen.getByRole("alert");
    expect(within(status).getByText("Copied 3 photos.")).toBeInTheDocument();
    expect(within(alert).getByText("The file could not be moved.")).toBeInTheDocument();
    expect(layerRoot().contains(status)).toBe(true);
  });

  it("does not repeat an identical toast, and restarts its timer", () => {
    render(<Toasts />);
    act(() => showToast({ kind: "info", message: "Same." }));
    act(() => vi.advanceTimersByTime(toastMs.plain - 1000));
    act(() => showToast({ kind: "info", message: "Same." }));
    expect(screen.getAllByText("Same.")).toHaveLength(1);
    act(() => vi.advanceTimersByTime(toastMs.plain - 1));
    expect(screen.getByText("Same.")).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryByText("Same.")).toBeNull();
    act(() => {
      showToast({ kind: "info", message: "Same." });
      showToast({ kind: "error", message: "Same." });
    });
    expect(screen.getAllByText("Same.")).toHaveLength(2);
  });

  it("removes info and success after 4 seconds, and keeps errors until dismissed", () => {
    render(<Toasts />);
    act(() => {
      showToast({ kind: "success", message: "Saved." });
      showToast({ kind: "error", message: "Failed." });
    });
    act(() => vi.advanceTimersByTime(toastMs.plain - 1));
    expect(screen.getByText("Saved.")).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryByText("Saved.")).toBeNull();
    act(() => vi.advanceTimersByTime(60_000));
    expect(screen.getByText("Failed.")).toBeInTheDocument();
  });

  it("shows further actions after the first, each running its own and closing the toast", async () => {
    const show = vi.fn();
    const upload = vi.fn();
    render(<Toasts />);
    const input = {
      kind: "success" as const,
      message: "Wrote 1 file.",
      action: { label: "Show in folder", onAction: show },
      more: [{ label: "Open the uploader", onAction: upload }],
    };
    act(() => showToast(input));
    act(() => vi.advanceTimersByTime(toastMs.plain));
    expect(screen.getByRole("button", { name: "Show in folder" })).toBeInTheDocument();
    await user().click(screen.getByRole("button", { name: "Open the uploader" }));
    expect(upload).toHaveBeenCalledOnce();
    expect(show).not.toHaveBeenCalled();
    expect(screen.queryByText("Wrote 1 file.")).toBeNull();
  });

  it("keeps a toast that stays until dismissed, its actions leaving it and each other there", async () => {
    const show = vi.fn();
    const upload = vi.fn();
    render(<Toasts />);
    act(() =>
      showToast({
        kind: "success",
        message: "Wrote 1 file.",
        action: { label: "Show in folder", onAction: show },
        more: [{ label: "Open the uploader", onAction: upload }],
        stays: true,
      }),
    );
    act(() => vi.advanceTimersByTime(60_000));
    await user().click(screen.getByRole("button", { name: "Open the uploader" }));
    await user().click(screen.getByRole("button", { name: "Show in folder" }));
    expect(upload).toHaveBeenCalledOnce();
    expect(show).toHaveBeenCalledOnce();
    act(() => vi.advanceTimersByTime(60_000));
    expect(screen.getByText("Wrote 1 file.")).toBeInTheDocument();
    await user().click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText("Wrote 1 file.")).toBeNull();
  });

  it("keeps a toast with an action for 8 seconds, and runs the action", async () => {
    const undo = vi.fn();
    render(<Toasts />);
    act(() => showToast({ kind: "info", message: "Hid 2 photos.", action: { label: "Undo", onAction: undo } }));
    act(() => vi.advanceTimersByTime(toastMs.plain));
    expect(screen.getByText("Hid 2 photos.")).toBeInTheDocument();
    await user().click(screen.getByRole("button", { name: "Undo" }));
    expect(undo).toHaveBeenCalledOnce();
    expect(screen.queryByText("Hid 2 photos.")).toBeNull();

    act(() => showToast({ kind: "info", message: "Again.", action: { label: "Undo", onAction: undo } }));
    act(() => vi.advanceTimersByTime(toastMs.withAction));
    expect(screen.queryByText("Again.")).toBeNull();
  });

  it("dismisses from its x", async () => {
    render(<Toasts />);
    act(() => showToast({ kind: "error", message: "Failed." }));
    await user().click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText("Failed.")).toBeNull();
  });

  it("stops its timer while hovered", async () => {
    render(<Toasts />);
    act(() => showToast({ kind: "info", message: "Copied." }));
    const toast = screen.getByText("Copied.").closest(".td-toast")!;
    const pointer = user();
    await pointer.hover(toast);
    act(() => vi.advanceTimersByTime(toastMs.plain * 3));
    expect(screen.getByText("Copied.")).toBeInTheDocument();
    await pointer.unhover(toast);
    act(() => vi.advanceTimersByTime(toastMs.plain));
    expect(screen.queryByText("Copied.")).toBeNull();
  });

  it("shows at most three, newest at the bottom", () => {
    render(<Toasts />);
    act(() => {
      for (const n of [1, 2, 3, 4]) showToast({ kind: "error", message: `Toast ${n}` });
    });
    const shown = [...document.querySelectorAll(".td-toast")].map((t) => t.querySelector(".td-toast__message")?.textContent);
    expect(shown).toEqual(["Toast 2", "Toast 3", "Toast 4"]);
  });

  it("never takes focus", () => {
    render(<Toasts />);
    const before = document.activeElement;
    act(() => showToast({ kind: "error", message: "Failed." }));
    expect(document.activeElement).toBe(before);
  });

  it("has no serious accessibility findings", async () => {
    vi.useRealTimers();
    render(<Toasts />);
    act(() => showToast({ kind: "info", message: "Copied.", action: { label: "Undo", onAction: () => {} } }));
    expect(await seriousFindings(layerRoot())).toEqual([]);
  });
});
