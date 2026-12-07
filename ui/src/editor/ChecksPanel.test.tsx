import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newBook, type Book, type Frame } from "../book/model";
import { useBook } from "../book/store";
import type { Measure } from "../book/textLayout";
import { seriousFindings } from "../test/axe";
import { photoRecord } from "../test/book";
import { ChecksButton, ChecksPanel } from "./ChecksPanel";
import { checksNow, goToCheck, today, useChecks, watchChecks } from "./checksState";
import { SidePanel } from "./SidePanel";

const measure: Measure = (text, style) => text.length * style.size * 0.5;

function frame(photoId: string | null, x = 900): Frame {
  return { id: crypto.randomUUID(), rect: { x, y: 100, w: 300, h: 200 }, photoId, crop: null, caption: "", border: null };
}

/** A 20-page book whose cover has its photo, open in the store; returns it. */
function open(edit: (b: Book) => void = () => {}, missing: string[] = []): Book {
  const b = newBook("Japan 2026", "premium-matte");
  b.cover.frames[0]!.photoId = "cover";
  edit(b);
  const ids = ["cover", ...b.spreads.flatMap((s) => s.frames.flatMap((f) => (f.photoId === null ? [] : [f.photoId])))];
  useBook.getState().open("C:\\Books\\Japan 2026.tidings", b, ids.map((id) => photoRecord(`C:\\Photos\\${id}.jpg`, { id, width: 6000, height: 4000 })), missing);
  return b;
}

beforeEach(() => {
  useChecks.setState({ checks: null, open: false, jumpedTo: null, waiting: { fonts: false, coverage: false } });
});

describe("watchChecks", () => {
  afterEach(() => vi.useRealTimers());

  it("runs once when it starts, then once after a committed change, not for each step of a run", () => {
    vi.useFakeTimers();
    open();
    const compute = vi.fn(() => []);
    const stop = watchChecks(measure, null, { compute });
    expect(compute).toHaveBeenCalledTimes(1);

    // A slider dragged: changes sharing a key, then settle.
    for (let i = 0; i < 10; i++) useBook.getState().change("Margin", (d) => void (d.settings.margin = 30 + i), "margin");
    vi.advanceTimersByTime(2000);
    expect(compute).toHaveBeenCalledTimes(1);
    useBook.getState().settle();
    vi.advanceTimersByTime(1000);
    expect(compute).toHaveBeenCalledTimes(2);

    // Two quick committed changes are one run.
    useBook.getState().change("Gap", (d) => void (d.settings.gap = 4));
    useBook.getState().change("Gap", (d) => void (d.settings.gap = 5));
    vi.advanceTimersByTime(1000);
    expect(compute).toHaveBeenCalledTimes(3);

    // The missing photos changing counts too.
    useBook.getState().setMissing(["cover"]);
    vi.advanceTimersByTime(1000);
    expect(compute).toHaveBeenCalledTimes(4);
    stop();
  });

  it("still runs when a run of changes never settles, after the longest wait", () => {
    vi.useFakeTimers();
    open();
    const compute = vi.fn(() => []);
    const stop = watchChecks(measure, null, { compute, delayMs: 100, maxWaitMs: 1000 });
    useBook.getState().change("Margin", (d) => void (d.settings.margin = 20), "margin");
    vi.advanceTimersByTime(500);
    expect(compute).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1000);
    expect(compute).toHaveBeenCalledTimes(2);
    stop();
  });
});

describe("today", () => {
  it("is the machine's calendar date", () => {
    expect(today(new Date(2027, 11, 7, 23, 30))).toBe("2027-12-07");
  });
});

