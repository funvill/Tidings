// Text shown about books: the start screen's list, the New book dialog, the
// book window's bar and menu, and the sentences for a book file's problems.

import type { Paper } from "../book/blurb";

/** The last part of a path, whichever way its folders are separated. */
export function fileName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

/** The folder a path is in, without the separator at its end. */
export function folderOf(path: string): string {
  const cut = Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/"));
  return cut <= 0 ? "" : path.slice(0, cut);
}

/** A book's file name without `.tidings`, as the start screen names it. */
export function bookName(path: string): string {
  return fileName(path).replace(/\.tidings$/i, "");
}

export const paperLabels: Record<Paper, string> = {
  standard: "Standard",
  "premium-lustre": "Premium Lustre",
  "premium-matte": "Premium Matte",
  "mohawk-eggshell": "Mohawk Eggshell",
  "prophoto-pearl": "proPhoto Pearl",
};

export const bookText = {
  // The start screen
  newBook: "New book",
  open: "Open…",
  more: "More",
  recentHeading: "Recent books",
  notFound: "Not found",
  removeFromList: "Remove from list",
  openRecent: (name: string, folder: string) => `${name}, in ${folder}`,
  addLater: (count: number) =>
    count === 1
      ? "Make or open a book, and the photo will be added to it."
      : `Make or open a book, and the ${count} photos will be added to it.`,

  // The New book dialog
  newTitle: "New book",
  nameLabel: "Name",
  paperLabel: "Paper",
  placeLabel: "Where to save it",
  noPlace: "No place chosen",
  choosePlace: "Choose where to save…",
  create: "Create book",
  cancel: "Cancel",
  needsName: "Give the book a name first.",
  needsPlace: "Choose where to save the book first.",
  untitled: "New book",
  taken: (name: string) => `There is already a file named ${name} there. Choose another name.`,
  couldNotMake: (path: string, reason: string) => `Couldn't make ${fileName(path)}: ${reason}`,
  couldNotCheck: (path: string) =>
    `Couldn't check whether ${fileName(path)} is already there. Choose the place again.`,

  // The book window
  appName: "Tidings",
  saved: "Saved",
  saving: "Saving…",
  couldNotSave: (reason: string) => `Couldn't save: ${reason}`,
  tryAgain: "Try again",
  undo: "Undo",
  redo: "Redo",
  nothingToUndo: "Nothing to undo",
  nothingToRedo: "Nothing to redo",
  menu: "Book menu",
  saveCopy: "Save a copy…",
  rename: "Rename…",
  closeBook: "Close book",
  theme: "Theme",
  library: "Library",
  stage: "Pages",
  stageSoon: "Pages come next",
  stageHint: "The spread editor arrives in the next version of Tidings.",
  sidePanel: "Side panel",
  sideSoon: "Nothing selected",
  resizeLibrary: "Resize the library",
  resizeSide: "Resize the side panel",
  renameTitle: "Rename the book",
  renameField: "Book name",
  renameButton: "Rename",
  copySuggestion: (title: string) => `${title} copy`,
  copied: (path: string) => `Saved a copy as ${fileName(path)}`,
  couldNotCopy: (reason: string) => `Couldn't save a copy: ${reason}`,
  copyTaken: (path: string) => `There is already a file named ${fileName(path)} there. Choose another name.`,

  // Opening and closing
  couldNotOpen: (path: string, reason: string) => `Couldn't open ${fileName(path)}: ${reason}`,
  notSaved: (path: string, reason: string) => `The last changes to ${fileName(path)} were not saved: ${reason}`,
  closeFailedTitle: "Close without saving?",
  closeFailed: (reason: string) => `Couldn't save your last changes: ${reason}`,
  closeWithoutSaving: "Close without saving",
  keepOpen: "Keep open",
  unreadableDoc: "Its pages can't be read by this version of Tidings.",
};

/** The fields of a problem's detail, which is a JSON object in a string. */
function fieldsOf(detail: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(detail);
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return { reason: detail };
  }
}

/** Ends a sentence with a full stop, unless it already ends in one. */
function sentence(text: string): string {
  const trimmed = text.trim();
  if (trimmed === "") return "Something went wrong.";
  const first = trimmed[0]!.toUpperCase() + trimmed.slice(1);
  return /[.!?]$/.test(first) ? first : `${first}.`;
}

/**
 * Why something failed, as one sentence, from a Problem the shell rejected
 * with (or anything else thrown). The file is named by the caller.
 */
export function problemReason(error: unknown): string {
  if (typeof error === "object" && error !== null && "kind" in error && "detail" in error) {
    const { kind, detail } = error as { kind: string; detail: string };
    const f = fieldsOf(detail);
    switch (kind) {
      case "NotABook":
        return "It is not a Tidings book.";
      case "NewerFormat":
        return "It was saved by a newer Tidings. Update Tidings to open it.";
      case "Busy":
        return "Another program is using it.";
      case "NoBookOpen":
        return "The book is no longer open.";
      case "NoSuchPhoto":
        return "That photo is no longer in the book.";
      default:
        return sentence(String(f.reason ?? ""));
    }
  }
  if (error instanceof Error) return sentence(error.message);
  return sentence(String(error ?? ""));
}
