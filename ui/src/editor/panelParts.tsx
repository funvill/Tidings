// Pieces the side panel's panels share: a titled group, a note with an icon,
// a colour choice, the text style controls, and fields that change the book
// as the person types or drags while making one undo step of it.

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { Book, Color, TextStyle } from "../book/model";
import { useBook } from "../book/store";
import { Checkbox, Segmented, SelectField, Slider, TextArea, TextField, type SegmentOption } from "../controls";
import { Icon } from "../icons";
import { editorText } from "../text/editor";
import { cssColor } from "./drawing";

/**
 * A change of the book. With a key it runs on with the changes before it of
 * the same key until `settle`, as one undo step (a drag, a typed word);
 * without one it is a step of its own.
 */
export function liveChange(label: string, key: string | undefined, fn: (draft: Book) => void): void {
  useBook.getState().change(label, fn, key);
}

export function settle(): void {
  useBook.getState().settle();
}

/** A titled group of controls. */
export function Group({ title, children, hint }: { title: string; children: ReactNode; hint?: string }) {
  return (
    <fieldset className="td-panel__group">
      <legend className="td-panel__legend">{title}</legend>
      {hint !== undefined && <p className="td-panel__hint">{hint}</p>}
      {children}
    </fieldset>
  );
}

/** A sentence with an icon, on a tint with an even border: a warning, or plain information. */
export function Note({ tone, children }: { tone: "warn" | "info"; children: ReactNode }) {
  return (
    <p className={`td-panel__note td-panel__note--${tone}`}>
      <Icon name={tone === "warn" ? "warning" : "info"} size="sm" />
      <span>{children}</span>
    </p>
  );
}

/** A row of choices with its name shown above it (the group is named for screen readers by the same words). */
export function Choice({ label, value, options, onChange }: { label: string; value: string; options: SegmentOption[]; onChange: (value: string) => void }) {
  return (
    <div className="td-panel__colour">
      <span className="td-panel__label" aria-hidden="true">
        {label}
      </span>
      <Segmented label={label} value={value} options={options} onChange={onChange} />
    </div>
  );
}

/** "#rrggbb" to a colour; null when it is not one. */
export function colourFromHex(hex: string): Color | null {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  if (m === null) return null;
  return { kind: "srgb", r: parseInt(m[1]!, 16), g: parseInt(m[2]!, 16), b: parseInt(m[3]!, 16) };
}

const colourKind = (c: Color | null): string => (c === null ? "same" : c.kind === "srgb" ? "custom" : c.kind);

interface ColourChoiceProps {
  label: string;
  /** null is "Same as the book", offered only when `inherited` is given. */
  value: Color | null;
  /** The colour "Same as the book" stands for; offers that choice. */
  inherited?: Color;
  /** A choice, or the colour field moving (`live`, part of one undo step until it settles). */
  onChange: (color: Color | null, live: boolean) => void;
}

/** White, Black or a picked colour (and "Same as the book" for a page's or a photo's own). */
export function ColourChoice({ label, value, inherited, onChange }: ColourChoiceProps) {
  const options = [
    ...(inherited !== undefined ? [{ value: "same", label: editorText.sameAsBook }] : []),
    { value: "white", label: editorText.white },
    { value: "black", label: editorText.black },
    { value: "custom", label: editorText.custom },
  ];
  const shown = value ?? inherited ?? { kind: "white" };
  const choose = (kind: string) => {
    if (kind === "same") onChange(null, false);
    else if (kind === "white" || kind === "black") onChange({ kind }, false);
    // From the colour shown: the book's, when the page or photo has none of its own.
    else if (value?.kind !== "srgb") onChange({ kind: "srgb", ...rgbOf(shown) }, false);
  };
  return (
    <div className="td-panel__colour">
      {inherited !== undefined ? (
        // Four choices, one long: a list fits the panel where a row of segments would not.
        <SelectField label={label} value={colourKind(value)} options={options} onChange={choose} />
      ) : (
        <>
          <span className="td-panel__label" aria-hidden="true">
            {label}
          </span>
          <Segmented label={label} value={colourKind(value)} options={options} onChange={choose} />
        </>
      )}
      {value?.kind === "srgb" && (
        <ColourField
          label={editorText.customColour(label)}
          value={value}
          onChange={(c) => onChange(c, true)}
        />
      )}
    </div>
  );
}

function rgbOf(c: Color): { r: number; g: number; b: number } {
  if (c.kind === "srgb") return { r: c.r, g: c.g, b: c.b };
  return c.kind === "white" ? { r: 255, g: 255, b: 255 } : { r: 0, g: 0, b: 0 };
}

