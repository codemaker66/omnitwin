import type { ActionId } from "../../ports/studio-surface.js";
import { namesPieces, placesSomebody } from "../records/names.js";
import { furnished } from "./loaded.js";
import { asksOfWords, hasNobodysWork, hasOlderWork, hasUnsent, isAClients, isLocked, isOutOfReach, isOver, isOwed } from "./phase.js";
import type { SetAsideNote } from "../records/types.js";
import type { BridgeState } from "./state.js";

// ---------------------------------------------------------------------------
// What a person is offered: nothing that is known not to work. A press on
// anything that is not in this list is not taken, and one that the device
// then refuses says so.
// ---------------------------------------------------------------------------

/** Ids are not renewed while a record the bridge cannot read names pieces by them: every card would name a seat that no chair has. */
export const canRenew = (state: Pick<BridgeState, "names">): boolean => !state.names.some(namesPieces);

/** "Keep it as a new plan": in a room Studio furnishes, when the server has just said that one can be made and saved, when the copy can be made anew, and when nobody who has a place in the room would be left behind (4.5). */
export function canKeepAsNew(state: BridgeState): boolean {
  return state.newOpen === true && state.record !== null && furnished(state.record.about) && !state.names.some(placesSomebody) && state.copy?.digest !== null;
}

/**
 * Whether the plan can be sent to its venue now: in the state Saved, with something in the room, where the load has said
 * that this person may (6.1). Not from a page that is to be loaded again first, and so has not shown them all of it: a
 * newer version, notes, pieces it cannot show, or that words went. While a send is noted that nobody knows the end of,
 * there is no other.
 */
export const maySend = (state: BridgeState): boolean => canGo(state) && state.record?.about.canSend === "review" && state.record.sending === null;
/** The same for somebody whose plan is in no account: it goes with an enquiry, and is held up by none that went before. */
export const mayEnquire = (state: BridgeState): boolean => canGo(state) && state.record?.about.canSend === "enquiry" && state.record.about.class === "preview";
/** Its form opens while the last change is being saved too: the press waits for that, and the form says so. */
export const mayWriteToVenue = (state: BridgeState): boolean => mayEnquire(state.phase === "saving" ? { ...state, phase: "saved" } : state);

function canGo({ started, phase, readOnly, stopped, personGone, pressing, reload, record, copy }: BridgeState): boolean {
  return started && phase === "saved" && readOnly === null && stopped === null && !personGone && pressing === null && reload === null
    && record !== null && record.base !== null && copy !== null && copy.pieces > 0;
}

/** Whether the answer to that is worth asking for now. */
export function couldKeepAsNew(state: Pick<BridgeState, "phase" | "cause">): boolean {
  return isOutOfReach(state.cause) || state.cause === "sent";
}

/**
 * A new plan takes the copy as it is. Words known to have been taken out leave it first, at a reload; and of words in
 * doubt the person says first whether they stay, because the new plan's first save would send them (4.6).
 */
function newPlan(state: BridgeState): readonly ActionId[] {
  if (!canKeepAsNew(state) || state.reload === "removed") return [];
  return asksOfWords(state) ? ["words-stay", "words-go"] : ["keep-as-new-plan"];
}

/** While the venue has the plan. Whoever answers it there is led to where that is done, and only a plan of the venue's own is theirs to take back; the platform says who may do either. */
function withTheVenue({ record }: BridgeState): readonly ActionId[] {
  if (record === null || !record.about.canWithdraw) return [];
  if (record.about.reader !== "venue") return ["withdraw"];
  return isAClients(record) ? ["reply"] : ["reply", "withdraw"];
}

/** A plan of nobody's, in the browser that made it. The press waits for a save that is under way: what stood there and went with every change would be seen by everybody who draws. */
export function toAccount({ record, online, personGone, takes, stopped, notice, reload }: BridgeState): readonly ActionId[] {
  // A page that waits to be loaded again could be, on their way to the sign-in, and that way would be gone.
  if (record?.about.canClaim !== true || !online || personGone || takes !== null || reload !== null) return [];
  // Their sign-in had ended without a word, and the press has shown it.
  if (stopped?.cause === "signed-out") return notice?.kind === "not-in-account" ? ["sign-in"] : [];
  return stopped !== null && isOutOfReach(stopped.cause) ? [] : ["to-account"];
}

