import type { PlanPages } from "../../ports/studio-surface.js";
import { isToldOfIt } from "./diary-words.js";
import type { BridgeState } from "./state.js";
import { BEGIN_WORDS, DETAILS_WORDS, SHEET_WORDS } from "./words.js";

/** Where the web application has a page of a plan's: the browser's side knows, and the bridge's own code does not. */
interface Addresses { detailsAddress(planId: string): string; sheetAddress(planId: string): string; planAddress(planId: string, opensHere: boolean): string }

/**
 * The ways to what is no part of the plan and is never read here (6.9): the page where the venue is told what the room does not
 * show, open to whoever may read of the plan's event, and the setup sheet that the venue's crew works from, for its own people.
 * What the venue is told is an account's to tell: of a plan in none that page only says to save it to one, which its readers here,
 * the venue's people, neither can nor should.
 */
export function pagesOf(state: BridgeState, addresses: Addresses): PlanPages | null {
  if (state.record === null) return null;
  const { id, reader, class: standing } = state.record.about, isTold = isToldOfIt(state);
  const details = !isTold || standing === "preview" ? null : { address: addresses.detailsAddress(id), ...DETAILS_WORDS };
  const sheet = isTold && reader === "venue" ? { address: addresses.sheetAddress(id), words: SHEET_WORDS } : null;
  // Whoever was given a link to look at somebody's plan is not planning. Whoever's plan is gone, or is not theirs any more, still may.
  const anew = reader === "link" || !state.started || state.ended || state.personGone || state.stopped?.cause === "signed-out" ? null : { address: addresses.planAddress("new", true), words: BEGIN_WORDS.another };
  return details === null && sheet === null && anew === null ? null : { details, sheet, anew };
}
