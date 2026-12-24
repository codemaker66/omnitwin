import { answeredBeside, afterwards, becameSender, factsFrom, factsOf, otherTab, pageDid, signedIn, timerRang, tookOver } from "./around.js";
import { judgedWhileOpen, overtaken, readOnlyFor } from "./judging.js";
import { answeredLoad, asideAtOpening, lookedAtOpening, placedAtOpening, sawPlaced } from "./opening.js";
import { answeredMake, answeredWithdraw, asideForPress, chosen, findAside, foundAside, notReadForPress, placedForPress, pressReload, readForPress, renewed, reworded, sendMine } from "./presses.js";
import { cannotRead, isClosed, isOver } from "./phase.js";
import { answeredSave, committed, goOn, recorded, saveFrom, sawCopy } from "./saving.js";
import type { BridgeEffect, BridgeEvent, BridgeState } from "./state.js";
import { Turn } from "./turn.js";

export { opened } from "./opening.js";
export { factsFrom, factsOf };

type Of<Type extends BridgeEvent["type"]> = Extract<BridgeEvent, { readonly type: Type }>;

function looked(turn: Turn, { why, look, beside, spareId }: Of<"looked">): void {
  turn.set({ beside });
  switch (why) {
    case "open":
      lookedAtOpening(turn, look, spareId);
      return;
    case "placed":
      sawPlaced(turn, look);
      return;
    case "judge":
      if (overtaken(turn, look)) return;
      if (turn.state.pressing === null || turn.state.pressing === "withdraw-and-keep") judgedWhileOpen(turn, look, spareId);
      else readForPress(turn, spareId);
      return;
    case "mine":
      sendMine(turn, look, spareId);
      return;
    case "restore":
      findAside(turn, look);
      return;
    case "send":
      saveFrom(turn, look, look.bridge.kind === "record" ? look.bridge.record : null, spareId, null);
      return;
    case "took-over":
      tookOver(turn, look);
      return;
    case "peek": {
      if (look.bridge.kind !== "record") return;
      sawCopy(turn, look, look.bridge.record);
      const closed = readOnlyFor(look.bridge.record.about, null);
      if (closed !== null && (turn.state.readOnly === null || isClosed(turn.state))) turn.set({ readOnly: closed });
      // The tab that sends has read that the plan is open again: this one, too, only has to be loaded again.
      if (turn.state.started && turn.state.reload === null && isOver(turn.state)) turn.set({ reload: "opened" });
      else if (turn.state.reload === "opened" && !isOver(turn.state)) turn.set({ reload: null });
      // Another tab has brought in a version whose held pieces this page's Studio was never told of.
      if (turn.state.started && look.bridge.record.base?.heldToken !== turn.state.pageToken) turn.set({ reload: "held" });
      goOn(turn);
    }
  }
}

/** What the tab that sends knows of the saving. Whether the platform has closed the plan each tab reads off the plan's record, and a page that was closed opens by its own reload. */
function heardTold(turn: Turn, { readOnly, ...facts }: Of<"told">["facts"]): void {
  const mine = cannotRead(turn.state) || isClosed(turn.state) || isClosed({ readOnly });
  turn.set({ ...facts, readOnly: mine ? turn.state.readOnly : readOnly });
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
    case "load":
      answeredLoad(turn, event, notReadForPress);
      return;
  }
}

/** Whether a reload loses nothing: the work is on the device, and every change of it has been read back. */
function mayReload(state: BridgeState): boolean {
  return state.reload !== null && state.reload !== "fault" && state.reload !== "identity"
    && state.keptOn === "device" && !state.changed && state.flight === null && state.pressing === null && !state.ended;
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
      recorded(turn, event.ok);
      return;
    case "placed":
      if (!turn.state.started) placedAtOpening(turn, event.as);
      else if (turn.state.pressing === "words-go") reworded(turn, event.as);
      else placedForPress(turn, event.as);
      return;
    case "set-aside":
      if (turn.state.started) asideForPress(turn, event.mark);
      else asideAtOpening(turn, event.mark);
      return;
    case "found-aside":
      foundAside(turn, event.record);
      return;
    case "cleaned":
      turn.set({ landed: null, notice: event.pieces > 0 ? { kind: "words-changed", pieces: event.pieces } : null, reload: event.ok ? null : "removed" });
      turn.look("open");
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
      chosen(turn, event.action, event.spareId);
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
      becameSender(turn);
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
