// Thumbnails that failed to load, by address (which carries the photo's
// modified time, so a changed photo is asked for afresh). A tile drawn again
// asks once more; after a second failure it shows the placeholder until a
// book is opened. No React here.

/** Loads a thumbnail may fail before its tile stops asking. */
export const THUMB_TRIES = 2;
const KEPT = 5000;

const failures = new Map<string, number>();

/** How many times this thumbnail has failed to load. */
export function thumbFailures(url: string): number {
  return failures.get(url) ?? 0;
}

/** Notes that this thumbnail failed to load once more. */
export function noteThumbFailure(url: string): void {
  if (failures.size >= KEPT && !failures.has(url)) failures.clear();
  failures.set(url, thumbFailures(url) + 1);
}

/** Forgets every failure; done when a book is opened. */
export function forgetFailedThumbnails(): void {
  failures.clear();
}
