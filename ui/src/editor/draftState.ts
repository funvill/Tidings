// The Draft panel's state and its actions. Whether the panel is open is not
// part of the book; each action is one undo step that also keeps the
// settings it used in the book, so the next Update draft or Another
// variation drafts the same way.

import { create } from "zustand";
import type { DraftOptions, DraftPhoto } from "../book/draft";
import { anotherVariation, draftOptionsOf, startAgain, updateDraft, type UpdateSummary } from "../book/draftUpdate";
import type { LayoutDef } from "../book/layouts";
import { visibleLibrary } from "../book/library";
import { pageCount, usedPhotoIds, type Book } from "../book/model";
import { useBook, type LibraryPhoto } from "../book/store";
import { showToast } from "../controls";
import { editorText } from "../text/editor";

interface DraftPanelState {
  open: boolean;
  show(): void;
  hide(): void;
}

export const useDraftPanel = create<DraftPanelState>()((set) => ({
  open: false,
  show: () => set({ open: true }),
  hide: () => set({ open: false }),
}));

/** A library photo as the draft reads it. */
export function draftPhoto(p: LibraryPhoto): DraftPhoto {
  return { id: p.id, width: p.width, height: p.height, taken: p.taken, favourite: p.favourite, title: p.info.title, place: p.info.place };
}

/** Whether any page of the book holds a photo the library has. */
export function hasPlacedPhotos(book: Book, library: readonly LibraryPhoto[]): boolean {
  const shown = new Set(visibleLibrary({ library, book }).map((p) => p.id));
  return book.spreads.some((s) => s.frames.some((f) => f.photoId !== null && shown.has(f.photoId)));
}

export type DraftAction = "make" | "update" | "variation" | "again";

const LABELS: Record<DraftAction, string> = {
  make: editorText.makeDraft,
  update: editorText.updateDraft,
  variation: editorText.anotherVariation,
  again: editorText.startDraftAgain,
};

/** Photos placed, distinct, and how many visible photos are in no frame. */
function counts(book: Book, photos: readonly DraftPhoto[]): { placed: number; notPlaced: number } {
  const used = usedPhotoIds(book);
  const onPages = new Set(book.spreads.flatMap((s) => s.frames.flatMap((f) => (f.photoId === null ? [] : [f.photoId]))));
  return { placed: photos.filter((p) => onPages.has(p.id)).length, notPlaced: photos.filter((p) => !used.has(p.id)).length };
}

/**
 * Runs a draft action on the open book with these settings, as one undo
 * step, and says what it did.
 */
export function runDraft(action: DraftAction, options: DraftOptions, layouts: LayoutDef[]): void {
  const { book, library } = useBook.getState();
  if (book === null) return;
  const photos = visibleLibrary({ library, book }).map(draftPhoto);
  // The seed is the book's: Another variation moves it on, and the panel's copy would lag behind.
  const settings: DraftOptions = { ...options, seed: draftOptionsOf(book).seed };
  const withOptions: Book = { ...book, draft: settings };
  let next: Book;
  let summary: UpdateSummary | null = null;
  if (action === "update") {
    const result = updateDraft(withOptions, photos, layouts);
    if (result.book === withOptions) {
      showToast({ kind: "info", message: result.summary.notPlaced > 0 ? editorText.draftNotPlaced(result.summary.notPlaced) : editorText.draftNothingToAdd });
      return;
    }
    next = result.book;
    summary = result.summary;
  } else if (action === "variation") {
    next = anotherVariation(withOptions, photos, layouts).book;
    if (next === withOptions) {
      showToast({ kind: "info", message: editorText.noOtherVariation });
      return;
    }
  } else {
    next = startAgain(withOptions, photos, layouts, settings);
  }
  // Kept spreads come back as the same objects: assigning them keeps them so.
  useBook.getState().change(LABELS[action], (d) => {
    d.spreads = next.spreads;
    d.draft = next.draft;
  });
  const after = useBook.getState().book ?? next;
  const { placed, notPlaced } = counts(after, photos);
  if (summary !== null) {
    if (summary.added > 0) showToast({ kind: "success", message: editorText.draftAdded(summary.added, summary.pagesChanged, summary.pagesAdded) });
  } else {
    showToast({ kind: "success", message: editorText.draftPlaced(placed, pageCount(after)) });
  }
  if (notPlaced > 0) showToast({ kind: "info", message: editorText.draftNotPlaced(notPlaced) });
}
