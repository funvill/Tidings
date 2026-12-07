import { useMemo, useState } from "react";
import { chooseLayout, edgeToEdgeOf, framesOn, onlyPageOf, setEdgeToEdge, setLocked, setPagePaper, shufflePage, shuffleTarget, tidyPage } from "../book/edit";
import { layoutFromPage, layoutsFor, onSide, type LayoutDef } from "../book/layouts";
import type { Book, Spread } from "../book/model";
import { useBook } from "../book/store";
import { Button, Checkbox, Dialog, showToast, TextField } from "../controls";
import { bookText, problemReason } from "../text/book";
import { editorText } from "../text/editor";
import { LayoutGallery } from "./LayoutGallery";
import { ColourChoice, liveChange } from "./panelParts";
import { deleteLayout, saveLayout, useAllLayouts } from "./savedLayouts";
import { Sections } from "./Sections";

/** The longest name a saved layout takes. */
const NAME_MAX = 60;

/** The layouts that can go on this page: page layouts, and spread layouts unless it is a first or last page alone. */
function layoutsHere(all: LayoutDef[], only: "left" | "right" | null): LayoutDef[] {
  return all.filter((d) => d.scope === "page" || layoutsFor(d.frames.length, "spread", [d], only).length > 0);
}

interface SaveLayoutDialogProps {
  /** The names taken already, any case. */
  taken: string[];
  /** Saves under the trimmed name; the dialog stays open until it settles, and shows a failure. */
  onSave: (name: string) => Promise<void>;
  onClose: () => void;
}

function SaveLayoutDialog({ taken, onSave, onClose }: SaveLayoutDialogProps) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const trimmed = name.trim();
  const clash = taken.some((t) => t.trim().toLowerCase() === trimmed.toLowerCase());
  const why = trimmed === "" ? editorText.needsLayoutName : clash ? editorText.layoutNameTaken(trimmed) : undefined;
  const save = () => {
    if (why !== undefined || busy) return;
    setBusy(true);
    setFailed(null);
    onSave(trimmed).then(onClose, (e: unknown) => {
      setBusy(false);
      setFailed(editorText.couldNotSaveLayout(problemReason(e)));
    });
  };
  return (
    <Dialog
      open
      title={editorText.saveLayoutTitle}
      onClose={() => {
        if (!busy) onClose();
      }}
      dirty={name !== ""}
      actions={
        <>
          <Button onClick={onClose} disabledReason={busy ? editorText.savingLayout : undefined}>
            {bookText.cancel}
          </Button>
          <Button kind="primary" busy={busy} disabledReason={why} onClick={save}>
            {busy ? editorText.savingLayout : editorText.saveLayout}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <TextField
          label={editorText.layoutName}
          value={name}
          onChange={(v) => setName(v.slice(0, NAME_MAX))}
          maxLength={NAME_MAX}
          autoComplete="off"
          {...(clash ? { error: editorText.layoutNameTaken(trimmed) } : {})}
        />
        <p className="td-panel__hint">{editorText.layoutNameLimit(NAME_MAX)}</p>
        {failed !== null && (
          <p className="td-panel__note td-panel__note--warn" role="alert">
            {failed}
          </p>
        )}
      </form>
    </Dialog>
  );
}

/**
 * One page of the spread on screen, shown after a click on its paper: its
 * layout, paper colour, edge to edge, lock, and saving it as a layout.
 */
