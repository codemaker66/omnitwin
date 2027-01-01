import type { EnquiryAsLeft } from "./FreshEnquiry.js";

// -----------------------------------------------------------------------------
// Where an enquiry waits while its page is off the screen (T-1064).
//
// The links beside the form open their page inside the app, so the browser has
// no page to give back with the form as it stood: Back builds a new one, which
// finds the enquiry here. It is kept by the visit (lib/visit.ts): the way back
// shows it, and a page opened anew begins empty, because on a shared screen the
// next person can be someone else. For the same reason it is kept no longer
// than the tour's form keeps its own (twin/enquiry-draft.ts), and in memory
// alone, never in storage.
// -----------------------------------------------------------------------------

/** How long it waits, from when the form went from the screen. */
const KEPT_MS = 10 * 60 * 1000;

export interface KeptEnquiry {
  /** Null until a form has been drawn. */
  enquiry: EnquiryAsLeft | null;
  /** When the form went from the screen; null while it is there. */
  leftAt: number | null;
}

/** By visit. A form that has stood at two ("/", then "/#enquire" by its own
 *  link) is one enquiry, found at both. */
const kept = new Map<string, KeptEnquiry>();

const isOver = ({ leftAt }: KeptEnquiry): boolean => leftAt !== null && Date.now() - leftAt >= KEPT_MS;

/** What a form that opens on this visit goes on with: the enquiry that was left there, or an empty one. */
export function enquiryAt(visit: string | null): KeptEnquiry {
  const found = visit === null ? undefined : kept.get(visit);
  return found === undefined || isOver(found) ? { enquiry: null, leftAt: null } : found;
}

/** Keeps an enquiry for this visit, and lets go of every one whose time is over. */
export function keepAt(visit: string, enquiry: KeptEnquiry): void {
  for (const [other, one] of kept) if (isOver(one)) kept.delete(other);
  kept.set(visit, enquiry);
}
