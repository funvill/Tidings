import { useMemo, useState } from "react";
import {
  addBackText,
  addSpineTitle,
  applyCoverLayout,
  bookSpine,
  chooseCoverDesign,
  coverGeometry,
  isSpineText,
  MAX_SPINE,
  setBookTitle,
  setSpineOverride,
  spineTextFits,
  SPINE_TITLE_SIZE,
} from "../book/cover";
import type { LayoutDef } from "../book/layouts";
import type { Book } from "../book/model";
import { useBook } from "../book/store";
import { Button, Dialog, Segmented, showToast, TextField } from "../controls";
import { coverText } from "../text/cover";
import { editorText } from "../text/editor";
import { LayoutGallery } from "./LayoutGallery";
import { LiveText, liveChange } from "./panelParts";
import { useAllLayouts } from "./savedLayouts";
import { Sections } from "./Sections";

type Design = "wrap-photo" | "front-photo-band";

/** A typed spine width, or undefined when it is not a number above 0 and up to MAX_SPINE. */
function spineFrom(text: string): number | undefined {
  const n = Number(text.trim());
  return text.trim() !== "" && Number.isFinite(n) && n > 0 && n <= MAX_SPINE ? n : undefined;
}

/** Blurb's spine width typed in, kept on Enter or when the field is left. */
function SpineField({ book }: { book: Book }) {
  const override = book.settings.spineOverride;
  const [typed, setTyped] = useState<string | null>(null);
  const shown = typed ?? (override === null ? "" : String(override));
  const bad = typed !== null && typed.trim() !== "" && spineFrom(typed) === undefined;
  const commit = () => {
    if (typed === null) return;
    const pt = spineFrom(typed);
    if (pt !== undefined && pt !== override) useBook.getState().change(coverText.setSpine, (d) => setSpineOverride(d, pt));
    setTyped(null);
  };
  return (
    <TextField
      label={coverText.spineField}
      value={shown}
      inputMode="decimal"
      autoComplete="off"
      onChange={setTyped}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
        }
      }}
      {...(bad ? { error: coverText.spineFieldError(MAX_SPINE) } : {})}
    />
  );
}

/**
 * The cover, shown when it is on the stage with nothing selected: its
 * starting designs, a layout for the front or back panel, the title, spine
 * text, text on the back, and the spine width.
 */
export function CoverPanel({ book }: { book: Book }) {
  const all = useAllLayouts();
  const [asking, setAsking] = useState<Design | null>(null);
  const [panel, setPanel] = useState<"front" | "back">("front");
  const pageLayouts = useMemo(() => all.filter((d) => d.scope === "page" && d.builtIn), [all]);
  const spine = bookSpine(book);
  const g = coverGeometry(spine.pt);
  const st = () => useBook.getState();
  const hasSpineText = book.cover.texts.some((t) => isSpineText(t, spine.pt));
  const spineWhy = !spineTextFits(spine.pt, { size: SPINE_TITLE_SIZE })
    ? coverText.spineTooNarrow(spine.pt)
    : hasSpineText
      ? coverText.spineHasTitle
      : undefined;

  const design = (kind: Design) => {
    setAsking(null);
    st().change(coverText.chooseDesign, (d) => chooseCoverDesign(d, kind));
  };
  const askDesign = (kind: Design) => (book.cover.editedByHand ? setAsking(kind) : design(kind));

  const layout = (def: LayoutDef) => {
    let out: string[] = [];
    st().change(coverText.chooseLayout, (d) => void (out = applyCoverLayout(d, panel, def).unplaced));
    if (out.length > 0) showToast({ kind: "info", message: editorText.movedToNotPlaced(out.length) });
  };

  const backText = () => {
    let id = "";
    st().change(coverText.addBackText, (d) => void (id = addBackText(d, coverText.backTextStart)));
    if (id !== "") st().selectItems([id]);
  };

  const designs = (
    <div className="td-panel__actions">
      <Button size="sm" onClick={() => askDesign("wrap-photo")}>
        {coverText.designWrap}
      </Button>
      <Button size="sm" onClick={() => askDesign("front-photo-band")}>
        {coverText.designBand}
      </Button>
    </div>
  );
  const main = (
    <>
      <LiveText
        label={coverText.title}
        runKey="cover-title"
        value={book.title}
        validate={(t) => (t.trim() === "" ? coverText.needsTitle : undefined)}
        tidy={(t) => t.trim()}
        onLive={(t) => liveChange(coverText.changeTitle, "cover-title", (d) => setBookTitle(d, "title", t))}
      />
      <LiveText
        label={coverText.subtitle}
        runKey="cover-subtitle"
        value={book.subtitle}
        onLive={(t) => liveChange(coverText.changeTitle, "cover-subtitle", (d) => setBookTitle(d, "subtitle", t))}
      />
      <div className="td-panel__actions">
        <Button size="sm" icon="plus" disabledReason={spineWhy} onClick={() => st().change(coverText.addSpineTitle, (d) => void addSpineTitle(d))}>
          {coverText.addSpineTitle}
        </Button>
        <Button size="sm" icon="plus" onClick={backText}>
          {coverText.addBackText}
        </Button>
      </div>
    </>
  );
  const spineParts = (
    <>
      <p className="td-panel__hint">{coverText.spineFieldHint}</p>
        <p className="td-panel__hint">{coverText.spineInUse(spine.pt, g.trim.w + 2 * g.wrap, g.trim.h + 2 * g.wrap)}</p>
        <p className="td-panel__hint">{spine.overridden ? coverText.typedIn : coverText.fromTable}</p>
        <SpineField key={String(book.settings.spineOverride)} book={book} />
        <div className="td-panel__actions">
          <Button
            size="sm"
            disabledReason={spine.overridden ? undefined : coverText.usingTable}
            onClick={() => st().change(coverText.useTable, (d) => setSpineOverride(d, null))}
          >
            {coverText.useTable}
          </Button>
        </div>
    </>
  );
  const layouts = (
    <>
      <Segmented
        label={coverText.layoutsFor}
        value={panel}
        options={[
          { value: "back", label: coverText.back },
          { value: "front", label: coverText.front },
        ]}
        onChange={(v) => setPanel(v === "back" ? "back" : "front")}
      />
      <LayoutGallery layouts={pageLayouts} current={null} onChoose={layout} onDelete={() => undefined} titled={false} />
    </>
  );

  return (
    <>
      <Sections kind="cover" parts={{ cover: main, designs, spine: spineParts, layouts }} />
      <Dialog
        open={asking !== null}
        alert
        title={coverText.replaceTitle}
        onClose={() => setAsking(null)}
        actions={
          <>
            <Button data-autofocus onClick={() => setAsking(null)}>
              {coverText.keep}
            </Button>
            <Button danger onClick={() => asking !== null && design(asking)}>
              {coverText.replace}
            </Button>
          </>
        }
      >
        <p>{coverText.replaceBody}</p>
      </Dialog>
    </>
  );
}
