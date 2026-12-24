import type { ReadOnlyReason } from "../../ports/studio-surface.js";
import type { BridgeRecordV1, DeviceLook, PlanAbout } from "../records/types.js";
import { judge, type Verdict } from "./judge.js";
import { cannotRead, hasUnsent } from "./phase.js";
import { fault, saveFrom, sawCopy, stop } from "./saving.js";
import type { Loaded } from "./state.js";
import { fly, sends, type Turn } from "./turn.js";

// ---------------------------------------------------------------------------
// A version the server has just given, met while Studio runs (contract 3.10,
// 4.4, 4.5). Nothing of Studio's is written here: what only a reload can bring
// in waits for one.
// ---------------------------------------------------------------------------

/**
 * Why the plan can only be looked at, by what the load said and by what the plan itself forbids (3.4). The review
 * comes first. `clean` is the plan as it stands on the server; unsent work is never closed by what is in it, because
 * changing it is what saves it.
 */
export function readOnlyFor(about: PlanAbout, clean: { readonly pieces: number; readonly canShow: boolean } | null): ReadOnlyReason | null {
  const reason = about.viewReason;
  if (reason !== null && reason !== "saving-not-open" && reason !== "room-not-furnished") return reason;
  if (clean !== null) {
    if (!clean.canShow) return "refused-layout";
    if (clean.pieces > about.limits.pieces) return "too-many-pieces";
    // Adopted as it stands, its tables would be numbered anew.
    if (about.format === 1 && about.tableNumbering === "differs") return "older-table-numbers";
  }
  return reason === "saving-not-open" ? reason : null;
}

/**
 * A plan read before this device recorded a later version of it, as another tab's save is: what it says has been
 * overtaken, and the plan is read once more. The same again is how the platform now stands.
 */
export function overtaken(turn: Turn, look: DeviceLook): boolean {
  const { read, readAgainFor } = turn.state;
  const known = look.bridge.kind === "record" ? look.bridge.record.base?.revision ?? 0 : 0;
  if (read === null || read.base.revision >= known || readAgainFor === known) return false;
  turn.set({ read: null, readAgainFor: known });
  fly(turn, "load");
  return true;
}

/** The version a load gave is judged against the copy, and the record keeps what that settled. */
export function judged(turn: Turn, look: DeviceLook, read: Loaded): { readonly verdict: Verdict; readonly record: BridgeRecordV1 } {
  const kept = look.bridge.kind === "record" ? look.bridge.record : null;
  const { verdict, record } = judge(look.copy, kept, read, turn.state.landed);
  turn.set({ read: null, landed: null, unchecked: false });
  return { verdict, record };
}

/** Kept on the device, and in this state, when it is not what stands there already. */
export function keep(turn: Turn, look: DeviceLook, record: BridgeRecordV1): void {
  sawCopy(turn, look, record);
  const { scope } = turn.state;
  if (scope !== null && look.copy !== null && (look.bridge.kind !== "record" || JSON.stringify(look.bridge.record) !== JSON.stringify(record))) turn.emit({ type: "record", scope, record });
}

/** What the plan allows now. Work that was owed goes on at once when a lock has gone; a plan that was only looked at opens for changes after a reload (5.2). */
export function allow(turn: Turn, read: Loaded, look: DeviceLook, owed: boolean): ReadOnlyReason | null {
  const { readOnly } = turn.state;
  if (cannotRead(turn.state)) return readOnly;
  const now = readOnlyFor(read.about, hasUnsent(turn.state) || look.copy?.kind !== "document" ? null : { pieces: look.copy.pieces, canShow: true });
  if (now === null && readOnly !== null && !owed) turn.set({ reload: "opened" });
  else turn.set({ readOnly: now, reload: turn.state.reload === "opened" ? null : turn.state.reload });
  return now;
}

export function judgedWhileOpen(turn: Turn, look: DeviceLook, spareId: string): void {
  const { read } = turn.state;
  if (read === null) return;
  if (look.copy === null || look.copy.kind === "fault" || look.bridge.kind !== "record") {
    turn.set({ read: null });
    fault(turn);
    return;
  }
  const owed = hasUnsent(turn.state);
  const { verdict, record } = judged(turn, look, read);
  const removed = verdict.kind === "removed" || verdict.kind === "ask-after";
  keep(turn, look, record);
  turn.set({ stopped: null });
  const now = allow(turn, read, look, owed || turn.state.pressing === "withdraw-and-keep");
  if (turn.state.pressing === "withdraw-and-keep") turn.set({ pressing: null });
  if (removed) {
    // The words leave the device's records, and those are Studio's while it runs: at the next opening, before it starts.
    turn.set({ reload: "removed" });
    if (hasUnsent(turn.state)) stop(turn, "refused", { kind: "words-removed" });
    return;
  }
  if (verdict.kind === "same") {
    turn.timer("saving-shown", null);
    turn.set({ theirs: null, silent: false, told: null });
    if (record.base?.heldToken !== turn.state.pageToken) turn.set({ reload: "held" });
    return;
  }
  if (verdict.kind === "bring-in") {
    turn.set({ reload: "newer", theirs: null });
    return;
  }
  turn.set({ theirs: read });
  if (now === "saving-not-open") stop(turn, "saving-not-open");
  else if (now === null && verdict.kind !== "choose" && sends(turn)) saveFrom(turn, look, record, spareId, null);
  if (verdict.kind === "choose") turn.timer("saving-shown", null);
}
