import { isPlannerEditable } from "@omnitwin/types";
import type { SignInState, TimerId } from "../../ports/index.js";
import { NOBODY } from "../records/scope.js";
import { isSent } from "../records/names.js";
import type { BridgeRecordV1, DeviceLook } from "../records/types.js";
import { meaningOfLoadAnswer, readNewOpenAnswer, readStateAnswer } from "./answers.js";
import { aboutOf, answerOf } from "./loaded.js";
import { couldKeepAsNew } from "./offered.js";
import { asksOfWords, cannotRead, goesWithTheTab, hasUnsent, isChoosing, isLeftOver, isLocked, isOutOfReach, isOver, isUnderWay, isWithheld, phaseOf, unreadAnswer } from "./phase.js";
import { due, fault, liftedByAChange, retryDue, saveNow, sawCopy, sendAgain, stop } from "./saving.js";
import { sendGoesOn, sendTimeOver } from "./sending.js";
import { takesIntoAccount } from "./presses.js";
import type { BridgeEvent, BridgeState, SendPress, TabFacts } from "./state.js";
import { TIMING } from "./timing.js";
import { askAgain, askBeside, askSender, atRest, fly, land, sends, type Turn } from "./turn.js";

// ---------------------------------------------------------------------------
// What happens around the saving: the clock, the page, the sign-in, the other
// tabs at the same plan, and the question whether the plan has moved.
// ---------------------------------------------------------------------------

type Answered = Extract<BridgeEvent, { readonly type: "answered" }>;

export function answeredBeside(turn: Turn, event: Answered): void {
  const what = turn.state.side?.what;
  turn.set({ side: null });
  if (what === "new-open") turn.set({ newOpen: readNewOpenAnswer(event.answer) });
  else if (what === "note") heardNote(turn, event);
  else if (what === "enquiry") heardOfEnquiry(turn, event);
  else heardState(turn, event);
  if (turn.state.enquiryWaits) readsOfEnquiry(turn);
}
/** The plan is read for what became of an enquiry, and nothing else of it is heard. One question at a time goes beside the plan's own: this one takes its turn. */
export function readsOfEnquiry(turn: Turn): void {
  const { started, online, side } = turn.state;
  const goes = started && online && !isWithheld(turn.state);
  turn.set({ enquiryWaits: goes && side !== null });
  if (goes) askBeside(turn, "enquiry");
}

/** The plan was read for the venue's answer alone: whatever else it says is met by the tab that sends. */
function heardNote(turn: Turn, event: Answered): void {
  const meaning = meaningOfLoadAnswer(event.answer, event.withToken);
  if (meaning.kind === "whole" || meaning.kind === "newer-document") turn.set({ answer: answerOf(meaning.envelope) });
}

/** The same for what became of an enquiry, and whether the plan takes another. Of a plan that has gone into an account the page reads all of it, once it learns that. */
function heardOfEnquiry(turn: Turn, event: Answered): void {
  const { record, scope } = turn.state;
  const meaning = meaningOfLoadAnswer(event.answer, event.withToken);
  if (record === null || scope === null || (meaning.kind !== "whole" && meaning.kind !== "newer-document") || meaning.envelope.plan.class !== record.about.class) return;
  const { name, canSend, enquiry } = aboutOf(meaning.envelope, null);
  const read: BridgeRecordV1 = { ...record, about: { ...record.about, name, canSend, enquiry } };
  turn.set({ record: read });
  if (sends(turn)) turn.emit({ type: "record", scope, record: read });
}

