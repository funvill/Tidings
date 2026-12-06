import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExportProblem } from "../api/bindings/ExportProblem";
import type { ExportApi, ExportProgress } from "../api/tauri";
import { Toasts } from "../controls";
import { useToasts } from "../controls/toastQueue";
import { seriousFindings } from "../test/axe";
import { TestBookDialog } from "./TestBookDialog";

const photos = Array.from({ length: 24 }, (_, i) => `C:\\data\\photo-${i + 1}.jpg`);

function fakeApi(over: Partial<ExportApi> = {}) {
  let send: (p: ExportProgress) => void = () => {};
  const api: ExportApi = {
    settings: {
      get: vi.fn().mockResolvedValue({ theme: "system", recent_books: [], last_folder: null }),
      set: vi.fn().mockResolvedValue(undefined),
    },
    makeTestPhotos: vi.fn().mockResolvedValue(photos),
    exportPdf: vi.fn().mockResolvedValue(undefined),
    exportBegin: vi.fn().mockResolvedValue(undefined),
    exportCancel: vi.fn().mockResolvedValue(undefined),
    onExportProgress: vi.fn(async (handler: (p: ExportProgress) => void) => {
      send = handler;
      return () => {};
    }),
    pickFolder: vi.fn().mockResolvedValue("C:\\out"),
    pickProfile: vi.fn().mockResolvedValue("C:\\profiles\\Blurb_ICC_Profile.icc"),
    ...over,
  };
  return { api, emit: (p: ExportProgress) => act(() => send(p)) };
}

function open(api: ExportApi, onClose = vi.fn()) {
  const view = render(
    <>
      <TestBookDialog open api={api} onClose={onClose} />
      <Toasts />
    </>,
  );
  return { ...view, onClose };
}

async function choose() {
  await userEvent.click(screen.getByRole("button", { name: "Choose folder…" }));
  await userEvent.click(screen.getByRole("button", { name: "Choose profile…" }));
}

const write = () => screen.getByRole("button", { name: "Write the files" });

beforeEach(() => useToasts.setState({ toasts: [] }));