export function PagePanel({ book, index, side }: { book: Book; index: number; side: "left" | "right" }) {
  const all = useAllLayouts();
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<LayoutDef | null>(null);
  const spread = book.spreads[index] as Spread;
  const only = onlyPageOf(book, spread);
  const here = useMemo(() => layoutsHere(all, only), [all, only]);
  const edge = edgeToEdgeOf(book, spread, side, all);
  const current = edge.layout;
  const frames = spread.frames.filter((f) => onSide(f.rect, side));
  // The same count Tidy makes: the photos the book has, in frames whose centre is on this page.
  const photos = framesOn(spread, side).filter((f) => f.photoId !== null && !book.removed.includes(f.photoId)).length;
  const edgeNote =
    edge.why === "no-layout" ? editorText.noLayoutForEdge : edge.why === "full-bleed" ? editorText.edgeAlready : edge.why === "no-margin" ? editorText.noMargin : editorText.edgeToEdgeHint;
  const canShuffle = shuffleTarget(book, spread, side, all) !== null;
  const st = () => useBook.getState();

  const choose = (def: LayoutDef) => {
    // The layout the page has already (the pressed tile), edge to edge or not: nothing to do, and no undo step.
    if (current?.id === def.id) return;
    let out: string[] = [];
    st().change(editorText.chooseLayout, (d) => void (out = chooseLayout(d, spread.id, side, def)));
    if (out.length > 0) showToast({ kind: "info", message: editorText.movedToNotPlaced(out.length) });
  };

  const remove = (def: LayoutDef) => {
    setDeleting(null);
    deleteLayout(def.id).then(
      () => showToast({ kind: "success", message: editorText.layoutDeleted(def.name) }),
      (e: unknown) => showToast({ kind: "error", message: editorText.couldNotDeleteLayout(problemReason(e)) }),
    );
  };

  const save = async (name: string) => {
    await saveLayout(layoutFromPage(spread, side, name, book.settings, only));
    showToast({ kind: "success", message: editorText.layoutSaved(name) });
  };

  const main = (
    <>
      <div className="td-panel__actions">
        <Button
          size="sm"
          icon="swap"
          disabledReason={canShuffle ? undefined : editorText.noShuffle}
          onClick={() => st().change(editorText.shuffleLayout, (d) => void shufflePage(d, spread.id, side, all))}
        >
          {editorText.shuffleLayout}
        </Button>
        <Button
          size="sm"
          icon="tidy"
          disabledReason={photos > 0 ? undefined : editorText.nothingToTidy}
          onClick={() => st().change(editorText.tidyPage, (d) => tidyPage(d, spread.id, side, all))}
        >
          {editorText.tidyPage}
        </Button>
      </div>
      <ColourChoice
        label={editorText.pagePaper}
        value={spread.paper[side]}
        inherited={book.settings.paperColor}
        onChange={(c, live) => liveChange(editorText.pagePaper, live ? `page-paper-${spread.id}-${side}` : undefined, (d) => setPagePaper(d, spread.id, side, c))}
      />
      <Checkbox
        label={editorText.edgeToEdge}
        description={edgeNote}
        checked={edge.on}
        disabled={edge.why !== null}
        onChange={(on) => st().change(editorText.edgeToEdge, (d) => void setEdgeToEdge(d, spread.id, side, on, all))}
      />
      <Checkbox
        label={editorText.lockPages}
        description={editorText.lockHint}
        checked={spread.locked}
        onChange={(on) => st().change(on ? editorText.lockSpread : editorText.unlockSpread, (d) => setLocked(d, spread.id, on))}
      />
    </>
  );
  const layouts = (
    <>
      <div className="td-panel__actions">
        <Button
          size="sm"
          icon="plus"
          disabledReason={frames.length > 0 ? undefined : editorText.noFramesToSave}
          onClick={() => setSaving(true)}
        >
          {editorText.saveAsLayout}
        </Button>
      </div>
      <LayoutGallery layouts={here} current={current?.id ?? null} onChoose={choose} onDelete={setDeleting} titled={false} />
    </>
  );

  return (
    <>
      <Sections kind="page" parts={{ page: main, layouts }} />
      {saving && <SaveLayoutDialog taken={all.map((d) => d.name)} onSave={save} onClose={() => setSaving(false)} />}
      <Dialog
        open={deleting !== null}
        alert
        title={editorText.deleteLayoutTitle(deleting?.name ?? "")}
        onClose={() => setDeleting(null)}
        actions={
          <>
            <Button data-autofocus onClick={() => setDeleting(null)}>
              {editorText.keepLayout}
            </Button>
            <Button danger icon="trash" onClick={() => deleting !== null && remove(deleting)}>
              {editorText.deleteLayout}
            </Button>
          </>
        }
      >
        <p>{editorText.deleteLayoutBody}</p>
      </Dialog>
    </>
  );
}
