import { answeredBeside, afterwards, factsFrom, factsOf, lockChanged, otherTab, pageDid, pressFrom, signedIn, timerRang, tookOver, wasAsked } from "./around.js";
import { isWithdrawing, judgedWhileOpen, overtaken, readOnlyFor } from "./judging.js";
import { answeredLoad, asideAtOpening, lookedAtOpening, placedAtOpening, sawPlaced } from "./opening.js";
import { answeredMake, answeredWithdraw, asideForPress, chosen, findAside, foundAside, goToNewPlan, newPlanNamed, notReadForPress, placedForPress, pressReload, readForPress, renewed, reworded, sendMine } from "./presses.js";
import { cannotRead, isClosed, isOver, isUnderWay, waitsForRead } from "./phase.js";
import { answeredSave, committed, goOn, recorded, saveFrom, sawCopy } from "./saving.js";
import { answeredSend, isBackSince, isSentSince, sendAsTold, sendForm, sendPassedOn, sendPressed, withoutEnded } from "./sending.js";
import type { BridgeRecordV1, DeviceLook } from "../records/types.js";
import type { BridgeEffect, BridgeEvent, BridgeState } from "./state.js";
import { Turn } from "./turn.js";

export { opened } from "./opening.js";
export { factsFrom, factsOf, pressFrom };

type Of<Type extends BridgeEvent["type"]> = Extract<BridgeEvent, { readonly type: Type }>;

/** Reads what stands on the device, and with it whatever another tab has put into the plan's own record since this one last looked. */
function seen(turn: Turn, look: DeviceLook, now: BridgeRecordV1): void {
  const { record: before, started, stopped } = turn.state;
  sawCopy(turn, look, now);
  const closed = readOnlyFor(now.about, null);
  if (closed !== null && (turn.state.readOnly === null || isClosed(turn.state))) turn.set({ readOnly: closed });
  if (isSentSince(turn.state.send, now.about.reviewStatus) || isBackSince(turn.state.send, before, now)) turn.set({ send: null });
  if (!started) return;
  // What a reload was to do here, a page that opened has done: this one has it too.
  const { reload } = turn.state;
  if ((reload === "newer" && now.base?.revision !== before?.base?.revision) || (reload === "removed" && now.base?.removals !== before?.base?.removals)) turn.set({ reload: null });
  // Another tab has read that the plan is open again: this one, too, only has to be loaded again.
  if (turn.state.reload === null && isOver(turn.state)) turn.set({ reload: "opened" });
  else if (turn.state.reload === "opened" && !isOver(turn.state)) turn.set({ reload: null });
  // The words that stood in the way of the work are out, or another tab was told whether they stay.
  if ((stopped?.reason?.kind === "words-removed" && now.base?.removals !== before?.base?.removals) || (stopped?.cause === "words-in-doubt" && now.inDoubt.length === 0)) turn.set({ stopped: null });
  // Another tab has brought in a version whose held pieces this page's Studio was never told of.
  if (now.base?.heldToken !== before?.base?.heldToken && now.base?.heldToken !== turn.state.pageToken) turn.set({ reload: "held" });
}

function looked(turn: Turn, event: Of<"looked">): void {
  const { why, look, beside, spareId } = event;
  turn.set({ beside });
  switch (why) {
    case "open":
      lookedAtOpening(turn, event);
      return;
    case "placed":
      sawPlaced(turn, look);
      return;
    case "judge": {
      const { pressing } = turn.state;
      const waits = waitsForRead(turn.state);
      // What was read while the device sets a version aside is judged when that press is over: the choice was made of the version they were shown.
      if (pressing !== null && !isWithdrawing(pressing) && !waits) return;
      if (overtaken(turn, look)) return;
      if (waits) readForPress(turn, look, spareId);
      else judgedWhileOpen(turn, look, spareId);
      return;
    }
    case "mine":
      sendMine(turn, look, spareId);
      return;
    case "restore":
      findAside(turn, look);
      return;
    case "send":
      if (look.bridge.kind === "record") seen(turn, look, look.bridge.record);
      saveFrom(turn, look, look.bridge.kind === "record" ? look.bridge.record : null, spareId, null);
      return;
    case "took-over":
      tookOver(turn, look);
      return;
    case "peek":
      if (look.bridge.kind !== "record") return;
      seen(turn, look, withoutEnded(turn, look.bridge.record));
      goOn(turn);
  }
}

