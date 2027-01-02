import type { ReadOnlyReason } from "../../ports/studio-surface.js";
import { holdsGuests } from "../records/names.js";
import type { BridgeRecordV1, PlanAbout } from "../records/types.js";
import type { BridgeState, Cause, Phase, Reason, SendState } from "./state.js";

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

/** Words of this copy may have been taken out of the plan for privacy, and the person has not said yet whether they stay. Until then the plan takes no change, and nothing of it is sent (4.6). */
export const asksOfWords = ({ record }: Pick<BridgeState, "record">): boolean => record !== null && record.inDoubt.length > 0;

/** Whether there is anything in the plan that a new one would not have. */
export const holdsAnything = (copy: BridgeState["copy"]): boolean => copy !== null && (copy.pieces > 0 || copy.event !== "none");

/** Work the server has not confirmed. By digest, and never by whether something was pressed. */
export function hasUnsent(state: Pick<BridgeState, "changed" | "record" | "copy">): boolean {
  const { record, copy } = state;
  if (state.changed || record === null || copy === null || copy.digest === null) return true;
  return record.unanswered.length > 0 || record.dropped.any || record.personDecides !== false || copy.digest !== record.base?.digest;
}

/**
 * Whether the older planner keeps work on this plan here that it would open for this person. What stands under nobody's
 * name counts only while the plan is a visitor's: once it has an owner that planner no longer opens it, and at a shared
 * computer it may be a stranger's.
 */
export function hasOlderWork({ beside, record }: Pick<BridgeState, "beside" | "record">): boolean {
  return beside.olderOwn || (beside.olderNobodys && record?.about.class === "preview");
}

/** Whether this person is told of the work that stands here from when nobody was signed in. Somebody who is not given the plan is told nothing of it. */
export function hasNobodysWork({ nobodys, stopped }: Pick<BridgeState, "nobodys" | "stopped">): boolean {
  return nobodys && !isOutOfReach(stopped?.cause ?? null);
}

/** What only this tab has, and goes with it: work the server has not confirmed, or a record that is never sent. Guests who are all with the plan are neither. */
export function goesWithTheTab(state: Pick<BridgeState, "keptOn" | "onlyHere" | "guests" | "changed" | "record" | "copy">): boolean {
  return state.keptOn === "tab" && (state.onlyHere.some((name) => !(state.guests.isKept && holdsGuests(name))) || hasUnsent(state));
}

/**
 * What the person is told is theirs and not the platform's. While the plan is with the venue no save can land, so one
 * that nobody has answered is not work that waits: what differs on screen is. It is settled once the plan is open again.
 * With a later version there, that save may be the one that was sent, and this screen is not it.
 */
export function isOwed(state: Pick<BridgeState, "changed" | "record" | "copy" | "readOnly">): boolean {
  const { record, copy } = state;
  if (!isLocked(state) || state.changed || record === null || copy === null) return hasUnsent(state);
  return record.personDecides !== false || copy.digest !== record.base?.digest || (record.unanswered.length > 0 && record.about.revision !== record.base.revision);
}

/** A choice the person has not made. One that is on its way has been made, and is not known to have been carried out. */
export function isChoosing(state: Pick<BridgeState, "record" | "flight">): boolean {
  return state.record !== null && state.record.choice !== null && state.flight?.save?.chosen !== true;
}

/** For whoever is shown everything of the plan. One that the earlier planner keeps has no versions that this one can show. */
export function mayLookBack(state: BridgeState): boolean {
  const { started, ended, record } = state;
  return started && !ended && record !== null && record.base !== null && record.base.withheld.length === 0
    && record.about.reader !== "link" && record.about.format === 2 && !isWithheld(state);
}

/** A newer version than the one on this page is known of, and this page has not opened it. */
export const isBehind = ({ record, reload }: Pick<BridgeState, "record" | "reload">): boolean =>
  reload === "newer" || (record !== null && record.base !== null && record.about.revision > record.base.revision);

/** The venue's own people, and the platform's. */
export const isOfTheVenue = ({ record }: Pick<BridgeState, "record">): boolean => record !== null && ["venue", "platform"].includes(record.about.reader);

/** To somebody of the venue's, a plan that is neither theirs nor the venue's own. They answer it: taking it back is for whoever has it. */
export const isAClients = ({ about }: Pick<BridgeRecordV1, "about">): boolean => about.reader === "venue" && !about.canShare;

/** The choice is about the version that the work was made from. Nothing was changed elsewhere: the work was made here with nobody signed in, and they are asked whether it is saved. */
export function isWhoseItIs({ record }: Pick<BridgeState, "record">): boolean {
  return record?.personDecides === "opened" && record.choice !== null && record.choice.revision === record.base?.revision && record.choice.digest === record.base.digest;
}

/** A press that asks for the saved version, and does not have it yet. Every other press, and this one from then on, goes by what it found when it was made. */
export function waitsForRead({ pressing, theirs, aside }: Pick<BridgeState, "pressing" | "theirs" | "aside">): boolean {
  return (pressing === "theirs" || pressing === "open-saved-version" || pressing === "show-sent-plan") && theirs === null && aside === null;
}