/** A native colour picker with its label; it settles its run of changes when it loses focus. */
function ColourField({ label, value, onChange }: { label: string; value: Color; onChange: (c: Color) => void }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  // The native change event comes when the picker closes, focus or not.
  useEffect(() => {
    const el = input.current;
    el?.addEventListener("change", settle);
    return () => el?.removeEventListener("change", settle);
  }, []);
  return (
    <span className="td-panel__picker">
      <label htmlFor={id} className="td-visually-hidden">
        {label}
      </label>
      <input
        ref={input}
        id={id}
        type="color"
        className="td-panel__swatch"
        value={cssColor(value)}
        onChange={(e) => {
          const c = colourFromHex(e.target.value);
          if (c !== null) onChange(c);
        }}
        onBlur={settle}
      />
      <span className="td-num td-panel__hex">{cssColor(value)}</span>
    </span>
  );
}

const FAMILIES: TextStyle["family"][] = ["Inter", "Source Serif 4", "Caveat"];

interface StyleControlsProps {
  style: TextStyle;
  /** Changes the style; `live` while a slider or colour field moves. */
  onChange: (patch: Partial<TextStyle>, live: boolean) => void;
  /** When a run of size changes ends; the run is settled by default. */
  onCommit?: () => void;
}

/** Font, size, bold, colour and alignment. */
export function StyleControls({ style, onChange, onCommit = settle }: StyleControlsProps) {
  return (
    <>
      <SelectField
        label={editorText.font}
        value={style.family}
        options={FAMILIES.map((f) => ({ value: f, label: f }))}
        onChange={(family) => onChange({ family: family as TextStyle["family"] }, false)}
      />
      <Slider
        label={editorText.size}
        value={style.size}
        min={6}
        max={72}
        step={0.5}
        format={editorText.points}
        onChange={(size) => onChange({ size }, true)}
        onCommit={onCommit}
      />
      <Checkbox label={editorText.bold} checked={style.bold} onChange={(bold) => onChange({ bold }, false)} />
      <ColourChoice label={editorText.colour} value={style.color} onChange={(color, live) => color !== null && onChange({ color }, live)} />
      <Choice
        label={editorText.alignment}
        value={style.align}
        options={[
          { value: "left", label: editorText.alignLeft },
          { value: "centre", label: editorText.alignCentre },
          { value: "right", label: editorText.alignRight },
        ]}
        onChange={(align) => onChange({ align: align as TextStyle["align"] }, false)}
      />
    </>
  );
}

interface LiveTextProps {
  label: string;
  /** The key its changes run on with; a text `validate` refuses when the field is left takes the run back. */
  runKey: string;
  value: string;
  /** Each keystroke's text, unless `validate` refuses it, to change the book at once. */
  onLive: (text: string) => void;
  /** Why a text can't go in the book; it is then shown, and kept out, until fixed or the field is left. */
  validate?: (text: string) => string | undefined;
  multiline?: boolean;
  /** The text as it goes in the book once the field is left, e.g. trimmed; runs on in the same undo step. */
  tidy?: (text: string) => string;
  /** Once the field is left with a text changed since it took the focus, before the run settles: a change made here joins the typing's undo step. */
  onLeave?: (text: string) => void;
}

/**
 * A text field whose typing changes the book as it goes, as one undo step
 * that ends when the field loses focus. Left holding a text `validate`
 * refuses, it takes the whole run back. While it has the focus it shows what
 * was typed, even text kept out of the book; otherwise the book's value.
 */
export function LiveText({ label, runKey, value, onLive, validate, multiline = false, tidy, onLeave }: LiveTextProps) {
  const [typed, setTyped] = useState<string | null>(null);
  const atFocus = useRef(value);
  const shown = typed ?? value;
  const bad = typed === null ? undefined : validate?.(typed);
  const props = {
    label,
    value: shown,
    onChange: (text: string) => {
      setTyped(text);
      if (validate?.(text) === undefined && text !== value) onLive(text);
    },
    onFocus: () => {
      atFocus.current = value;
      setTyped(value);
    },
    onBlur: () => {
      // Left on a text the book can't take: back to what it was before.
      if (typed !== null && validate?.(typed) !== undefined) useBook.getState().revertRun(runKey);
      else if (typed !== null && tidy !== undefined && tidy(typed) !== typed) onLive(tidy(typed));
      if (typed !== null && typed !== atFocus.current && validate?.(typed) === undefined) onLeave?.(tidy?.(typed) ?? typed);
      setTyped(null);
      settle();
    },
    ...(bad !== undefined ? { error: bad } : {}),
  };
  return multiline ? <TextArea {...props} /> : <TextField {...props} autoComplete="off" />;
}
