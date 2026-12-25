import type { SignInState, TimerId } from "../../ports/index.js";
import { NOBODY } from "../records/scope.js";
import { isSent } from "../records/names.js";
import type { DeviceLook } from "../records/types.js";
import { meaningOfLoadAnswer, readNewOpenAnswer, readStateAnswer } from "./answers.js";
import { couldKeepAsNew } from "./offered.js";
import { hasUnsent, isChoosing, isLocked, isOutOfReach, isOver, phaseOf } from "./phase.js";
import { due, fault, retryDue, saveNow, sawCopy, sendAgain, stop } from "./saving.js";
import type { BridgeEvent, BridgeState, TabFacts } from "./state.js";
import { TIMING } from "./timing.js";
import { askBeside, atRest, fly, sends, transmit, type Turn } from "./turn.js";

// ---------------------------------------------------------------------------
// What happens around the saving: the clock, the page, the sign-in, the other
// tabs at the same plan, and the question whether the plan has moved.
// ---------------------------------------------------------------------------

type Answered = Extract<BridgeEvent, { readonly type: "answered" }>;

export function answeredBeside(turn: Turn, event: Answered): void {
  const what = turn.state.side?.what;
  turn.set({ side: null });
  if (what === "new-open") turn.set({ newOpen: readNewOpenAnswer(event.answer) });
  else heardState(turn, event);
}

/** The state read (3.10). It says only that something differs: what differs is loaded, and judged like any other version. */
function heardState(turn: Turn, event: Answered): void {
  const { state } = turn;
  const data = readStateAnswer(event.answer);
  if (!state.started) {
    // Asked at opening when words were last taken out. Without an answer the copy opens as it is, and nothing of it is sent.
    turn.set(data === null ? { reload: "removed" } : { removal: { count: data.removals, notesAt: data.notesRemovedAt } });
    // Words were taken out again since the plan was read: what it holds now is read first.
    if (data !== null && data.removals !== state.read?.base.removals) fly(turn, "load");
    else turn.look("open");
    return;
  }
  // Asked before a press that is under way now. What differs is found again when that is done.
  if (state.pressing !== null) return;
  const { record, theirs, stopped, reload } = state;
  if (data === null) {
    // The plan is gone, or is not given to them any more. Nobody has to change something first to be told so.
    const meaning = meaningOfLoadAnswer(event.answer, event.withToken);
    if (meaning.kind === "denied" && isOutOfReach(meaning.cause) && atRest(state)) stop(turn, meaning.cause);
    return;
  }
  if (!atRest(state) || record === null || record.base === null) return;
  const known = isChoosing(state) && theirs !== null ? theirs : { base: record.base, about: record.about };
  // An answer that was a long way behind: what it says has been overtaken.
  if (data.revision < known.base.revision) return;
  const closing = data.access.viewReason !== known.about.viewReason;
  if (closing || data.revision !== known.base.revision || data.removals !== known.base.removals) {
    // With a reload waiting and nothing owed, a newer version is met when it comes. Whether the plan can be changed is said now.
    if (reload === null || reload === "opened" || closing || hasUnsent(state)) fly(turn, "load");
    return;
  }
  // It answers, so the plan is there and this person may read it; and it says whether saving is open.
  if (stopped === null) return;
  const { cause } = stopped;
  if (cause === "signed-out" || cause === "no-access" || cause === "gone" || cause === "sign-in-or-not-found" || (cause === "saving-not-open" && data.access.viewReason !== "saving-not-open")) sendAgain(turn);
}

/** Once a minute while the page is on screen: with nothing owed, while a choice stands, while the plan is with the venue, and while saving waits or is closed. */
function minute(turn: Turn): void {
  const { state } = turn;
  turn.timer("state", TIMING.stateEveryMs);
  if (!state.visible) return;
  // What this tab asked of the one that sends may not have reached it: a full device keeps no question.
  if (state.sender === "waiting" && (state.unchecked || hasUnsent(state))) turn.emit({ type: "ask-sender", action: "facts", about: null });
  if (!sends(turn) || !atRest(state)) return;
  // With no lock to be had each tab sends its own; what a closed one left owed is anybody's.
  if (state.stopped === null && hasUnsent(state) && !isChoosing(state) && !isLocked(state)) saveNow(turn);
  else askBeside(turn, "state");
}

export function timerRang(turn: Turn, id: TimerId): void {
  const { [id]: rang, ...timers } = turn.state.timers;
  if (rang === undefined) return;
  turn.set({ timers });
  switch (id) {
    case "quiet":
    case "latest":
      saveNow(turn);
      return;
    case "retry":
      retryDue(turn);
      return;
    case "state":
      minute(turn);
      return;
    case "saving-shown":
      turn.set({ silent: hasUnsent(turn.state) });
      return;
    case "sign-in": return;
  }
}

export function pageDid(turn: Turn, what: Extract<BridgeEvent, { readonly type: "page" }>["what"]): void {
  switch (what) {
    case "hidden":
      turn.set({ visible: false });
      return;
    case "offline":
      turn.set({ online: false });
      return;
    case "visible":
      turn.set({ visible: true });
      break;
    case "online":
      turn.set({ online: true });
      if (turn.state.flight?.waits === "turn") {
        retryDue(turn);
        return;
      }
      // A request that was out when the connection went may fail only now: its next turn comes soon.
      if (turn.state.flight !== null) turn.set({ flight: { ...turn.state.flight, waited: 0 } });
      break;
    case "restored": {
      const { side, started } = turn.state;
      // The browser froze this page and its requests with it. Nothing sent before that is waited for: it is sent again, and it may have arrived.
      turn.set({ side: null });
      const { flight } = turn.state;
      if (flight !== null && flight.request !== null) {
        turn.set({ flight: { ...flight, tries: flight.tries + 1 } });
        transmit(turn);
        return;
      }
      if (!started && side !== null) turn.look("open");
      break;
    }
  }
  if (turn.state.started && atRest(turn.state) && sends(turn)) askBeside(turn, "state");
}