/** The plan's record tells of an answer that this page has not read. Another tab has, and leaves nobody's words on the device: so it is read here too. What this page has just read itself is put into the record next. */
function readsTheAnswer(turn: Turn): void {
  const { started, ended, visible, online, side, flight, read, noteAsked } = turn.state;
  const unread = unreadAnswer(turn.state);
  if (unread === null || unread === noteAsked || !started || ended || !visible || !online || side !== null || flight !== null || read !== null || isWithheld(turn.state)) return;
  turn.set({ noteAsked: unread });
  askBeside(turn, "note");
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
    // With nothing to save, an ended sign-in is told by the library. What the venue wrote does not wait for that.
    else if (meaning.kind === "denied") turn.set({ answer: null });
    return;
  }
  if (!atRest(state) || record === null || record.base === null) return;
  const known = isChoosing(state) && theirs !== null ? theirs : { base: record.base, about: record.about };
  // An answer that was a long way behind: what it says has been overtaken.
  if (data.revision < known.base.revision) return;
  // Opened with no word from the platform, and a press that failed has taken the place of the reading that was owed: it is owed still.
  if (state.unchecked) {
    fly(turn, "load");
    return;
  }
  // The venue's own people are never closed out, and what they may do with the plan changes with its review all the same. And another tab that opened on an older reading may have put on the device that the plan is open, or closed.
  const closing = data.access.viewReason !== known.about.viewReason || data.access.viewReason !== record.about.viewReason || data.reviewStatus !== known.about.reviewStatus
    // They have it back once more, with the same word and another note.
    || data.answeredAt !== known.about.answeredAt
    // It was taken back and sent once more since, from another device: the venue may have another version by now.
    || data.sentAt !== known.about.sentAt
    // It has gone into an account, or a link keeps it now, or keeps it no longer.
    || (data.removedAfterHours !== record.about.removedAfterHours && !cannotRead(state))
    // The same where a link or an enquiry kept it before and keeps it still; or the venue has begun to work with it. Of a plan that this page cannot read it says neither, and its record would never come to hold it.
    || (data.canClaim !== null && data.canClaim !== record.about.canClaim && !cannotRead(state))
    // The page says why it was not put in their account. The venue may have let go of it since, and another window of theirs put it there: this answer cannot tell that from the venue working with it still.
    || (state.notice?.kind === "not-in-account" && state.notice.isAtWork === true)
    // It was read by its link alone, and is theirs since: there may be notes to show them, and they may send it.
    || (record.about.reader === "link" && !data.access.withheld.includes("notes"));
  if (closing || data.revision !== known.base.revision || data.removals !== known.base.removals) {
    // With a reload waiting and nothing owed, a newer version is met when it comes. Whether the plan can be changed is said now;
    // and words that were taken out of it leave this page, also where the newer version is waiting for them to have read something.
    if (reload === null || reload === "opened" || closing || hasUnsent(state) || (reload === "newer" && data.removals !== known.base.removals)
      // The one that waits to come in is not the newest any more.
      || (state.comes !== null && data.revision !== state.comes.base.revision)) {
      fly(turn, "load");
      return;
    }
  }
  // It answers, so the plan is there and this person may read it; and it says whether saving is open.
  if (stopped === null) return;
  const { cause } = stopped;
  if (cause === "signed-out" || cause === "no-access" || cause === "gone" || cause === "sign-in-or-not-found" || (cause === "saving-not-open" && data.access.viewReason !== "saving-not-open")) sendAgain(turn);
}

/** Once a minute while the page is on screen: with nothing owed, while a choice stands or words are asked about, while the plan is with the venue, and while saving waits or is closed. */
function minute(turn: Turn): void {
  const { state } = turn;
  turn.timer("state", TIMING.stateEveryMs);
  if (!state.visible) return;
  turn.set({ noteAsked: null });
  askSender(turn);
  if (!sends(turn) || !atRest(state)) return;
  // With no lock to be had each tab sends its own; what a closed one left owed is anybody's.
  if (state.stopped === null && hasUnsent(state) && !isChoosing(state) && !isLocked(state) && !asksOfWords(state)) saveNow(turn);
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
    case "asked":
      // Nobody has answered. What the tab before it left owed is settled as after one that was closed.
      if (turn.state.sender !== "waiting" || !turn.state.visible || turn.state.scope === null) return;
      // With no records here it can save nothing, and in that place it would keep another tab from doing so. It only asks what became of the plan.
      if (turn.state.reload === "fault") {
        askBeside(turn, "state");
        return;
      }
      turn.set({ asksOnceItSends: true });
      turn.emit({ type: "hold", scope: turn.state.scope, take: true });
      return;
    case "send":
      sendTimeOver(turn);
      return;
    case "sign-in": return;
  }
}

