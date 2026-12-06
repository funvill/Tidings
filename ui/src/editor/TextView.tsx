import type { Rect } from "../book/blurb";
import type { TextDrawing, TextLineDrawing } from "./drawing";
import { CSS_FAMILY } from "./fonts";
import { placeAt } from "./space";
import { editorText } from "../text/editor";

const ANCHOR = { left: "start", centre: "middle", right: "end" } as const;

interface TextLinesProps {
  /** The box the lines belong to, in points; the lines may run outside it. */
  box: Rect;
  lines: TextLineDrawing[];
  zoom: number;
  className?: string;
  /** Where the SVG goes, in points: the box's own corner unless given (a parent already at the box passes its corner). */
  at?: { x: number; y: number };
}

/**
 * Lines of text laid out by the print list, drawn in an SVG whose units are
 * points, so each line sits on the baseline print puts it on.
 */
export function TextLines({ box, lines, zoom, className = "td-text-lines", at }: TextLinesProps) {
  return (
    <svg
      className={className}
      style={placeAt(box, zoom, at)}
      viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`}
      aria-hidden="true"
      focusable="false"
    >
      {lines.map((line, i) => (
        <text
          key={i}
          x={line.x}
          y={line.baseline}
          fontFamily={`"${CSS_FAMILY[line.family] ?? line.family}"`}
          fontWeight={line.bold ? 700 : 400}
          fontSize={line.size}
          fill={line.color}
          textAnchor={ANCHOR[line.align]}
        >
          {line.text}
        </text>
      ))}
    </svg>
  );
}

interface TextViewProps {
  drawing: TextDrawing;
  /** The box's text, for its name. */
  text: string;
  zoom: number;
  /** Clipped away (over the inside cover): kept out of the accessibility tree. */
  hidden?: boolean;
}

/** A text box on the spread: an element at its rect, carrying its id, with its lines drawn inside. */
export function TextView({ drawing, text, zoom, hidden = false }: TextViewProps) {
  return (
    <div
      className="td-text"
      data-text-id={drawing.id}
      role={hidden ? undefined : "img"}
      aria-label={hidden ? undefined : editorText.textBox(text)}
      aria-hidden={hidden || undefined}
      style={placeAt(drawing.rect, zoom)}
    >
      <TextLines box={drawing.rect} lines={drawing.lines} zoom={zoom} className="td-text__lines" at={drawing.rect} />
    </div>
  );
}
