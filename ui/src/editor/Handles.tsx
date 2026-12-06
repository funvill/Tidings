import { createPortal } from "react-dom";
import type { Rect } from "../book/model";
import type { Handle, SnapLine } from "../book/snap";
import { layerRoot } from "../controls";
import { Icon } from "../icons";
import { editorText } from "../text/editor";
import type { Point } from "./geometry";
import { placeAt, px } from "./space";

const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

/** Where a handle sits on a rect, as fractions across and down. */
const SPOT: Record<Handle, [number, number]> = {
  nw: [0, 0],
  n: [0.5, 0],
  ne: [1, 0],
  e: [1, 0.5],
  se: [1, 1],
  s: [0.5, 1],
  sw: [0, 1],
  w: [0, 0.5],
};

/**
 * The eight resize handles of the one selected item, in the editor's layer
 * above the spread (not clipped at the trim). Each carries `data-handle`.
 */
export function Handles({ rect, zoom }: { rect: Rect; zoom: number }) {
  return (
    <>
      {HANDLES.map((h) => {
        const [fx, fy] = SPOT[h];
        return (
          <span
            key={h}
            className={`td-handle td-handle--${h}`}
            data-handle={h}
            aria-hidden="true"
            style={{ left: px(rect.x + rect.w * fx, zoom), top: px(rect.y + rect.h * fy, zoom) }}
          />
        );
      })}
    </>
  );
}

/** The snap guides of a drag, in the snap colour. */
export function SnapLines({ lines, zoom }: { lines: SnapLine[]; zoom: number }) {
  if (lines.length === 0) return null;
  return (
    <svg className="td-snap-lines" aria-hidden="true" focusable="false">
      {lines.map((l, i) =>
        l.axis === "x" ? (
          <line key={i} x1={l.at * zoom} x2={l.at * zoom} y1={l.from * zoom} y2={l.to * zoom} />
        ) : (
          <line key={i} y1={l.at * zoom} y2={l.at * zoom} x1={l.from * zoom} x2={l.to * zoom} />
        ),
      )}
    </svg>
  );
}

/** The box drawn from empty paper to select what it touches. */
export function Marquee({ rect, zoom }: { rect: Rect; zoom: number }) {
  return <div className="td-marquee" aria-hidden="true" style={placeAt(rect, zoom)} />;
}

/** The frame or gap a drop would go to. */
export function DropHighlight({ rect, zoom }: { rect: Rect; zoom: number }) {
  // A gap is thin: at least 6 screen pixels so it can be seen.
  const min = 6 / zoom;
  const r = {
    x: rect.w < min ? rect.x - (min - rect.w) / 2 : rect.x,
    y: rect.h < min ? rect.y - (min - rect.h) / 2 : rect.y,
    w: Math.max(rect.w, min),
    h: Math.max(rect.h, min),
  };
  return <div className="td-drop-target" aria-hidden="true" style={placeAt(r, zoom)} />;
}

/** A small label following the pointer while photos are dragged: an icon and how many. */
export function DragGhost({ at, count }: { at: Point; count: number }) {
  return createPortal(
    <div className="td-drag-ghost" aria-hidden="true" style={{ left: at.x + 12, top: at.y + 12 }}>
      <Icon name="image" size="sm" />
      <span>{editorText.dragging(count)}</span>
    </div>,
    layerRoot(),
  );
}