export function pageDid(turn: Turn, what: Extract<BridgeEvent, { readonly type: "page" }>["what"]): void {
  switch (what) {
    case "hidden":
      turn.set({ visible: false });
      turn.timer("asked", null);
      // A press that no tab has answered is not carried out where nobody looks.
      if (turn.state.passedOn) turn.set({ takes: null, passedOn: false });
      return;
    case "offline":
      turn.set({ online: false });
      return;
    case "visible":
      looksAgain(turn);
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
      // It may have gone without a word that it was hidden.
      looksAgain(turn);
      // They had left this page. A press that waited here for something is not carried out hours later, for whoever sits here then.
      turn.set({ takes: null, passedOn: false });
      // The browser froze this page and its requests with it. Nothing sent before that is waited for: it is sent again, and it may have arrived.
      turn.set({ side: null });
      const { flight, send } = turn.state;
      if (flight !== null && flight.request !== null) {
        turn.set({ flight: { ...flight, tries: flight.tries + 1 }, send: flight.what === "send" && send !== null ? { ...send, unsaid: true } : send });
        askAgain(turn);
        return;
      }
      if (!started && side !== null) turn.look("open");
      break;
    }
  }
  if (!sends(turn)) turn.set({ asksOnceItSends: true });
  else if (turn.state.started && atRest(turn.state)) askBeside(turn, "state");
}

/** In line before it asks: a tab that lets it send must not find the line empty. What other tabs wrote while it slept may not have been said to it, so it reads what stands on the device. */
function looksAgain(turn: Turn): void {
  turn.set({ visible: true });
  standsInLine(turn);
  askSender(turn);
  if (turn.state.started) turn.look("peek");
}

/** The library's own word on who is signed in (3.1; rows 59 to 62). Loading and failing say nothing. */
export function signedIn(turn: Turn, now: SignInState): void {
  const { person, personGone, started, stopped } = turn.state;
  if (now.kind === "loading" || now.kind === "failing" || turn.state.ended) return;
  const who = now.kind === "signed-in" ? now.personId : NOBODY;
  if (who === person) {
    turn.set({ signedInSince: false, called: now.kind === "signed-in" ? now.name ?? null : null });
    // Their sign-in had ended, by the library's word or by the platform's alone: what waited for it goes now.
    if (!personGone && stopped?.cause !== "signed-out") return;
    turn.set({ personGone: false });
    sendAgain(turn);
    return;
  }
  // What only this page has was made with nobody signed in, and nobody's sign-in has ended: it goes on as it was.
  if (started && person === NOBODY && goesWithTheTab(turn.state)) {
    turn.set({ signedInSince: true });
    return;
  }
  // What only this tab has would go with the page, and work nobody has sent waits for its own person.
  if (started && (goesWithTheTab(turn.state) || (who === NOBODY && hasUnsent(turn.state)))) {
    turn.set({ personGone: true });
    return;
  }
  leaveFor(turn, who === NOBODY ? "nobody" : "itself");
}

function leaveFor(turn: Turn, as: "nobody" | "itself"): void {
  turn.set({ ended: true });
  turn.emit({ type: "reload", as });
}

/** What was said of a press, and is so no longer. */
function forgetsWhatIsOver(turn: Turn): void {
  const { notice, record, stopped } = turn.state;
  if (record === null) return;
  // Whether a withdrawal took is a thing of the send it was to take back. Once the plan is theirs again, or has gone to the venue another time, nothing is said of it any more.
  if (notice?.kind === "not-withdrawn" && (isPlannerEditable(record.about.reviewStatus) || record.about.sentAt !== notice.sentAt)) turn.set({ notice: null });
  // The venue works with the plan no more, by what has been read since: it can be put in an account.
  if (notice?.kind === "not-in-account" && notice.isAtWork === true && record.about.canClaim) turn.set({ notice: null });
  // By what has been read since it is in their account: another window of theirs has put it there.
  if (notice?.kind === "not-in-account" && record.about.class === "owned" && record.about.canShare && !(stopped !== null && isOutOfReach(stopped.cause))) turn.set({ notice: { kind: "in-account" } });
  // It was put in their account, and is gone, or is given to them no more: that is said, and no more.
  if (notice?.kind === "in-account" && stopped !== null && isOutOfReach(stopped.cause)) turn.set({ notice: null });
}