/** A press of "Send it now" that has not come to its end: the plan may leave, or has left and is not known to have come. */
export const isUnderWay = (send: SendState | null): send is SendState & { readonly step: "passing-on" | "saving-first" | "sending" } =>
  send !== null && ["passing-on", "saving-first", "sending"].includes(send.step);

/** A send that is noted here, or was on its way from this page, and that nobody asks for any more: the plan says what became of it. */
export const isLeftOver = ({ record, send }: Pick<BridgeState, "record" | "send">): boolean =>
  (record !== null && record.sending !== null && !isUnderWay(send)) || send?.step === "sending";

/** A plan is its planner's again here because the venue has answered. */
export const isAnswered = (status: PlanAbout["reviewStatus"]): boolean => status === "changes_requested" || status === "rejected";

/** Somebody who has only the plan's link is told that the venue has answered, and neither when nor what it wrote. */
export const isToldLittle = ({ about }: BridgeRecordV1): boolean => about.reader === "link";

/** The venue's answer that the plan's record tells of, where this page has not read what the venue wrote with it. */
export function unreadAnswer({ record, answer }: Pick<BridgeState, "record" | "answer">): string | null {
  if (record === null || isToldLittle(record)) return null;
  const { reviewStatus, answeredAt } = record.about;
  return !isAnswered(reviewStatus) || (answer?.status === reviewStatus && answer.at === answeredAt) ? null : `${reviewStatus} ${answeredAt ?? ""}`;
}

/**
 * A newer version opens here by itself once nothing is under way any more. Not where a reload could lose something, nor where
 * the person has to do something first: whoever has taken their own change back was asked which version stands, and sees theirs until they say so.
 */
export function opensByItself(state: Pick<BridgeState, "tookBack" | "keptOn">): boolean {
  return !state.tookBack && state.keptOn === "device";
}

/** The platform does not give this person the plan (rows 57 and 58). What it said of the plan before that says nothing now. */
export function isOutOfReach(cause: Cause | null): boolean {
  return cause === "gone" || cause === "no-access" || cause === "sign-in-or-not-found";
}

/** What was written to its planner is not for whoever sits here now: their sign-in has ended, by the library's word or by the platform's, or they are not given the plan. */
export const isWithheld = ({ personGone, stopped }: Pick<BridgeState, "personGone" | "stopped">): boolean =>
  personGone || (stopped !== null && (stopped.cause === "signed-out" || isOutOfReach(stopped.cause)));

export function phaseOf(state: BridgeState): Shows {
  if (!state.started) return { phase: "opening", cause: null, reason: null };
  if (state.stopped?.reason?.kind === "fault") return { phase: "not-saved", cause: "refused", reason: state.stopped.reason };
  // With its person gone nothing is sent, whatever else was in the way before.
  const stopped = state.personGone ? { cause: "signed-out" as const, reason: null } : state.stopped;
  const reason = stopped?.reason ?? null;
  // Nothing can be changed in a layout the room cannot show, so nothing of it is ever unsent.
  if (state.readOnly === "refused-layout") return { phase: "view-only", cause: null, reason: null };
  const choosing = isChoosing(state);
  // Whoever is gone answers nothing, and neither does a page that cannot read the plan.
  const asks = asksOfWords(state) && !isLocked(state) && !cannotRead(state) && stopped?.cause !== "signed-out";
  if (choosing || asks || isOwed(state)) {
    // Out of their reach, no choice could be carried out, so none is shown.
    if (stopped !== null && isOutOfReach(stopped.cause)) return { phase: "not-saved", cause: stopped.cause, reason };
    if (isLocked(state)) return { phase: "changed-elsewhere", cause: "sent", reason: stopped?.cause === "signed-out" ? { kind: "sign-in" } : null };
    // Before anything else is asked or done with this copy: a choice between two versions is made of what is left in it.
    if (asks) return { phase: "not-saved", cause: "words-in-doubt", reason: null };
    // With saving closed no choice could be carried out either.
    if (stopped?.cause === "saving-not-open") return { phase: "not-saved", cause: stopped.cause, reason };
    if (choosing) return { phase: "changed-elsewhere", cause: "newer", reason: stopped?.cause === "signed-out" ? { kind: "sign-in" } : reason };
  } else if (!state.unchecked) {
    // The platform does not have the plan any more, so nothing on this screen is saved there, whoever made it. And a page whose records here are gone cannot say what is.
    if (stopped !== null && (stopped.cause !== "no-access" || state.reload === "fault") && isOutOfReach(stopped.cause)) return { phase: "not-saved", cause: stopped.cause, reason };
    return { phase: state.readOnly === null ? "saved" : "view-only", cause: null, reason: null };
  }
  if (stopped !== null) return { phase: "not-saved", cause: stopped.cause, reason };
  if (state.paused) return { phase: "not-saved", cause: "paused", reason: null };
  if (!state.online) return { phase: "not-saved", cause: "offline", reason: null };
  if (state.silent || state.unchecked) return { phase: "not-saved", cause: state.lastLoss, reason: null };
  return { phase: "saving", cause: null, reason: null };
}
