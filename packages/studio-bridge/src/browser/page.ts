import type { PagePort } from "../ports/index.js";
import { addressOf, detailsAddressOf, planAddressOf, sheetAddressOf, viewAddressOf, wholeAddressOf } from "./addresses.js";

type PageEvent = Parameters<PagePort["on"]>[0];

/** A window, as far as this adapter uses it. */
export interface PageWindow {
  readonly document: { readonly visibilityState: DocumentVisibilityState } & EventTarget;
  readonly navigator: { readonly onLine: boolean; readonly storage?: { persist?(): Promise<boolean> } };
  readonly location: { readonly href: string; assign(address: string): void; reload(): void };
  readonly history: { readonly state: unknown; replaceState(state: unknown, unused: string, address: string): void };
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
}

/**
 * How a page is left. Studio's opening can hand its own, which frees the line first and says what is going on. `go` leaves at once;
 * `to` is where it goes, or null for this page once more.
 */
export type Leave = (go: () => void, to: string | null) => void;

/** The browser's own question before a page with unkept work goes. Its words are the browser's. */
function question(event: Event): void {
  event.preventDefault();
  // Browsers from before 2024 ask only for this.
  Object.assign(event, { returnValue: true });
}

export function browserPage(page: PageWindow, leave: Leave = (go) => { go(); }): Omit<PagePort, "savesFile" | "canSendFile" | "sendsFile"> {
  let asks = false;
  const visible = (): boolean => page.document.visibilityState === "visible";
  /** Where each event is heard, and whether what was heard is it. */
  const heardAt: Readonly<Record<PageEvent, readonly (readonly [EventTarget | PageWindow, string, (event: Event) => boolean])[]>> = {
    visible: [[page.document, "visibilitychange", visible]],
    // A page that is going need not say that it is hidden first.
    hidden: [[page.document, "visibilitychange", () => !visible()], [page, "pagehide", visible]],
    online: [[page, "online", () => true]],
    offline: [[page, "offline", () => true]],
    restored: [[page, "pageshow", (event) => "persisted" in event && event.persisted === true]],
  };
  return {
    visible,
    online: () => page.navigator.onLine,
    on: (event, listener) => {
      const stops = heardAt[event].map(([where, type, isIt]) => {
        const heard = (what: Event): void => { if (isIt(what)) listener(); };
        where.addEventListener(type, heard);
        return () => { where.removeEventListener(type, heard); };
      });
      return () => { for (const stop of stops) stop(); };
    },
    askBeforeLeaving: (ask) => {
      // Listened for only while it is needed: a page that listens is not kept ready for the person's way back.
      if (ask === asks) return;
      asks = ask;
      if (ask) page.addEventListener("beforeunload", question);
      else page.removeEventListener("beforeunload", question);
    },
    askToKeepStorage: () => {
      // The browser may ask the person, or decide by itself. Either answer changes nothing here.
      void page.navigator.storage?.persist?.().catch(() => false);
    },
    becomes: (planId) => { page.history.replaceState(page.history.state, "", addressOf({ kind: "plan", ref: planId }, page.location.href)); },
    reload: () => { leave(() => { page.location.reload(); }, null); },
    go: (to) => {
      const address = addressOf(to, page.location.href);
      leave(() => { page.location.assign(address); }, address);
    },
    viewAddress: (token) => viewAddressOf(token, page.location.href),
    wholeAddress: (ref) => wholeAddressOf(ref, page.location.href),
    planAddress: (planId, opensHere, actId) => planAddressOf(planId, opensHere, page.location.href, actId),
    detailsAddress: detailsAddressOf,
    sheetAddress: sheetAddressOf,
  };
}
