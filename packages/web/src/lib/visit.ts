import { createContext } from "react";
import type { Location } from "react-router-dom";

// ---------------------------------------------------------------------------
// One visit to a page. A press on a link to a page that was open before is a
// new visit; Back and Forward lead to the visit itself again, and what the
// person left there (their place on the page, a half-written enquiry) belongs
// to it.
//
// Only the page is named, not the rest of its address: a page that writes a
// "#place" into it by itself keeps the key, and the visit is the same.
// ---------------------------------------------------------------------------

export const visitOf = ({ key, pathname }: Location): string => `${key} ${pathname}`;

/** The visit on the screen, for the page inside the app's frame; null outside it. */
export const VisitContext = createContext<string | null>(null);
