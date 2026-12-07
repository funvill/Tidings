import { deleteItems, setText, setTextStyle } from "../book/edit";
import type { TextBox, TextStyle } from "../book/model";
import { layoutText, type Measure } from "../book/textLayout";
import { editorText } from "../text/editor";
import { missingChars, useCoverage } from "./coverage";
import { LiveText, liveChange, Note, StyleControls } from "./panelParts";
import { Sections } from "./Sections";

/** A text box: its words and style, the characters its font can't print, and whether it fits. */
export function TextPanel({ text, measure }: { text: TextBox; measure: Measure | null }) {
  const coverage = useCoverage();
  const unsupported = missingChars(text.text, text.style.family, coverage);
  const overflows = measure !== null && layoutText(text.rect, text.text, text.style, measure).overflows;
  const restyle = (patch: Partial<TextStyle>, live: boolean) =>
    liveChange(editorText.changeStyle, live ? `style-${text.id}` : undefined, (d) => setTextStyle(d, text.id, patch));
  const main = (
    <>
      <LiveText
        key={text.id}
        label={editorText.textArea}
        runKey={`text-${text.id}`}
        value={text.text}
        multiline
        onLive={(t) => liveChange(editorText.editText, `text-${text.id}`, (d) => setText(d, text.id, t))}
        // Left empty, the box goes, as when it is emptied in place, in the same step as the typing.
        onLeave={(t) => {
          if (t.trim() === "") liveChange(editorText.deleteText, `text-${text.id}`, (d) => deleteItems(d, [text.id]));
        }}
      />
      {unsupported.length > 0 && <Note tone="warn">{editorText.cantPrintList(unsupported)}</Note>}
      {overflows && <Note tone="warn">{editorText.overflows}</Note>}
    </>
  );
  return <Sections kind="text" parts={{ text: main, style: <StyleControls style={text.style} onChange={restyle} /> }} />;
}
