import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { PrintJob } from "../api/bindings/PrintJob";
import { Toasts } from "../controls";
import { newBook, pageCount, type Book } from "../book/model";
import { plainJob } from "../book/printList";
import { useBook } from "../book/store";
import type { Measure } from "../book/textLayout";
import { fake, photoRecord, placed } from "../test/book";
import { seriousFindings } from "../test/axe";
import { BLURB_PROFILE_DOWNLOAD, BLURB_UPLOADER } from "../text/export";
import { stopExport } from "../app/exportRun";
import { useChecks } from "./checksState";
import { ExportDialog } from "./ExportDialog";

const PATH = "C:\\Books\\Japan 2026.tidings";
const PROFILE = "C:\\profiles\\Blurb_ICC_Profile.icc";
const measure: Measure = (text, style) => text.length * style.size * 0.5;

/**
 * A 20-page book with one photo on page 1 (and a caption) and photo c1 on
 * the cover, open in the store: the print checks find no error or warning
 * in it. `placedToo` are further photos placed on page 2, `unplaced` ones
 * only in the library (a note, not a warning). `edit` changes the book
 * before it opens.
 */
function openBook({
  missing = [] as string[],
  placedToo = [] as string[],
  unplaced = [] as string[],
  edit = undefined as ((book: Book) => void) | undefined,
} = {}): Book {
  const record = (id: string) => photoRecord(`C:\\Photos\\${id}.jpg`, { id, width: 3000, height: 2000 });
  const book = newBook("Japan 2026", "premium-matte");
  book.cover.frames[0]!.photoId = "c1";
  book.spreads[0]!.frames.push({ ...placed("p1", 900), caption: "Kyoto" });
  placedToo.forEach((id, n) => book.spreads[1]!.frames.push(placed(id, 100 + 220 * n)));
  edit?.(book);
  const photos = ["c1", "p1", ...placedToo, ...unplaced].map(record);
  useBook.getState().open(PATH, book, photos, missing);
  // The fresh look on opening finds the same photos missing.
  vi.mocked(fake.photosCheckMissing).mockResolvedValue(missing);
  return book;
}

function show(props: { measure?: Measure | null } = {}) {
  const onClose = vi.fn();
  const view = render(
    <>
      <ExportDialog open onClose={onClose} measure={props.measure === undefined ? measure : props.measure} />
      <Toasts />
    </>,
  );
  return { onClose, unmount: view.unmount };
}

/** Makes the next check for a file of the same name wait; returns its answer. */
function holdTheCheck(): (there: boolean) => void {
  let answer: (there: boolean) => void = () => {};
  vi.mocked(fake.filesExist).mockImplementationOnce(
    (paths) => new Promise((resolve) => (answer = (there) => resolve(paths.map(() => there)))),
  );
  return (there) => answer(there);
}

const exportButton = (name = "Export PDFs") => screen.getByRole("button", { name });
const banner = "Blurb's colour profile is needed once. Download Blurb_ICC_Profile.icc from Blurb's website, then choose it here.";

async function remember(profile = PROFILE) {
  await fake.settings.setBlurbProfile(profile);
  vi.mocked(fake.settings.setBlurbProfile).mockClear();
}

/** The job and paths of export_pdf call `at`, of `calls` (Blurb's cover then its pages: 2). */
function exported(calls = 1, at = 0): { job: PrintJob; out: string; icc: string | null } {
  expect(fake.exportPdf).toHaveBeenCalledTimes(calls);
  const [job, out, icc] = vi.mocked(fake.exportPdf).mock.calls[at]!;
  return { job, out, icc };
}

