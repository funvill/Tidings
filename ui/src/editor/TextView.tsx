import { useEffect, useRef, useState } from "react";
import type { Rect } from "../book/blurb";
import type { TextStyle } from "../book/model";
import { LINE_HEIGHT } from "../book/textLayout";
import { Tooltip } from "../controls";
import { Icon } from "../icons";
import { editorText } from "../text/editor";
import { cssColor, type TextDrawing, type TextLineDrawing } from "./drawing";
import { CSS_FAMILY } from "./fonts";
import { BLEED, placeAt, px, TRIM } from "./space";

const ANCHOR = { left: "start", centre: "middle", right: "end" } as const;
/** The room a mark under a box needs, in CSS pixels. */
const MARK_ROOM = 32;

/** Whether a mark under the box would be cut off at the foot of the page: then it goes inside the box. */
const markInside = (box: Rect, zoom: number) => (TRIM + BLEED - (box.y + box.h)) * zoom < MARK_ROOM;

interface TextLinesProps {
  /** The box the lines belong to, in points; the lines may run outside it. */
  box: Rect;
  lines: TextLineDrawing[];
  zoom: number;
  className?: string;
  /** Where the SVG goes, in points: the box's own corner unless given (a parent already at the box passes its corner). */
  at?: { x: number; y: number };
  /** Spine text: the lines are drawn turned a quarter turn clockwise about the box's centre. */
  turned?: boolean;
}

/**
 * Lines of text laid out by the print list, drawn in an SVG whose units are
 * points, so each line sits on the baseline print puts it on.
 */
export function TextLines({ box, lines, zoom, className = "td-text-lines", at, turned = false }: TextLinesProps) {
  const transform = turned ? `rotate(90 ${box.x + box.w / 2} ${box.y + box.h / 2})` : undefined;
  return (
    <svg
      className={className}
      style={placeAt(box, zoom, at)}
      viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`}
      aria-hidden="true"
      focusable="false"
    >
      <g transform={transform}>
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
      </g>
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
  selected?: boolean;
  /** Being edited: the lines are hidden under the editor. */
  editing?: boolean;
  /** Characters the font can't draw, marked on the box. */
  unsupported?: string[];
}

/** A mark naming the characters the font can't print: a warning icon and words, the full reason in a tooltip. */
export function CantPrint({ chars, className, inside = false }: { chars: string[]; className: string; inside?: boolean }) {
  return (
    <Tooltip text={editorText.cantPrintTip(chars)}>
      <span className={`td-badge ${className}${inside ? " td-badge--inside" : ""}`} tabIndex={-1}>
        <Icon name="warning" size="sm" />
        <span>{editorText.cantPrint(chars)}</span>
      </span>
    </Tooltip>
  );
}

/** A text box on the spread: an element at its rect, carrying its id, with its lines drawn inside. */
export function TextView({ drawing, text, zoom, hidden = false, selected = false, editing = false, unsupported = [] }: TextViewProps) {
  return (
    <div
      className={`td-text${selected ? " td-text--selected" : ""}`}
      data-text-id={drawing.id}
      role={hidden ? undefined : "img"}
      aria-label={hidden ? undefined : editorText.textBox(text)}
      aria-hidden={hidden || undefined}
      style={placeAt(drawing.rect, zoom)}
    >
      {!editing && (
        <TextLines box={drawing.rect} lines={drawing.lines} zoom={zoom} className="td-text__lines" at={drawing.rect} turned={drawing.turned} />
      )}
      {!editing && unsupported.length > 0 && <CantPrint chars={unsupported} className="td-text__warning" inside={markInside(drawing.rect, zoom)} />}
    </div>
  );
}

interface TextEditorProps {
  box: Rect;
  style: TextStyle;
  value: string;
  zoom: number;
  /** The textarea's name. */
  label: string;
  /** Characters of the text the font can't draw. */
  unsupportedIn: (text: string) => string[];
  /** Escape or clicking away: the text is kept. */
  onDone: (text: string) => void;
  /** Each change typed, so the owner can keep it if the editor goes without Escape or a blur. */
  onDraft?: (text: string) => void;
}

/**
 * Text edited in place: a textarea over the box in the box's font, size,
 * colour, alignment and line pitch, so the lines sit where print puts them.
 * Escape (not while an input method is composing) or clicking away keeps
 * what was typed; characters the font lacks are named as they are typed.
 * Nothing is kept from an effect's cleanup (StrictMode runs one straight
 * after mounting): the owner keeps the draft it is given if the editor goes.
 */
export function TextEditor({ box, style, value, zoom, label, unsupportedIn, onDone, onDraft }: TextEditorProps) {
  const [draft, setDraft] = useState(value);
  const area = useRef<HTMLTextAreaElement>(null);
  const done = useRef(false);
  const finish = (text: string) => {
    if (done.current) return;
    done.current = true;
    onDone(text);
  };
  useEffect(() => {
    const el = area.current;
    if (el === null) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  const lacking = unsupportedIn(draft);
  return (
    <div className="td-text-editor" style={placeAt(box, zoom)}>
      <textarea
        ref={area}
        aria-label={label}
        className="td-text-editor__area"
        value={draft}
        spellCheck
        style={{
          fontFamily: `"${CSS_FAMILY[style.family] ?? style.family}"`,
          fontWeight: style.bold ? 700 : 400,
          fontSize: px(style.size, zoom),
          color: cssColor(style.color),
          textAlign: style.align === "centre" ? "center" : style.align,
          lineHeight: LINE_HEIGHT,
        }}
        onChange={(e) => {
          setDraft(e.target.value);
          onDraft?.(e.target.value);
        }}
        onBlur={(e) => finish(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key !== "Escape" || e.nativeEvent.isComposing) return;
          e.preventDefault();
          e.stopPropagation();
          finish(e.currentTarget.value);
        }}
        onPointerDown={(e) => e.stopPropagation()}
      />
      {lacking.length > 0 && <CantPrint chars={lacking} className="td-text-editor__warning" inside={markInside(box, zoom)} />}
    </div>
  );
}
