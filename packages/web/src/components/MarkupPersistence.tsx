import { useEffect, useMemo, useRef } from "react";
import { useEditorStore } from "../stores/editor-store.js";
import { parsePlannerMarkup, serializePlannerMarkup, useMarkupStore } from "../stores/markup-store.js";

const STORAGE_PREFIX = "venviewer:planner-markup:v1:";

function storageKeyForConfig(configId: string | null): string {
  return `${STORAGE_PREFIX}${configId ?? "anonymous"}`;
}

// Keeping the drawing on this device is a convenience. A browser that refuses
// the site its storage (site data blocked: even reading it throws) or whose
// storage is full must never take the planner down: the layout opens with no
// drawing kept, and what is drawn stays on the page.

/** The drawing this device keeps for a layout; undefined when the browser will not let it be read. */
function readKeptMarkup(key: string): string | null | undefined {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return undefined;
  }
}

function keepMarkup(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Refused or full: the drawing stays on this page only.
  }
}

export function MarkupPersistence(): null {
  const configId = useEditorStore((state) => state.configId);
  const strokes = useMarkupStore((state) => state.strokes);
  const key = useMemo(() => storageKeyForConfig(configId), [configId]);
  const loadedKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const stored = readKeptMarkup(key);
    useMarkupStore.getState().loadStrokes(parsePlannerMarkup(stored ?? null));
    // A drawing that could not be read is never written over: what is kept is unknown.
    loadedKeyRef.current = stored === undefined ? null : key;
  }, [key]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (loadedKeyRef.current !== key) return;
    // The drawing the store holds now, never this render's: as a layout opens,
    // this render still holds what was on the page before (the last layout's
    // drawing, or none), and the load above has just replaced it.
    keepMarkup(key, serializePlannerMarkup(useMarkupStore.getState().strokes));
  }, [key, strokes]);

  return null;
}