function forState(state: BridgeState): readonly ActionId[] {
  const asNew = newPlan(state);
  const { phase, cause, reason, record } = state;
  switch (phase) {
    case "opening": return [];
    case "saving": return [...(state.notice?.kind === "restored" && state.flight === null && record?.unanswered.length === 0 ? ["open-saved-version" as const] : []), ...toAccount(state)];
    case "saved":
    case "view-only":
      // The page stays for what only it has, and its person is gone: nothing else can be carried out.
      if (state.personGone) return ["sign-in"];
      if (isOwed(state)) return [];
      // Their own version comes back once it is known what became of every save: while the venue has the plan that cannot be asked.
      return [...(isLocked(state) && !isOver(state) ? withTheVenue(state) : []), ...toAccount(state), ...(canRestore(state) && !hasUnsent(state) ? ["restore" as const] : [])];
    case "changed-elsewhere":
      if (reason?.kind === "sign-in") return ["sign-in"];
      // Words that were taken out leave this copy at a reload, and nothing of it is sent before that. And no copy takes the place of a note that its page was not given: a change can put that right, and pressing again cannot.
      if (cause === "newer") return reason?.kind === "words-removed" || reason?.kind === "note-there" ? ["theirs"] : ["mine", "theirs"];
      return [...(record?.about.canWithdraw === true ? ["withdraw-and-keep" as const] : []), "show-sent-plan", ...asNew];
    case "not-saved": break;
  }
  switch (cause) {
    case "signed-out": return ["sign-in"];
    case "sign-in-or-not-found": return ["sign-in", ...asNew];
    // Work of nobody's that they have opened: it can be let go again, also while none of it can be kept.
    case "saving-not-open": return record?.personDecides === "opened" ? ["theirs"] : [];
    case "no-access":
    case "gone": return asNew;
    case "words-in-doubt": return ["words-stay", "words-go"];
    case "offline":
    case "unreachable": return ["retry"];
    case "refused": break;
    default: return [];
  }
  switch (reason?.kind) {
    case "earlier-planner": return ["continue-here", "open-earlier-planner"];
    case "not-furnished": return ["open-earlier-planner"];
    // Renewing them ends in a reload, and what only this tab holds would go with it.
    case "identity": return canRenew(state) && state.keptOn === "device" ? ["retry"] : [];
    case "document": return ["retry"];
    case "newer-document": return ["reload"];
    default: return [];
  }
}

/** The version set aside that the page speaks of and gives back: the last one that is no old news. */
export const lastAside = ({ record, pastAside }: BridgeState): SetAsideNote | undefined => record?.setAside.filter(({ id }) => id !== pastAside).at(-1);

/** One nobody could read is kept, and is not offered. */
function canRestore(state: BridgeState): boolean {
  const last = lastAside(state);
  return last !== undefined && last.why !== "unreadable";
}

/** A window that does not save, whose press the one that does has refused though nothing was changed here since. What that one knows comes with a reload, but for a choice between two versions, which is asked here already. */
const isBehind = ({ sender, send, copy, changed, record }: BridgeState): boolean => sender === "waiting" && !changed && record?.choice === null && send?.step === "stopped" && (send.why === "moved" || send.why === "words-removed") && send.press !== null && send.press.digest === (copy?.digest ?? null);

export function offered(state: BridgeState): readonly ActionId[] {
  if (!state.started || state.pressing !== null) return [];
  // Its records are gone, and with them all that a press goes by.
  if (state.reload === "fault") return ["reload"];
  const beside: ActionId[] = [];
  const { send } = state;
  // The plan itself stands as it was saved: it is the send that waits for them.
  if (send?.why === "signed-out") beside.push("sign-in");
  if ((state.reload !== null && state.reload !== "identity") || (send?.why === "failed" && send.unsaid) || isBehind(state)) beside.push("reload");
  // Nothing takes the place of work of their own: that is saved first.
  // A page that the device keeps nothing for has been refused it, and has to be loaded again first.
  if (hasNobodysWork(state) && !state.personGone && !hasUnsent(state) && !(state.reload === "held" && state.keptOn === "tab")) beside.push("bring-along");
  if (hasOlderWork(state)) beside.push("open-earlier-planner");
  if (state.beside.studioDraft) beside.push("open-device-draft");
  if (state.begunHere !== null && !state.personGone) {
    if (state.begunHere.other !== null) beside.push("open-begun");
    // Where this one is gone, to keep it as a new plan stands before that. Nobody is held to it: the work may be somebody else's, or done with.
    if (state.begunHere.at !== null) beside.push("new-plan");
  }
  return [...new Set([...forState(state), ...beside])];
}
