// Whether the window's keys and drops belong to something on top of it.

/** Whether a key press is typing into a field (any editable element), which keeps its keys. */
export function typing(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("input, textarea, select, [contenteditable]:not([contenteditable='false'])") !== null;
}

/** Whether a dialog or menu is open over the window, which keeps the keys and refuses drops. */
export function overlayOpen(): boolean {
  return document.querySelector(".td-dialog-layer, [role='menu']") !== null;
}
