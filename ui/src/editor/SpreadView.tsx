import { useMemo, type DOMAttributes, type ReactNode, type Ref } from "react";
import type { PhotoRecord } from "../api";
import type { Rect } from "../book/blurb";
import { bookSpine, coverGeometry, COVER_INDEX, spreadAt } from "../book/cover";
import { spreadPages, type Book } from "../book/model";
import type { Measure } from "../book/textLayout";
import { Icon } from "../icons";
import { editorText, pagesName } from "../text/editor";
import { coverText } from "../text/cover";
import { drawSpread, type DrawContext, type SpreadDrawing } from "./drawing";
import { FramePicture, FrameView } from "./FrameView";
import { CoverGuides, Guides } from "./Guides";
import { BLEED, bleedBox, coverShape, FOLD, placeAt, px, SPREAD_H, SPREAD_W, TRIM, trimBox } from "./space";
import { TextLines, TextView } from "./TextView";
import "./SpreadView.css";

export interface SpreadViewProps {
  book: Book;
  index: number;
  /** CSS pixels per point. */
  zoom: number;
  guides: boolean;
  photos: readonly PhotoRecord[];
  /** Ids of photos whose file can't be found. */
  missing: readonly string[];
  /** Null until the book fonts are loaded; no text is drawn before then. */
  measure: Measure | null;
  /** The selected frames and text boxes, drawn with an even ring inside. */
  selected?: ReadonlySet<string>;
  /** The text box, or the frame whose caption, is being edited: its lines are hidden under the editor. */
  editing?: string | null;
  /** Characters each text box's font can't draw, by id. */
  unsupported?: ReadonlyMap<string, string[]>;
  /** Drawn above everything and not clipped (handles, snap lines, crop mode), placed from the trim corner. */
  overlay?: ReactNode;
  /** For the editor: the element, its pointer handlers and whether it takes focus. */
  rootRef?: Ref<HTMLDivElement>;
  handlers?: DOMAttributes<HTMLDivElement>;
  focusable?: boolean;
}

/** The part of the spread that is drawn: to the bleed edge with the guides on, to the trim without. */
function clipBox(hasLeft: boolean, hasRight: boolean, guides: boolean): Rect {
  const b = guides ? BLEED : 0;
  const x0 = hasLeft ? -b : FOLD;
  const x1 = hasRight ? 2 * TRIM + b : FOLD;
  return { x: x0, y: -b, w: x1 - x0, h: TRIM + 2 * b };
}

/** Whether any of `r` is inside `clip`: an item wholly outside is clipped away, unseen. */
const overlaps = (r: Rect, clip: Rect) => r.x < clip.x + clip.w && r.x + r.w > clip.x && r.y < clip.y + clip.h && r.y + r.h > clip.y;

/**
 * One spread on the stage, from the print list's geometry: each page in its
 * paper colour with a hairline round it, the inside cover beside the first
 * and last page, each frame's border, photo and caption, the text boxes, the
 * guides and a Locked badge. Everything is in points times `zoom`, with the
 * left page's trim corner at (bleed, bleed) inside the element.
 *
 * For the pointer: frames are `[data-frame-id]` and text boxes
 * `[data-text-id]`, each an element at its rect inside `.td-spread__plane`,
 * whose origin is the trim corner; `.td-spread` carries `data-spread-id`.
 */
