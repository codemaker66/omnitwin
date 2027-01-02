import { meaningOfSaveAnswer } from "./answers.js";
import { answeredBeside, afterwards, factsFrom, factsOf, lockChanged, otherTab, pageDid, pressFrom, readsOfEnquiry, signedIn, timerRang, tookOver, wasAsked } from "./around.js";
import { goesByItsNumbers, isWithdrawing, judgedWhileOpen, overtaken, readOnlyFor } from "./judging.js";
import { answeredLoad, asideAtOpening, lookedAtOpening, placedAtOpening, sawPlaced } from "./opening.js";
import { answeredClaim, answeredMake, answeredWithdraw, asideForPress, bringForPress, broughtForPress, chosen, findAside, foundAside, goToNewPlan, leaveIn, letGo, newPlanNamed, notReadForPress, placedForPress, pressReload, readForPress, renewed, reworded, sendMine, takeOut } from "./presses.js";
import { cameIn, comesIn, placesIt, setAsideFirst, wasPlaced } from "./comes-in.js";
import { couldBeShown } from "./loaded.js";
import { cannotRead, hasUnsent, isClosed, isOver, isUnderWay, isWhoseItIs, opensByItself, waitsForRead } from "./phase.js";
import { answeredSave, committed, fault, goOn, recorded, saveFrom, sawCopy } from "./saving.js";
import { answeredSend, changedSince, hasBeenThere, isBackSince, isSentSince, sendAsTold, sendForm, sendPassedOn, sendPressed, withoutEnded } from "./sending.js";
import { holdsGuests, isSent } from "../records/names.js";
import type { BridgeRecordV1, DeviceLook } from "../records/types.js";
import type { BridgeEffect, BridgeEvent, BridgeState, SaveAnswer } from "./state.js";
import { sends, Turn } from "./turn.js";

export { opened } from "./opening.js";
export { factsFrom, factsOf, pressFrom };

type Of<Type extends BridgeEvent["type"]> = Extract<BridgeEvent, { readonly type: Type }>;

/** Reads what stands on the device, and with it whatever another tab has put into the plan's own record since this one last looked. */
function seen(turn: Turn, look: DeviceLook, now: BridgeRecordV1): void {
  const { record: before, started, stopped } = turn.state;
  sawCopy(turn, look, now);
  const closed = readOnlyFor(now.about, null);
  if (closed !== null && (turn.state.readOnly === null || isClosed(turn.state))) turn.set({ readOnly: closed });
  const { send } = turn.state;
  if (isSentSince(send, now.about.reviewStatus) || isBackSince(send, before, now)) turn.set({ send: null });
  else if (send !== null && hasBeenThere(send, now.about.reviewStatus)) turn.set({ send: { ...send, why: "taken-back" } });
  if (!started) return;
  // What a reload was to do here, a page that opened has done: this one has it too.
  const { reload } = turn.state;
  // The older planner changes a piece under the same number.
  const other = now.base?.revision !== before?.base?.revision || now.base?.digest !== before?.base?.digest;
  if ((reload === "newer" && other) || (reload === "removed" && now.base?.removals !== before?.base?.removals) || (reload === "notes" && !couldBeShown(now))) turn.set({ reload: null });
  // Another tab has read that the plan is open again: this one, too, only has to be loaded again.
  if (turn.state.reload === null && isOver(turn.state)) turn.set({ reload: "opened" });
  else if (turn.state.reload === "opened" && !isOver(turn.state)) turn.set({ reload: null });
  // The tab that saves has read that the plan's notes can be shown to them now, or has saved over them: this one was read without them as well.
  if (turn.state.reload === null && couldBeShown(now) && !hasUnsent(turn.state)) turn.set({ reload: "notes" });
  // The words that stood in the way of the work are out.
  if (stopped?.reason?.kind === "words-removed" && now.base?.removals !== before?.base?.removals) turn.set({ stopped: null });
  // Another tab has brought in a version whose held pieces this page's Studio was never told of.
  if (now.base?.heldToken !== before?.base?.heldToken && now.base?.heldToken !== turn.state.pageToken) turn.set({ reload: "held" });
  // What this page said of the version it opened on is not said of the one that another tab has put there since.
  const said = turn.state.notice?.kind;
  if (other && (said === "brought-in" || said === "came-in" || said === "brought-back")) turn.set({ notice: null });
  // Whoever chose has gone on to another version. And where the question was whose this work is, there is no newer one.
  choosesNoMore(turn, !other && before !== null && before.choice !== null && !isWhoseItIs({ record: before }) && now.choice === null);
}