/** What the tab that sends knows of the saving. Whether the platform has closed the plan each tab reads off the plan's record, and a page that was closed opens by its own reload. */
function heardTold(turn: Turn, { readOnly, ...facts }: Of<"told">["facts"]): void {
  turn.timer("asked", null);
  const mine = cannotRead(turn.state) || isClosed(turn.state) || isClosed({ readOnly });
  if (facts.made !== null && turn.state.goesAlong) {
    goToNewPlan(turn, facts.made);
    return;
  }
  if (facts.notice?.kind === "not-made") turn.set({ goesAlong: false });
  // What this page did as it opened is its own to say, until the person changes something here.
  const { notice } = turn.state;
  const own = notice !== null && ["brought-in", "loaded-again", "words-changed"].includes(notice.kind) ? notice : null;
  const { made: _theirs, ...said } = facts;
  turn.set({ ...said, send: sendAsTold(turn.state.send, { ...said, readOnly }), readOnly: mine ? turn.state.readOnly : readOnly, notice: facts.notice ?? own });
  turn.look("peek");
}

function answered(turn: Turn, event: Of<"answered">): void {
  const { flight, side } = turn.state;
  if (side?.request === event.request) {
    answeredBeside(turn, event);
    return;
  }
  // An answer to a request that has been sent again since, or given up: what it says has been overtaken.
  if (flight?.request !== event.request) return;
  switch (flight.what) {
    case "save":
      answeredSave(turn, event);
      return;
    case "make":
      answeredMake(turn, event);
      return;
    case "withdraw":
      answeredWithdraw(turn, event);
      return;
    case "send":
      answeredSend(turn, event);
      return;
    case "load":
      answeredLoad(turn, event, notReadForPress);
      return;
  }
}

/** Whether a reload loses nothing: the work is on the device, every change of it has been read back, and nobody has to be told first that a plan did not go to its venue. */
function mayReload(state: BridgeState): boolean {
  return state.reload !== null && state.reload !== "fault" && state.reload !== "identity"
    && state.keptOn === "device" && !state.changed && state.flight === null && state.pressing === null && !isUnderWay(state.send) && state.send?.step !== "stopped" && !state.ended;
}

function happened(turn: Turn, event: BridgeEvent): void {
  switch (event.type) {
    case "looked":
      looked(turn, event);
      return;
    case "committed":
      committed(turn, event);
      return;
    case "recorded":
      recorded(turn, event);
      return;
    case "placed":
      if (!turn.state.started) placedAtOpening(turn, event.as);
      else if (turn.state.pressing === "words-go") reworded(turn, event.as);
      else placedForPress(turn, event.as);
      return;
    case "set-aside":
      if (turn.state.started) asideForPress(turn, event.id, event.mark);
      else asideAtOpening(turn, event.mark);
      return;
    case "found-aside":
      foundAside(turn, event.record);
      return;
    case "cleaned":
      turn.set({ landed: null, notice: event.pieces > 0 ? { kind: "words-changed", pieces: event.pieces } : null, reload: event.ok ? null : "removed" });
      turn.look("open");
      return;
    case "brought-along":
      turn.look("open");
      return;
    case "new-plan-named":
      newPlanNamed(turn, event.planId);
      return;
    case "renewed":
      renewed(turn, event.ok);
      return;
    case "timer":
      timerRang(turn, event.id);
      return;
    case "answered":
      answered(turn, event);
      return;
    case "page":
      pageDid(turn, event.what);
      return;
    case "sign-in":
      signedIn(turn, event.state);
      return;
    case "chosen":
      chosen(turn, event);
      return;
    case "send-form":
      sendForm(turn, event.open);
      return;
    case "send-pressed":
      sendPressed(turn, event);
      return;
    case "send-passed-on":
      sendPassedOn(turn, event.press);
      return;
    case "kept-on":
      turn.set({ keptOn: event.keptOn });
      return;
    case "other-tab":
      otherTab(turn, event.names, event.cleared);
      return;
    case "told":
      if (turn.state.sender === "waiting" && turn.state.started) heardTold(turn, event.facts);
      return;
    case "sender":
      lockChanged(turn, event.has);
      return;
    case "asked":
      wasAsked(turn);
      return;
    case "idle":
      if (mayReload(turn.state)) pressReload(turn);
      return;
  }
}

/** Pure: the same state and event always give the same state and effects. */
export function step(state: BridgeState, event: BridgeEvent): { readonly state: BridgeState; readonly effects: readonly BridgeEffect[] } {
  if (state.ended) return { state, effects: [] };
  const turn = new Turn(state, event.at);
  happened(turn, event);
  afterwards(turn);
  return turn.done();
}
