import type { ActionId } from "../../ports/studio-surface.js";
import { namesPieces } from "../records/names.js";
import { furnished } from "./loaded.js";
import { hasUnsent } from "./phase.js";
import type { BridgeState } from "./state.js";

// ---------------------------------------------------------------------------
// What a person is offered. Nothing is, unless it can work: a press on
// anything that is not in this list is not taken.
// ---------------------------------------------------------------------------

/** Ids are not renewed while a record the bridge cannot read names pieces by them: every card would name a seat that no chair has. */
export const canRenew = (state: Pick<BridgeState, "names">): boolean => !state.names.some(namesPieces);

/** "Keep it as a new plan": in a room Studio furnishes, when the server has just said that one can be made and saved, and when the copy can be made anew (4.5). */
export function canKeepAsNew(state: BridgeState): boolean {
  return state.newOpen === true && state.record !== null && furnished(state.record.about) && canRenew(state) && state.copy?.digest !== null;
}

/** Whether the answer to that is worth asking for now. */
export function couldKeepAsNew(state: Pick<BridgeState, "phase" | "cause">): boolean {
  return state.cause === "gone" || state.cause === "no-access" || state.cause === "sign-in-or-not-found" || state.cause === "sent";
}

function forState(state: BridgeState): readonly ActionId[] {
  const asNew: readonly ActionId[] = canKeepAsNew(state) ? ["keep-as-new-plan"] : [];
  const { phase, cause, reason, record } = state;
  switch (phase) {
    case "opening": return [];
    case "saving": return state.notice?.kind === "restored" && state.flight === null && record?.unanswered.length === 0 ? ["open-saved-version"] : [];
    case "saved":
    case "view-only": return !hasUnsent(state) && canRestore(state) ? ["restore"] : [];
    case "changed-elsewhere":
      if (reason?.kind === "sign-in") return ["sign-in"];
      if (cause === "newer") return ["mine", "theirs"];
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
  if (state.reload !== null && state.reload !== "identity") beside.push("reload");
  if (state.beside.earlierPlanner) beside.push("open-earlier-planner");
  if (state.beside.studioDraft) beside.push("open-device-draft");
  return [...new Set([...forState(state), ...beside])];
}
