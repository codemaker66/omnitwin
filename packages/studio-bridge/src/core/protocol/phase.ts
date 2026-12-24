import type { ReadOnlyReason } from "../../ports/studio-surface.js";
import type { BridgeState, Cause, Phase, Reason } from "./state.js";

// ---------------------------------------------------------------------------
// Which of the four states is the true one (contract 5.1).
//
// The state shown is never set anywhere: it is worked out here from what is
// known, after every event. So a claim and the facts it rests on cannot part.
// ---------------------------------------------------------------------------

export interface Shows { readonly phase: Phase; readonly cause: Cause | null; readonly reason: Reason | null }

const REVIEW: readonly (ReadOnlyReason | null)[] = ["sent", "in-review", "approved", "archived", "snapshot"];

/** Sent to the venue, or past it: the plan can be looked at and not changed. */
export const isLocked = (state: Pick<BridgeState, "readOnly">): boolean => REVIEW.includes(state.readOnly);

/** Closed by the platform, and not by what the plan holds or by what this page can read. */
export const isClosed = (state: Pick<BridgeState, "readOnly">): boolean => isLocked(state) || state.readOnly === "saving-not-open";

/** What the platform had closed it for is over, as the last load said, and the page has not been loaded again since. */
export const isOver = (state: Pick<BridgeState, "readOnly" | "record">): boolean => isClosed(state) && state.record?.about.viewReason === null;

/** This page cannot show or read the plan, so nothing opens it for changes but another page. */
export const cannotRead = (state: Pick<BridgeState, "readOnly">): boolean => state.readOnly === "refused-layout" || state.readOnly === "newer-document";

/** Work the server has not confirmed. By digest, and never by whether something was pressed. */
export function hasUnsent(state: Pick<BridgeState, "changed" | "record" | "copy">): boolean {
  const { record, copy } = state;
  if (state.changed || record === null || copy === null || copy.digest === null) return true;
  return record.unanswered.length > 0 || record.dropped.any || record.personDecides || copy.digest !== record.base?.digest;
}

/** A choice the person has not made. One that is on its way has been made, and is not known to have been carried out. */
export function isChoosing(state: Pick<BridgeState, "record" | "flight">): boolean {
  return state.record !== null && state.record.choice !== null && state.flight?.save?.chosen !== true;
}

export function phaseOf(state: BridgeState): Shows {
  if (!state.started) return { phase: "opening", cause: null, reason: null };
  if (state.stopped?.reason?.kind === "fault") return { phase: "not-saved", cause: "refused", reason: state.stopped.reason };
  // With its person gone nothing is sent, whatever else was in the way before.
  const stopped = state.personGone ? { cause: "signed-out" as const, reason: null } : state.stopped;
  const reason = stopped?.reason ?? null;
  // Nothing can be changed in a layout the room cannot show, so nothing of it is ever unsent.
  if (state.readOnly === "refused-layout") return { phase: "view-only", cause: null, reason: null };
  const choosing = isChoosing(state);
  if (choosing || hasUnsent(state)) {
    if (isLocked(state)) return { phase: "changed-elsewhere", cause: "sent", reason: stopped?.cause === "signed-out" ? { kind: "sign-in" } : null };
    // With saving closed no choice could be carried out, so none is shown.
    if (stopped?.cause === "saving-not-open") return { phase: "not-saved", cause: stopped.cause, reason };
    // "Keep mine" was pressed, and whether some words may stay is asked before it can be carried out.
    if (choosing && stopped?.cause !== "words-in-doubt") return { phase: "changed-elsewhere", cause: "newer", reason: stopped?.cause === "signed-out" ? { kind: "sign-in" } : reason };
  } else if (!state.unchecked) {
    return { phase: state.readOnly === null ? "saved" : "view-only", cause: null, reason: null };
  }
  if (stopped !== null) return { phase: "not-saved", cause: stopped.cause, reason };
  if (state.paused) return { phase: "not-saved", cause: "paused", reason: null };
  if (!state.online) return { phase: "not-saved", cause: "offline", reason: null };
  if (state.silent || state.unchecked) return { phase: "not-saved", cause: state.lastLoss, reason: null };
  return { phase: "saving", cause: null, reason: null };
}