/** After every event: a page whose person has gone, or that was nobody's and has somebody to open for, is over once its last work has been answered for. */
export function afterwards(turn: Turn): void {
  forgetsWhatIsOver(turn);
  // What was refused does not stand here any more: another window has settled it.
  if (turn.state.stopped !== null && liftedByAChange(turn.state.stopped) && turn.state.started && phaseOf(turn.state).phase === "saved") turn.set({ stopped: null });
  standsAlone(turn);
  standsInLine(turn);
  // Another tab, loaded again since, has changed the plan or sends it: a lock that is over holds none of that back here.
  if (isOver(turn.state) && (hasUnsent(turn.state) || isUnderWay(turn.state.send))) turn.set({ readOnly: null, reload: turn.state.reload === "opened" ? null : turn.state.reload });
  const { state } = turn;
  if (state.personGone && state.started && !state.ended && !hasUnsent(state) && !goesWithTheTab(state)) leaveFor(turn, "nobody");
  if (state.signedInSince && state.started && !state.ended && !goesWithTheTab(state)) leaveFor(turn, "itself");
  const now = { ...state, ...phaseOf(state) };
  if (!couldKeepAsNew(now)) {
    if (state.newOpen !== null) turn.set({ newOpen: null });
  } else if (state.newOpen === null && sends(turn)) {
    askBeside(turn, "new-open");
  }
  takesIntoAccount(turn);
  sendGoesOn(turn);
  readsTheAnswer(turn);
}

export function factsOf(state: BridgeState): TabFacts {
  const { stopped, paused, silent, lastLoss, unchecked, told, newOpen, readOnly, notice, made, send } = state;
  // A form that is only open says nothing of the plan, and whether it is shut is each tab's own.
  return { stopped, paused, silent, lastLoss, unchecked, told, newOpen, readOnly, notice, made, send: send === null || send.step === "asking" ? null : { ...send, shut: false } };
}

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null;

/** What another tab said, or null for anything else: the text on a device may be a later bridge's, or no bridge's at all. */
export function factsFrom(said: unknown): TabFacts | null {
  if (!isObject(said)) return null;
  const { stopped, notice, told, paused, silent, lastLoss, unchecked, newOpen, readOnly, made, send = null } = said;
  const whole = (stopped === null || (isObject(stopped) && typeof stopped["cause"] === "string" && stopped["reason"] !== undefined))
    && (notice === null || (isObject(notice) && typeof notice["kind"] === "string")) && (told === null || isObject(told))
    && [paused, silent, unchecked].every((one) => typeof one === "boolean") && typeof lastLoss === "string" && newOpen !== undefined && readOnly !== undefined && (made === null || typeof made === "string")
    && (send === null || (isObject(send) && typeof send["step"] === "string" && (send["press"] === null || isObject(send["press"]))));
  return whole ? { stopped, notice, told, paused, silent, lastLoss, unchecked, newOpen, readOnly, made, send } as TabFacts : null;
}

/** A press of "Send it now" in another tab, or null for anything else. */
export function pressFrom(said: unknown): SendPress | null {
  if (!isObject(said) || !isObject(said["press"])) return null;
  const { key, name, digest, held, at } = said["press"];
  return typeof key === "string" && (name === null || typeof name === "string") && typeof digest === "string" && typeof held === "string" && typeof at === "string" && !Number.isNaN(Date.parse(at)) ? { key, name, digest, held, at } : null;
}

