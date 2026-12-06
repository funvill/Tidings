// Print resolution of a photo in a frame. No React, DOM or Tauri in here.

import type { Crop, Rect } from './model';

/** Below this the export warns. */
export const LOW_DPI_WARN = 150;
/** Below this the export reports an error. */
export const LOW_DPI_ERROR = 100;

/**
 * Pixels per inch of the cropped part of the photo over the frame, the lower
 * of the two axes. `photo` is the upright size in pixels. A null crop is the
 * whole photo. A frame with no size has no limit.
 */
export function printedDpi(photo: { width: number; height: number }, crop: Crop | null, frame: Rect): number {
  const c = crop ?? { x: 0, y: 0, w: 1, h: 1 };
  const across = frame.w > 0 ? (c.w * photo.width) / (frame.w / 72) : Infinity;
  const down = frame.h > 0 ? (c.h * photo.height) / (frame.h / 72) : Infinity;
  return Math.min(across, down);
}
