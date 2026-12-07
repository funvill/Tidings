import { produce } from "immer";
import { useState } from "react";
import type { PhotoRecord } from "../api";
import { BLURB_12 } from "../book/blurb";
import { COVER_INDEX, spreadAt } from "../book/cover";
import { boundsFor, clearFrame, fillFrame, moveItems, resizeItem, setCaption, setFrameBorder } from "../book/edit";
import { LOW_DPI_WARN, printedDpi } from "../book/dpi";
import type { Book, Frame } from "../book/model";
import { hasBorder, printedFrame } from "../book/printList";
import { useBook } from "../book/store";
import { Button, Chip, TextField } from "../controls";
import { editorText, longDate } from "../text/editor";
import { missingChars, useCoverage } from "./coverage";
import { Choice, LiveText, liveChange, Note } from "./panelParts";
import { requestCrop } from "./requests";
import { Sections } from "./Sections";
import { inchesText, pointsFromInches } from "./units";

const FOLD = BLURB_12.trim;

/** A number of inches typed in, which changes the book when the field is left or Enter is pressed. */
function InchField({ label, points, onCommit }: { label: string; points: number; onCommit: (points: number) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const parsed = typed === null ? points : pointsFromInches(typed);
  const done = () => {
    if (typed === null) return;
    setTyped(null);
    if (parsed !== null && inchesText(parsed) !== inchesText(points)) onCommit(parsed);
  };
  return (
    <TextField
      label={label}
      value={typed ?? inchesText(points)}
      inputMode="decimal"
      autoComplete="off"
      className="td-num"
      onChange={setTyped}
      onFocus={() => setTyped(inchesText(points))}
      onBlur={done}
      onKeyDown={(e) => {
        if (e.key === "Enter") done();
        if (e.key === "Escape" && typed !== null) {
          e.stopPropagation();
          setTyped(null);
        }
      }}
      {...(parsed === null ? { error: editorText.notANumber } : {})}
    />
  );
}

/** Runs an edit as one undo step unless it changes nothing on the spread (every op marks the spread edited). */
function changeIfAny(label: string, index: number, fn: (d: Book) => void): void {
  const { book, change } = useBook.getState();
  if (book === null) return;
  const next = produce(book, fn);
  if (JSON.stringify(spreadAt(next, index)) === JSON.stringify(spreadAt(book, index))) return;
  change(label, fn);
}

interface PhotoPanelProps {
  book: Book;
  index: number;
  frame: Frame;
  /** The frame's photo, when it shows one the book has and the file is there. */
  photo: PhotoRecord | undefined;
  missing: boolean;
}

/** One frame: its photo's crop and resolution, the caption, its border, removing the photo, and where it sits. */
export function PhotoPanel({ book, index, frame, photo, missing }: PhotoPanelProps) {
  const why = photo !== undefined ? undefined : missing ? editorText.photoMissing : editorText.noPhoto;
  const printed = photo === undefined ? null : printedFrame(book, index, frame, photo).photo;
  const dpi = photo === undefined || printed === null ? null : Math.floor(printedDpi(photo, printed.crop, printed.rect));
  const aspect = photo === undefined ? 0 : photo.width / photo.height;
  const fills = frame.crop === null || (photo !== undefined && Math.abs(frame.crop.w - Math.min(1, frame.rect.w / frame.rect.h / aspect)) < 1e-6);
  const wants = frame.border ?? book.settings.border.on;
  const shows = hasBorder(book, index, frame);
  const borderNote = !wants || shows ? null : book.settings.border.width > 0 ? editorText.borderAtEdge : editorText.borderNoWidth;
  const right = frame.rect.x + frame.rect.w / 2 >= FOLD;
  // On the cover, from the left edge of its trim.
  const x0 = index !== COVER_INDEX && right ? FOLD : 0;
  const r = frame.rect;
  // A typed size reaches at most to the spread's far edge, bleed included.
  const bounds = boundsFor(book, index);
  const maxW = bounds.x + bounds.w - r.x;
  const maxH = bounds.y + bounds.h - r.y;
  const st = () => useBook.getState();
  const coverage = useCoverage();
  const family = book.settings.captionStyle.family;

  const info = photo?.info;
  const chips = [
    [editorText.chipTitle, info?.title],
    [editorText.chipNotes, info?.notes],
    [editorText.chipDate, longDate(photo?.taken ?? null)],
    [editorText.chipPlace, info?.place],
  ] as const;
  const offered = chips.filter((c): c is readonly [(v: string) => string, string] => typeof c[1] === "string" && c[1].trim() !== "");
  const captionMissing = missingChars(frame.caption, family, coverage);
  const chipsMissing = missingChars(offered.map(([, v]) => v).join(" "), family, coverage);
  const add = (words: string) => {
    const b = st().book;
    const now = (b === null ? undefined : spreadAt(b, index))?.frames.find((f) => f.id === frame.id)?.caption ?? "";
    const next = now.trim() === "" ? words.trim() : `${now.trimEnd()} · ${words.trim()}`;
    st().change(editorText.caption, (d) => setCaption(d, frame.id, next));
  };

  const main = (
    <>
      {missing && <Note tone="warn">{editorText.missingHint}</Note>}
      {photo === undefined && !missing && <p className="td-panel__hint">{editorText.emptyFrameHint}</p>}
      <div className="td-panel__actions">
        <Button size="sm" icon="crop" disabledReason={why} onClick={() => requestCrop(frame.id)}>
          {editorText.crop}
        </Button>
        <Button
          size="sm"
          icon="fit"
          disabledReason={why ?? (fills ? editorText.alreadyFills : undefined)}
          onClick={() => st().change(editorText.fillFrame, (d) => fillFrame(d, frame.id, aspect))}
        >
          {editorText.fillFrame}
        </Button>
      </div>
      {dpi !== null &&
        (dpi < LOW_DPI_WARN ? (
          <Note tone="warn">{editorText.lowDpi(dpi)}</Note>
        ) : (
          <p className="td-panel__hint">{editorText.printedAt(dpi)}</p>
        ))}
      <LiveText
        key={frame.id}
        label={editorText.caption}
        runKey={`caption-${frame.id}`}
        value={frame.caption}
        multiline
        onLive={(t) => liveChange(editorText.caption, `caption-${frame.id}`, (d) => setCaption(d, frame.id, t))}
      />
      {captionMissing.length > 0 && <Note tone="warn">{editorText.cantPrintList(captionMissing)}</Note>}
      {offered.length > 0 && (
        <div className="td-panel__chips" role="group" aria-label={editorText.suggestions}>
          {offered.map(([name, value]) => (
            <Chip key={name(value)} label={name(value)} onClick={() => add(value)} />
          ))}
        </div>
      )}
      {chipsMissing.length > 0 && <Note tone="warn">{editorText.chipsCantPrint(chipsMissing)}</Note>}
      <Choice
        label={editorText.photoBorder}
        value={frame.border === null ? "same" : frame.border ? "on" : "off"}
        options={[
          { value: "same", label: editorText.sameAsBook },
          { value: "on", label: editorText.on },
          { value: "off", label: editorText.off },
        ]}
        onChange={(v) => st().change(editorText.photoBorder, (d) => setFrameBorder(d, frame.id, v === "same" ? null : v === "on"))}
      />
      {borderNote !== null && <Note tone="info">{borderNote}</Note>}
      <div className="td-panel__actions">
        <Button size="sm" icon="trash" danger disabledReason={frame.photoId === null ? editorText.noPhoto : undefined} onClick={() => st().change(editorText.removePhoto, (d) => clearFrame(d, frame.id))}>
          {editorText.removePhoto}
        </Button>
      </div>
    </>
  );
  const place = (
        <div className="td-panel__grid">
          <InchField label={editorText.fromLeft} points={r.x - x0} onCommit={(v) => changeIfAny(editorText.moveItems, index, (d) => moveItems(d, [frame.id], v + x0 - r.x, 0))} />
          <InchField label={editorText.fromTop} points={r.y} onCommit={(v) => changeIfAny(editorText.moveItems, index, (d) => moveItems(d, [frame.id], 0, v - r.y))} />
          <InchField label={editorText.width} points={r.w} onCommit={(v) => changeIfAny(editorText.resizeItem, index, (d) => resizeItem(d, frame.id, "e", Math.min(v, maxW) - r.w, 0))} />
          <InchField label={editorText.height} points={r.h} onCommit={(v) => changeIfAny(editorText.resizeItem, index, (d) => resizeItem(d, frame.id, "s", 0, Math.min(v, maxH) - r.h))} />
        </div>
  );
  return <Sections kind="photo" parts={{ photo: main, place }} />;
}
