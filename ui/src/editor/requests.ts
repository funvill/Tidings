// Asks of the spread editor from elsewhere on the page: the side panel's
// Crop button starts crop mode, which lives in the editor.

type Listener = (frameId: string) => void;
const cropListeners = new Set<Listener>();

/** Listens for crop requests; returns the function that stops listening. */
export function onCropRequest(listener: Listener): () => void {
  cropListeners.add(listener);
  return () => void cropListeners.delete(listener);
}

/** Asks the spread editor to crop this frame's photo. */
export function requestCrop(frameId: string): void {
  for (const listener of cropListeners) listener(frameId);
}
