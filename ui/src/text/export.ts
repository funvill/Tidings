// Text shown when writing a PDF (the test book dialog and its problems).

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
    default:
      return "Couldn't write the PDF.";
  }
}
