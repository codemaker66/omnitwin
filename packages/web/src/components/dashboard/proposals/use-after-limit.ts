import { useCallback, useEffect, useMemo, useRef } from "react";
import { ApiError } from "../../../api/client.js";

// ---------------------------------------------------------------------------
// A read refused because too much was asked of the API in one minute.
//
// The API answers so many questions a minute for each member of staff, and
// refuses the rest with a 429 that says how long is left. Nothing is wrong
// with what was asked, so the page says what happened and asks again by
// itself, once: after the time the API gave, and a moment more of each part's
// own, so that the parts refused together are not all asked again at once.
// Never on a page nobody is looking at: it waits there until somebody is.
// Refused a second time, it is left to the person, and the words say so.
// ---------------------------------------------------------------------------

/** How a read failed. `again soon`: refused for the limit, and asked again by
 *  itself. `limit`: refused for it once more, and not asked again by itself. */
export type ReadFailure = "failed" | "again soon" | "limit";

/** What is waited where the API does not say how long is left. */
export const LIMIT_WINDOW_MS = 60_000;
/** The moment more: from the first to the second of these. */
export const LIMIT_SPREAD_MS: readonly [number, number] = [1_000, 5_000];

/** How long until the API answers again; null for any other failure. */
export function limitLeftMs(error: unknown): number | null {
  if (!(error instanceof ApiError) || error.status !== 429) return null;
  const { body } = error;
  const said = typeof body === "object" && body !== null && "retryAfterSeconds" in body ? body.retryAfterSeconds : null;
  return typeof said === "number" && said > 0 ? Math.min(said * 1_000, LIMIT_WINDOW_MS) : LIMIT_WINDOW_MS;
}

/** `plain` ("The contract could not be read."), or, where the limit refused it,
 *  why and what follows. `press` is what the button beside it says, and `so`
 *  what is missing where the plain sentence cannot follow on. */
export function notReadWords(failure: ReadFailure, plain: string, press = "Try again", so = plain.charAt(0).toLowerCase() + plain.slice(1).replace(/\.$/u, "")): string {
  if (failure === "failed") return plain;
  return `Too much was asked of Venviewer in a short time, so ${so}. ${
    failure === "again soon" ? "This page tries again by itself in a minute." : `Wait a minute, then press ${press}.`}`;
}

const spread = (): number => LIMIT_SPREAD_MS[0] + Math.random() * (LIMIT_SPREAD_MS[1] - LIMIT_SPREAD_MS[0]);

/** Runs once, `afterMs` and a moment from now, and only while the page is being looked at. Hands back the way to let go of it. */
function onceAllowed(afterMs: number, run: () => void): () => void {
  let timer = 0;
  const wait = (ms: number): void => { timer = window.setTimeout(due, ms); };
  const onSight = (): void => {
    if (document.visibilityState !== "visible") return;
    document.removeEventListener("visibilitychange", onSight);
    // What the page reads anyway as somebody comes back to it goes first.
    wait(spread());
  };
  function due(): void {
    if (document.visibilityState === "visible") run();
    else document.addEventListener("visibilitychange", onSight);
  }
  wait(afterMs + spread());
  return () => {
    window.clearTimeout(timer);
    document.removeEventListener("visibilitychange", onSight);
  };
}

export interface AfterLimit {
  /** A read sets out: whatever was waited for is let go. */
  readonly setsOut: () => void;
  /** A read failed: how, and whether it is asked again by itself. */
  readonly failed: (error: unknown) => ReadFailure;
  /** The thing is known now, or nobody wants it any more. */
  readonly letGo: () => void;
}

/** One for each read that can be refused. `again` makes that read once more, and says so with `setsOut`. */
export function useAfterLimit(again: () => void): AfterLimit {
  const againRef = useRef(again);
  useEffect(() => { againRef.current = again; });
  const waiting = useRef<(() => void) | null>(null);
  // Whether the read about to set out, and then the one that is out, is the page's own second try.
  const due = useRef(false);
  const own = useRef(false);
  const letGo = useCallback((): void => {
    waiting.current?.();
    waiting.current = null;
  }, []);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; letGo(); };
  }, [letGo]);
  const setsOut = useCallback((): void => {
    letGo();
    own.current = due.current;
    due.current = false;
  }, [letGo]);
  const failed = useCallback((error: unknown): ReadFailure => {
    const left = limitLeftMs(error);
    if (left === null || !mounted.current) return "failed";
    if (own.current) return "limit";
    letGo();
    waiting.current = onceAllowed(left, () => {
      waiting.current = null;
      due.current = true;
      againRef.current();
    });
    return "again soon";
  }, [letGo]);
  return useMemo(() => ({ setsOut, failed, letGo }), [setsOut, failed, letGo]);
}
