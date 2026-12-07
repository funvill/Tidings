import { api } from "../api";
import { Button, Dialog } from "../controls";
import { bookText, problemReason } from "../text/book";
import { useCloseProblem } from "./closing";

/**
 * Shown when the window or the book was asked to close (Close book, or
 * opening another book) and the last changes would not save. Keep open is
 * the safe answer and has the focus; Close without saving goes on and loses
 * those changes.
 */
export function CloseFailedDialog() {
  const asking = useCloseProblem((s) => s.asking);
  const dismiss = useCloseProblem((s) => s.dismiss);
  return (
    <Dialog
      open={asking !== null}
      alert
      title={bookText.closeFailedTitle}
      onClose={dismiss}
      actions={
        <>
          <Button
            danger
            onClick={() => {
              const closeAnyway = asking?.closeAnyway;
              dismiss();
              if (closeAnyway !== undefined) closeAnyway();
              else void api.windowCloseNow().catch(() => {});
            }}
          >
            {bookText.closeWithoutSaving}
          </Button>
          <Button data-autofocus onClick={dismiss}>
            {bookText.keepOpen}
          </Button>
        </>
      }
    >
      <p>{bookText.closeFailed(problemReason(asking?.error))}</p>
    </Dialog>
  );
}