export function SpreadView({
  book,
  index,
  zoom,
  guides,
  photos,
  missing,
  measure,
  selected,
  editing = null,
  unsupported,
  overlay,
  rootRef,
  handlers,
  focusable = false,
}: SpreadViewProps) {
  const spread = spreadAt(book, index);
  const byId = useMemo(() => new Map(photos.map((p) => [p.id, p])), [photos]);
  const missingSet = useMemo(() => new Set(missing), [missing]);
  const ctx = useMemo<DrawContext>(() => ({ photos: byId, missing: missingSet, measure }), [byId, missingSet, measure]);
  const drawing = useMemo(() => drawSpread(book, index, ctx), [book, index, ctx]);
  if (index === COVER_INDEX) {
    return (
      <CoverView
        book={book}
        drawing={drawing}
        zoom={zoom}
        guides={guides}
        byId={byId}
        selected={selected}
        editing={editing}
        unsupported={unsupported}
        overlay={overlay}
        rootRef={rootRef}
        handlers={handlers}
        focusable={focusable}
      />
    );
  }
  if (spread === undefined) return null;

  const { left, right } = spreadPages(book, index);
  const hasLeft = left !== null;
  const hasRight = right !== null;
  const clip = clipBox(hasLeft, hasRight, guides);
  const origin = { left: px(BLEED, zoom), top: px(BLEED, zoom) };
  const insideSide = !hasLeft ? "left" : !hasRight ? "right" : null;
  const lockAt = trimBox(hasLeft ? "left" : "right");

  return (
    <div
      ref={rootRef}
      {...handlers}
      tabIndex={focusable ? 0 : undefined}
      className={focusable ? "td-spread td-spread--editing" : "td-spread"}
      data-spread-id={spread.id}
      role="group"
      aria-label={editorText.spread(pagesName(left, right))}
      style={{ width: px(SPREAD_W, zoom), height: px(SPREAD_H, zoom) }}
    >
      <div className="td-spread__origin" style={origin}>
        {drawing.pages.map((page) => (
          <div
            key={page.side}
            className="td-page"
            data-side={page.side}
            style={{ ...placeAt(guides ? bleedBox(page.side) : trimBox(page.side), zoom), background: page.paper }}
          />
        ))}
        {insideSide !== null && (
          <div className="td-spread__inside" data-side={insideSide} style={placeAt(trimBox(insideSide), zoom)}>
            <span>{editorText.insideCover}</span>
          </div>
        )}
        <div className="td-spread__clip" style={placeAt(clip, zoom)}>
          <div className="td-spread__plane" style={{ left: px(-clip.x, zoom), top: px(-clip.y, zoom) }}>
            {drawing.frames.map((f) => (
              <FramePicture key={f.id} drawing={f} photo={f.photoId === null ? undefined : byId.get(f.photoId)} zoom={zoom} />
            ))}
            {drawing.frames.map(
              (f) => f.captions.length > 0 && editing !== f.id && <TextLines key={`caption-${f.id}`} box={f.rect} lines={f.captions} zoom={zoom} />,
            )}
            {drawing.frames.map((f) => (
              <FrameView
                key={f.id}
                drawing={f}
                photo={f.photoId === null ? undefined : byId.get(f.photoId)}
                zoom={zoom}
                hidden={!overlaps(f.rect, clip)}
                selected={selected?.has(f.id) ?? false}
              />
            ))}
            {drawing.texts.map((t) => (
              <TextView
                key={t.id}
                drawing={t}
                text={spread.texts.find((x) => x.id === t.id)?.text ?? ""}
                zoom={zoom}
                hidden={!overlaps(t.rect, clip)}
                selected={selected?.has(t.id) ?? false}
                editing={editing === t.id}
                unsupported={unsupported?.get(t.id)}
              />
            ))}
          </div>
        </div>
        {guides && <Guides hasLeft={hasLeft} hasRight={hasRight} zoom={zoom} />}
        {spread.locked && (
          <span className="td-badge td-spread__locked" style={{ left: px(lockAt.x, zoom), top: px(lockAt.y, zoom) }}>
            <Icon name="lock" size="sm" />
            <span>{editorText.locked}</span>
          </span>
        )}
        {overlay !== undefined && <div className="td-spread__over">{overlay}</div>}
      </div>
    </div>
  );
}

interface CoverViewProps extends Pick<SpreadViewProps, "book" | "zoom" | "guides" | "selected" | "unsupported" | "overlay" | "rootRef" | "handlers"> {
  drawing: SpreadDrawing;
  byId: Map<string, PhotoRecord>;
  editing: string | null;
  focusable: boolean;
}

