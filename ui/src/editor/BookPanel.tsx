import { useMemo } from "react";
import { visibleLibrary } from "../book/library";
import { pageCount, usedPhotoIds, type Book } from "../book/model";
import { useBook } from "../book/store";
import { Button } from "../controls";
import { paperLabels } from "../text/book";
import { editorText } from "../text/editor";
import { openBookSettings } from "./bookSettingsState";
import { Sections } from "./Sections";

/**
 * The book as a whole, shown when nothing is selected: a short summary (its
 * pages and paper, and how many of the library's photos are placed) and
 * Book settings…, where the settings made once live.
 */
export function BookPanel({ book }: { book: Book }) {
  const everyRecord = useBook((s) => s.library);
  const library = useMemo(() => visibleLibrary({ library: everyRecord, book }), [everyRecord, book]);
  const used = useMemo(() => usedPhotoIds(book), [book]);
  const placed = library.filter((p) => used.has(p.id)).length;
  const summary = (
    <>
      <div className="td-panel__stack">
        <p>{editorText.bookPagesOn(pageCount(book), paperLabels[book.settings.paper])}</p>
        <p className="td-panel__hint">{editorText.bookPhotosPlaced(placed, library.length)}</p>
      </div>
      <div className="td-panel__stack">
        <div className="td-panel__actions">
          <Button size="sm" icon="settings" onClick={openBookSettings}>
            {editorText.bookSettingsButton}
          </Button>
        </div>
        <p className="td-panel__hint">{editorText.bookSettingsHint}</p>
      </div>
    </>
  );
  return <Sections kind="book" parts={{ book: summary }} />;
}
