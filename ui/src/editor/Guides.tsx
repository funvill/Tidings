import { BLURB_12 } from "../book/blurb";
import type { CoverGeometry } from "../book/cover";
import { BLEED, bleedBox, FOLD, placeAt, SPREAD_H, SPREAD_W, TRIM, trimBox } from "./space";

const { safe: SAFE, fold: FOLD_INSET } = BLURB_12;

interface GuidesProps {
  hasLeft: boolean;
  hasRight: boolean;
  zoom: number;
}

/** A rect as an SVG path, clockwise. */
const rectPath = (r: { x: number; y: number; w: number; h: number }) => `M${r.x} ${r.y}h${r.w}v${r.h}h${-r.w}Z`;

/**
 * The guides over a spread, in points: the bleed shaded outside the trim,
 * the trim edge (solid), the safe line 18 pt inside it (dashed) on the top,
 * bottom and outside, and the fold with the 45 pt kept clear of it either
 * side (dotted). Neutral lines told apart by shape. They take no pointer.
 */
export function Guides({ hasLeft, hasRight, zoom }: GuidesProps) {
  const sides = [hasLeft && ("left" as const), hasRight && ("right" as const)].filter((s) => s !== false);
  return (
    <svg
      className="td-guides"
      style={placeAt({ x: -BLEED, y: -BLEED, w: SPREAD_W, h: SPREAD_H }, zoom)}
      viewBox={`${-BLEED} ${-BLEED} ${SPREAD_W} ${SPREAD_H}`}
      aria-hidden="true"
      focusable="false"
    >
      {sides.map((side) => (
        <path key={`shade-${side}`} className="td-guides__shade" fillRule="evenodd" d={rectPath(bleedBox(side)) + rectPath(trimBox(side))} />
      ))}
      {sides.map((side) => {
        const t = trimBox(side);
        return <path key={`trim-${side}`} className="td-guides__trim" d={rectPath(t)} />;
      })}
      {sides.map((side) => {
        // From the fold inset, along the top, down the outside edge and back along the bottom.
        const inner = side === "left" ? FOLD - FOLD_INSET : FOLD + FOLD_INSET;
        const outer = side === "left" ? SAFE : 2 * TRIM - SAFE;
        return (
          <path
            key={`safe-${side}`}
            className="td-guides__safe"
            d={`M${inner} ${SAFE}H${outer}V${TRIM - SAFE}H${inner}`}
          />
        );
      })}
      <path className="td-guides__fold" d={`M${FOLD} 0V${TRIM}`} />
      {sides.map((side) => {
        const x = side === "left" ? FOLD - FOLD_INSET : FOLD + FOLD_INSET;
        return <path key={`inset-${side}`} className="td-guides__fold" d={`M${x} 0V${TRIM}`} />;
      })}
    </svg>
  );
}

/**
 * The guides over the cover, in cover space: the wrap shaded outside the
 * trim, the trim edge (solid), the safe line 18 pt inside it (dashed), and
 * the two spine folds (dotted). Neutral lines told apart by shape.
 */
export function CoverGuides({ geometry: g, zoom }: { geometry: CoverGeometry; zoom: number }) {
  const outer = { x: -g.wrap, y: -g.wrap, w: g.trim.w + 2 * g.wrap, h: g.trim.h + 2 * g.wrap };
  const safe = { x: g.safe, y: g.safe, w: g.trim.w - 2 * g.safe, h: g.trim.h - 2 * g.safe };
  return (
    <svg
      className="td-guides"
      style={placeAt(outer, zoom)}
      viewBox={`${outer.x} ${outer.y} ${outer.w} ${outer.h}`}
      aria-hidden="true"
      focusable="false"
    >
      <path className="td-guides__shade" fillRule="evenodd" d={rectPath(outer) + rectPath(g.trim)} />
      <path className="td-guides__trim" d={rectPath(g.trim)} />
      <path className="td-guides__safe" d={rectPath(safe)} />
      {[g.spine.x, g.spine.x + g.spine.w].map((x) => (
        <path key={x} className="td-guides__fold" d={`M${x} 0V${g.trim.h}`} />
      ))}
    </svg>
  );
}