/**
 * They were asked which of two versions stands, and have taken their own change back: nothing of theirs is left to choose,
 * and the newer version is offered. The tab that sends writes it down, and by `isSettled` the others at the device have it.
 */
function choosesNoMore(turn: Turn, isSettled: boolean): void {
  const { record, scope, pressing, reload } = turn.state;
  if (record === null || scope === null || pressing !== null) return;
  if (hasUnsent(turn.state)) {
    // Loaded again, the page would ask the same: no reload brings the newer version in.
    if (record.choice !== null && reload === "newer") turn.set({ reload: null });
    return;
  }
  if (record.choice !== null) {
    if (!sends(turn)) return;
    const kept = { ...record, choice: null };
    turn.set({ record: kept });
    turn.emit({ type: "record", scope, record: kept });
  } else if (!isSettled) return;
  turn.set({ theirs: null, told: null, tookBack: true, reload: reload ?? "newer" });
}

/**
 * What a save's answer leads to goes into the plan's record on this device, and another tab may have written there since
 * this one last looked: words taken out, a version set aside, a question. So what stands there now is read first, and a
 * press under way still goes by what it found when it was made.
 */
function answeredOver(turn: Turn, look: DeviceLook, save: SaveAnswer): void {
  const { copy, changed, pressing, started } = turn.state;
  if (look.bridge.kind === "record") {
    seen(turn, look, look.bridge.record);
    if (pressing !== null) turn.set({ copy, changed });
  } else if (started && meaningOfSaveAnswer(save.answer, save.withToken).kind !== "lost") {
    fault(turn);
    return;
  }
  // With no answer the same request goes again: it was made while the record stood here, so it says nothing new.
  answeredSave(turn, save);
}

function looked(turn: Turn, event: Of<"looked">): void {
  const { why, look, beside, before, spareId } = event;
  turn.set({ beside, nobodys: before !== null });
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
      if (waits) {
        readForPress(turn, look, spareId);
        return;
      }
      if (look.bridge.kind === "record") seen(turn, look, look.bridge.record);
      judgedWhileOpen(turn, look, spareId);
      return;
    }
    case "mine":
      sendMine(turn, look, spareId);
      return;
    case "let-go":
      letGo(turn, look);
      return;
    case "restore":
      findAside(turn, look);
      return;
    case "bring":
      bringForPress(turn, look, before);
      return;
    case "words-stay":
      leaveIn(turn, look);
      return;
    case "words-go":
      takeOut(turn, look);
      return;
    case "send":
      if (look.bridge.kind === "record") seen(turn, look, look.bridge.record);
      saveFrom(turn, look, look.bridge.kind === "record" ? turn.state.record : null, spareId, null);
      return;
    case "took-over":
      tookOver(turn, look);
      return;
    case "comes-in":
      placesIt(turn, look, spareId);
      return;
    case "came-in":
      cameIn(turn, look);
      return;
    case "answered":
      if (event.save !== null) answeredOver(turn, look, event.save);
      return;
    case "peek":
      // A page whose own records are gone takes nothing from what another window has put there since.
      if (look.bridge.kind !== "record" || turn.state.reload === "fault") return;
      seen(turn, look, withoutEnded(turn, look.bridge.record));
      goOn(turn);
  }
}

/** What the tab that sends knows of the saving. Whether the platform has closed the plan each tab reads off the plan's record, and a page that was closed opens by its own reload. What its tables would be numbered is each page's own to say: it was asked of the signs it draws. */
function heardTold(turn: Turn, { readOnly, ...facts }: Of<"told">["facts"]): void {
  turn.timer("asked", null);
  // The tab that sends has that press. Where it worked the plan's record says so; put to sleep before either, that tab leaves it to this one.
  if (turn.state.passedOn && facts.notice?.kind === "not-in-account") turn.set({ takes: null, passedOn: false });
  const mine = cannotRead(turn.state) || turn.state.readOnly === "older-table-numbers" || readOnly === "older-table-numbers" || isClosed(turn.state) || isClosed({ readOnly });
  if (facts.made !== null && turn.state.goesAlong) {
    goToNewPlan(turn, facts.made);
    return;
  }
  // This page's own records are gone, whatever another tab has.
  if (turn.state.reload === "fault") return;
  if (facts.notice?.kind === "not-made") turn.set({ goesAlong: false });
  // What this page did as it opened is its own to say, until the person changes something here.
  const { notice } = turn.state;
  const own = notice !== null && ["brought-in", "brought-back", "not-brought-back", "loaded-again", "words-changed"].includes(notice.kind) ? notice : null;
  const { made: _theirs, ...said } = facts;
  turn.set({ ...said, send: sendAsTold(turn.state, { ...said, readOnly }), readOnly: mine ? turn.state.readOnly : readOnly, notice: facts.notice ?? own });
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
      turn.look("answered", { answer: event.answer, withToken: event.withToken });
      return;
    case "make":
      answeredMake(turn, event);
      return;
    case "withdraw":
      answeredWithdraw(turn, event);
      return;
    case "claim":
      answeredClaim(turn, event);
      return;
    case "send":
      answeredSend(turn, event);
      return;
    case "load":
      answeredLoad(turn, event, notReadForPress);
      return;
  }
}