/**
 * The cover on the stage: one sheet, back, spine and front, with the wrap
 * round it, drawn like a spread from the print list's geometry. Its trim
 * corner is at (wrap, wrap) inside the element. The back's paper runs to the
 * middle of the spine and the front's from there, as print fills them. With
 * the guides on: the wrap shaded, the trim, the safe line, the two spine
 * folds, and "Back", "Spine" and "Front" above the panels.
 */
function CoverView({ book, drawing, zoom, guides, byId, selected, editing, unsupported, overlay, rootRef, handlers, focusable }: CoverViewProps) {
  const cover = book.cover;
  const spine = bookSpine(book).pt;
  const g = coverGeometry(spine);
  const shape = coverShape(spine);
  const wrap = g.wrap;
  const half = g.spine.x + g.spine.w / 2;
  const clip: Rect = guides ? { x: -wrap, y: -wrap, w: shape.width, h: shape.height } : g.trim;
  const paper = (side: "left" | "right") => drawing.pages.find((p) => p.side === side)?.paper;
  const sheet = (side: "left" | "right"): Rect => {
    const r = guides ? clip : g.trim;
    return side === "left" ? { x: r.x, y: r.y, w: half - r.x, h: r.h } : { x: half, y: r.y, w: r.x + r.w - half, h: r.h };
  };
  const labels: [string, Rect][] = [
    [coverText.back, g.back],
    [coverText.spine, g.spine],
    [coverText.front, g.front],
  ];
  return (
    <div
      ref={rootRef}
      {...handlers}
      tabIndex={focusable ? 0 : undefined}
      className={focusable ? "td-spread td-spread--cover td-spread--editing" : "td-spread td-spread--cover"}
      data-spread-id={cover.id}
      role="group"
      aria-label={coverText.cover}
      style={{ width: px(shape.width, zoom), height: px(shape.height, zoom) }}
    >
      <div className="td-spread__origin" style={{ left: px(wrap, zoom), top: px(wrap, zoom) }}>
        {(["left", "right"] as const).map((side) => (
          <div key={side} className="td-page td-page--cover" data-side={side} style={{ ...placeAt(sheet(side), zoom), background: paper(side) }} />
        ))}
        <div className="td-spread__clip" style={placeAt(clip, zoom)}>
          <div className="td-spread__plane" style={{ left: px(-clip.x, zoom), top: px(-clip.y, zoom) }}>
            {drawing.frames.map((f) => (
              <FramePicture key={f.id} drawing={f} photo={f.photoId === null ? undefined : byId.get(f.photoId)} zoom={zoom} />
            ))}
            {drawing.frames.map(
              (f) => f.captions.length > 0 && editing !== f.id && <TextLines key={`caption-${f.id}`} box={f.rect} lines={f.captions} zoom={zoom} />,
            )}
            {drawing.frames.map((f) => (
              <FrameView
                key={f.id}
                drawing={f}
                photo={f.photoId === null ? undefined : byId.get(f.photoId)}
                zoom={zoom}
                hidden={!overlaps(f.rect, clip)}
                selected={selected?.has(f.id) ?? false}
              />
            ))}
            {drawing.texts.map((t) => (
              <TextView
                key={t.id}
                drawing={t}
                text={cover.texts.find((x) => x.id === t.id)?.text ?? ""}
                zoom={zoom}
                hidden={!overlaps(t.rect, clip)}
                selected={selected?.has(t.id) ?? false}
                editing={editing === t.id}
                unsupported={unsupported?.get(t.id)}
              />
            ))}
          </div>
        </div>
        {guides && <CoverGuides geometry={g} zoom={zoom} />}
        {guides &&
          labels.map(([name, r]) => (
            <span key={name} className="td-cover__label" style={{ left: px(r.x, zoom), width: px(r.w, zoom), top: px(-wrap, zoom) }}>
              {name}
            </span>
          ))}
        {overlay !== undefined && <div className="td-spread__over">{overlay}</div>}
      </div>
    </div>
  );
}