export function otherTab(turn: Turn, names: readonly string[], cleared: boolean): void {
  if (cleared) {
    fault(turn);
    return;
  }
  if (turn.state.sender === "held") {
    // A page that opened may have taken out the words that stand in the way here: what it did is looked at now.
    if (turn.state.stopped?.reason?.kind === "words-removed") turn.look("peek");
    // The bridge's own record counts as well: a tab that opened a moment ago may have written over what this one had asked its person.
    if (!names.some(isSent) && !names.includes("bridge")) return;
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

/** This tab has become the one that sends, and looks at what the one before it left; or it is that one no longer. */
export function lockChanged(turn: Turn, has: boolean): void {
  const { sender } = turn.state;
  if (has && sender === "waiting") sendsFromNow(turn, "held");
  else if (!has && sender === "held") {
    sendsNoMore(turn);
    askSender(turn);
  }
}

/** Another tab asks after the one that sends. One that nobody looks at, with nothing under way, lets it send: its own clock may be a slow one now, and it goes to the end of the line. */
export function wasAsked(turn: Turn): void {
  const { sender, scope, started, visible, pressing, flight, send } = turn.state;
  if (sender !== "held" || visible || !started || scope === null || pressing !== null || isUnderWay(send) || (flight !== null && flight.request !== null)) return;
  turn.emit({ type: "release" });
  sendsNoMore(turn);
  turn.emit({ type: "hold", scope, take: false });
}

/**
 * Another tab sends from here on. No answer is waited for: a save that is out stands among the unanswered ones on the
 * device, and whoever sends next settles it as if this page had been closed. So with a send to the venue. A press under
 * way has chosen nothing yet.
 */
function sendsNoMore(turn: Turn): void {
  turn.set({ sender: "waiting" });
  if (!turn.state.started) return;
  land(turn);
  turn.timer("saving-shown", null);
  turn.timer("send", null);
  const { send } = turn.state;
  if (send?.step === "sending") turn.set({ send: { ...send, unsaid: true } });
  turn.set({ side: null, read: null, landed: null, pressing: null, aside: null, making: null, paused: false, silent: false });
}

/**
 * A tab that nobody looks at, and that owes nothing, leaves the sending to the others: the browser may put it to sleep,
 * and the lock with it. It stands in line again once it is looked at, or sees work that nobody has sent. What it has
 * read of the plan it settles first. One whose records are gone has nothing to send, and nothing to tell a tab that was
 * loaded again since.
 */
function standsInLine(turn: Turn): void {
  const { sender, scope, started, ended, visible, flight, read, pressing, unchecked, queued, reload, send, guests } = turn.state;
  if (sender === "alone" || scope === null || ended) return;
  const wants = reload !== "fault" && (!started || visible || flight !== null || read !== null || pressing !== null || unchecked || isUnderWay(send) || guests.owes || hasUnsent(turn.state));
  if (wants === queued) return;
  turn.set({ queued: wants });
  if (wants) {
    turn.emit({ type: "hold", scope, take: false });
    return;
  }
  turn.emit({ type: "release" });
  if (sender === "held") sendsNoMore(turn);
}

function sendsFromNow(turn: Turn, sender: "held" | "alone"): void {
  turn.timer("asked", null);
  const { send, stopped } = turn.state, isRefused = stopped !== null && isOutOfReach(stopped.cause);
  // One that the tab before it had taken may have gone: the plan says so, and this tab never sends it again.
  const left = isUnderWay(send) && send.step !== "passing-on" ? { ...send, step: "sending" as const, unsaid: true } : send;
  // Where the platform does not give this person the plan, that holds until it says otherwise, and it is asked at once.
  turn.set({ sender, stopped: isRefused ? stopped : null, paused: false, silent: false, send: left, ...(isRefused ? { asksOnceItSends: true } : {}) });
  if (turn.state.started && turn.state.flight === null) turn.look("took-over");
}

/** Work that the device would not keep is in this tab and nowhere else. No other tab can send it: this one does, and leaves the lock to the others. */
function standsAlone(turn: Turn): void {
  const { keptOn, sender } = turn.state;
  if (keptOn !== "tab" || sender === "alone") return;
  turn.set({ queued: false });
  turn.emit({ type: "release" });
  if (sender === "waiting") sendsFromNow(turn, "alone");
  else turn.set({ sender: "alone" });
}

/** The answer to a withdrawal says that the plan is theirs again, and not whether it can be sent: the tab that heard it may have gone before it had read the plan. Where sending is closed that is so of a plan that was read, too, and it is read once more. */
const isKnownByWord = ({ about }: BridgeRecordV1): boolean => about.canSend === null && about.reviewStatus !== "draft" && isPlannerEditable(about.reviewStatus);

/** The tab before this one pressed for it and heard no answer. If it has read the plan since, it had no time to say so. */
const isOpenHere = ({ notice }: BridgeState): boolean => (notice?.kind === "not-withdrawn" || notice?.kind === "not-in-account") && !notice.known;

/** What was left owed is judged against the server first. With nothing owed there is nothing to ask, but where nobody has asked for a while. */
export function tookOver(turn: Turn, look: DeviceLook): void {
  if (look.bridge.kind !== "record") {
    fault(turn);
    return;
  }
  sawCopy(turn, look, look.bridge.record);
  const { asksOnceItSends, pressing, flight } = turn.state;
  turn.set({ asksOnceItSends: false, goesAlong: false });
  // A press has begun since this look was asked for: what it asks the platform has an answer, and the plan is read after it.
  if (pressing !== null && flight !== null) return;
  if (hasUnsent(turn.state) || turn.state.unchecked || isLeftOver(turn.state) || isOpenHere(turn.state) || isKnownByWord(look.bridge.record)) fly(turn, "load");
  else if (asksOnceItSends) askBeside(turn, "state");
}
