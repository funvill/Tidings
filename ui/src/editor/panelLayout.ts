// How the side panel's sections are laid out: each panel's order, and which
// sections are folded or hidden. One layout for the whole program, kept in
// the settings file (as JSON text), not in the book. No React here.

import { create } from "zustand";
import { api } from "../api";
import { coverText } from "../text/cover";
import { editorText } from "../text/editor";

/** The panels made of sections; the Book panel is a short summary with none. */
export type PanelKind = "page" | "photo" | "text" | "cover" | "draft";

export const PANEL_KINDS: readonly PanelKind[] = ["page", "photo", "text", "cover", "draft"];

export interface PanelLayout {
  /** The sections in the order shown, hidden ones too; empty until one is moved. */
  order: string[];
  folded: string[];
  hidden: string[];
}

export type PanelLayouts = Partial<Record<PanelKind, PanelLayout>>;

export interface SectionInfo {
  id: string;
  title: string;
}

/** Every panel's sections, in their own order; the first holds the panel's loose controls. */
export const PANEL_SECTIONS: Record<PanelKind, readonly SectionInfo[]> = {
  page: [
    { id: "page", title: editorText.sectionPage },
    { id: "layouts", title: editorText.layouts },
  ],
  photo: [
    { id: "photo", title: editorText.panelPhoto },
    { id: "place", title: editorText.placeAndSize },
  ],
  text: [
    { id: "text", title: editorText.panelText },
    { id: "style", title: editorText.sectionStyle },
  ],
  cover: [
    { id: "cover", title: coverText.cover },
    { id: "designs", title: coverText.designs },
    { id: "spine", title: coverText.spineGroup },
    { id: "layouts", title: editorText.layouts },
  ],
  draft: [
    { id: "draft", title: editorText.panelDraft },
    { id: "options", title: editorText.sectionDraftOptions },
  ],
};

export function sectionTitle(kind: PanelKind, id: string): string {
  return PANEL_SECTIONS[kind].find((s) => s.id === id)?.title ?? id;
}

const EMPTY: PanelLayout = { order: [], folded: [], hidden: [] };

/**
 * A panel's sections in the order to show them, hidden ones included: the
 * saved order of the ids the panel has, then any it has that were not saved
 * (a section added since) at their own place.
 */
export function orderOf(kind: PanelKind, layouts: PanelLayouts): string[] {
  const ids = PANEL_SECTIONS[kind].map((s) => s.id);
  const saved = layouts[kind]?.order ?? [];
  const out = saved.filter((id, i) => ids.includes(id) && saved.indexOf(id) === i);
  ids.forEach((id, i) => {
    if (!out.includes(id)) out.splice(Math.min(i, out.length), 0, id);
  });
  return out;
}

/**
 * The order with `id` moved to place `to` among the shown sections (counted
 * without it); hidden sections keep their places.
 */
export function placedAt(order: readonly string[], hidden: readonly string[], id: string, to: number): string[] {
  const shown = order.filter((x) => x !== id && !hidden.includes(x));
  shown.splice(Math.max(0, Math.min(to, shown.length)), 0, id);
  let i = 0;
  return order.map((x) => (hidden.includes(x) ? x : (shown[i++] as string)));
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** The saved layout from its JSON text; anything that is not one is read as no layout. */
export function parsePanels(text: string): PanelLayouts {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return {};
  }
  if (typeof raw !== "object" || raw === null) return {};
  const out: PanelLayouts = {};
  for (const kind of PANEL_KINDS) {
    const l = (raw as Record<string, unknown>)[kind];
    if (typeof l !== "object" || l === null) continue;
    const r = l as Record<string, unknown>;
    out[kind] = { order: strings(r.order), folded: strings(r.folded), hidden: strings(r.hidden) };
  }
  return out;
}

/** The hidden sections of every panel, panel by panel in their own order. */
export function hiddenSections(layouts: PanelLayouts): Array<{ kind: PanelKind; id: string; title: string }> {
  return PANEL_KINDS.flatMap((kind) =>
    orderOf(kind, layouts)
      .filter((id) => layouts[kind]?.hidden.includes(id) === true)
      .map((id) => ({ kind, id, title: sectionTitle(kind, id) })),
  );
}

interface State {
  layouts: PanelLayouts;
}

export const usePanelLayout = create<State>(() => ({ layouts: {} }));

/** A change of the layout, as a step that can be applied to any layout. */
type Step = (layouts: PanelLayouts) => PanelLayouts;

