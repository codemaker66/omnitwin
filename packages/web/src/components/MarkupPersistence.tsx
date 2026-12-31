import { useEffect, useMemo, useRef } from "react";
import { useEditorStore } from "../stores/editor-store.js";
import { parsePlannerMarkup, serializePlannerMarkup, useMarkupStore, type MarkupStroke } from "../stores/markup-store.js";

const STORAGE_PREFIX = "venviewer:planner-markup:v1:";

function storageKeyForConfig(configId: string | null): string {
  return `${STORAGE_PREFIX}${configId ?? "anonymous"}`;
}

// Keeping the drawing on this device is a convenience. A browser that refuses
// the site its storage (site data blocked: even reading it throws) or whose
// storage is full must never take the planner down: the layout opens, and what
// is drawn stays on the page, through the 2D plan and back and any other
// remount, until the tab closes.
//
// A layout's drawing that the device has not kept (its storage refused it) is
// held by the markup store for as long as the tab is open, under the same key
// the device keeps it under. It is read before storage, which holds an older
// drawing or none, and let go as soon as the device keeps the drawing: from
// then on storage is at least as new (a drawing another tab kept meanwhile
// included).

/** The drawing this device keeps for a layout; undefined when the browser will not let it be read. */
function readKeptMarkup(key: string): string | null | undefined {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return undefined;
  }
}

/** Whether this device keeps a drawing on the floor of a layout. Nothing else has it. */
export const hasKeptMarkup = (configId: string): boolean => parsePlannerMarkup(readKeptMarkup(storageKeyForConfig(configId)) ?? null).length > 0;

/** Whether the device took the drawing: false where storage is refused or full. */
function keepMarkup(key: string, value: string): boolean {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function MarkupPersistence(): null {
  const configId = useEditorStore((state) => state.configId);
  const strokes = useMarkupStore((state) => state.strokes);
  const key = useMemo(() => storageKeyForConfig(configId), [configId]);
  const loadedKeyRef = useRef<string | null>(null);
  /** The drawing as the last load left it: nothing new to keep until it changes. */
  const loadedStrokesRef = useRef<readonly MarkupStroke[] | null>(null);

  useEffect(() => {
    const stored = readKeptMarkup(key);
    const markup = useMarkupStore.getState();
    const unkept = markup.unkeptDrawings.get(key);
    markup.loadStrokes(unkept ?? parsePlannerMarkup(stored ?? null));
    loadedStrokesRef.current = useMarkupStore.getState().strokes;
    // A drawing that could not be read is never written over: what is kept is unknown.
    loadedKeyRef.current = stored === undefined ? null : key;
    markup.setKeptOnDevice(stored !== undefined && unkept === undefined);
  }, [key]);

  useEffect(() => {
    // The drawing the store holds now, never this render's: as a layout opens,
    // this render still holds what was on the page before (the last layout's
    // drawing, or none), and the load above has just replaced it.
    const current = useMarkupStore.getState().strokes;
    // Just loaded: nothing new, so nothing is written back (a kept drawing that
    // could not be read as one stays as it was).
    if (current === loadedStrokesRef.current) return;
    const kept = loadedKeyRef.current === key && keepMarkup(key, serializePlannerMarkup(current));
    const markup = useMarkupStore.getState();
    markup.holdUnkeptDrawing(key, kept ? null : current);
    markup.setKeptOnDevice(kept);
  }, [key, strokes]);

  return null;
}
