import { useEffect, useId, type ReactNode } from "react";
import { editsText, overlayOpen } from "../app/overlay";
import { COVER_INDEX, spreadAt } from "../book/cover";
import { spreadPages } from "../book/model";
import { useBook } from "../book/store";
import type { Measure } from "../book/textLayout";
import { checksText } from "../text/checks";
import { coverText } from "../text/cover";
import { editorText } from "../text/editor";
import { useBookFonts } from "./bookFonts";
import { BookPanel } from "./BookPanel";
import { ChecksPanel } from "./ChecksPanel";
import { CoverPanel } from "./CoverPanel";
import { useChecks } from "./checksState";
import { DraftPanel } from "./DraftPanel";
import { useDraftPanel } from "./draftState";
import { PagePanel } from "./PagePanel";
import { PhotoPanel } from "./PhotoPanel";
import { loadPanelLayout } from "./panelLayout";
import { loadSavedLayouts } from "./savedLayouts";
import { TextPanel } from "./TextPanel";
import "./SidePanel.css";

interface SidePanelProps {
  /** The text measure, for tests; the page loads the book fonts and measures in them. */
  measure?: Measure | null;
}

/**
 * The controls for what is selected, under a heading that names it: one
 * frame (Photo), one text box (Text), a page (after a click on its paper), or
 * the Book when nothing is.
 */
export function SidePanel({ measure: given }: SidePanelProps) {
  const measure = useBookFonts(given).measure;
  const book = useBook((s) => s.book);
  const index = useBook((s) => s.view.spreadIndex);
  const items = useBook((s) => s.selection.items);
  const page = useBook((s) => s.page);
  const library = useBook((s) => s.library);
  const missing = useBook((s) => s.missing);
  const headingId = useId();

  const draftOpen = useDraftPanel((s) => s.open);
  const checksOpen = useChecks((s) => s.open);

  useEffect(() => void loadSavedLayouts(), []);
  useEffect(() => void loadPanelLayout(), []);
  // Selecting something on the pages shows its panel in place of the Draft.
  useEffect(() => {
    if (items.length > 0 || page !== null) useDraftPanel.getState().hide();
    // The Checks panel stays for the item one of its rows went to.
    const jumped = useChecks.getState().jumpedTo;
    if (page !== null || (items.length > 0 && !(items.length === 1 && items[0] === jumped))) useChecks.getState().hide();
  }, [items, page]);
  // Escape goes back from the Draft or a page to the Book wherever the focus
  // is (the strip, a control in this panel), unless a key handler, a menu or
  // a dialog has it, or the person is typing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || overlayOpen() || editsText(e.target)) return;
      if (useDraftPanel.getState().open) {
        useDraftPanel.getState().hide();
        e.preventDefault();
        return;
      }
      const st = useBook.getState();
      if (st.page === null) return;
      st.selectItems([]);
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (book === null) return null;
  const spread = spreadAt(book, index);
  const one = items.length === 1 ? items[0] : undefined;
  const frame = one === undefined ? undefined : spread?.frames.find((f) => f.id === one);
  const text = one === undefined ? undefined : spread?.texts.find((t) => t.id === one);
  const pages = spreadPages(book, index);
  const pageNumber = page === null ? null : pages[page];

  let heading: string;
  let body: ReactNode;
  if (checksOpen) {
    heading = checksText.panel;
    body = <ChecksPanel />;
  } else if (draftOpen) {
    heading = editorText.panelDraft;
    body = <DraftPanel book={book} />;
  } else if (frame !== undefined) {
    const known = frame.photoId !== null && !book.removed.includes(frame.photoId) ? library.find((p) => p.id === frame.photoId) : undefined;
    const isMissing = known !== undefined && missing.includes(known.id);
    heading = known === undefined && !isMissing ? editorText.panelEmptyFrame : editorText.panelPhoto;
    body = <PhotoPanel key={frame.id} book={book} index={index} frame={frame} photo={isMissing ? undefined : known} missing={isMissing} />;
  } else if (text !== undefined) {
    heading = editorText.panelText;
    body = <TextPanel key={text.id} text={text} measure={measure} />;
  } else if (items.length > 1) {
    heading = editorText.panelSeveral(items.length);
    body = <p className="td-panel__hint">{editorText.severalHint}</p>;
  } else if (index === COVER_INDEX) {
    heading = coverText.cover;
    body = <CoverPanel book={book} />;
  } else if (page !== null && spread !== undefined && pageNumber !== null) {
    heading = editorText.panelPage(pageNumber);
    body = <PagePanel key={`${spread.id}-${page}`} book={book} index={index} side={page} />;
  } else {
    heading = editorText.panelBook;
    body = <BookPanel book={book} />;
  }

  return (
    <div className="td-panel" role="region" aria-labelledby={headingId}>
      <h2 id={headingId} className="td-panel__heading">
        {heading}
      </h2>
      <div className="td-panel__body">{body}</div>
    </div>
  );
}