describe("ChecksPanel", () => {
  it("says there is nothing to fix, with an icon, when there are no errors or warnings", () => {
    open((b) => b.spreads[1]!.frames.push(frame("p1", 100)));
    useChecks.setState({ checks: checksNow(measure, null) });
    render(<ChecksPanel />);
    const status = screen.getByRole("status");
    expect(within(status).getByText("Nothing to fix")).toBeInTheDocument();
    expect(status.querySelector("svg")).not.toBeNull();
  });

  it("groups by level with a count, and a row goes to its spread and selects its item", async () => {
    let empty: Frame | undefined;
    open((b) => {
      empty = frame(null, 100);
      b.spreads[5]!.frames.push(empty);
      b.spreads[2]!.frames.push(frame("p1", 700));
    });
    useChecks.setState({ checks: checksNow(measure, null) });
    render(<ChecksPanel />);
    const warnings = screen.getByRole("region", { name: "1 warning" });
    expect(within(warnings).getByRole("heading", { name: "1 warning" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "1 note" })).toBeInTheDocument();
    await userEvent.click(within(warnings).getByRole("button", { name: "Warning: Page 10 has an empty frame." }));
    expect(useBook.getState().view.spreadIndex).toBe(5);
    expect(useBook.getState().selection.items).toEqual([empty!.id]);
  });

  it("a stale row whose item has gone goes to the spread and selects nothing", () => {
    let here: Frame | undefined;
    open((b) => {
      here = frame(null, 100);
      b.spreads[4]!.frames.push(here);
    });
    useBook.getState().goToSpread(4);
    useBook.getState().selectItems([here!.id]);
    expect(useBook.getState().selection.items).toEqual([here!.id]);
    goToCheck({ level: "warning", code: "empty-frame", spreadIndex: 4, itemId: "gone", text: "" });
    expect(useBook.getState().view.spreadIndex).toBe(4);
    expect(useBook.getState().selection.items).toEqual([]);
  });

  it("says the book is ready only when no check had to wait", () => {
    open((b) => b.spreads[1]!.frames.push(frame("p1", 100)));
    useChecks.setState({ checks: checksNow(null, null), waiting: { fonts: true, coverage: true } });
    const view = render(<ChecksPanel />);
    expect(screen.getByText("Nothing to fix")).toBeInTheDocument();
    expect(screen.queryByText("The book is ready to export.")).toBeNull();
    expect(screen.getByText("Text checks wait for the fonts to load.")).toBeInTheDocument();
    expect(screen.getByText("Checks for characters the fonts lack wait for the list of characters.")).toBeInTheDocument();
    view.unmount();
    useChecks.setState({ checks: checksNow(measure, {}), waiting: { fonts: false, coverage: false } });
    render(<ChecksPanel />);
    expect(screen.getByText("The book is ready to export.")).toBeInTheDocument();
  });

  it("the watcher says which checks wait", () => {
    open();
    const stop = watchChecks(null, null, { compute: () => [] });
    expect(useChecks.getState().waiting).toEqual({ fonts: true, coverage: true });
    stop();
    const again = watchChecks(measure, {}, { compute: () => [] });
    expect(useChecks.getState().waiting).toEqual({ fonts: false, coverage: false });
    again();
  });

  it("a row about the cover goes to the cover", () => {
    open();
    goToCheck({ level: "note", code: "spine-override", spreadIndex: "cover", itemId: null, text: "" });
    expect(useBook.getState().view.spreadIndex).toBe(-1);
  });

  it("has no serious accessibility findings", async () => {
    open((b) => b.spreads[5]!.frames.push(frame(null, 100)));
    useChecks.setState({ checks: checksNow(measure, null) });
    render(<ChecksPanel />);
    expect(await seriousFindings()).toEqual([]);
  });
});

describe("ChecksButton and the side panel", () => {
  it("counts errors and warnings in words with icons, and opens the panel", async () => {
    open((b) => {
      b.spreads[5]!.frames.push(frame(null, 100));
      b.spreads[6]!.frames.push(frame("p1", 100));
    }, ["p1"]);
    useChecks.setState({ checks: checksNow(measure, null) });
    render(
      <>
        <ChecksButton />
        <SidePanel measure={measure} />
      </>,
    );
    const button = screen.getByRole("button", { name: "Checks, 1 error and 1 warning" });
    expect(button).toHaveTextContent("Checks1 error1 warning");
    expect(button.querySelectorAll("svg")).toHaveLength(2);
    await userEvent.click(button);
    expect(screen.getByRole("heading", { level: 2, name: "Checks" })).toBeInTheDocument();
    // A row selects its item and the panel stays.
    await userEvent.click(screen.getByRole("button", { name: /Page 10 has an empty frame/ }));
    expect(useBook.getState().selection.items).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 2, name: "Checks" })).toBeInTheDocument();
    // Selecting something else shows its panel.
    act(() => useBook.getState().selectPage("left"));
    expect(screen.queryByRole("heading", { level: 2, name: "Checks" })).toBeNull();
  });

  it("says nothing to fix in its name when there is nothing", () => {
    open();
    useChecks.setState({ checks: [] });
    render(<ChecksButton />);
    expect(screen.getByRole("button", { name: "Checks, nothing to fix" })).toHaveTextContent("Checks");
  });
});
