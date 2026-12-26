import type { ActionId } from "../../ports/studio-surface.js";
import { namesPieces } from "../records/names.js";
import { furnished } from "./loaded.js";
import { hasOlderWork, hasUnsent, isLocked, isOutOfReach, isOver } from "./phase.js";
import type { BridgeState } from "./state.js";

// ---------------------------------------------------------------------------
// What a person is offered: nothing that is known not to work. A press on
// anything that is not in this list is not taken, and one that the device
// then refuses says so.
// ---------------------------------------------------------------------------

/** Ids are not renewed while a record the bridge cannot read names pieces by them: every card would name a seat that no chair has. */
export const canRenew = (state: Pick<BridgeState, "names">): boolean => !state.names.some(namesPieces);

/** "Keep it as a new plan": in a room Studio furnishes, when the server has just said that one can be made and saved, and when the copy can be made anew (4.5). */
export function canKeepAsNew(state: BridgeState): boolean {
  return state.newOpen === true && state.record !== null && furnished(state.record.about) && canRenew(state) && state.copy?.digest !== null;
}

/**
 * Whether the plan can be sent to its venue now: in the state Saved, with something in the room, where the load has said
 * that this person may (6.1). While a send is noted that nobody knows the end of, there is no other.
 */
export function maySend(state: BridgeState): boolean {
  const { started, phase, readOnly, stopped, personGone, pressing, reload, record, copy } = state;
  return started && phase === "saved" && readOnly === null && stopped === null && !personGone && pressing === null && reload !== "newer" && reload !== "removed"
    && record !== null && record.base !== null && record.about.canSend === "review" && record.sending === null && copy !== null && copy.pieces > 0;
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
  return (state.record?.inDoubt.length ?? 0) > 0 ? ["words-stay", "words-go"] : ["keep-as-new-plan"];
}

function forState(state: BridgeState): readonly ActionId[] {
  const asNew = newPlan(state);
  const { phase, cause, reason, record } = state;
  switch (phase) {
    case "opening": return [];
    case "saving": return state.notice?.kind === "restored" && state.flight === null && record?.unanswered.length === 0 ? ["open-saved-version"] : [];
    case "saved":
    case "view-only":
      // The page stays for what only it has, and its person is gone: nothing else can be carried out.
      if (state.personGone) return ["sign-in"];
      if (hasUnsent(state)) return [];
      return [...(isLocked(state) && !isOver(state) && record?.about.canWithdraw === true ? ["withdraw" as const] : []), ...(canRestore(state) ? ["restore" as const] : [])];
    case "changed-elsewhere":
      if (reason?.kind === "sign-in") return ["sign-in"];
      // Words that were taken out leave this copy at a reload, and nothing of it is sent before that.
      if (cause === "newer") return reason?.kind === "words-removed" ? ["theirs"] : ["mine", "theirs"];
      return [...(record?.about.canWithdraw === true ? ["withdraw-and-keep" as const] : []), "show-sent-plan", ...asNew];
    case "not-saved": break;
  }
  switch (cause) {
    case "signed-out": return ["sign-in"];
    case "sign-in-or-not-found": return ["sign-in", ...asNew];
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

/** The version that would come back is the one set aside last. One nobody could read is kept, and is not offered. */
function canRestore({ record }: BridgeState): boolean {
  const last = record?.setAside.at(-1);
  return last !== undefined && last.why !== "unreadable";
}

export function offered(state: BridgeState): readonly ActionId[] {
  if (!state.started || state.pressing !== null) return [];
  const beside: ActionId[] = [];
  const { send } = state;
  // The plan itself stands as it was saved: it is the send that waits for them.
  if (send?.why === "signed-out") beside.push("sign-in");
  if ((state.reload !== null && state.reload !== "identity") || (send?.why === "failed" && send.unsaid)) beside.push("reload");
  if (hasOlderWork(state)) beside.push("open-earlier-planner");
  if (state.beside.studioDraft) beside.push("open-device-draft");
  return [...new Set([...forState(state), ...beside])];
}