let loaded = false;
let loading: Promise<void> | null = null;
/** Changes made before the saved layout came: applied on top of it when it does. */
let early: Step[] = [];
/** The save on its way to the shell, one at a time. */
let saving: Promise<void> | null = null;
/** The layout last sent, and the newest one to send. */
let sent: string | null = null;
let wanted: string | null = null;

/**
 * Sends the newest layout, one save at a time: the shell writes each on a
 * thread of its own, so two at once could land in either order. A change made
 * while one is on its way is sent when it is done, the newest only.
 */
function pump(): void {
  if (saving !== null || wanted === null || wanted === sent) return;
  const json = wanted;
  saving = api.settings
    .setPanels(json)
    .catch(() => {})
    .then(() => {
      sent = json;
      saving = null;
      pump();
    });
}

function save(layouts: PanelLayouts): void {
  wanted = JSON.stringify(layouts);
  pump();
}

/** Reads the saved layout, once; the panels show the default until it comes. */
export function loadPanelLayout(): Promise<void> {
  if (loaded) return Promise.resolve();
  loading ??= api.settings
    .get()
    .then(
      (s) => s.panels,
      () => "",
    )
    .then((text) => {
      loaded = true;
      loading = null;
      const steps = early;
      early = [];
      const layouts = steps.reduce((l, step) => step(l), parsePanels(text));
      usePanelLayout.setState({ layouts });
      if (steps.length > 0) save(layouts);
    });
  return loading;
}

/** Waits until the saved layout is read and every change is saved (for tests). */
export async function panelLayoutSettled(): Promise<void> {
  while (loading !== null || saving !== null) await (loading ?? saving);
}

/** Applies a change at once; saves it, or before the saved layout is read, keeps it to apply on top of that. */
function apply(step: Step): void {
  const layouts = step(usePanelLayout.getState().layouts);
  usePanelLayout.setState({ layouts });
  if (loaded) {
    save(layouts);
    return;
  }
  early.push(step);
  void loadPanelLayout();
}

function change(kind: PanelKind, fn: (now: PanelLayout, order: string[]) => Partial<PanelLayout>): void {
  apply((layouts) => {
    const now = layouts[kind] ?? EMPTY;
    const order = orderOf(kind, layouts);
    return { ...layouts, [kind]: { ...now, order, ...fn(now, order) } };
  });
}

const without = (list: readonly string[], id: string) => list.filter((x) => x !== id);

export function toggleFolded(kind: PanelKind, id: string): void {
  change(kind, (now) => ({ folded: now.folded.includes(id) ? without(now.folded, id) : [...now.folded, id] }));
}

/** Moves a section to place `to` among the shown ones, counted without it. */
export function moveSectionTo(kind: PanelKind, id: string, to: number): void {
  change(kind, (now, order) => ({ order: placedAt(order, now.hidden, id, to) }));
}

/** Moves a section one place up (-1) or down (1) among the shown ones; at an end, nothing. */
export function moveSectionBy(kind: PanelKind, id: string, by: -1 | 1): void {
  change(kind, (now, order) => {
    const at = order.filter((x) => !now.hidden.includes(x)).indexOf(id);
    return at < 0 ? {} : { order: placedAt(order, now.hidden, id, at + by) };
  });
}

export function hideSection(kind: PanelKind, id: string): void {
  change(kind, (now) => ({ hidden: now.hidden.includes(id) ? now.hidden : [...now.hidden, id] }));
}

export function showSection(kind: PanelKind, id: string): void {
  change(kind, (now) => ({ hidden: without(now.hidden, id) }));
}

/** Shows every hidden section, of one panel or of all of them. */
export function showAllSections(kind?: PanelKind): void {
  apply((layouts) => {
    const next: PanelLayouts = { ...layouts };
    for (const k of kind === undefined ? PANEL_KINDS : [kind]) {
      const l = next[k];
      if (l !== undefined) next[k] = { ...l, hidden: [] };
    }
    return next;
  });
}

/** Every panel back to its own order, nothing folded or hidden. */
export function resetPanelLayout(): void {
  apply(() => ({}));
}

/** For tests: nothing read, changed or on its way. */
export function forgetPanelLayout(): void {
  loaded = false;
  loading = null;
  early = [];
  saving = null;
  sent = null;
  wanted = null;
  usePanelLayout.setState({ layouts: {} });
}
