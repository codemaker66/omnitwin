import { useSyncExternalStore } from "react";

// ---------------------------------------------------------------------------
// The link verdict for the planner's arrival (T-875)
//
// On a slow link the Grand Hall's arrival film, its end plate and the route
// start's early downloads of the hall's survey compete with the planner's own
// code for the same narrow line. index.html's Grand Hall boot branch judges
// the link once per page and writes the verdict on the root element as
// data-arrival-link: "pending" while it judges, then "light" or "full",
// firing ARRIVAL_LINK_EVENT on window as it settles. A light arrival keeps
// the poster and its light but plays no film, and the hall asks for its
// survey when its 3D view comes up; a full arrival is the arrival as it was.
//
// This module only reads that verdict. Wherever the boot branch did not run
// (tests, the other rooms, other routes, a client-side entry into the
// planner) the attribute is absent and the verdict reads "full", so nothing
// there changes.
// ---------------------------------------------------------------------------

export type ArrivalLink = "light" | "full" | "pending";
export type SettledArrivalLink = Exclude<ArrivalLink, "pending">;

/** Fired on window once, when index.html settles the verdict (its inline script names it too). */
export const ARRIVAL_LINK_EVENT = "vv:arrival-link";

/** The page's link verdict; an absent or unknown attribute reads "full". */
export function readArrivalLink(): ArrivalLink {
  if (typeof document === "undefined") return "full";
  const verdict = document.documentElement.dataset.arrivalLink;
  return verdict === "light" || verdict === "pending" ? verdict : "full";
}

/** Calls `listener` when the verdict settles; returns the unsubscribe. */
export function subscribeArrivalLink(listener: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  window.addEventListener(ARRIVAL_LINK_EVENT, listener);
  return () => { window.removeEventListener(ARRIVAL_LINK_EVENT, listener); };
}

function serverArrivalLink(): ArrivalLink {
  return "full";
}

/** The verdict as React state: re-renders when a pending verdict settles. */
export function useArrivalLink(): ArrivalLink {
  return useSyncExternalStore(subscribeArrivalLink, readArrivalLink, serverArrivalLink);
}

/** Resolves with the settled verdict: at once unless it is still pending, else when it settles. */
export function whenArrivalLinkSettled(): Promise<SettledArrivalLink> {
  const now = readArrivalLink();
  if (now !== "pending") return Promise.resolve(now);
  return new Promise((resolve) => {
    const stop = subscribeArrivalLink(() => {
      const next = readArrivalLink();
      if (next === "pending") return;
      stop();
      resolve(next);
    });
  });
}

/**
 * Whether the engine is Blink, by the Chromium brand every Blink browser lists in
 * navigator.userAgentData (as the planner's inline preload script tells them
 * apart, home-route-preload-plugin.ts). False where userAgentData is missing:
 * Safari, Firefox, and Blink on an insecure origin.
 */
export function isChromium(): boolean {
  if (typeof navigator === "undefined") return false;
  const data: unknown = Reflect.get(navigator, "userAgentData");
  if (typeof data !== "object" || data === null) return false;
  const brands: unknown = Reflect.get(data, "brands");
  if (!Array.isArray(brands)) return false;
  const list: readonly unknown[] = brands;
  return list.some((entry) => typeof entry === "object" && entry !== null && Reflect.get(entry, "brand") === "Chromium");
}
