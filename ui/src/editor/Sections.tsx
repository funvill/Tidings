import { useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { Button, IconButton, Menu, type MenuEntry } from "../controls";
import type { Point } from "../controls/place";
import { Icon } from "../icons";
import { editorText } from "../text/editor";
import {
  hideSection,
  moveSectionBy,
  moveSectionTo,
  orderOf,
  sectionTitle,
  showAllSections,
  showSection,
  toggleFolded,
  usePanelLayout,
  type PanelKind,
} from "./panelLayout";
import { DRAG_START } from "./pointer";

interface SectionsProps {
  /** Which panel: its sections' order, folds and hidden ones are kept for it. */
  kind: PanelKind;
  /** Each section's controls, by id (see PANEL_SECTIONS); a section left out is not shown. */
  parts: Partial<Record<string, ReactNode>>;
}

interface Drag {
  id: string;
  pointerId: number;
  startY: number;
  dragging: boolean;
  /** Where it would land among the other shown sections. */
  to: number;
}

/**
 * A panel's sections in the order kept for it, each under a heading that
 * folds it, with a menu (its "⋯" button or a right-click) to move or hide
 * it; a heading can be dragged to a new place. Hidden ones are counted at
 * the foot, with a menu to show them again.
 */
export function Sections({ kind, parts }: SectionsProps) {
  const layout = usePanelLayout((s) => s.layouts);
  const box = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  /** A drag just ended: the click that follows it does not fold the section. */
  const dragged = useRef(false);
  /** A section's menu; `button` when its "⋯" opened it, which then closes it again. */
  const [menu, setMenu] = useState<{ id: string; at: Point; from: HTMLElement | null; button: boolean } | null>(null);
  const [footMenu, setFootMenu] = useState<{ at: Point; from: HTMLElement } | null>(null);

  const hidden = layout[kind]?.hidden ?? [];
  const folded = layout[kind]?.folded ?? [];
  const present = orderOf(kind, layout).filter((id) => parts[id] !== undefined && parts[id] !== null);
  const shown = present.filter((id) => !hidden.includes(id));
  const hiddenHere = present.filter((id) => hidden.includes(id));

  /** Where a section dragged to `clientY` lands among the other shown sections. */
  const landingAt = (id: string, clientY: number): number => {
    const others = [...(box.current?.querySelectorAll<HTMLElement>(":scope > [data-section]") ?? [])].filter((el) => el.dataset.section !== id);
    return others.filter((el) => {
      const r = el.getBoundingClientRect();
      return clientY > r.top + r.height / 2;
    }).length;
  };

  const onPointerDown = (id: string) => (e: PointerEvent<HTMLDivElement>) => {
    dragged.current = false;
    if (e.button !== 0 || (e.target instanceof Element && e.target.closest("[data-section-menu]") !== null)) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setDrag({ id, pointerId: e.pointerId, startY: e.clientY, dragging: false, to: shown.indexOf(id) });
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (drag === null || e.pointerId !== drag.pointerId) return;
    const dragging = drag.dragging || Math.abs(e.clientY - drag.startY) >= DRAG_START;
    const to = dragging ? landingAt(drag.id, e.clientY) : drag.to;
    if (dragging !== drag.dragging || to !== drag.to) setDrag({ ...drag, dragging, to });
  };
  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (drag === null || e.pointerId !== drag.pointerId) return;
    setDrag(null);
    if (!drag.dragging) return;
    // Only the click this release makes is not a fold; if none comes, the next one is.
    dragged.current = true;
    window.setTimeout(() => void (dragged.current = false), 0);
    const to = landingAt(drag.id, e.clientY);
    if (to !== shown.indexOf(drag.id)) moveSectionTo(kind, drag.id, to);
  };

  // Escape puts a dragged section back where it was, and goes no further.
  const dragging = drag?.dragging === true;
  useEffect(() => {
    if (!dragging) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      setDrag(null);
      // The release that follows still makes a click; that is not a fold.
      // The next press clears this if no click comes.
      dragged.current = true;
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [dragging]);

  const entries = (id: string): MenuEntry[] => {
    const at = shown.indexOf(id);
    return [
      {
        id: "up",
        label: editorText.sectionMoveUp,
        icon: "arrow-up",
        disabledReason: at <= 0 ? editorText.sectionFirst : undefined,
        onSelect: () => moveSectionBy(kind, id, -1),
      },
      {
        id: "down",
        label: editorText.sectionMoveDown,
        icon: "arrow-down",
        disabledReason: at >= shown.length - 1 ? editorText.sectionLast : undefined,
        onSelect: () => moveSectionBy(kind, id, 1),
      },
      "separator",
      { id: "hide", label: editorText.sectionHide, icon: "eye-off", onSelect: () => hideSection(kind, id) },
    ];
  };

  // The line that shows where a dragged section would land: above the
  // section it goes before, or below the last.
  const others = drag?.dragging === true ? shown.filter((x) => x !== drag.id) : [];
  const dropBefore = drag?.dragging === true ? others[drag.to] : undefined;
  const dropAfter = drag?.dragging === true && drag.to >= others.length ? others[others.length - 1] : undefined;

  return (
    <div ref={box} className="td-sections">
      {shown.map((id) => (
        <Section
          key={id}
          id={id}
          title={sectionTitle(kind, id)}
          folded={folded.includes(id)}
          state={drag?.dragging === true && drag.id === id ? "dragged" : id === dropBefore ? "before" : id === dropAfter ? "after" : null}
          menuOpen={menu?.id === id}
          onToggle={(byKey) => {
            if (dragged.current && !byKey) {
              dragged.current = false;
              return;
            }
            toggleFolded(kind, id);
          }}
          onMenu={(at, from, button) => setMenu(button && menu?.id === id ? null : { id, at, from, button })}
          head={{
            onPointerDown: onPointerDown(id),
            onPointerMove,
            onPointerUp,
            onPointerCancel: () => setDrag(null),
            onLostPointerCapture: () => setDrag(null),
          }}
        >
          {parts[id]}
        </Section>
      ))}
      {hiddenHere.length > 0 && (
        <div className="td-sections__foot">
          <span>{editorText.sectionsHidden(hiddenHere.length)}</span>
          <Button
            size="sm"
            aria-haspopup="menu"
            aria-expanded={footMenu !== null}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setFootMenu(footMenu === null ? { at: { x: r.left, y: r.bottom }, from: e.currentTarget } : null);
            }}
          >
            {editorText.sectionsShow}
          </Button>
        </div>
      )}
      {menu !== null && (
        <Menu
          label={editorText.sectionMenu(sectionTitle(kind, menu.id))}
          at={menu.at}
          entries={entries(menu.id)}
          returnFocus={menu.from}
          anchor={menu.button ? menu.from : null}
          onClose={() => setMenu(null)}
        />
      )}
      {footMenu !== null && (
        <Menu
          label={editorText.sectionsShowMenu}
          at={footMenu.at}
          entries={[
            ...hiddenHere.map((id): MenuEntry => ({ id, label: sectionTitle(kind, id), icon: "eye", onSelect: () => showSection(kind, id) })),
            "separator",
            { id: "all", label: editorText.sectionsShowAll, onSelect: () => showAllSections(kind) },
          ]}
          returnFocus={footMenu.from}
          anchor={footMenu.from}
          onClose={() => setFootMenu(null)}
        />
      )}
    </div>
  );
}

