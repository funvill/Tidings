// The export under way, if any, so closing the window can stop it first:
// an export cut off by the window closing would leave its half-written
// file and pasted pictures behind. No React here.

interface Run {
  cancel: () => void;
  done: Promise<void>;
}

let current: Run | null = null;

/**
 * Notes that an export has started; `cancel` stops it. Returns the function
 * to call once it has finished, whatever the outcome.
 */
export function exportStarted(cancel: () => void): () => void {
  let finish: () => void = () => {};
  const run: Run = { cancel, done: new Promise<void>((resolve) => (finish = resolve)) };
  current = run;
  return () => {
    if (current === run) current = null;
    finish();
  };
}

/** Whether an export is under way. */
export function exportRunning(): boolean {
  return current !== null;
}

/** Stops the export under way, if any, and resolves once it has finished. */
export async function stopExport(): Promise<void> {
  const run = current;
  if (run === null) return;
  run.cancel();
  await run.done;
}
