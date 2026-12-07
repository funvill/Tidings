import { useEffect, useId } from "react";
import type { LayoutDef } from "../book/layouts";
import { MenuButton } from "../controls";
import { editorText } from "../text/editor";
import { loadSavedLayouts } from "./savedLayouts";

interface LayoutGalleryProps {
  /** The layouts that can go on this page, built-in first, then saved. */
  layouts: LayoutDef[];
  /** The layout the page follows now; it is marked. */
  current: string | null;
  onChoose: (def: LayoutDef) => void;
  onDelete: (def: LayoutDef) => void;
  /** With its own "Layouts" heading, as a named group; false inside a section that names it. */
  titled?: boolean;
}

/** A small drawing of a layout: its frames filled, its text places as lines. */
function Preview({ def }: { def: LayoutDef }) {
  const w = def.scope === "spread" ? 2 : 1;
  // A layout inside the margin is drawn inset, one at the bleed edge to edge.
  const inset = def.bleed ? 0 : 0.06;
  const at = (v: number, size: number) => inset * size + v * (1 - 2 * inset) * size;
  return (
    <svg className="td-gallery__preview" viewBox={`0 0 ${w} 1`} aria-hidden="true" focusable="false">
      <rect className="td-gallery__page" x={0} y={0} width={w} height={1} />
      {def.frames.map((f, i) => (
        <rect
          key={i}
          className="td-gallery__frame"
          x={at(f.x, w) + 0.01}
          y={at(f.y, 1) + 0.01}
          width={Math.max(0.005, f.w * (1 - 2 * inset) * w - 0.02)}
          height={Math.max(0.005, f.h * (1 - 2 * inset) - 0.02)}
        />
      ))}
      {def.texts.map((t, i) => (
        <rect
          key={`t${i}`}
          className="td-gallery__text"
          x={at(t.rect.x, w)}
          y={at(t.rect.y, 1) + Math.max(0, t.rect.h * (1 - 2 * inset) - 0.03) / 2}
          width={t.rect.w * (1 - 2 * inset) * w}
          height={0.03}
        />
      ))}
    </svg>
  );
}

/**
 * The layouts for a page as small drawings, grouped by how many photos they
 * hold, with the page's own marked. A saved layout has a menu to delete it.
 */
export function LayoutGallery({ layouts, current, onChoose, onDelete, titled = true }: LayoutGalleryProps) {
  const counts = [...new Set(layouts.map((d) => d.frames.length))].sort((a, b) => a - b);
  const headingId = useId();
  // Reads the saved layouts if they are not in yet; after a failed read, again.
  useEffect(() => void loadSavedLayouts(), []);
  return (
    <div role={titled ? "group" : undefined} aria-labelledby={titled ? headingId : undefined} className="td-gallery">
      {titled && (
        <h3 id={headingId} className="td-panel__legend">
          {editorText.layouts}
        </h3>
      )}
      {counts.map((n) => (
        <div key={n} className="td-gallery__group">
          <p className="td-gallery__count">{editorText.layoutCount(n)}</p>
          <ul className="td-gallery__list">
            {layouts
              .filter((d) => d.frames.length === n)
              .map((d) => (
                <li key={d.id} className={d.builtIn ? "td-gallery__item" : "td-gallery__item td-gallery__item--saved"}>
                  <button
                    type="button"
                    className="td-gallery__tile"
                    aria-pressed={d.id === current}
                    aria-label={d.name}
                    title={d.name}
                    onClick={() => onChoose(d)}
                  >
                    <Preview def={d} />
                  </button>
                  {!d.builtIn && (
                    <MenuButton
                      label={editorText.layoutMenu(d.name)}
                      icon="more"
                      entries={[{ id: "delete", label: editorText.deleteLayout, icon: "trash", danger: true, onSelect: () => onDelete(d) }]}
                    />
                  )}
                </li>
              ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
