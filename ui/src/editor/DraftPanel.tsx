import { useMemo, useState } from "react";
import { BLURB_12, maxPages } from "../book/blurb";
import { makeDraft, type DraftOptions } from "../book/draft";
import { draftOptionsOf } from "../book/draftUpdate";
import { visibleLibrary } from "../book/library";
import type { Book } from "../book/model";
import { useBook } from "../book/store";
import { Button, Checkbox, Dialog, SelectField, Slider, TextField } from "../controls";
import { editorText } from "../text/editor";
import { draftPhoto, hasPlacedPhotos, runDraft, useDraftPanel, type DraftAction } from "./draftState";
import { useAllLayouts } from "./savedLayouts";
import { Sections } from "./Sections";

const GROUPS: Array<{ value: DraftOptions["groupBy"]; label: string }> = [
  { value: "auto", label: editorText.groupAuto },
  { value: "day", label: editorText.groupDay },
  { value: "month", label: editorText.groupMonth },
  { value: "none", label: editorText.groupNone },
];

/** A page count as the paper takes it: whole, even, within its limits. */
function keptInRange(pages: number, max: number): number {
  const whole = Math.ceil(pages);
  return Math.min(max, Math.max(BLURB_12.minPages, whole + (whole % 2)));
}

/**
 * The draft's settings and its actions: Make the draft while no page holds a
 * photo, then Update draft, Another variation and Start the draft again. The
 * settings are the panel's until an action runs, which keeps them in the book
 * in the same undo step.
 */
export function DraftPanel({ book }: { book: Book }) {
  const library = useBook((s) => s.library);
  const all = useAllLayouts();
  const [options, setOptions] = useState<DraftOptions>(() => draftOptionsOf(book));
  const [pagesText, setPagesText] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const photos = visibleLibrary({ library, book });
  const placed = hasPlacedPhotos(book, library);
  const max = maxPages(book.settings.paper);
  const { settings, title, subtitle } = book;
  const { density, groupBy, titlePage, captionsFromTitles, footerFromPhotos } = options;
  // The book's seed: Another variation moves it on, and the panel's copy lags behind.
  const seed = draftOptionsOf(book).seed;
  // The pages the draft reaches with no target, worked out again only when
  // the photos or the settings change.
  const suggestion = useMemo(() => {
    if (photos.length === 0) return BLURB_12.minPages;
    const draftOptions: DraftOptions = { seed, density, groupBy, titlePage, captionsFromTitles, footerFromPhotos, targetPages: null };
    return makeDraft(photos.map(draftPhoto), settings, all, draftOptions, { title, subtitle }).pageCount;
  }, [photos, settings, all, title, subtitle, seed, density, groupBy, titlePage, captionsFromTitles, footerFromPhotos]);
  const set = (patch: Partial<DraftOptions>) => setOptions((o) => ({ ...o, ...patch }));
  const run = (action: DraftAction) => runDraft(action, options, all);
  const noPhotos = photos.length === 0 ? editorText.draftNoPhotos : undefined;

  const shownPages = pagesText ?? String(options.targetPages ?? suggestion);
  const leavePages = () => {
    if (pagesText === null) return;
    const n = Number(pagesText);
    set({ targetPages: pagesText.trim() === "" || !Number.isFinite(n) || n <= 0 ? null : keptInRange(n, max) });
    setPagesText(null);
  };

  const pagesPart = (
    <>
      <div className="td-panel__stack">
        <Slider
          label={editorText.photosPerPage}
          value={options.density}
          min={2}
          max={12}
          step={1}
          onChange={(density) => set({ density })}
        />
        <p className="td-panel__ends td-panel__hint" aria-hidden="true">
          <span>{editorText.roomy}</span>
          <span>{editorText.dense}</span>
        </p>
      </div>
      <div className="td-panel__stack">
        <TextField
          label={editorText.draftPages}
          type="number"
          min={BLURB_12.minPages}
          max={max}
          step={2}
          value={shownPages}
          onChange={setPagesText}
          onBlur={leavePages}
          onKeyDown={(e) => e.key === "Enter" && leavePages()}
        />
        <p className="td-panel__hint">{editorText.paperLimit(BLURB_12.minPages, max)}</p>
        {options.targetPages !== null && (
          <div className="td-panel__actions">
            <Button size="sm" onClick={() => set({ targetPages: null })}>
              {editorText.useSuggestion(suggestion)}
            </Button>
          </div>
        )}
      </div>
    </>
  );
  const optionsPart = (
    <>
      <SelectField
        label={editorText.groupBy}
        value={options.groupBy}
        options={GROUPS}
        onChange={(groupBy) => set({ groupBy: groupBy as DraftOptions["groupBy"] })}
      />
      <div className="td-panel__stack">
        <Checkbox label={editorText.draftTitlePage} checked={options.titlePage} onChange={(titlePage) => set({ titlePage })} />
        <Checkbox label={editorText.draftCaptions} checked={options.captionsFromTitles} onChange={(captionsFromTitles) => set({ captionsFromTitles })} />
        <Checkbox label={editorText.draftFooters} checked={options.footerFromPhotos} onChange={(footerFromPhotos) => set({ footerFromPhotos })} />
      </div>
    </>
  );

  return (
    <>
      <div className="td-panel__actions">
        <Button size="sm" icon="chevron-left" onClick={() => useDraftPanel.getState().hide()}>
          {editorText.draftBack}
        </Button>
      </div>
      <p className="td-panel__hint">{editorText.draftPhotoCount(photos.length)}</p>
      <Sections kind="draft" parts={{ draft: pagesPart, options: optionsPart }} />
      {placed ? (
        <div className="td-panel__stack">
          <div className="td-panel__actions">
            <Button kind="primary" disabledReason={noPhotos} onClick={() => run("update")}>
              {editorText.updateDraft}
            </Button>
            <Button disabledReason={noPhotos} onClick={() => run("variation")}>
              {editorText.anotherVariation}
            </Button>
            <Button onClick={() => setConfirming(true)}>{editorText.startDraftAgain}</Button>
          </div>
          <p className="td-panel__hint">{editorText.draftKeepsHint}</p>
        </div>
      ) : (
        <div className="td-panel__actions">
          <Button kind="primary" disabledReason={noPhotos} onClick={() => run("make")}>
            {editorText.makeDraft}
          </Button>
        </div>
      )}
      <Dialog
        open={confirming}
        title={editorText.startAgainTitle}
        onClose={() => setConfirming(false)}
        actions={
          <>
            <Button data-autofocus onClick={() => setConfirming(false)}>
              {editorText.keepMyPages}
            </Button>
            <Button
              kind="primary"
              onClick={() => {
                setConfirming(false);
                run("again");
              }}
            >
              {editorText.startAgain}
            </Button>
          </>
        }
      >
        <p>{editorText.startAgainBody}</p>
      </Dialog>
    </>
  );
}
