import { useEffect, useRef } from "react";
import { BLURB_12, maxPages, type Paper } from "../book/blurb";
import { setBookTitle } from "../book/cover";
import { setCaptionStyle, setSpacing, spacingPlan, type Relayout } from "../book/edit";
import { pageCount, type Book, type TextStyle } from "../book/model";
import { useBook } from "../book/store";
import { Checkbox, SelectField, showToast, Slider } from "../controls";
import { paperLabels } from "../text/book";
import { editorText } from "../text/editor";
import { ColourChoice, Group, LiveText, liveChange, settle, StyleControls } from "./panelParts";
import { useAllLayouts } from "./savedLayouts";
import { Sections } from "./Sections";
import { inchesText } from "./units";

const PAPERS = Object.keys(paperLabels) as Paper[];
/**
 * The margin and the gap move in steps of half a hundredth of an inch, in
 * points, so the defaults (36 and 9 pt) sit exactly on a step.
 */
const STEP = 0.36;

/**
 * The book as a whole, shown when nothing is selected: its title, paper,
 * spacing, photo border and the caption and text styles.
 */
export function BookPanel({ book }: { book: Book }) {
  const all = useAllLayouts();
  const { settings } = book;
  const inches = (pt: number) => editorText.inches(inchesText(pt));

  const choosePaper = (paper: string) => {
    const p = paper as Paper;
    const pages = pageCount(book);
    if (pages > maxPages(p)) {
      showToast({ kind: "error", message: editorText.paperTooSmall(pages, paperLabels[p], maxPages(p)) });
      return;
    }
    if (p !== settings.paper) useBook.getState().change(editorText.changePaper, (d) => void (d.settings.paper = p));
  };

  // The pages a run of spacing changes lays out again are found once, at its
  // start, from the book as it was; each step after only applies them.
  const plan = useRef<{ key: string; pages: Relayout[] } | null>(null);
  const planFor = (key: string): Relayout[] => {
    if (plan.current?.key !== key) {
      const now = useBook.getState().book;
      plan.current = { key, pages: now ? spacingPlan(now, all) : [] };
    }
    return plan.current.pages;
  };
  const endRun = () => {
    plan.current = null;
    settle();
  };
  // A panel that goes mid-run keeps no plan for the next.
  useEffect(() => () => void (plan.current = null), []);
  const spacing = (key: "margin" | "gap", value: number) => {
    const pages = planFor(key);
    liveChange(editorText.spacingStep, key, (d) => setSpacing(d, { [key]: value }, all, pages));
  };

  const textStyle = (patch: Partial<TextStyle>, live: boolean) =>
    liveChange(editorText.changeStyle, live ? "textStyle" : undefined, (d) => void (d.settings.textStyle = { ...d.settings.textStyle, ...patch }));
  const captionStyle = (patch: Partial<TextStyle>, live: boolean) => {
    const pages = live && patch.size !== undefined ? planFor("caption-size") : undefined;
    liveChange(editorText.changeStyle, live ? "captionStyle" : undefined, (d) => setCaptionStyle(d, patch, all, pages));
  };

  const main = (
    <>
      <LiveText
        label={editorText.title}
        runKey="title"
        value={book.title}
        validate={(t) => (t.trim() === "" ? editorText.needsTitle : undefined)}
        tidy={(t) => t.trim()}
        onLive={(t) => liveChange(editorText.changeBook, "title", (d) => setBookTitle(d, "title", t))}
      />
      <LiveText
        label={editorText.subtitle}
        runKey="subtitle"
        value={book.subtitle}
        onLive={(t) => liveChange(editorText.changeBook, "subtitle", (d) => setBookTitle(d, "subtitle", t))}
      />
      <div className="td-panel__stack">
        <SelectField
          label={editorText.paper}
          value={settings.paper}
          options={PAPERS.map((p) => ({ value: p, label: paperLabels[p] }))}
          onChange={choosePaper}
        />
        <p className="td-panel__hint">{editorText.paperLimit(BLURB_12.minPages, maxPages(settings.paper))}</p>
      </div>
      <ColourChoice
        label={editorText.paperColour}
        value={settings.paperColor}
        onChange={(c, live) => c !== null && liveChange(editorText.changeBook, live ? "paper-colour" : undefined, (d) => void (d.settings.paperColor = c))}
      />
      <Slider
        label={editorText.margin}
        value={settings.margin}
        min={0}
        max={72}
        step={STEP}
        format={inches}
        onChange={(margin) => spacing("margin", margin)}
        onCommit={endRun}
      />
      <Slider
        label={editorText.gap}
        value={settings.gap}
        min={0}
        max={36}
        step={STEP}
        format={inches}
        onChange={(gap) => spacing("gap", gap)}
        onCommit={endRun}
      />
      <Group title={editorText.border}>
        <Checkbox
          label={editorText.borderOnLabel}
          checked={settings.border.on}
          onChange={(on) => useBook.getState().change(editorText.changeBorder, (d) => void (d.settings.border.on = on))}
        />
        <Slider
          label={editorText.borderWidth}
          value={settings.border.width}
          min={0}
          max={6}
          step={0.25}
          format={editorText.points}
          disabled={!settings.border.on}
          onChange={(width) => liveChange(editorText.changeBorder, "border-width", (d) => void (d.settings.border.width = width))}
          onCommit={settle}
        />
        <ColourChoice
          label={editorText.borderColour}
          value={settings.border.color}
          onChange={(c, live) => c !== null && liveChange(editorText.changeBorder, live ? "border-colour" : undefined, (d) => void (d.settings.border.color = c))}
        />
      </Group>
      <Group title={editorText.captions}>
        <StyleControls style={settings.captionStyle} onChange={captionStyle} onCommit={endRun} />
      </Group>
      <Group title={editorText.texts} hint={editorText.textsHint}>
        <StyleControls style={settings.textStyle} onChange={textStyle} />
      </Group>
    </>
  );
  return <Sections kind="book" parts={{ book: main }} />;
}