/** The library's own word on who is signed in (3.1; rows 59 to 62). Loading and failing say nothing. */
export function signedIn(turn: Turn, now: SignInState): void {
  const { person, personGone, keptOn, stopped } = turn.state;
  if (now.kind === "loading" || now.kind === "failing" || turn.state.ended) return;
  const who = now.kind === "signed-in" ? now.personId : NOBODY;
  if (who === person) {
    // Their sign-in had ended, by the library's word or by the platform's alone: what waited for it goes now.
    if (!personGone && stopped?.cause !== "signed-out") return;
    turn.set({ personGone: false });
    sendAgain(turn);
    return;
  }
  // Work that only this tab holds would go with the page, and work nobody has sent waits for its own person.
  const owed = hasUnsent(turn.state) && turn.state.started;
  if (owed && (who === NOBODY || keptOn === "tab")) {
    turn.set({ personGone: true });
    return;
  }
  leaveFor(turn, who === NOBODY ? "nobody" : "itself");
}

function leaveFor(turn: Turn, as: "nobody" | "itself"): void {
  turn.set({ ended: true });
  turn.emit({ type: "reload", as });
}

/** After every event: a page whose person has gone, and whose last work has been answered for, is over. */
export function afterwards(turn: Turn): void {
  standsAlone(turn);
  // Another tab, loaded again since, has changed the plan: a lock that is over holds none of its work back here.
  if (isOver(turn.state) && hasUnsent(turn.state)) turn.set({ readOnly: null, reload: turn.state.reload === "opened" ? null : turn.state.reload });
  const { state } = turn;
  if (state.personGone && state.started && !state.ended && !hasUnsent(state)) leaveFor(turn, "nobody");
  const now = { ...state, ...phaseOf(state) };
  if (!couldKeepAsNew(now)) {
    if (state.newOpen !== null) turn.set({ newOpen: null });
  } else if (state.newOpen === null && sends(turn)) {
    askBeside(turn, "new-open");
  }
}

export function factsOf(state: BridgeState): TabFacts {
  const { stopped, paused, silent, lastLoss, unchecked, told, newOpen, readOnly, notice } = state;
  return { stopped, paused, silent, lastLoss, unchecked, told, newOpen, readOnly, notice };
}

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null;

/** What another tab said, or null for anything else: the text on a device may be a later bridge's, or no bridge's at all. */
export function factsFrom(said: unknown): TabFacts | null {
  if (!isObject(said)) return null;
  const { stopped, notice, told, paused, silent, lastLoss, unchecked, newOpen, readOnly } = said;
  const whole = (stopped === null || (isObject(stopped) && typeof stopped["cause"] === "string" && stopped["reason"] !== undefined))
    && (notice === null || (isObject(notice) && typeof notice["kind"] === "string")) && (told === null || isObject(told))
    && [paused, silent, unchecked].every((one) => typeof one === "boolean") && typeof lastLoss === "string" && newOpen !== undefined && readOnly !== undefined;
  return whole ? { stopped, notice, told, paused, silent, lastLoss, unchecked, newOpen, readOnly } as TabFacts : null;
}

export function otherTab(turn: Turn, names: readonly string[], cleared: boolean): void {
  if (cleared) {
    fault(turn);
    return;
  }
  if (turn.state.sender === "held") {
    // A page that opened may have taken out the words that stand in the way here: what it did is looked at now.
    if (turn.state.stopped?.reason?.kind === "words-removed") turn.look("peek");
    if (!names.some(isSent)) return;
    // While the plan is with the venue nobody changes it here: what stands there now is looked at before it is called theirs.
    if (isLocked(turn.state) && !isOver(turn.state)) {
      turn.look("peek");
      return;
    }
    turn.set({ changed: true });
    due(turn);
  } else {
    turn.look("peek");
  }
}

/** This tab has become the one that sends, and looks at what the one before it left. */
export function becameSender(turn: Turn): void {
  if (turn.state.sender === "waiting") sendsFromNow(turn, "held");
}

function sendsFromNow(turn: Turn, sender: "held" | "alone"): void {
  turn.set({ sender, stopped: null, paused: false, silent: false });
  if (turn.state.started && turn.state.flight === null) turn.look("took-over");
}

/** Work that the device would not keep is in this tab and nowhere else. No other tab can send it: this one does, and leaves the lock to the others. */
function standsAlone(turn: Turn): void {
  const { keptOn, sender } = turn.state;
  if (keptOn !== "tab" || sender === "alone") return;
  turn.emit({ type: "release" });
  if (sender === "waiting") sendsFromNow(turn, "alone");
  else turn.set({ sender: "alone" });
}

/** What was left owed is judged against the server first. With nothing owed there is nothing to ask. */
export function tookOver(turn: Turn, look: DeviceLook): void {
  if (look.bridge.kind !== "record") {
    fault(turn);
    return;
  }
  sawCopy(turn, look, look.bridge.record);
  if (hasUnsent(turn.state) || turn.state.unchecked) fly(turn, "load");
}
