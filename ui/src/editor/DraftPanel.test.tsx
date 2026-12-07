import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { DEFAULT_DRAFT, makeDraft, suggestPages } from "../book/draft";
import { BUILT_IN_LAYOUTS } from "../book/layouts";
import { newBook, usedPhotoIds, type Book } from "../book/model";
import { useBook } from "../book/store";
import type { Measure } from "../book/textLayout";
import { Toasts } from "../controls";
import { seriousFindings } from "../test/axe";
import { makeBook, openInApp, photoPaths, photoRecord } from "../test/book";
import { useDraftPanel } from "./draftState";
import { SidePanel } from "./SidePanel";
import { Stage } from "./Stage";

const five: Measure = (text) => Array.from(text).length * 5;

const SHAPES: Array<[number, number]> = [
  [3000, 2000],
  [2000, 3000],
  [4000, 3000],
  [3000, 3000],
  [1920, 1080],
  [3000, 4000],
];

/** `n` library photos of mixed shapes over two days, ids q0, q1, … */
function lib(n: number, from = 0, shapes = SHAPES) {
  return Array.from({ length: n }, (_, i) => {
    const [width, height] = shapes[((from + i) * 7) % shapes.length]!;
    return photoRecord(`C:\\Photos\\q${from + i}.jpg`, {
      id: `q${from + i}`,
      width,
      height,
      taken: `2026-04-${10 + ((from + i) % 2)}T${String(8 + ((from + i) % 10)).padStart(2, "0")}:00:00`,
    });
  });
}

const book = () => useBook.getState().book!;
const panel = () => screen.getByRole("complementary", { name: "Side panel" });
const toastTexts = () => [...document.querySelectorAll(".td-toast__message")].map((el) => el.textContent ?? "");

/** Opens a book with these library photos, drafted from the first `drafted` of them. */
function openWith(photos: ReturnType<typeof lib>, drafted = 0, arrange: (b: Book) => void = () => {}) {
  const b = newBook("Kyoto", "premium-matte");
  if (drafted > 0) {
    const draft = makeDraft(
      photos.slice(0, drafted).map((p) => ({ id: p.id, width: p.width, height: p.height, taken: p.taken, favourite: false, title: "", place: "" })),
      b.settings,
      BUILT_IN_LAYOUTS,
      DEFAULT_DRAFT,
      { title: b.title, subtitle: "" },
    );
    b.spreads = draft.spreads;
    b.draft = { ...DEFAULT_DRAFT };
  }
  arrange(b);
  act(() => {
    useBook.getState().open("C:\\Books\\k.tidings", b, photos);
    useDraftPanel.getState().show();
  });
}

function renderPanel() {
  return render(
    <>
      <aside aria-label="Side panel">
        <SidePanel measure={five} />
      </aside>
      <Toasts />
    </>,
  );
}