interface SectionProps {
  id: string;
  title: string;
  folded: boolean;
  /** Being dragged, or where the dragged one would land. */
  state: "dragged" | "before" | "after" | null;
  menuOpen: boolean;
  /** Folds or unfolds it; `byKey` for Enter or Space, which a drag never makes. */
  onToggle: (byKey: boolean) => void;
  /** Opens its menu; `button` when the "⋯" button asks. */
  onMenu: (at: Point, from: HTMLElement | null, button: boolean) => void;
  head: {
    onPointerDown: (e: PointerEvent<HTMLDivElement>) => void;
    onPointerMove: (e: PointerEvent<HTMLDivElement>) => void;
    onPointerUp: (e: PointerEvent<HTMLDivElement>) => void;
    onPointerCancel: () => void;
    onLostPointerCapture: () => void;
  };
  children: ReactNode;
}

/** One section: a heading button that folds it, its "⋯" menu, and its controls. */
function Section({ id, title, folded, state, menuOpen, onToggle, onMenu, head, children }: SectionProps) {
  const toggleId = useId();
  const bodyId = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const className = ["td-section", state !== null && `td-section--${state}`].filter(Boolean).join(" ");
  const fromButton = (el: HTMLElement, button: boolean) => {
    const r = el.getBoundingClientRect();
    onMenu({ x: r.left, y: r.bottom }, el, button);
  };
  return (
    <div className={className} data-section={id} role="group" aria-labelledby={toggleId}>
      <div
        className="td-section__head"
        {...head}
        // The fold is the head's click: with the pointer captured by the head,
        // a click lands here, and the button's own (Enter, Space) bubbles here.
        onClick={(e: MouseEvent<HTMLDivElement>) => {
          if (e.target instanceof Element && e.target.closest("[data-section-menu]") !== null) return;
          onToggle(e.detail === 0);
        }}
        onContextMenu={(e: MouseEvent<HTMLDivElement>) => {
          e.preventDefault();
          onMenu({ x: e.clientX, y: e.clientY }, toggle.current, false);
        }}
      >
        <h3 className="td-section__heading">
          <button
            ref={toggle}
            id={toggleId}
            type="button"
            className="td-section__toggle"
            aria-expanded={!folded}
            aria-controls={folded ? undefined : bodyId}
            onKeyDown={(e: KeyboardEvent<HTMLButtonElement>) => {
              if ((e.shiftKey && e.key === "F10") || e.key === "ContextMenu") {
                e.preventDefault();
                fromButton(e.currentTarget, false);
              }
            }}
          >
            <Icon name={folded ? "chevron-right" : "chevron-down"} size="sm" />
            <span>{title}</span>
          </button>
        </h3>
        <IconButton
          icon="more"
          label={editorText.sectionMenu(title)}
          data-section-menu=""
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={(e) => fromButton(e.currentTarget, true)}
        />
      </div>
      {!folded && (
        <div id={bodyId} className="td-section__body">
          {children}
        </div>
      )}
    </div>
  );
}
