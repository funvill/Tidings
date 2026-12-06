// Text shown when writing a PDF (the Export dialog, the test book dialog and
// their problems).

import type { ExportProblem } from "../api/bindings/ExportProblem";

export const exportText = {
  startButton: "Write the Blurb test book…",
  dialogTitle: "Write the Blurb test book",
  intro: "Writes two PDFs to try at Blurb: a 20-page book and its cover, with photos made for the test.",
  folderLabel: "Folder",
  noFolder: "No folder chosen",
  chooseFolder: "Choose folder…",
  folderDialogTitle: "Choose the folder for the test book",
  profileLabel: "Colour profile",
  noProfile: "No profile chosen",
  chooseProfile: "Choose profile…",
  profileDialogTitle: "Choose Blurb's colour profile",
  profileHint:
    "Blurb's colour profile is needed: download Blurb_ICC_Profile.icc from Blurb's website, then choose it here.",
  write: "Write the files",
  needsChoices: "Choose a folder and a profile first.",
  cancel: "Cancel",
  close: "Close",
  preparing: "Making the test photos",
  writingPage: (done: number, total: number) => `Writing page ${done} of ${total}`,
  writingCover: "Writing the cover",
  progressName: "Writing the test book",
  wrote: (folder: string) => `Wrote 2 files to ${folder}`,
  cancelled: "Export cancelled",
  pagesFile: "tidings-test-book-pages.pdf",
  coverFile: "tidings-test-book-cover.pdf",
};

/** Blurb's PDF uploader, offered after a Blurb export. */
export const BLURB_UPLOADER = "https://www.blurb.com/pdf_uploader_frontend/index.html";
/**
 * Where Blurb's colour profile is. Its help page is on support.blurb.com,
 * which `open_url` refuses (it opens only www.blurb.com), so this is the
 * profile's own address: the browser downloads it.
 */
export const BLURB_PROFILE_DOWNLOAD = "https://www.blurb.com/downloads/Blurb_ICC_Profile.icc";

export const exportDialogText = {
  button: "Export",
  title: "Export",
  kindLabel: "What to export",
  blurb: "Blurb",
  pdf: "PDF",
  facts: (pages: number, paper: string, spine: number | null) =>
    spine === null ? `${pages} pages, ${paper}` : `${pages} pages, ${paper}, spine ${spine} pt`,
  blurbIntro: "Writes the pages PDF to upload at Blurb, with Blurb's colour profile.",
  coverLater: "The cover comes in a later version.",
  profileLabel: "Colour profile",
  noProfile: "No profile chosen",
  profileNeeded:
    "Blurb's colour profile is needed once. Download Blurb_ICC_Profile.icc from Blurb's website, then choose it here.",
  chooseProfile: "Choose profile…",
  profileDialogTitle: "Choose Blurb's colour profile",
  openDownload: "Download Blurb's profile",
  pdfIntro: "Writes the book as one PDF in sRGB, to read on screen or print at home.",
  bleed: "Add bleed",
  bleedHint: "9 pt more on every side, for a printer that trims.",
  marks: "Add trim marks",
  marksNeedBleed: "Trim marks sit in the bleed: add bleed first.",
  covers: "Include the cover",
  coversLater: "The cover can be designed in a later version, so there is no cover to include yet.",
  folderLabel: "Folder",
  noFolder: "No folder chosen",
  chooseFolder: "Choose folder…",
  folderDialogTitle: "Choose the folder for the PDF",
  fileLabel: "File",
  exportBlurb: "Export PDFs",
  exportPdf: "Export PDF",
  cancel: "Cancel",
  close: "Close",
  missing: (count: number) => `Find the missing photos first (${count === 1 ? "1 is" : `${count} are`} missing)`,
  fontsLoading: "The book's fonts are still loading.",
  fontsFailed: "The book's fonts didn't load, so the text can't be laid out for the PDF. Close this and try again.",
  needsProfile: "Choose Blurb's colour profile first.",
  needsFolder: "Choose a folder first.",
  pageCount: (pages: number, paper: string, max: number) =>
    pages > max ? `Blurb takes at most ${max} pages on ${paper}; this book has ${pages}.` : `Blurb needs an even number of pages, at least 20; this book has ${pages}.`,
  replaceAsk: (name: string) => `There is already a file named ${name} in that folder. Replace it?`,
  replace: "Replace it",
  keep: "Keep it",
  couldNotCheck: (name: string) => `Couldn't check whether ${name} is already in that folder. Choose the folder again.`,
  writingPage: (done: number, total: number) => `Writing page ${done} of ${total}`,
  preparing: "Getting the pages ready",
  progressName: "Exporting",
  wrote: (folder: string) => `Wrote 1 file to ${folder}`,
  showInFolder: "Show in folder",
  openUploader: "Open Blurb's uploader",
  cancelled: "Export cancelled",
  couldNotOpen: (reason: string) => `Couldn't open Blurb's page: ${reason}`,
  couldNotShow: (reason: string) => `Couldn't show the folder: ${reason}`,
};

/** The fields of a problem's detail, which is a JSON object in a string. */
function fieldsOf(problem: ExportProblem): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(problem.detail);
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The last part of a path, whichever way its folders are separated. */
function nameOf(path: unknown): string {
  return String(path ?? "").split(/[\\/]/).pop() ?? "";
}

/** One sentence for a problem. Empty for a cancel, which is a toast and not a banner. */
export function exportProblemSentence(problem: ExportProblem): string {
  const f = fieldsOf(problem);
  switch (problem.kind) {
    case "PhotoMissing":
      return `Couldn't write the PDF: the photo ${nameOf(f.path)} is not there any more.`;
    case "PhotoUnreadable":
      return `Couldn't write the PDF: the photo ${nameOf(f.path)} can't be read (${String(f.reason ?? "")}).`;
    case "MissingGlyph":
      return `Couldn't write the PDF: the font ${String(f.family ?? "")} has no character “${String(f.ch ?? "")}”, used on page ${String(f.page ?? "")}.`;
    case "ProfileUnusable":
      return `The colour profile can't be used: ${String(f.reason ?? "")}. Choose the profile Blurb gives you to download.`;
    case "FontMissing":
      return `Couldn't write the PDF: the font ${String(f.family ?? "")} is not installed with Tidings.`;
    case "Write": {
      const name = nameOf(f.path);
      return name === ""
        ? `Couldn't write the PDF: ${String(f.reason ?? "")}.`
        : `Couldn't write ${name}: ${String(f.reason ?? "")}.`;
    }
    case "ProfileUnreadable":
      return `Couldn't read the colour profile ${nameOf(f.path)}: ${String(f.reason ?? "")}.`;
    case "Other":
      return `Couldn't write the PDF: ${String(f.reason ?? "")}.`;
    case "Verify":
      return `The PDF was written but didn't pass Tidings' own check: ${String(f.reason ?? "")}.`;
    case "Cancelled":
      return "";
    case "ExportRunning":
      return "Another export is still running. Wait for it to finish, then try again.";
    default:
      return "Couldn't write the PDF.";
  }
}