describe("the Draft panel", () => {
  it("opens from Draft in the top bar and goes back to the Book panel with Back or Escape", async () => {
    await makeBook({ photos: photoPaths(3) });
    await openInApp();
    await userEvent.click(screen.getByRole("button", { name: "Draft" }));
    expect(within(panel()).getByRole("heading", { level: 2, name: "Draft" })).toBeInTheDocument();
    expect(within(panel()).getByText("3 photos in the book")).toBeInTheDocument();
    await userEvent.click(within(panel()).getByRole("button", { name: "Back to the book" }));
    expect(within(panel()).getByRole("heading", { level: 2, name: "Book" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Draft" }));
    await userEvent.keyboard("{Escape}");
    expect(within(panel()).getByRole("heading", { level: 2, name: "Book" })).toBeInTheDocument();
  });

  it("offers Make the draft when no photo is placed, places every photo in one undo step, and says so", async () => {
    openWith(lib(12));
    renderPanel();
    expect(within(panel()).queryByRole("button", { name: "Update draft" })).not.toBeInTheDocument();
    const before = book();
    await userEvent.click(within(panel()).getByRole("button", { name: "Make the draft" }));
    const used = usedPhotoIds(book());
    expect(used.size).toBe(12);
    expect(toastTexts()).toContain("Placed 12 photos on 20 pages");
    expect(book().draft).toEqual(DEFAULT_DRAFT);
    act(() => useBook.getState().undo());
    expect(book()).toBe(before);
    expect(useBook.getState().canUndo).toBe(false);
  });

  it("keeps the options it was made with, in the same undo step", async () => {
    openWith(lib(12));
    renderPanel();
    const slider = within(panel()).getByRole("slider", { name: "Photos per page" });
    fireEvent.input(slider, { target: { value: "3" } });
    fireEvent.change(slider, { target: { value: "3" } });
    await userEvent.selectOptions(within(panel()).getByRole("combobox", { name: "Group by" }), "Don't group");
    await userEvent.click(within(panel()).getByRole("checkbox", { name: "Start with a title page" }));
    expect(useBook.getState().canUndo).toBe(false);
    await userEvent.click(within(panel()).getByRole("button", { name: "Make the draft" }));
    expect(book().draft).toMatchObject({ density: 3, groupBy: "none", titlePage: false, targetPages: null });
    act(() => useBook.getState().undo());
    expect(book().draft).toBeNull();
  });

  it("keeps an edited page count even and within the paper, and shows the paper's limit", async () => {
    openWith(lib(12));
    renderPanel();
    const pages = within(panel()).getByRole("spinbutton", { name: "Pages" });
    expect(pages).toHaveValue(20);
    expect(within(panel()).getByText("A book on this paper has 20 to 240 pages.")).toBeInTheDocument();
    await userEvent.clear(pages);
    await userEvent.type(pages, "33");
    await userEvent.tab();
    expect(pages).toHaveValue(34);
    await userEvent.clear(pages);
    await userEvent.type(pages, "900");
    await userEvent.tab();
    expect(pages).toHaveValue(240);
    await userEvent.click(within(panel()).getByRole("button", { name: /Use the suggestion/ }));
    expect(pages).toHaveValue(20);
  });

  it("offers Update draft, Another variation and Start the draft again once photos are placed", async () => {
    const photos = lib(30);
    openWith(photos, 29);
    renderPanel();
    expect(within(panel()).queryByRole("button", { name: "Make the draft" })).not.toBeInTheDocument();
    const before = book();
    await userEvent.click(within(panel()).getByRole("button", { name: "Update draft" }));
    expect(usedPhotoIds(book()).has("q29")).toBe(true);
    expect(toastTexts().some((t) => /^Added 1 photo to page \d+$/.test(t))).toBe(true);
    act(() => useBook.getState().undo());
    expect(book()).toBe(before);
    expect(usedPhotoIds(book()).has("q29")).toBe(false);
    expect(useBook.getState().canUndo).toBe(false);
  });

  it("drafts to a page count typed in Pages, even when Make the draft is clicked straight after", async () => {
    openWith(lib(12));
    renderPanel();
    const pages = within(panel()).getByRole("spinbutton", { name: "Pages" });
    await userEvent.clear(pages);
    await userEvent.type(pages, "40");
    await userEvent.click(within(panel()).getByRole("button", { name: "Make the draft" }));
    expect(book().spreads.length).toBe(21);
    expect(book().draft?.targetPages).toBe(40);
  });

  it("leaves locked and edited spreads the same objects through Update draft", async () => {
    const photos = lib(40);
    openWith(photos, 36, (b) => {
      b.spreads[2]!.locked = true;
      b.spreads[3]!.editedByHand = true;
    });
    renderPanel();
    const before = book();
    await userEvent.click(within(panel()).getByRole("button", { name: "Update draft" }));
    expect(usedPhotoIds(book()).size).toBe(40);
    const a = book().spreads.indexOf(before.spreads[2]!);
    const b = book().spreads.indexOf(before.spreads[3]!);
    expect(a).toBeGreaterThan(0);
    expect(b).toBe(a + 1);
  });

  it("says so when Another variation finds no other arrangement, and makes no undo step", async () => {
    // One photo has one place in any draft: on the page after the title.
    openWith(lib(1), 1);
    renderPanel();
    const before = book();
    await userEvent.click(within(panel()).getByRole("button", { name: "Another variation" }));
    expect(toastTexts()).toContain(
      "These photos have no other arrangement with these settings. Try another number of photos per page or another grouping.",
    );
    expect(book()).toBe(before);
    expect(useBook.getState().canUndo).toBe(false);
  });

  it("shows in Pages the page count the draft reaches, and offers it as the suggestion", async () => {
    // The first library size where the draft reaches another count than the plain estimate.
    const reachedBy = (n: number) =>
      makeDraft(
        lib(n).map((p) => ({ id: p.id, width: p.width, height: p.height, taken: p.taken, favourite: p.favourite, title: p.info.title, place: p.info.place })),
        newBook("Kyoto", "premium-matte").settings,
        BUILT_IN_LAYOUTS,
        DEFAULT_DRAFT,
        { title: "Kyoto", subtitle: "" },
      ).pageCount;
    let n = 20;
    while (n < 400 && reachedBy(n) === suggestPages(n, DEFAULT_DRAFT.density, "premium-matte")) n += 10;
    const reached = reachedBy(n);
    expect(reached).not.toBe(suggestPages(n, DEFAULT_DRAFT.density, "premium-matte"));
    openWith(lib(n));
    renderPanel();
    const pages = within(panel()).getByRole("spinbutton", { name: "Pages" });
    expect(pages).toHaveValue(reached);
    await userEvent.clear(pages);
    await userEvent.type(pages, "100");
    await userEvent.tab();
    expect(within(panel()).getByRole("button", { name: `Use the suggestion (${reached})` })).toBeInTheDocument();
  });

  it("says which actions keep locked and edited pages", () => {
    openWith(lib(6), 6);
    renderPanel();
    expect(within(panel()).getByText("Update draft and Another variation leave locked pages and pages you edited by hand as they are.")).toBeInTheDocument();
  });

  it("makes no undo step when Start again gives the same pages", async () => {
    openWith(lib(6), 6);
    renderPanel();
    const before = book();
    await userEvent.click(within(panel()).getByRole("button", { name: "Start the draft again" }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Start again" }));
    expect(book()).toBe(before);
    expect(useBook.getState().canUndo).toBe(false);
  });

  it("keeps the settings when Update draft has nothing to add", async () => {
    openWith(lib(10), 10);
    renderPanel();
    const slider = within(panel()).getByRole("slider", { name: "Photos per page" });
    fireEvent.input(slider, { target: { value: "3" } });
    fireEvent.change(slider, { target: { value: "3" } });
    await userEvent.click(within(panel()).getByRole("button", { name: "Update draft" }));
    expect(toastTexts()).toContain("Every photo is already on a page");
    expect(book().draft?.density).toBe(3);
    act(() => useBook.getState().undo());
    expect(book().draft?.density).toBe(DEFAULT_DRAFT.density);
  });

  it("keeps a page written on before any photo was placed through Make the draft", async () => {
    openWith(lib(12), 0, (b) => {
      const s = b.spreads[2]!;
      s.id = "typed";
      s.editedByHand = true;
      s.texts = [{ id: "note", rect: { x: 100, y: 100, w: 500, h: 100 }, text: "Our trip", style: b.settings.textStyle, role: "free" }];
    });
    renderPanel();
    await userEvent.click(within(panel()).getByRole("button", { name: "Make the draft" }));
    expect(usedPhotoIds(book()).size).toBe(12);
    expect(book().spreads.find((s) => s.id === "typed")?.texts[0]?.text).toBe("Our trip");
  });

  it("closes only the Start again dialog on Escape", async () => {
    openWith(lib(6), 6);
    renderPanel();
    await userEvent.click(within(panel()).getByRole("button", { name: "Start the draft again" }));
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(within(panel()).getByRole("heading", { level: 2, name: "Draft" })).toBeInTheDocument();
  });

  it("says so when Update draft finds nothing to add, and makes no undo step", async () => {
    openWith(lib(10), 10);
    renderPanel();
    await userEvent.click(within(panel()).getByRole("button", { name: "Update draft" }));
    expect(toastTexts()).toContain("Every photo is already on a page");
    expect(useBook.getState().canUndo).toBe(false);
  });

  it("makes another variation with the next seed in one undo step, keeping a locked spread", async () => {
    openWith(lib(120), 120, (b) => void (b.spreads[2]!.locked = true));
    renderPanel();
    const before = book();
    await userEvent.click(within(panel()).getByRole("button", { name: "Another variation" }));
    const first = book().draft!.seed!;
    expect(first).toBeGreaterThan(DEFAULT_DRAFT.seed);
    expect(book().spreads[2]).toBe(before.spreads[2]);
    expect(toastTexts().some((t) => /^Placed 120 photos on \d+ pages$/.test(t))).toBe(true);
    // Pressed again, it moves on again rather than repeating the last one.
    await userEvent.click(within(panel()).getByRole("button", { name: "Another variation" }));
    expect(book().draft!.seed!).toBeGreaterThan(first);
    act(() => useBook.getState().undo());
    act(() => useBook.getState().undo());
    expect(book()).toBe(before);
    expect(useBook.getState().canUndo).toBe(false);
  });

  it("asks before starting again: Keep my pages changes nothing, Start again is one undo step", async () => {
    openWith(lib(20), 20, (b) => void (b.spreads[3]!.editedByHand = true));
    renderPanel();
    const before = book();
    await userEvent.click(within(panel()).getByRole("button", { name: "Start the draft again" }));
    const dialog = screen.getByRole("dialog", { name: "Start again?" });
    expect(within(dialog).getByText("Every page that isn't locked will be replaced.")).toBeInTheDocument();
    expect(await seriousFindings(dialog)).toEqual([]);
    await userEvent.click(within(dialog).getByRole("button", { name: "Keep my pages" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(book()).toBe(before);
    expect(useBook.getState().canUndo).toBe(false);

    await userEvent.click(within(panel()).getByRole("button", { name: "Start the draft again" }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Start again" }));
    expect(book().spreads).not.toContain(before.spreads[3]);
    act(() => useBook.getState().undo());
    expect(book()).toBe(before);
  });

  it("says how many photos didn't fit", async () => {
    // Every page of a book at the paper's maximum is locked: nothing can go in.
    openWith(lib(1), 0, (b) => {
      b.spreads = Array.from({ length: 121 }, (_, i) => ({ ...b.spreads[0]!, id: `locked-${i}`, locked: true }));
    });
    renderPanel();
    await userEvent.click(within(panel()).getByRole("button", { name: "Make the draft" }));
    expect(toastTexts()).toContain("1 photo didn't fit and is in Not placed");
  });

  it("closes when something on the pages is selected", async () => {
    openWith(lib(6), 6);
    renderPanel();
    const frame = book().spreads[1]!.frames[0]!;
    act(() => useBook.getState().goToSpread(1));
    act(() => useBook.getState().selectItems([frame.id]));
    expect(within(panel()).queryByRole("heading", { level: 2, name: "Draft" })).not.toBeInTheDocument();
  });

  it("has no serious accessibility findings", async () => {
    openWith(lib(6), 6);
    const view = renderPanel();
    expect(await seriousFindings(view.container)).toEqual([]);
  });
});

describe("the empty stage", () => {
  it("shows Make the draft when the book has photos and no page holds one", async () => {
    openWith(lib(4));
    act(() => useDraftPanel.getState().hide());
    render(
      <>
        <Stage measure={five} />
        <Toasts />
      </>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Make the draft" }));
    expect(usedPhotoIds(book()).size).toBe(4);
    expect(screen.queryByRole("button", { name: "Make the draft" })).not.toBeInTheDocument();
  });

  it("shows no hint for a book with no photos", () => {
    openWith([]);
    render(<Stage measure={five} />);
    expect(screen.queryByRole("button", { name: "Make the draft" })).not.toBeInTheDocument();
  });
});