describe("ExportDialog, Blurb", () => {
  it("with no profile shows the banner, links to Blurb's download, and keeps Export PDFs disabled", async () => {
    openBook();
    show();
    expect(await screen.findByText(banner)).toBeInTheDocument();
    expect(screen.getByText("20 pages, Premium Matte, spine 33 pt")).toBeInTheDocument();
    expect(screen.getByText(/the pages PDF and the cover PDF/)).toBeInTheDocument();
    expect(screen.queryByText(/later version/)).toBeNull();
    expect(exportButton()).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(exportButton());
    expect(fake.exportPdf).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Download Blurb's profile" }));
    expect(fake.openUrl).toHaveBeenCalledWith(BLURB_PROFILE_DOWNLOAD);
  });

  it("choosing a profile enables the export and remembers it in the settings", async () => {
    openBook();
    show();
    await userEvent.click(await screen.findByRole("button", { name: "Choose profile…" }));
    await waitFor(() => expect(screen.queryByText(banner)).not.toBeInTheDocument());
    expect(fake.settings.setBlurbProfile).toHaveBeenCalledWith(PROFILE);
    expect((await fake.settings.get()).blurb_profile).toBe(PROFILE);
    expect(screen.getByText(PROFILE)).toBeInTheDocument();
    expect(exportButton()).not.toHaveAttribute("aria-disabled");
  });

  it("a remembered profile is used, and one whose file is gone asks again", async () => {
    openBook();
    await remember();
    const first = show();
    expect(await screen.findByText(PROFILE)).toBeInTheDocument();
    expect(screen.queryByText(banner)).not.toBeInTheDocument();
    first.onClose();
    document.body.innerHTML = "";

    fake.control.deleteFile(PROFILE);
    show();
    expect(await screen.findByText(banner)).toBeInTheDocument();
    expect(exportButton()).toHaveAttribute("aria-disabled", "true");
  });

  it("refuses a profile that is not CMYK, saying so, and does not remember it", async () => {
    openBook();
    vi.mocked(fake.pickProfile).mockResolvedValueOnce("C:\\profiles\\sRGB Profile.icc");
    show();
    await userEvent.click(await screen.findByRole("button", { name: "Choose profile…" }));
    expect(
      await screen.findByText(
        "The colour profile can't be used: it is an RGB profile, not a CMYK one. Choose the profile Blurb gives you to download.",
      ),
    ).toBeInTheDocument();
    expect((await fake.settings.get()).blurb_profile).toBeNull();
    expect(exportButton()).toHaveAttribute("aria-disabled", "true");
  });

  it("exports pageCount pages beside the book with the profile, then offers the folder and Blurb's uploader", async () => {
    const book = openBook();
    await remember();
    const { onClose } = show();
    await waitFor(() => expect(exportButton()).not.toHaveAttribute("aria-disabled"));
    await userEvent.click(exportButton());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const { job, out, icc } = exported(2, 1);
    expect(job.pages).toHaveLength(pageCount(book));
    expect(job.pages.every((p) => p.width === 855 && p.height === 864)).toBe(true);
    expect(job.title).toBe("Japan 2026");
    expect(out).toBe("C:\\Books\\Japan 2026 pages.pdf");
    expect(icc).toBe(PROFILE);
    expect(fake.exportBegin).toHaveBeenCalled();
    // The cover, written first: one page of 1760 + 33 by 918 pt beside it, with the same profile.
    const cover = exported(2, 0);
    expect(cover.job.pages).toHaveLength(1);
    expect(cover.job.pages[0]).toMatchObject({ width: 1793, height: 918 });
    expect(cover.out).toBe("C:\\Books\\Japan 2026 cover.pdf");
    expect(cover.icc).toBe(PROFILE);

    const toast = await screen.findByText("Wrote 2 files to C:\\Books");
    const box = toast.parentElement!;
    expect(within(box).getByRole("button", { name: "Show in folder" })).toBeInTheDocument();
    await userEvent.click(within(box).getByRole("button", { name: "Open Blurb's uploader" }));
    expect(fake.openUrl).toHaveBeenCalledWith(BLURB_UPLOADER);
    // The other action is still there, and the toast stays until dismissed.
    expect(screen.getByText("Wrote 2 files to C:\\Books")).toBeInTheDocument();
    await userEvent.click(within(box).getByRole("button", { name: "Show in folder" }));
    expect(fake.showInFolder).toHaveBeenCalledWith("C:\\Books\\Japan 2026 pages.pdf");
    await userEvent.click(within(box).getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText("Wrote 2 files to C:\\Books")).toBeNull();
  });

  it("Show in folder shows the file just written", async () => {
    openBook();
    await remember();
    show();
    await waitFor(() => expect(exportButton()).not.toHaveAttribute("aria-disabled"));
    await userEvent.click(exportButton());
    await userEvent.click(await screen.findByRole("button", { name: "Show in folder" }));
    expect(fake.showInFolder).toHaveBeenCalledWith("C:\\Books\\Japan 2026 pages.pdf");
  });

  it("exports the book as it is now, saved first", async () => {
    openBook();
    await remember();
    show();
    await waitFor(() => expect(exportButton()).not.toHaveAttribute("aria-disabled"));
    act(() => useBook.getState().change("Rename", (d) => void (d.title = "Kyoto")));
    await userEvent.click(exportButton());
    await waitFor(() => expect(fake.exportPdf).toHaveBeenCalled());
    const { job, out } = exported(2, 1);
    expect(job.title).toBe("Kyoto");
    expect(out).toBe("C:\\Books\\Kyoto pages.pdf");
    expect(exported(2, 0).out).toBe("C:\\Books\\Kyoto cover.pdf");
  });

  it("asks before replacing a file of the same name", async () => {
    openBook();
    await remember();
    fake.control.putFile("C:\\Books\\Japan 2026 pages.pdf");
    show();
    await waitFor(() => expect(exportButton()).not.toHaveAttribute("aria-disabled"));
    await userEvent.click(exportButton());
    expect(
      await screen.findByText("There is already a file named Japan 2026 pages.pdf in that folder. Replace it?"),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Keep it" }));
    expect(fake.exportPdf).not.toHaveBeenCalled();
    await userEvent.click(exportButton());
    await userEvent.click(await screen.findByRole("button", { name: "Replace it" }));
    await waitFor(() => expect(fake.exportPdf).toHaveBeenCalledTimes(2));
  });

  it("asks before replacing a cover PDF of the same name too", async () => {
    openBook();
    await remember();
    fake.control.putFile("C:\\Books\\Japan 2026 cover.pdf");
    show();
    await waitFor(() => expect(exportButton()).not.toHaveAttribute("aria-disabled"));
    await userEvent.click(exportButton());
    expect(
      await screen.findByText("There is already a file named Japan 2026 cover.pdf in that folder. Replace it?"),
    ).toBeInTheDocument();
    expect(fake.exportPdf).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Replace it" }));
    await waitFor(() => expect(fake.exportPdf).toHaveBeenCalledTimes(2));
    expect(exported(2, 0).out).toBe("C:\\Books\\Japan 2026 cover.pdf");
  });

  it("drops the replace question when the folder changes, so another folder's file is never replaced unasked", async () => {
    openBook();
    await remember();
    fake.control.putFile("C:\\Books\\Japan 2026 pages.pdf");
    fake.control.putFile("C:\\out\\Japan 2026 pages.pdf");
    show();
    await waitFor(() => expect(exportButton()).not.toHaveAttribute("aria-disabled"));
    await userEvent.click(exportButton());
    await screen.findByRole("button", { name: "Replace it" });
    await userEvent.click(screen.getByRole("button", { name: "Choose folder…" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Replace it" })).not.toBeInTheDocument());
    expect(fake.exportPdf).not.toHaveBeenCalled();
    await userEvent.click(exportButton());
    expect(
      await screen.findByText("There is already a file named Japan 2026 pages.pdf in that folder. Replace it?"),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Replace it" }));
    await waitFor(() => expect(fake.exportPdf).toHaveBeenCalledTimes(2));
    expect(exported(2, 1).out).toBe("C:\\out\\Japan 2026 pages.pdf");
  });

  it("starts one export for a double click", async () => {
    openBook();
    await remember();
    show();
    await waitFor(() => expect(exportButton()).not.toHaveAttribute("aria-disabled"));
    await userEvent.dblClick(exportButton());
    await waitFor(() => expect(fake.exportPdf).toHaveBeenCalled());
    await act(async () => {});
    expect(fake.exportPdf).toHaveBeenCalledTimes(2);
  });

  it("starts one export for a double click on Replace it", async () => {
    openBook();
    await remember();
    fake.control.putFile("C:\\Books\\Japan 2026 pages.pdf");
    show();
    await waitFor(() => expect(exportButton()).not.toHaveAttribute("aria-disabled"));
    await userEvent.click(exportButton());
    const replace = await screen.findByRole("button", { name: "Replace it" });
    // Two clicks with no render between them, so the button is still there.
    act(() => {
      fireEvent.click(replace);
      fireEvent.click(replace);
    });
    await waitFor(() => expect(fake.exportPdf).toHaveBeenCalled());
    await act(async () => {});
    expect(fake.exportPdf).toHaveBeenCalledTimes(2);
    expect(fake.exportBegin).toHaveBeenCalledOnce();
  });

  it("does not close while it checks for a file of the same name", async () => {
    openBook();
    await remember();
    const { onClose } = show();
    await waitFor(() => expect(exportButton()).not.toHaveAttribute("aria-disabled"));
    const answer = holdTheCheck();
    await userEvent.click(exportButton());
    act(() => screen.getByRole("radio", { name: "Blurb" }).focus());
    await userEvent.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();
    const [, footerClose] = screen.getAllByRole("button", { name: "Close" });
    expect(footerClose).toHaveAttribute("aria-disabled", "true");
    await act(async () => answer(false));
    await waitFor(() => expect(fake.exportPdf).toHaveBeenCalledTimes(2));
  });

  it("starts no export when the window closes while it checks", async () => {
    openBook();
    await remember();
    show();
    await waitFor(() => expect(exportButton()).not.toHaveAttribute("aria-disabled"));
    const answer = holdTheCheck();
    await userEvent.click(exportButton());
    let stopped = false;
    const stopping = stopExport().then(() => (stopped = true));
    await act(async () => {});
    expect(stopped).toBe(false);
    await act(async () => answer(false));
    await stopping;
    expect(fake.exportBegin).not.toHaveBeenCalled();
    expect(fake.exportPdf).not.toHaveBeenCalled();
  });

  it("starts no export when the dialog has gone before the check answers", async () => {
    openBook();
    await remember();
    const { unmount } = show();
    await waitFor(() => expect(exportButton()).not.toHaveAttribute("aria-disabled"));
    const answer = holdTheCheck();
    await userEvent.click(exportButton());
    unmount();
    await act(async () => answer(false));
    await act(async () => {});
    expect(fake.exportBegin).not.toHaveBeenCalled();
    expect(fake.exportPdf).not.toHaveBeenCalled();
  });

  it("says so when the folder cannot be shown", async () => {
    openBook();
    await remember();
    vi.mocked(fake.showInFolder).mockRejectedValueOnce({ kind: "Other", detail: JSON.stringify({ reason: "Explorer did not start" }) });
    show();
    await waitFor(() => expect(exportButton()).not.toHaveAttribute("aria-disabled"));
    await userEvent.click(exportButton());
    await userEvent.click(await screen.findByRole("button", { name: "Show in folder" }));
    expect(await screen.findByText(/Couldn't show the folder: Explorer did not start/)).toBeInTheDocument();
  });

  it("shows a problem as its sentence, naming the page", async () => {
    openBook();
    await remember();
    vi.mocked(fake.exportPdf).mockRejectedValueOnce({
      kind: "MissingGlyph",
      detail: JSON.stringify({ ch: "😀", family: "Inter", page: 3 }),
    });
    const { onClose } = show();
    await waitFor(() => expect(exportButton()).not.toHaveAttribute("aria-disabled"));
    await userEvent.click(exportButton());
    expect(
      await screen.findByText("Couldn't write the PDF: the font Inter has no character “😀”, used on page 3."),
    ).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("shows progress and cancels", async () => {
    openBook();
    await remember();
    let finish: (e: unknown) => void = () => {};
    vi.mocked(fake.exportPdf).mockImplementationOnce(() => new Promise((_, reject) => (finish = reject)));
    const { onClose } = show();
    await waitFor(() => expect(exportButton()).not.toHaveAttribute("aria-disabled"));
    await userEvent.click(exportButton());
    act(() => fake.control.emitExportProgress({ done: 3, total: 20 }));
    expect(await screen.findByText("Writing page 3 of 20")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(fake.exportCancel).toHaveBeenCalled();
    await act(async () => finish({ kind: "Cancelled", detail: "{}" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(screen.getByText("Export cancelled")).toBeInTheDocument();
  });
});

describe("ExportDialog, Blurb's two files", () => {
  const problem = { kind: "MissingGlyph", detail: JSON.stringify({ ch: "😀", family: "Inter", page: 3 }) };

  it("writes the cover first, and says the cover was written when the pages then fail", async () => {
    openBook();
    await remember();
    vi.mocked(fake.exportPdf).mockResolvedValueOnce(undefined).mockRejectedValueOnce(problem);
    const { onClose } = show();
    await waitFor(() => expect(exportButton()).not.toHaveAttribute("aria-disabled"));
    await userEvent.click(exportButton());
    expect(
      await screen.findByText(
        "Wrote Japan 2026 cover.pdf, but not Japan 2026 pages.pdf. Couldn't write the PDF: the font Inter has no character “😀”, used on page 3.",
      ),
    ).toBeInTheDocument();
    expect(exported(2, 0).out).toBe("C:\\Books\\Japan 2026 cover.pdf");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("says the cover was written when cancelled between the two files", async () => {
    openBook();
    await remember();
    let done: () => void = () => {};
    vi.mocked(fake.exportPdf).mockImplementationOnce(() => new Promise<void>((resolve) => (done = resolve)));
    const { onClose } = show();
    await waitFor(() => expect(exportButton()).not.toHaveAttribute("aria-disabled"));
    await userEvent.click(exportButton());
    await waitFor(() => expect(fake.exportPdf).toHaveBeenCalledOnce());
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await act(async () => done());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(fake.exportPdf).toHaveBeenCalledOnce();
    expect(screen.getByText("Export cancelled. Japan 2026 cover.pdf was written; Japan 2026 pages.pdf was not.")).toBeInTheDocument();
  });

  it("says the cover was written when the pages are cancelled", async () => {
    openBook();
    await remember();
    vi.mocked(fake.exportPdf).mockResolvedValueOnce(undefined).mockRejectedValueOnce({ kind: "Cancelled", detail: "{}" });
    const { onClose } = show();
    await waitFor(() => expect(exportButton()).not.toHaveAttribute("aria-disabled"));
    await userEvent.click(exportButton());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(screen.getByText("Export cancelled. Japan 2026 cover.pdf was written; Japan 2026 pages.pdf was not.")).toBeInTheDocument();
  });
});

describe("ExportDialog, closing the window", () => {
  it("lets a window close cancel the export and wait until it has stopped", async () => {
    openBook();
    await remember();
    let finish: (e: unknown) => void = () => {};
    vi.mocked(fake.exportPdf).mockImplementationOnce(() => new Promise((_, reject) => (finish = reject)));
    show();
    await waitFor(() => expect(exportButton()).not.toHaveAttribute("aria-disabled"));
    await userEvent.click(exportButton());
    await waitFor(() => expect(fake.exportPdf).toHaveBeenCalled());
    let stopped = false;
    const stopping = stopExport().then(() => (stopped = true));
    expect(fake.exportCancel).toHaveBeenCalled();
    await act(async () => {});
    expect(stopped).toBe(false);
    await act(async () => finish({ kind: "Cancelled", detail: "{}" }));
    await stopping;
    expect(stopped).toBe(true);
  });
});

describe("ExportDialog, PDF", () => {
  async function pdfTab() {
    await userEvent.click(await screen.findByRole("radio", { name: "PDF" }));
  }

  it("needs no profile, passes its options to plainJob and offers only the folder", async () => {
    openBook();
    const { onClose } = show();
    await pdfTab();
    expect(screen.queryByText(banner)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("checkbox", { name: "Add bleed" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Add trim marks" }));
    await userEvent.click(exportButton("Export PDF"));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const { job, out, icc } = exported();
    const state = useBook.getState();
    const photos = new Map(state.library.map((p) => [p.id, { id: p.id, width: p.width, height: p.height }]));
    expect(job).toEqual(plainJob(state.book!, { photos, measure }, { bleed: true, marks: true, covers: false }));
    expect(job.pages[0]!.width).toBe(864);
    expect(out).toBe("C:\\Books\\Japan 2026.pdf");
    expect(icc).toBeNull();
    const toast = await screen.findByText("Wrote 1 file to C:\\Books");
    const buttons = within(toast.parentElement!).getAllByRole("button").map((b) => b.textContent);
    expect(buttons.filter((t) => t !== "")).toEqual(["Show in folder"]);
  });

  it("Include the cover puts the front cover first and the back cover last", async () => {
    openBook();
    const { onClose } = show();
    await pdfTab();
    const covers = screen.getByRole("checkbox", { name: "Include the cover" });
    expect(covers).toBeEnabled();
    expect(covers).not.toBeChecked();
    await userEvent.click(covers);
    await userEvent.click(exportButton("Export PDF"));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const { job } = exported();
    const state = useBook.getState();
    const photos = new Map(state.library.map((p) => [p.id, { id: p.id, width: p.width, height: p.height }]));
    expect(job).toEqual(plainJob(state.book!, { photos, measure }, { bleed: false, marks: false, covers: true }));
    expect(job.pages).toHaveLength(pageCount(state.book!) + 2);
  });

  it("a missing cover photo stops the PDF only when the cover is included", async () => {
    openBook({ missing: ["c1"] });
    show();
    await pdfTab();
    await waitFor(() => expect(exportButton("Export PDF")).not.toHaveAttribute("aria-disabled"));
    await userEvent.click(screen.getByRole("checkbox", { name: "Include the cover" }));
    expect(exportButton("Export PDF")).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByText(/can't be found: c1.jpg/)).toBeInTheDocument();
  });

  it("keeps trim marks off without bleed, saying why", async () => {
    openBook();
    show();
    await pdfTab();
    const marks = screen.getByRole("checkbox", { name: "Add trim marks" });
    expect(marks).toBeDisabled();
    expect(marks).toHaveAccessibleDescription("Trim marks sit in the bleed: add bleed first.");
    await userEvent.click(screen.getByRole("checkbox", { name: "Add bleed" }));
    expect(marks).toBeEnabled();
    await userEvent.click(marks);
    await userEvent.click(screen.getByRole("checkbox", { name: "Add bleed" }));
    expect(marks).toBeDisabled();
    expect(marks).not.toBeChecked();
  });
});

describe("ExportDialog, blocks", () => {
  it("a missing photo blocks both exports with the check's sentence", async () => {
    openBook({ missing: ["p1"] });
    await remember();
    show();
    const sentence = "A photo on page 1 can't be found: p1.jpg";
    expect(await screen.findByText(sentence)).toBeInTheDocument();
    expect(exportButton()).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(screen.getByRole("radio", { name: "PDF" }));
    expect(exportButton("Export PDF")).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByText(sentence)).toBeInTheDocument();
  });

  it("a missing photo that is not placed does not block the export", async () => {
    openBook({ unplaced: ["p9"], missing: ["p9"] });
    await remember();
    show();
    await waitFor(() => expect(exportButton()).not.toHaveAttribute("aria-disabled"));
    expect(screen.queryByText(/can't be found/)).toBeNull();
  });

  it("names the first error and counts the rest; photos only in the library do not count", async () => {
    openBook({ placedToo: ["p2", "p3"], unplaced: ["p9"], missing: ["p1", "p2", "p3", "p9"] });
    await remember();
    show();
    expect(await screen.findByText("A photo on page 1 can't be found: p1.jpg")).toBeInTheDocument();
    expect(screen.getByText("2 more problems stop the export.")).toBeInTheDocument();
    expect(exportButton()).toHaveAttribute("aria-disabled", "true");
  });

  it("any error disables the Blurb export, but only a missing photo or a character the font lacks stops the PDF", async () => {
    openBook({
      edit: (b) => {
        while (b.spreads.length < 122) b.spreads.push({ ...structuredClone(b.spreads[1]!), id: crypto.randomUUID() });
      },
    });
    await remember();
    const { onClose } = show();
    const sentence = "The book has 242 pages; Premium Matte allows up to 240.";
    expect(await screen.findByText(sentence)).toBeInTheDocument();
    expect(exportButton()).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(exportButton());
    expect(fake.exportPdf).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("radio", { name: "PDF" }));
    expect(screen.queryByText(sentence)).toBeNull();
    await userEvent.click(exportButton("Export PDF"));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(fake.exportPdf).toHaveBeenCalledOnce();
  });

  it("a character the font lacks stops the PDF too", async () => {
    openBook({ edit: (b) => void (b.spreads[0]!.frames[0]!.caption = "Kyoto 😀") });
    await remember();
    show();
    await userEvent.click(await screen.findByRole("radio", { name: "PDF" }));
    expect(await screen.findByText("Text on page 1 uses “😀”, which the font Inter doesn't have.")).toBeInTheDocument();
    expect(exportButton("Export PDF")).toHaveAttribute("aria-disabled", "true");
  });

  it("Review closes the dialog and opens the Checks panel", async () => {
    openBook({ missing: ["p1"] });
    const { onClose } = show();
    await userEvent.click(await screen.findByRole("button", { name: "Review" }));
    expect(onClose).toHaveBeenCalled();
    expect(useChecks.getState().open).toBe(true);
  });
});

describe("ExportDialog, warnings", () => {
  /** The book with an empty frame on page 2: one warning. */
  const withEmptyFrame = () => openBook({ edit: (b) => void b.spreads[1]!.frames.push({ ...placed("x", 100), photoId: null }) });

  it("lists the warnings once with Export anyway and Review, and exports on Export anyway", async () => {
    withEmptyFrame();
    await remember();
    const { onClose } = show();
    await waitFor(() => expect(exportButton()).not.toHaveAttribute("aria-disabled"));
    expect(screen.queryByRole("button", { name: "Export anyway" })).toBeNull();
    await userEvent.click(exportButton());
    expect(fake.exportPdf).not.toHaveBeenCalled();
    expect(screen.getByText("There is 1 warning:")).toBeInTheDocument();
    expect(screen.getByText("Page 2 has an empty frame.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Review" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Export anyway" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(fake.exportPdf).toHaveBeenCalledTimes(2);
  });

  it("shows no Export anyway while there is an error", async () => {
    openBook({ missing: ["p1"], edit: (b) => void b.spreads[1]!.frames.push({ ...placed("x", 100), photoId: null }) });
    await remember();
    show();
    expect(await screen.findByText("A photo on page 1 can't be found: p1.jpg")).toBeInTheDocument();
    await userEvent.click(exportButton());
    expect(screen.queryByRole("button", { name: "Export anyway" })).toBeNull();
  });

  it("Review on the warnings closes the dialog and opens the Checks panel", async () => {
    withEmptyFrame();
    await remember();
    const { onClose } = show();
    await waitFor(() => expect(exportButton()).not.toHaveAttribute("aria-disabled"));
    await userEvent.click(exportButton());
    await userEvent.click(screen.getByRole("button", { name: "Review" }));
    expect(onClose).toHaveBeenCalled();
    expect(useChecks.getState().open).toBe(true);
    expect(fake.exportPdf).not.toHaveBeenCalled();
  });

  it("re-checks the missing photos when it opens", async () => {
    openBook();
    show();
    await waitFor(() => expect(fake.photosCheckMissing).toHaveBeenCalled());
  });

  it("waits for the book's fonts before it builds a job", async () => {
    openBook();
    await remember();
    show({ measure: null });
    await screen.findByText(PROFILE);
    expect(exportButton()).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(exportButton());
    expect(fake.exportPdf).not.toHaveBeenCalled();
  });

  it("has no serious accessibility findings", async () => {
    openBook();
    show();
    await screen.findByText(banner);
    expect(await seriousFindings()).toEqual([]);
  });
});
