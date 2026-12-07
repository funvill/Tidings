// Whether the window's keys and drops belong to something on top of it.

/** Whether a key press is typing into a field (any editable element), which keeps its keys. */
export function typing(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("input, textarea, select, [contenteditable]:not([contenteditable='false'])") !== null;
}

/** Whether a key press goes to a field that edits text (and so has its own undo), not a slider, checkbox or list. */
export function editsText(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest("textarea, [contenteditable]:not([contenteditable='false'])") !== null) return true;
  return target instanceof HTMLInputElement && ["text", "search", "number", "email", "url", "tel", "password", "date"].includes(target.type);
}

/** Whether a dialog, menu or Preview is open over the window, which keeps the keys and refuses drops. */
export function overlayOpen(): boolean {
  return document.querySelector(".td-dialog-layer, .td-preview, [role='menu']") !== null;
}
