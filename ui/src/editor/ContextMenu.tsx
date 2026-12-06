import { bringToFront, clearFrame, deleteItems, sendToBack, setFrameBorder } from "../book/edit";
import type { Book, Frame, TextBox } from "../book/model";
import { hasBorder } from "../book/printList";
import { useBook } from "../book/store";
import { Menu, type MenuEntry } from "../controls";
import type { Point } from "../controls/place";
import { editorText } from "../text/editor";
import type { FrameDrawing } from "./drawing";

/** What the menu asks of the editor: the commands that open something on the stage. */
export interface MenuActions {
  crop(frameId: string): void;
  editCaption(frameId: string): void;
  editText(textId: string): void;
  /** At a spread point. */
  addText(at: Point): void;
  paste(at: Point): void;
}

const change = (label: string, fn: (d: Book) => void) => useBook.getState().change(label, fn);

/** The commands for a frame: crop, remove its photo, delete it, its caption, its border, its stacking. */
export function frameMenu(book: Book, index: number, frame: Frame, state: FrameDrawing["state"], actions: MenuActions): MenuEntry[] {
  const why = state === "empty" ? editorText.noPhoto : state === "missing" ? editorText.photoMissing : undefined;
  const on = hasBorder(book, index, frame);
  const couldBe = hasBorder(book, index, { ...frame, border: true });
  const borderReason = on || couldBe ? undefined : book.settings.border.width > 0 ? editorText.borderAtEdge : editorText.borderNoWidth;
  return [
    { id: "crop", label: editorText.crop, icon: "crop", disabledReason: why, onSelect: () => actions.crop(frame.id) },
    {
      id: "remove",
      label: editorText.removePhoto,
      icon: "x",
      disabledReason: state === "empty" ? editorText.noPhoto : undefined,
      onSelect: () => change(editorText.removePhoto, (d) => clearFrame(d, frame.id)),
    },
    {
      id: "delete",
      label: editorText.deleteFrame,
      icon: "trash",
      danger: true,
      shortcut: state === "empty" ? "Delete" : undefined,
      onSelect: () => change(editorText.deleteFrame, (d) => deleteItems(d, [frame.id])),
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
      onSelect: () => change(on ? editorText.borderOff : editorText.borderOn, (d) => setFrameBorder(d, frame.id, !on)),
    },
    "separator",
    { id: "front", label: editorText.bringToFront, icon: "arrow-up", onSelect: () => change(editorText.bringToFront, (d) => bringToFront(d, [frame.id])) },
    { id: "back", label: editorText.sendToBack, icon: "arrow-down", onSelect: () => change(editorText.sendToBack, (d) => sendToBack(d, [frame.id])) },
  ];
}

/** The commands for a text box. */
export function textMenu(text: TextBox, actions: MenuActions): MenuEntry[] {
  return [
    { id: "edit", label: editorText.editText, icon: "pencil", shortcut: "Enter", onSelect: () => actions.editText(text.id) },
    {
      id: "delete",
      label: editorText.deleteText,
      icon: "trash",
      danger: true,
      shortcut: "Delete",
      onSelect: () => change(editorText.deleteText, (d) => deleteItems(d, [text.id])),
    },
  ];
}

/** The commands for empty paper, at a spread point. */
export function paperMenu(at: Point, actions: MenuActions): MenuEntry[] {
  return [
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