describe("TestBookDialog", () => {
  it("asks for Blurb's profile and cannot write until a folder and a profile are chosen", async () => {
    const { api } = fakeApi();
    open(api);
    expect(screen.getByText("No profile chosen")).toBeInTheDocument();
    expect(screen.getByText("No folder chosen")).toBeInTheDocument();
    expect(
      screen.getByText("Blurb's colour profile is needed: download Blurb_ICC_Profile.icc from Blurb's website, then choose it here."),
    ).toBeInTheDocument();
    expect(write()).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(write());
    expect(api.exportPdf).not.toHaveBeenCalled();

    await choose();
    expect(screen.queryByText("No profile chosen")).not.toBeInTheDocument();
    expect(write()).not.toHaveAttribute("aria-disabled");
  });

  it("writes the book, then the cover, and ends with a success toast", async () => {
    const { api } = fakeApi();
    const { onClose } = open(api);
    await choose();
    await userEvent.click(write());
    await waitFor(() => expect(api.exportPdf).toHaveBeenCalledTimes(2));
    expect(api.makeTestPhotos).toHaveBeenCalledWith(24);
    const [pages, cover] = vi.mocked(api.exportPdf).mock.calls;
    expect(pages![0].pages).toHaveLength(20);
    expect(pages![1]).toBe("C:\\out\\tidings-test-book-pages.pdf");
    expect(pages![2]).toBe("C:\\profiles\\Blurb_ICC_Profile.icc");
    expect(cover![0].pages).toHaveLength(1);
    expect(cover![1]).toBe("C:\\out\\tidings-test-book-cover.pdf");
    expect(await screen.findByText("Wrote 2 files to C:\\out")).toBeInTheDocument();
    expect(onClose).toHaveBeenCalled();
  });

  it("shows how far the writing has got, and Cancel stops it", async () => {
    const { api, emit } = fakeApi({ exportPdf: vi.fn(() => new Promise<void>(() => {})) });
    open(api);
    await choose();
    await userEvent.click(write());
    await waitFor(() => expect(api.exportPdf).toHaveBeenCalled());
    await emit({ done: 12, total: 20 });
    expect(await screen.findByText("Writing page 12 of 20")).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "12");

    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(api.exportCancel).toHaveBeenCalledTimes(1);
  });

  it("says Export cancelled in a toast, without a banner, when the export is cancelled", async () => {
    const cancelled: ExportProblem = { kind: "Cancelled", detail: "{}" };
    const { api } = fakeApi({ exportPdf: vi.fn().mockRejectedValue(cancelled) });
    const { onClose } = open(api);
    await choose();
    await userEvent.click(write());
    expect(await screen.findByText("Export cancelled")).toBeInTheDocument();
    expect(screen.queryByText(/Couldn't write/)).not.toBeInTheDocument();
    expect(onClose).toHaveBeenCalled();
  });

  it("shows a problem as a banner sentence and lets the person try again", async () => {
    const problem: ExportProblem = { kind: "Write", detail: JSON.stringify({ path: "C:\\out\\tidings-test-book-pages.pdf", reason: "disk full" }) };
    const { api } = fakeApi({ exportPdf: vi.fn().mockRejectedValue(problem) });
    open(api);
    await choose();
    await userEvent.click(write());
    const banner = (await screen.findByText("Couldn't write tidings-test-book-pages.pdf: disk full.")).closest("[role=alert]");
    expect(banner).not.toBeNull();
    expect(write()).not.toHaveAttribute("aria-disabled");
  });

  it("does not say Wrote 2 files when Cancel was pressed during the cover", async () => {
    let finishCover: () => void = () => {};
    const exportPdf = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockImplementationOnce(() => new Promise<void>((resolve) => (finishCover = resolve)));
    const { api } = fakeApi({ exportPdf });
    const { onClose } = open(api);
    await choose();
    await userEvent.click(write());
    await waitFor(() => expect(exportPdf).toHaveBeenCalledTimes(2));
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await act(async () => finishCover());
    expect(await screen.findByText("Export cancelled")).toBeInTheDocument();
    expect(screen.queryByText(/Wrote 2 files/)).not.toBeInTheDocument();
    expect(onClose).toHaveBeenCalled();
  });

  it("starts the next run clean after a cancel during the photo stage", async () => {
    // The shell's flag: set by a cancel, cleared by exportBegin, and an
    // export that sees it set stops.
    let flag = false;
    let releasePhotos: (p: string[]) => void = () => {};
    const makeTestPhotos = vi
      .fn()
      .mockImplementationOnce(() => new Promise<string[]>((resolve) => (releasePhotos = resolve)))
      .mockResolvedValue(photos);
    const { api } = fakeApi({
      makeTestPhotos,
      exportBegin: vi.fn(async () => void (flag = false)),
      exportCancel: vi.fn(async () => void (flag = true)),
      exportPdf: vi.fn(async () => {
        if (flag) throw { kind: "Cancelled", detail: "{}" } satisfies ExportProblem;
      }),
    });
    const first = open(api);
    await choose();
    await userEvent.click(write());
    await waitFor(() => expect(makeTestPhotos).toHaveBeenCalledTimes(1));
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await act(async () => releasePhotos(photos));
    expect(await screen.findByText("Export cancelled")).toBeInTheDocument();
    expect(api.exportPdf).not.toHaveBeenCalled();
    first.unmount();

    open(api);
    await choose();
    await userEvent.click(write());
    expect(await screen.findByText("Wrote 2 files to C:\\out")).toBeInTheDocument();
    expect(api.exportPdf).toHaveBeenCalledTimes(2);
  });

  it("shows a problem when listening for progress fails", async () => {
    const { api } = fakeApi({ onExportProgress: vi.fn().mockRejectedValue(new Error("no events")) });
    open(api);
    await choose();
    await userEvent.click(write());
    expect(await screen.findByText(/no events/)).toBeInTheDocument();
    expect(write()).not.toHaveAttribute("aria-disabled");
  });

  it("has no serious accessibility findings, idle or writing", async () => {
    const { api } = fakeApi({ exportPdf: vi.fn(() => new Promise<void>(() => {})) });
    open(api);
    expect(await seriousFindings(document.body)).toEqual([]);
    await choose();
    await userEvent.click(write());
    await screen.findByRole("progressbar");
    expect(await seriousFindings(document.body)).toEqual([]);
  });
});
