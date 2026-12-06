// The person's saved layouts, kept in Tidings' data folder by the shell and
// read once a session. The shell keeps each as opaque JSON; this reads it
// back tolerantly, skipping a file that is not a layout.

import { useMemo } from "react";
import { create } from "zustand";
import { api } from "../api";
import { BUILT_IN_LAYOUTS, type LayoutDef } from "../book/layouts";

interface SavedLayouts {
  layouts: LayoutDef[];
  loaded: boolean;
}

export const useSavedLayouts = create<SavedLayouts>()(() => ({ layouts: [], loaded: false }));

let loading: Promise<void> | null = null;

/** The ids the shell keeps a layout under. */
const ID = /^[A-Za-z0-9_-]{1,100}$/;
/** How far past the page a fraction may reach, for rounding. */
const SLACK = 1e-6;

/** A rect in fractions of its box, inside the box and not empty. */
function isFrac(r: unknown): boolean {
  if (typeof r !== "object" || r === null) return false;
  const v = r as Record<string, unknown>;
  if (!["x", "y", "w", "h"].every((k) => typeof v[k] === "number" && Number.isFinite(v[k]))) return false;
  const { x, y, w, h } = v as { x: number; y: number; w: number; h: number };
  return x >= -SLACK && y >= -SLACK && w > 0 && h > 0 && x + w <= 1 + SLACK && y + h <= 1 + SLACK;
}

/** A saved layout from its JSON text; null when it is not one. Every field it was saved with is kept. */
export function readLayout(json: string): LayoutDef | null {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const d = value as Partial<LayoutDef>;
  if (typeof d.id !== "string" || !ID.test(d.id) || typeof d.name !== "string") return null;
  if (d.scope !== "page" && d.scope !== "spread") return null;
  if (!Array.isArray(d.frames) || !d.frames.every(isFrac)) return null;
  const texts = Array.isArray(d.texts) ? d.texts.filter((t) => isFrac(t?.rect) && ["footer", "heading", "column"].includes(t?.role)) : [];
  return { ...(d as LayoutDef), bleed: d.bleed === true, captions: d.captions === true, texts, builtIn: false };
}

/** Reads the saved layouts once; a failure leaves none, and the next call tries again. */
export function loadSavedLayouts(): Promise<void> {
  loading ??= api.layoutsList().then(
    (list) => {
      const seen = new Set(BUILT_IN_LAYOUTS.map((d) => d.id));
      const layouts: LayoutDef[] = [];
      for (const json of list) {
        const def = readLayout(json);
        if (def === null || seen.has(def.id)) continue;
        seen.add(def.id);
        layouts.push(def);
      }
      // A layout saved while the list was being read stays.
      const kept = useSavedLayouts.getState().layouts.filter((d) => !seen.has(d.id));
      useSavedLayouts.setState({ layouts: [...layouts, ...kept], loaded: true });
    },
    () => {
      loading = null;
      useSavedLayouts.setState({ loaded: true });
    },
  );
  return loading;
}

/** Saves a layout made from a page; rejects with the shell's problem. */
export async function saveLayout(def: LayoutDef): Promise<void> {
  await api.layoutsSave(def.id, JSON.stringify(def));
  useSavedLayouts.setState((s) => ({ layouts: [...s.layouts.filter((d) => d.id !== def.id), def] }));
}

/** Deletes a saved layout; rejects with the shell's problem. */
export async function deleteLayout(id: string): Promise<void> {
  await api.layoutsDelete(id);
  useSavedLayouts.setState((s) => ({ layouts: s.layouts.filter((d) => d.id !== id) }));
}

/** The built-in layouts, then the saved ones. */
export function useAllLayouts(): LayoutDef[] {
  const saved = useSavedLayouts((s) => s.layouts);
  return useMemo(() => (saved.length === 0 ? BUILT_IN_LAYOUTS : [...BUILT_IN_LAYOUTS, ...saved]), [saved]);
}

/** Forgets the saved layouts; for tests. */
export function resetSavedLayouts(): void {
  loading = null;
  useSavedLayouts.setState({ layouts: [], loaded: false });
}
