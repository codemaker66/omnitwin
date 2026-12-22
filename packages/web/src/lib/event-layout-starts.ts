// ---------------------------------------------------------------------------
// Where a press on "Start a layout for this event" is kept on this device, and
// when it leaves it. What a press holds, and how the next one is settled by
// it, is the screen's (components/editor/EventLinkedPlannerBootstrap.tsx);
// this module knows only whose a kept press is and when it began, and stays
// free of the planner and of the schemas so that the sign-out and the app's
// entry can call it.
//
// A kept press names an event, so it stays no longer than settling it needs:
// the screen removes it once the press is settled; signing out removes the
// person's own, as it does their unsaved layouts (components/auth/
// sign-out-layouts.tsx); and past its day it goes at the app's next start,
// whoever's it is (main.tsx). A session that only runs out leaves it, so the
// person who signs in again is never made a second layout.
// ---------------------------------------------------------------------------

const START_KEY_PREFIX = "venviewer.eventLayoutStart.";

/** How long a kept press is used, from when it first asked. */
export const EVENT_LAYOUT_START_KEPT_MS = 24 * 60 * 60_000;

/** What this module reads of a kept press. */
export interface KeptStart {
  readonly userId: string;
  /** When the press first asked (milliseconds since 1970). */
  readonly since: number;
}

export function eventLayoutStartKey(eventId: string, roomId: string): string {
  return `${START_KEY_PREFIX}${eventId}.${roomId}`;
}

/** This tab's copy of a kept press, for when the browser refuses to store it. */
const inThisTab = new Map<string, KeptStart>();
/** How often each person has signed out in this tab, since the page loaded. */
const signedOut = new Map<string, number>();

function isKeptStart(value: unknown): value is KeptStart {
  if (typeof value !== "object" || value === null) return false;
  return typeof Reflect.get(value, "userId") === "string" && Number.isFinite(Reflect.get(value, "since"));
}

/** Within a day either way: a clock set back does not make an old press new for long. */
const inItsDay = (start: KeptStart, nowMs: number): boolean => Math.abs(nowMs - start.since) < EVENT_LAYOUT_START_KEPT_MS;

function storedStart(key: string): KeptStart | null {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(key) ?? "null");
    return isKeptStart(value) ? value : null;
  } catch {
    return null;
  }
}

/** This person's press kept under the key and still in its day: as the browser stored it, and as this tab holds it where the browser refused to. */
export function readEventLayoutStart(key: string, userId: string): { readonly stored: unknown; readonly remembered: unknown } {
  const own = (start: KeptStart | null): KeptStart | null => (
    start !== null && start.userId === userId && inItsDay(start, Date.now()) ? start : null);
  return { stored: own(storedStart(key)), remembered: own(inThisTab.get(key) ?? null) };
}

export function keepEventLayoutStart(key: string, start: KeptStart): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(start));
    inThisTab.delete(key);
  } catch {
    // The browser refused: the copy in memory stands for this tab.
    inThisTab.set(key, start);
  }
}

export function forgetEventLayoutStart(key: string): void {
  inThisTab.delete(key);
  try {
    window.localStorage.removeItem(key);
  } catch {
    // The browser refuses its storage: nothing is kept there.
  }
}

/** Forgets every kept press that may not stay, and any that cannot be read as one. */
function forgetUnless(stays: (start: KeptStart) => boolean): void {
  for (const [key, start] of inThisTab) if (!stays(start)) inThisTab.delete(key);
  try {
    const keys: string[] = [];
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (key?.startsWith(START_KEY_PREFIX) === true) keys.push(key);
    }
    for (const key of keys) {
      const start = storedStart(key);
      if (start === null || !stays(start)) window.localStorage.removeItem(key);
    }
  } catch {
    // The browser refuses its storage: nothing is kept there.
  }
}

/** Forgets every press kept on this device past its day, whoever's it is: called as the app starts. */
export function forgetOldEventLayoutStarts(nowMs: number = Date.now()): void {
  forgetUnless((start) => inItsDay(start, nowMs));
}

/** Forgets every press this person's kept on this device, and ends the ones still under way in this tab: they are signing out. */
export function forgetEventLayoutStartsOf(userId: string): void {
  signedOut.set(userId, eventLayoutSignOutsOf(userId) + 1);
  forgetUnless((start) => start.userId !== userId);
}

/** How often this person has signed out in this tab: a press under way ends when it is no longer what it was at the press. */
export function eventLayoutSignOutsOf(userId: string): number {
  return signedOut.get(userId) ?? 0;
}