/**
 * Whether a reload loses nothing: the work is on the device, every change of it has been read back, and nobody has to be
 * told first that a plan did not go to its venue, or that a version of theirs could not be set aside: the page that
 * opens would only try that again, and so on without end.
 */
function mayReload(state: BridgeState): boolean {
  return state.reload !== null && state.reload !== "fault" && state.reload !== "identity" && !(state.reload === "newer" && (!opensByItself(state) || hasUnsent(state)))
    && state.keptOn === "device" && !state.changed && state.flight === null && state.pressing === null && !isUnderWay(state.send) && state.send?.step !== "stopped" && state.notice?.kind !== "not-set-aside" && !state.ended;
}

function happened(turn: Turn, event: BridgeEvent): void {
  switch (event.type) {
    case "looked":
      looked(turn, event);
      return;
    case "committed":
      committed(turn, event);
      if (event.names.some(isSent)) changedSince(turn);
      // Who was written down here before somebody signed in is named only while they are not among the guests of this person.
      if (turn.state.nobodys && turn.state.started && turn.state.pressing === null && event.names.some(holdsGuests)) turn.look("peek");
      return;
    case "recorded":
      recorded(turn, event);
      return;
    case "placed":
      if (!turn.state.started) placedAtOpening(turn, event.as);
      else if (turn.state.pressing === "words-go") reworded(turn, event.as);
      else if (turn.state.pressing === "comes-in") wasPlaced(turn, event.as);
      else placedForPress(turn, event.as);
      return;
    case "set-aside":
      if (turn.state.started && turn.state.pressing === "comes-in") setAsideFirst(turn, event.mark, event.isAtRest);
      else if (turn.state.started) asideForPress(turn, event.id, event.mark);
      else asideAtOpening(turn, event.mark);
      return;
    case "found-aside":
      foundAside(turn, event.record);
      return;
    case "cleaned":
      turn.set({ landed: null, notice: event.places.pieces > 0 || event.places.event ? { kind: "words-changed", places: event.places } : null, reload: event.ok ? null : "removed" });
      turn.look("open");
      return;
    case "brought-along":
      broughtForPress(turn, event.ok);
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
    case "guests-stand":
      turn.set({ guests: event.guests });
      return;
    case "other-tab":
      otherTab(turn, event.names, event.cleared);
      if (event.names.some(isSent)) changedSince(turn);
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
    case "signs":
      // Said of what stands on the device now, which another tab may have written since this one last looked.
      turn.set({ signs: { said: event.signs, of: null } });
      turn.look("peek");
      return;
    case "idle":
      if (mayReload(turn.state) && !comesIn(turn)) pressReload(turn);
      return;
    case "reads-of-enquiry":
      readsOfEnquiry(turn);
      return;
    case "brought-back":
      // Changed meanwhile, in this page or in another: then it is met like any version that is newer than the one here.
      if (hasUnsent(turn.state) || turn.state.pressing !== null || isUnderWay(turn.state.send)) timerRang(turn, "state");
      // They have gone on with something that is not on the plan yet, and are not torn out of it.
      else if (!event.atRest) turn.set({ reload: turn.state.reload ?? "newer" });
      else pressReload(turn);
      return;
    case "not-brought-back": {
      const { notice } = turn.state, isItsOwn = notice?.kind === "not-brought-back";
      if (event.known === null) turn.set({ notice: isItsOwn ? null : notice });
      else if (notice === null || isItsOwn || notice.kind === "brought-in" || notice.kind === "came-in" || notice.kind === "brought-back") turn.set({ notice: { kind: "not-brought-back", known: event.known } });
      return;
    }
  }
}

/** Pure: the same state and event always give the same state and effects. */
export function step(state: BridgeState, event: BridgeEvent): { readonly state: BridgeState; readonly effects: readonly BridgeEffect[] } {
  if (state.ended) return { state, effects: [] };
  const turn = new Turn(state, event.at);
  happened(turn, event);
  goesByItsNumbers(turn);
  afterwards(turn);
  return turn.done();
}
