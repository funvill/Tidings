import { useMemo, useState } from "react";
import { chooseLayout, layoutOn, onlyPageOf, setEdgeToEdge, setLocked, setPagePaper, shufflePage, shuffleTarget, tidyPage } from "../book/edit";
import { layoutFromPage, layoutsFor, type LayoutDef } from "../book/layouts";
import type { Book, Frame, Spread } from "../book/model";
import { useBook } from "../book/store";
import { Button, Checkbox, Dialog, showToast, TextField } from "../controls";
import { bookText, problemReason } from "../text/book";
import { editorText } from "../text/editor";
import { LayoutGallery } from "./LayoutGallery";
import { ColourChoice, liveChange } from "./panelParts";
import { deleteLayout, saveLayout, useAllLayouts } from "./savedLayouts";

const FOLD = 846;

/** Whether a frame is on a page for a layout: its centre is there, or it runs across the fold. */
function onPage(f: Frame, side: "left" | "right"): boolean {
  const centre = f.rect.x + f.rect.w / 2;
  if (side === "left" ? centre < FOLD : centre >= FOLD) return true;
  return f.rect.x < FOLD - 1 && f.rect.x + f.rect.w > FOLD + 1;
}

/** The layouts that can go on this page: page layouts, and spread layouts unless it is a first or last page alone. */
function layoutsHere(all: LayoutDef[], only: "left" | "right" | null): LayoutDef[] {
  return all.filter((d) => d.scope === "page" || layoutsFor(d.frames.length, "spread", [d], only).length > 0);
}

function SaveLayoutDialog({ onSave, onClose }: { onSave: (name: string) => void; onClose: () => void }) {
  const [name, setName] = useState("");
  const trimmed = name.trim();
  const save = () => {
    if (trimmed !== "") onSave(trimmed);
  };
  return (
    <Dialog
      open
      title={editorText.saveLayoutTitle}
      onClose={onClose}
      dirty={name !== ""}
      actions={
        <>
          <Button onClick={onClose}>{bookText.cancel}</Button>
          <Button kind="primary" disabledReason={trimmed === "" ? editorText.needsLayoutName : undefined} onClick={save}>
            {editorText.saveLayout}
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
        <TextField label={editorText.layoutName} value={name} onChange={setName} autoComplete="off" />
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
  const spread = book.spreads[index] as Spread;
  const only = onlyPageOf(book, spread);
  const here = useMemo(() => layoutsHere(all, only), [all, only]);
  const flush = { ...book.settings, margin: 0 };
  const inMargin = layoutOn(spread, side, book.settings, all, only);
  const edge = inMargin === null ? layoutOn(spread, side, flush, all, only) : null;
  const current = inMargin ?? edge;
  const frames = spread.frames.filter((f) => onPage(f, side));
  const photos = frames.filter((f) => f.photoId !== null && !book.removed.includes(f.photoId)).length;
  const canShuffle = shuffleTarget(book, spread, side, all) !== null;
  const st = () => useBook.getState();

  const choose = (def: LayoutDef) => {
    let out: string[] = [];
    st().change(editorText.chooseLayout, (d) => void (out = chooseLayout(d, spread.id, side, def)));
    if (out.length > 0) showToast({ kind: "info", message: editorText.movedToNotPlaced(out.length) });
  };

  const remove = (def: LayoutDef) => {
    deleteLayout(def.id).then(
      () => showToast({ kind: "success", message: editorText.layoutDeleted(def.name) }),
      (e: unknown) => showToast({ kind: "error", message: editorText.couldNotDeleteLayout(problemReason(e)) }),
    );
  };

  const save = (name: string) => {
    setSaving(false);
    const def = layoutFromPage(spread, side, name, book.settings, only);
    saveLayout(def).then(
      () => showToast({ kind: "success", message: editorText.layoutSaved(name) }),
      (e: unknown) => showToast({ kind: "error", message: editorText.couldNotSaveLayout(problemReason(e)) }),
    );
  };

  return (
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
        description={frames.length === 0 ? editorText.noLayoutForEdge : book.settings.margin === 0 ? editorText.noMargin : editorText.edgeToEdgeHint}
        checked={edge !== null && book.settings.margin > 0}
        disabled={frames.length === 0 || book.settings.margin === 0}
        onChange={(on) => st().change(editorText.edgeToEdge, (d) => setEdgeToEdge(d, spread.id, side, on, all))}
      />
      <Checkbox
        label={editorText.lockPages}
        description={editorText.lockHint}
        checked={spread.locked}
        onChange={(on) => st().change(on ? editorText.lockSpread : editorText.unlockSpread, (d) => setLocked(d, spread.id, on))}
      />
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
      <LayoutGallery layouts={here} current={current?.id ?? null} onChoose={choose} onDelete={remove} />
      {saving && <SaveLayoutDialog onSave={save} onClose={() => setSaving(false)} />}
    </>
  );
}
