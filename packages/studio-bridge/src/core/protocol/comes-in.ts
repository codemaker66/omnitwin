import type { BridgeRecordV1, DeviceLook } from "../records/types.js";
import { couldComeIn } from "./judging.js";
import { newRecord } from "./loaded.js";
import { isLastSave, noteFor } from "./opening.js";
import { hasUnsent, isWithheld } from "./phase.js";
import { sawCopy } from "./saving.js";
import { fly, sends, type Turn } from "./turn.js";

// ---------------------------------------------------------------------------
// A version that was saved elsewhere comes into the page as it stands, with no
// reload (contract 3.10). Only while nothing here is unsent and Studio is at
// rest, and only where the page would not be another one for it. Whatever
// cannot come in like that is brought in by a reload, as before.
// ---------------------------------------------------------------------------

/** At rest, with a newer version waiting. Whether it is being brought in here, or will be; where not, the page has to be loaded again. */
export function comesIn(turn: Turn): boolean {
  const { reload, comes, record } = turn.state;
  // Whoever is not given the plan any more is shown no version of it that was read before: the page that is loaded again tells them how things are.
  if (reload !== "newer" || comes === null || record === null || isWithheld(turn.state)) return false;
  // It comes in through the tab that sends: another one's, or this one's as soon as somebody looks at it again.
  if (!sends(turn)) return true;
  // One that is newer still is known of by now: that one is read, and comes in.
  if (record.about.revision > comes.about.revision) {
    turn.set({ comes: null, reload: null });
    fly(turn, "load");
    return true;
  }
  turn.set({ pressing: "comes-in" });
  turn.look("comes-in");
  return true;
}

/** It does not come in here. What has to be done about it is done as if it had never been tried: a reload brings it in, once nothing stands in the way. */
function leaves(turn: Turn): void {
  const { aside, scope } = turn.state;
  if (aside?.kept === true && scope !== null) turn.emit({ type: "forget-aside", scope, id: aside.note.id });
  turn.set({ comes: null, pressing: null, aside: null });
  turn.look("peek");
}

/** The version takes the place of the copy as it stands now. This device's own last save is set aside first, as at an opening (3.8). */
export function placesIt(turn: Turn, look: DeviceLook, spareId: string): void {
  const { comes, scope, aside, record: known } = turn.state;
  if (scope === null || comes === null || known === null || look.bridge.kind !== "record" || look.bridge.record.base === null || look.copy?.kind !== "document") {
    leaves(turn);
    return;
  }
  const { record } = look.bridge, { base } = look.bridge.record;
  sawCopy(turn, look, record);
  // Another tab has brought it in meanwhile: there is nothing left for a reload to do.
  if (base.revision >= comes.base.revision) {
    turn.set({ reload: null });
    leaves(turn);
    return;
  }
  // Of this same version more may have been heard while it waited: that it was taken back, say, and can be changed now. Then the page is loaded again.
  const about = known.about.revision === comes.about.revision ? known.about : comes.about;
  // Changed meanwhile: that is not written over.
  if (hasUnsent(turn.state) || isWithheld(turn.state) || !couldComeIn(turn.state, { ...comes, about })) {
    leaves(turn);
    return;
  }
  const note = base.ownLastSave && aside === null ? noteFor(turn, spareId, "own-last-save") : null;
  if (note !== null) {
    turn.set({ aside: { note, kept: false, instead: record.setAside.filter(isLastSave).map((one) => one.id) } });
    turn.emit({ type: "set-aside", scope, note, version: "copy" });
    return;
  }
  const setAside = aside?.kept === true ? [...record.setAside.filter(({ id }) => !aside.instead.includes(id)), aside.note] : record.setAside;
  const next: BridgeRecordV1 = { ...newRecord(about, comes.base), setAside, fromNobody: record.fromNobody, sending: record.sending };
  turn.emit({ type: "place", placing: { scope, over: look.mark, put: { kind: "document", document: comes.document, savedAt: comes.base.savedAt }, record: next, orInTab: false } });
}

/** Set aside, or not: a copy that the platform has is in the plan's own history, and the newer version comes in all the same. */
export function setAsideFirst(turn: Turn, mark: string | null, isAtRest: boolean): void {
  const { aside, scope } = turn.state;
  if (aside !== null) turn.set({ aside: { ...aside, kept: mark !== null } });
  if (isAtRest) {
    turn.look("comes-in");
    return;
  }
  // That took a moment, and they have begun something since. It waits until they let go, and then it is tried anew.
  if (aside !== null && mark !== null && scope !== null) turn.emit({ type: "forget-aside", scope, id: aside.note.id });
  turn.set({ pressing: null, aside: null });
  // What they have changed meanwhile was not looked at: its time came and went while this was under way.
  turn.look("peek");
}

export function wasPlaced(turn: Turn, as: "placed" | "moved" | "refused"): void {
  if (as === "placed") turn.look("came-in");
  else leaves(turn);
}

/** The first look at it. Records that do not make the same document again are not worked on: the page that is loaded again says so. */
export function cameIn(turn: Turn, look: DeviceLook): void {
  const { comes, scope, aside } = turn.state;
  const isIt = comes !== null && look.bridge.kind === "record" && look.copy?.kind === "document" && look.copy.digest === comes.base.digest;
  if (look.bridge.kind === "record") sawCopy(turn, look, look.bridge.record);
  if (scope !== null && aside?.kept === true) for (const id of aside.instead) turn.emit({ type: "forget-aside", scope, id });
  turn.set({ comes: null, pressing: null, aside: null, theirs: null, told: null, silent: false });
  if (isIt) turn.set({ reload: null, notice: { kind: "came-in" } });
}
