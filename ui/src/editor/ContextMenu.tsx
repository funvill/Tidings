import { spreadAt } from "../book/cover";
import { bringToFront, clearFrame, deleteItems, sendToBack, setFrameBorder, swapPhotos } from "../book/edit";
import type { Book, Frame, TextBox } from "../book/model";
import { hasBorder } from "../book/printList";
import { useBook } from "../book/store";
import { Menu, type MenuEntry } from "../controls";
import type { Point } from "../controls/place";
import { editorText } from "../text/editor";
import type { FrameDrawing } from "./drawing";
import { readingOrder } from "./geometry";

/** What the menu asks of the editor: the commands that open something on the stage. */
export interface MenuActions {
  crop(frameId: string): void;
  editCaption(frameId: string): void;
  editText(textId: string): void;
  /** At a spread point. */
  addText(at: Point): void;
  paste(at: Point): void;
  /** Shows the page's settings in the side panel. */
  pageSettings(side: "left" | "right"): void;
}

const change = (label: string, fn: (d: Book) => void) => useBook.getState().change(label, fn);

const holds = (book: Book, f: Frame) => f.photoId !== null && !book.removed.includes(f.photoId);

/** The frames before and after this one that hold a photo, in reading order on the spread (left page, then right). */
function neighbours(book: Book, index: number, frame: Frame): { previous: Frame | undefined; next: Frame | undefined } {
  const spread = spreadAt(book, index);
  if (spread === undefined) return { previous: undefined, next: undefined };
  const order = [...readingOrder(spread, "left"), ...readingOrder(spread, "right")];
  const at = order.findIndex((f) => f.id === frame.id);
  const full = (f: Frame) => f.id !== frame.id && holds(book, f);
  return { previous: order.slice(0, Math.max(0, at)).reverse().find(full), next: order.slice(at + 1).find(full) };
}

/**
 * The commands for a frame: crop, swap its photo with the one before or
 * after, remove its photo, delete it, its caption, its border, its
 * stacking. Removing, deleting, the border and the stacking act on `ids`:
 * the whole selection when the frame is in it.
 */
export function frameMenu(
  book: Book,
  index: number,
  frame: Frame,
  state: FrameDrawing["state"],
  actions: MenuActions,
  ids: readonly string[] = [frame.id],
): MenuEntry[] {
  const why = state === "empty" ? editorText.noPhoto : state === "missing" ? editorText.photoMissing : undefined;
  const spread = spreadAt(book, index);
  const many = ids.includes(frame.id) ? [...ids] : [frame.id];
  const frames = spread?.frames.filter((f) => many.includes(f.id)) ?? [frame];
  const full = frames.filter((f) => holds(book, f));
  const on = hasBorder(book, index, frame);
  const couldBe = hasBorder(book, index, { ...frame, border: true });
  const borderReason = on || couldBe ? undefined : book.settings.border.width > 0 ? editorText.borderAtEdge : editorText.borderNoWidth;
  const frameIds = frames.map((f) => f.id);
  // A selection with text boxes in it deletes more than frames.
  const deleteLabel = many.length > frameIds.length ? editorText.deleteSelected : editorText.deleteFrame;
  const { previous, next } = neighbours(book, index, frame);
  const swapWhy = (other: Frame | undefined, none: string) => (state === "empty" ? editorText.noPhoto : other === undefined ? none : undefined);
  return [
    { id: "crop", label: editorText.crop, icon: "crop", disabledReason: why, onSelect: () => actions.crop(frame.id) },
    {
      id: "swap-previous",
      label: editorText.swapPrevious,
      disabledReason: swapWhy(previous, editorText.noPreviousPhoto),
      onSelect: () => previous !== undefined && change(editorText.swapPhotos, (d) => swapPhotos(d, frame.id, previous.id)),
    },
    {
      id: "swap-next",
      label: editorText.swapNext,
      disabledReason: swapWhy(next, editorText.noNextPhoto),
      onSelect: () => next !== undefined && change(editorText.swapPhotos, (d) => swapPhotos(d, frame.id, next.id)),
    },
    {
      id: "remove",
      label: editorText.removePhoto,
      icon: "x",
      disabledReason: full.length === 0 ? editorText.noPhoto : undefined,
      onSelect: () => change(editorText.removePhoto, (d) => full.forEach((f) => clearFrame(d, f.id))),
    },
    {
      id: "delete",
      label: deleteLabel,
      icon: "trash",
      danger: true,
      shortcut: full.length === 0 ? "Delete" : undefined,
      onSelect: () => change(deleteLabel, (d) => deleteItems(d, many)),
    },
    "separator",
    {
      id: "caption",
      label: frame.caption === "" ? editorText.addCaption : editorText.editCaption,
      icon: "pencil",
      onSelect: () => actions.editCaption(frame.id),
    },
    {
      id: "border",
      label: on ? editorText.borderOff : editorText.borderOn,
      disabledReason: borderReason,
      onSelect: () => change(on ? editorText.borderOff : editorText.borderOn, (d) => frameIds.forEach((id) => setFrameBorder(d, id, !on))),
    },
    "separator",
    { id: "front", label: editorText.bringToFront, icon: "arrow-up", onSelect: () => change(editorText.bringToFront, (d) => bringToFront(d, many)) },
    { id: "back", label: editorText.sendToBack, icon: "arrow-down", onSelect: () => change(editorText.sendToBack, (d) => sendToBack(d, many)) },
  ];
}

/** The commands for a text box; Delete acts on `ids`, the whole selection when the box is in it. */
export function textMenu(text: TextBox, actions: MenuActions, ids: readonly string[] = [text.id]): MenuEntry[] {
  const many = ids.includes(text.id) ? [...ids] : [text.id];
  return [
    { id: "edit", label: editorText.editText, icon: "pencil", shortcut: "Enter", onSelect: () => actions.editText(text.id) },
    {
      id: "delete",
      label: editorText.deleteText,
      icon: "trash",
      danger: true,
      shortcut: "Delete",
      onSelect: () => change(editorText.deleteText, (d) => deleteItems(d, many)),
    },
  ];
}

/** The commands for empty paper of a page, at a spread point. */
export function paperMenu(at: Point, side: "left" | "right", actions: MenuActions): MenuEntry[] {
  return [
    { id: "page", label: editorText.pageSettings, icon: "settings", shortcut: "P", onSelect: () => actions.pageSettings(side) },
    { id: "text", label: editorText.addText, icon: "plus", shortcut: "T", onSelect: () => actions.addText(at) },
    { id: "paste", label: editorText.paste, icon: "copy", shortcut: "Ctrl+V", onSelect: () => actions.paste(at) },
  ];
}

interface SpreadMenuProps {
  /** Client position. */
  at: Point;
  entries: MenuEntry[];
  returnFocus: HTMLElement | null;
  onClose: () => void;
}

/** The spread's context menu: right-click, Shift+F10 or the menu key; focus goes back to the spread. */
export function SpreadMenu({ at, entries, returnFocus, onClose }: SpreadMenuProps) {
  return <Menu label={editorText.editMenu} at={at} entries={entries} returnFocus={returnFocus} onClose={onClose} />;
}
