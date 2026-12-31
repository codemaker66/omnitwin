import { isPlannerEditable } from "@omnitwin/types";
import type { ActionId } from "../../ports/studio-surface.js";
import { isEventHeld } from "../records/own-record.js";
import { NOBODY, scopeOf } from "../records/scope.js";
import type { BridgeRecordV1, DeviceLook, SetAsideNote, SetAsideWhy, TextEdit, WordInDoubt } from "../records/types.js";
import { meaningOfMakeAnswer, namesPlan, refusalOf, saysNo, standsAfterWithdrawal } from "./answers.js";
import { onceThere } from "./judge.js";
import { allow, keep } from "./judging.js";
import { asCopyWasRead, baseOfNewPlan, inAnAccount, newRecord } from "./loaded.js";
import { lastAside, offered } from "./offered.js";
import { noteFor } from "./opening.js";
import { goesWithTheTab, hasUnsent, isOutOfReach, phaseOf } from "./phase.js";
import { wouldGo } from "./question.js";
import { due, fault, saveFrom, sawCopy, sendAgain } from "./saving.js";
import { goneFromTheVenue, settledSend } from "./sending.js";
import type { BridgeEvent, BridgeState, LeftBefore, Loaded, Notice, Pressing } from "./state.js";
import { TIMING } from "./timing.js";
import { askSender, fly, land, sends, waitForTurn, type Turn } from "./turn.js";

// ---------------------------------------------------------------------------
// What a press does (contract 5.2, rows 50 to 59).
//
// A refused save has chosen nothing. Nothing of the person's is replaced until
// it has been set aside and read back, and nothing of a colleague's is saved
// over but the version the person was shown.
// ---------------------------------------------------------------------------

/** Those that change the plan's records or send for it: only the tab that sends carries them out. */
const SENDERS: readonly ActionId[] = [
  "mine", "theirs", "restore", "open-saved-version", "retry", "keep-as-new-plan", "withdraw-and-keep", "withdraw", "show-sent-plan", "words-stay", "words-go", "continue-here", "bring-along",
];

/** The version the choice on this page is about, for a press that another tab carries out. */
const choiceOf = ({ record }: BridgeState): string | null => (record === null || record.choice === null ? null : `${String(record.choice.revision)} ${record.choice.digest}`);

export function chosen(turn: Turn, { action, spareId, about }: Extract<BridgeEvent, { readonly type: "chosen" }>): void {
  const { state } = turn;
  if (state.ended || !offered(state).includes(action)) {
    // Pressed in another tab, which goes by this one: something is in its way here, and there it would be as if nobody had pressed.
    if (action === "to-account" && about !== undefined && state.takes === null && state.pressing !== "to-account" && state.record?.about.canClaim === true) turn.set({ notice: { kind: "not-in-account", known: true } });
    return;
  }
  // Pressed in another tab, over a version that is not the newest any more: nothing is chosen, and both tabs ask about the newest.
  if (action === "mine" && about !== undefined && about !== choiceOf(state)) return;
  if (SENDERS.includes(action) && !sends(turn)) {
    turn.set({ goesAlong: action === "keep-as-new-plan" });
    turn.emit({ type: "ask-sender", action, about: choiceOf(state) });
    askSender(turn);
    return;
  }
  switch (action) {
    case "mine":
      pressMine(turn, spareId);
      return;
    case "theirs":
    case "open-saved-version":
    case "show-sent-plan":
      pressTheirs(turn, action, spareId);
      return;
    case "restore":
      pressRestore(turn);
      return;
    case "bring-along":
      turn.set({ pressing: "bring-along", notice: null });
      turn.look("bring");
      return;
    case "words-stay":
    case "words-go":
      pressWords(turn, action);
      return;
    case "keep-as-new-plan":
      pressKeepAsNew(turn);
      return;
    case "withdraw-and-keep":
    case "withdraw":
      // Whether an earlier press arrived is not answered by pressing again.
      turn.set({ pressing: action, notice: isInDoubt(state) ? state.notice : null });
      fly(turn, "withdraw");
      return;
    case "to-account":
      // Carried out after this event, or after the save that is under way; and by the tab that sends for the plan.
      turn.set({ takes: state.record === null ? null : { plan: state.record.about.id, at: turn.at }, notice: null });
      return;
    case "continue-here":
      turn.set({ goOnHere: true });
      sendAgain(turn);
      return;
    case "retry":
      if (state.reload === "identity") pressReload(turn);
      else sendAgain(turn);
      return;
    case "reload":
      pressReload(turn);
      return;
    case "open-without-sign-in":
      turn.emit({ type: "reload", as: "without-sign-in" });
      return;
    case "sign-in":
      // They had asked for the plan to be saved to their account, and the sign-in had ended: it is still what they want.
      turn.emit({ type: "go", to: { kind: "sign-in" }, ...(state.notice?.kind === "not-in-account" && state.record !== null ? { takes: { plan: state.record.about.id, for: state.person } } : {}) });
      return;
    case "go-home":
      turn.emit({ type: "go", to: { kind: "home" } });
      return;
    // This one stays at its own address, and in the browser that made it.
    case "new-plan":
      turn.emit({ type: "go", to: { kind: "plan", ref: "new", afresh: true } });
      return;
    case "open-begun":
      if (state.begunHere?.other !== null && state.begunHere?.other !== undefined) turn.emit({ type: "open-other", other: state.begunHere.other });
      return;
    case "reply":
      turn.emit({ type: "go", to: { kind: "review", planId: state.record?.about.id ?? state.ref } });
      return;
    // It opens a sheet, and is nothing to the plan: the page carries it out by itself (bridge.ts).
    case "see-what-went":
      return;
    case "open-device-draft":
      turn.emit({ type: "go", to: { kind: "device-draft" } });
      return;
    case "open-earlier-planner":
      turn.emit({ type: "go", to: { kind: "earlier-planner", planId: state.record?.about.id ?? state.scope?.layout ?? state.ref } });
      return;
  }
}

/** A reload that the person has asked for, or that Studio's busy signal has allowed. Ids that another plan holds are renewed just before it. */
export function pressReload(turn: Turn): void {
  const { scope, stopped } = turn.state;
  if (scope !== null && stopped?.reason?.kind === "identity") turn.emit({ type: "renew", scope, ids: stopped.reason.ids });
  leave(turn);
}

function leave(turn: Turn): void {
  // What only this tab has: the browser asks before it lets the page go, and a page they stay on goes on.
  const ended = !goesWithTheTab(turn.state);
  turn.set({ ended, pressing: null });
  turn.emit({ type: "reload", as: "itself" });
}

/** The press has done nothing, and says so. What was owed before it is owed still. */
function giveUp(turn: Turn, notice: Notice): void {
  turn.set({ pressing: null, aside: null, notice });
  if (hasUnsent(turn.state) && sends(turn)) due(turn);
  judgeWhatWasRead(turn);
}

/** A version that came while the press was under way. */
function judgeWhatWasRead(turn: Turn): void {
  if (turn.state.read !== null) turn.look("judge");
}

/** What stands here is work of nobody's as they opened it, with nothing changed since: a copy, and it was made to be let go again. */
const isOnlyOpened = ({ record, copy, changed }: BridgeState): boolean =>
  !changed && record?.personDecides === "opened" && copy !== null && copy.digest !== null && copy.digest === record.fromNobody?.plan;

/**
 * A version that cannot be set aside is not replaced, but for a copy of nobody's work with nothing changed in it: that one
 * goes all the same, and the work is named to them again. Whoever only looked at a stranger's work is never left with it.
 */
function notAside(turn: Turn, whose: "mine" | "theirs", full: boolean): void {
  if (whose === "mine" && isOnlyOpened(turn.state)) turn.look("let-go");
  else giveUp(turn, { kind: "not-set-aside", whose, full });
}

/** The copy as it stands now: another tab may have gone on with it since. */
export function letGo(turn: Turn, look: DeviceLook): void {
  if (look.bridge.kind !== "record") {
    fault(turn);
    return;
  }
  sawCopy(turn, look, look.bridge.record);
  if (isOnlyOpened(turn.state)) placeTheirs(turn, look.mark, null);
  else giveUp(turn, { kind: "not-set-aside", whose: "mine", full: turn.state.aside === null });
}

/** Puts a version aside, or says that it cannot be. */
function putAside(turn: Turn, pressing: Pressing, id: string, why: SetAsideWhy, version: "copy" | Loaded): void {
  const { scope } = turn.state;
  const note = noteFor(turn, id, why);
  if (scope === null) return;
  turn.set({ pressing, aside: note === null ? null : { note, kept: false, instead: [] }, notice: null });
  if (note === null) {
    notAside(turn, version === "copy" ? "mine" : "theirs", true);
    return;
  }
  turn.emit({ type: "set-aside", scope, note, version });
}

/** "Keep mine": the other version is set aside, then the work is sent against exactly the version that was shown. */
function pressMine(turn: Turn, spareId: string): void {
  const { theirs, notice, record } = turn.state;
  const asked = record?.choice ?? null;
  // The version the choice is about is not here, as after an opening with no answer: the plan is read first, and the person asked again.
  const shown = theirs === null ? null : asCopyWasRead(theirs, record?.base ?? null, turn.state.copy?.event ?? "none");
  if (theirs === null || shown === null || asked === null || shown.revision !== asked.revision || shown.digest !== asked.digest) {
    turn.set({ notice: null });
    fly(turn, "load");
    return;
  }
  // They were told that it could not be kept here, and have pressed again.
  if (notice?.kind === "not-set-aside" && notice.whose === "theirs") {
    turn.set({ aside: null, notice: null });
    turn.look("mine");
    return;
  }
  putAside(turn, "mine", spareId, "theirs", theirs);
}

export function sendMine(turn: Turn, look: DeviceLook, spareId: string): void {
  const { theirs, aside } = turn.state;
  turn.set({ pressing: null });
  if (theirs === null) return;
  if (look.bridge.kind !== "record") {
    fault(turn);
    return;
  }
  const kept = aside?.kept === true ? aside.note : null;
  const record = kept === null ? look.bridge.record : { ...look.bridge.record, setAside: [...look.bridge.record.setAside, kept] };
  if (saveFrom(turn, look, record, spareId, theirs)) {
    // Sent against the version they were shown. If another has come since, the platform refuses it and says so.
    turn.set({ read: null, landed: null });
    return;
  }
  // Nothing was sent, so nothing was chosen, and what was set aside for it goes again.
  turn.set({ record: look.bridge.record, aside: null });
  if (kept !== null && turn.state.scope !== null) turn.emit({ type: "forget-aside", scope: turn.state.scope, id: kept.id });
  judgeWhatWasRead(turn);
}

/** "Show the other version", "Open the saved version" and "Show the sent plan": the person's own is set aside and read back before anything takes its place. */
function pressTheirs(turn: Turn, pressing: "theirs" | "open-saved-version" | "show-sent-plan", spareId: string): void {
  const { theirs } = turn.state;
  if (pressing === "theirs" && theirs !== null) {
    putAside(turn, pressing, spareId, "mine", "copy");
    return;
  }
  turn.set({ pressing, theirs: null, aside: null, notice: null });
  fly(turn, "load");
}

/** The version a press asked for has come. */
export function readForPress(turn: Turn, look: DeviceLook, spareId: string): void {
  const { read, pressing } = turn.state;
  if (read === null || pressing === null) return;
  if (look.copy === null || look.bridge.kind !== "record") {
    turn.set({ read: null });
    fault(turn);
    return;
  }
  // The press may still come to nothing. Whether the plan can be changed is so either way, and is kept and said now.
  keep(turn, look, settledSend(turn, { ...look.bridge.record, about: read.about }, look.bridge.record.about));
  allow(turn, read, look, hasUnsent(turn.state));
  turn.set({ theirs: read, read: null, landed: null, stopped: null });
  // So is it that words were taken out since this copy was read: they leave it at a reload, whatever becomes of the press.
  const { base } = look.bridge.record;
  if (base !== null && base.removals !== read.base.removals) turn.set({ reload: "removed" });
  putAside(turn, pressing, spareId, pressing === "open-saved-version" ? "open-saved-version" : "mine", "copy");
}

export function notReadForPress(turn: Turn): void {
  land(turn);
  giveUp(turn, { kind: "saved-version-unread" });
}

export function asideForPress(turn: Turn, id: string, mark: string | null): void {
  const { pressing, aside, theirs, scope, record } = turn.state;
  if (scope === null) return;
  // The press it was for is over: no record names this version, and it goes again.
  if (aside?.note.id !== id || theirs === null || record === null) {
    if (mark !== null) turn.emit({ type: "forget-aside", scope, id });
    return;
  }
  if (mark === null) {
    notAside(turn, pressing === "mine" ? "theirs" : "mine", false);
    return;
  }
  turn.set({ aside: { ...aside, kept: true } });
  if (pressing === "mine") turn.look("mine");
  else placeTheirs(turn, mark, aside.note);
}

/** The version they chose takes the place of the copy as it stood at `over`. `note`: of the version that this copy was set aside as. */
function placeTheirs(turn: Turn, over: string, note: SetAsideNote | null): void {
  const { theirs, scope, record } = turn.state;
  if (scope === null || theirs === null || record === null) return;
  // A save of the person's that nobody answered can still land on the version now chosen: it is settled from there.
  const unanswered = record.unanswered.filter((save) => save.expectedRevision === theirs.base.revision).map((save) => ({ ...save, chosen: false }));
  // The count of removals stays the one the person's copy was read at. When it has moved since, the page that opens goes through what was set aside, by its own record (4.6). So it does where the version they chose was read before another tab went through the copy.
  const removals = Math.min(record.base?.removals ?? theirs.base.removals, theirs.base.removals);
  const next: BridgeRecordV1 = { ...newRecord(theirs.about, { ...theirs.base, removals }), unanswered, dropped: unanswered.length > 0 ? record.dropped : { any: false, texts: [] }, setAside: [...record.setAside, ...(note === null ? [] : [note])], fromNobody: note === null || record.fromNobody === null ? null : { ...record.fromNobody, later: false } };
  turn.emit({ type: "place", placing: { scope, over, put: { kind: "document", document: theirs.document, savedAt: theirs.base.savedAt }, record: next, orInTab: false } });
}

export function placedForPress(turn: Turn, as: "placed" | "moved" | "refused"): void {
  const { aside, pressing, scope } = turn.state;
  if (scope === null) return;
  if (as === "placed") {
    if (pressing === "restore" && aside !== null) turn.emit({ type: "forget-aside", scope, id: aside.note.id });
    leave(turn);
    return;
  }
  // Something was changed in between, or the device would not take it: nothing was replaced, and the press has done nothing.
  if (pressing !== "restore" && aside?.kept === true) turn.emit({ type: "forget-aside", scope, id: aside.note.id });
  giveUp(turn, pressing === "restore" ? { kind: "not-restored" } : { kind: "not-replaced", why: as === "moved" ? "changed" : "device" });
  turn.look("peek");
}

/** "Restore": the version set aside last comes back with its own record, so that whatever it was asked about is asked again. */
function pressRestore(turn: Turn): void {
  const { scope } = turn.state;
  const note = lastAside(turn.state);
  if (note === undefined || scope === null) return;
  turn.set({ pressing: "restore", aside: { note, kept: true, instead: [] }, notice: null });
  turn.look("restore");
}

/** What is about to be replaced is looked at first: a change that nobody has saved is in no history, and would be gone. */
export function findAside(turn: Turn, look: DeviceLook): void {
  const { aside, scope } = turn.state;
  if (aside === null || scope === null) return;
  if (look.bridge.kind !== "record") {
    fault(turn);
    return;
  }
  sawCopy(turn, look, look.bridge.record);
  if (hasUnsent(turn.state)) giveUp(turn, { kind: "not-restored" });
  else turn.emit({ type: "find-aside", scope, id: aside.note.id });
}

export function foundAside(turn: Turn, found: BridgeRecordV1 | null): void {
  const { record, aside, scope, copy } = turn.state;
  if (record === null || aside === null || scope === null || copy === null) return;
  // What they said of the event themselves, beside one that they were not shown, is in no save. A version that says what the event is would take its place.
  const takesTheirEvent = found !== null && copy.event === "here" && !isEventHeld(found);
  if (found === null || takesTheirEvent) {
    giveUp(turn, { kind: "not-restored" });
    return;
  }
  const { id } = aside.note;
  const next: BridgeRecordV1 = {
    // Whom the plan has named since is known to the record that this one takes the place of.
    ...found, about: record.about, unanswered: [], sending: record.sending, dropped: onceThere(found, found.base, [...record.base?.texts ?? [], ...record.dropped.texts]), choice: null,
    // Nobody's work is still that when it is brought back: nothing of it is sent before they have said so.
    personDecides: found.personDecides === "opened" ? "opened" : true, fromNobody: record.fromNobody === null ? null : { ...record.fromNobody, later: found.fromNobody?.later === true },
    setAside: record.setAside.filter((note) => note.id !== id),
  };
  turn.emit({ type: "place", placing: { scope, over: copy.mark, put: { kind: "version", id }, record: next, orInTab: false } });
}

/** "Open that work": they are given a copy of what was made here with nobody signed in, in place of a copy of theirs that the platform has. */
export function bringForPress(turn: Turn, look: DeviceLook, before: LeftBefore | null): void {
  const { scope } = turn.state;
  if (scope === null) return;
  if (look.bridge.kind !== "record") {
    fault(turn);
    return;
  }
  const { record } = look.bridge;
  sawCopy(turn, look, record);
  if (before === null || record.base === null || hasUnsent(turn.state)) giveUp(turn, { kind: "not-brought" });
  else turn.emit({ type: "bring-along", to: scope, before, server: record.base });
}

export function broughtForPress(turn: Turn, ok: boolean): void {
  if (ok) {
    leave(turn);
    return;
  }
  giveUp(turn, { kind: "not-brought" });
  // A page that the device kept nothing for has its records to itself, and nothing can come to them: the next one may have the device's again.
  if (turn.state.keptOn === "tab" && !goesWithTheTab(turn.state)) turn.set({ reload: "held" });
}

/** The words the server may have taken out: they stay, and are the person's own from here on; or they go. Either way nothing is asked about them again, and whatever waited for the answer goes on. */
function pressWords(turn: Turn, action: "words-stay" | "words-go"): void {
  const { record, scope } = turn.state;
  if (record === null || scope === null) return;
  if (action === "words-go") turn.set({ pressing: "words-go" });
  turn.look(action);
}

/** Of the words in doubt, those that they were not asked about: another tab has put them there since. They are asked about them now. */
function notAskedYet(turn: Turn, inDoubt: readonly WordInDoubt[]): readonly WordInDoubt[] {
  const asked = turn.state.record?.inDoubt ?? [];
  return inDoubt.filter(({ id, field, text, instead }) => !asked.some((one) => one.id === id && one.field === field && one.text === text && one.instead === instead));
}

/** They stay in the copy as it stands now. Somebody named in them may go from the plan only after this, and before it is saved: so the record knows them still, and words that go once more are asked about once more. */
export function leaveIn(turn: Turn, look: DeviceLook): void {
  const { scope } = turn.state;
  if (scope === null) return;
  if (look.bridge.kind !== "record") {
    fault(turn);
    return;
  }
  const { record } = look.bridge;
  const inDoubt = notAskedYet(turn, record.inDoubt);
  const stay = record.inDoubt.filter((one) => !inDoubt.includes(one)).flatMap((word) => wouldGo(word).map((text) => ({ id: word.id, field: word.field, text })));
  const answered: BridgeRecordV1 = { ...record, inDoubt, dropped: { any: record.dropped.any, texts: onceThere({ ...record, unanswered: [] }, record.base, stay).texts } };
  sawCopy(turn, look, answered);
  turn.emit({ type: "record", scope, record: answered });
  // A plan that this person is not given, or that is gone, is so whatever they have answered.
  if (!isOutOfReach(turn.state.stopped?.cause ?? null)) sendAgain(turn);
}

/** They go from the copy as it stands now. Where all of a text goes, what the plan has there takes its place, as this page last read it: a colleague may have written it since they were asked. */
export function takeOut(turn: Turn, look: DeviceLook): void {
  const { scope } = turn.state;
  if (scope === null) return;
  if (look.bridge.kind !== "record") {
    fault(turn);
    return;
  }
  const { record } = look.bridge;
  const inDoubt = notAskedYet(turn, record.inDoubt);
  sawCopy(turn, look, record);
  // What this page read before words went from the plan has them still.
  const { theirs } = turn.state;
  const inThePlan = (theirs !== null && theirs.base.removals >= (record.base?.removals ?? 0) ? theirs.base : record.base)?.texts ?? [];
  const edits: TextEdit[] = record.inDoubt.filter((one) => !inDoubt.includes(one)).map(({ id, field, instead }) => ({ id, field, text: instead ?? inThePlan.find((text) => text.id === id && text.field === field)?.text ?? null }));
  turn.emit({ type: "reword", scope, over: look.mark, edits, record: { ...record, inDoubt } });
}

export function reworded(turn: Turn, as: "placed" | "moved" | "refused"): void {
  if (as === "placed") {
    leave(turn);
    return;
  }
  turn.set({ pressing: null, notice: as === "refused" ? { kind: "words-not-removed" } : null });
  turn.look("peek");
  judgeWhatWasRead(turn);
}

/** "Keep it as a new plan": its id first, then the copy, under the new plan's own scope with every id renewed, then the plan. This one's copy stays as it is. */
function pressKeepAsNew(turn: Turn): void {
  const { scope, record, making } = turn.state;
  if (scope === null || record === null) return;
  turn.set({ pressing: "keep-as-new-plan", notice: null });
  // The one asked for before may have been made: it is asked for again, with the copy as it is now.
  if (making !== null) newPlanNamed(turn, making.planId);
  else turn.emit({ type: "name-new-plan", person: scope.person });
}

/** It was not made, as far as anybody knows. One that is known not to have been leaves nothing here. `wait`: the seconds until it can be asked for again. */
function notMade(turn: Turn, wait: number | null = null): void {
  const { making, scope } = turn.state;
  const known = making?.unsaid !== true;
  if (known) {
    if (making !== null && scope !== null) turn.emit({ type: "drop", scope: scopeOf(scope.person, scope.venue, making.planId) });
    turn.set({ making: null });
  }
  // Said in minutes, and never a moment too early.
  giveUp(turn, { kind: "not-made", known, after: wait === null ? null : new Date(Math.ceil((Date.parse(turn.at) / 1000 + wait) / 60) * 60_000).toISOString() });
}

export function newPlanNamed(turn: Turn, planId: string | null): void {
  const { pressing, scope, record } = turn.state;
  if (pressing !== "keep-as-new-plan" || scope === null || record === null) return;
  if (planId === null) {
    notMade(turn);
    return;
  }
  turn.set({ making: turn.state.making ?? { planId, unsaid: false } });
  turn.emit({ type: "renew-into", from: scope, to: scopeOf(scope.person, scope.venue, planId), record: newPlansRecord(record, scope.person, planId) });
}

/** Whoever makes a plan reads it as its owner, or as the browser that made it where nobody is signed in: whatever they were to the old one. */
function newPlansRecord(record: BridgeRecordV1, person: string, planId: string): BridgeRecordV1 {
  const { about } = record;
  const reader = person === NOBODY ? "maker" : about.reader === "venue" ? "venue" : "owner";
  return newRecord({
    ...about, id: planId, code: null, class: person === NOBODY ? "preview" : "owned", revision: 1, format: 2, reader, mode: "edit", viewReason: null,
    reviewStatus: "draft", canWithdraw: false, canSend: null, changesUnderReview: false, canShare: false, canClaim: false, removedAfterHours: null, answeredAt: null, sentAt: null, savedSinceSent: null, sentVersion: null, approvedVersion: null, enquiry: null, decisions: [], olderTableNumbers: [], tableNumbering: "none",
  }, null);
}

export function renewed(turn: Turn, ok: boolean): void {
  if (turn.state.pressing !== "keep-as-new-plan") return;
  if (ok) fly(turn, "make");
  else notMade(turn);
}

export function answeredMake(turn: Turn, event: Extract<BridgeEvent, { readonly type: "answered" }>): void {
  const { making, record, scope, flight } = turn.state;
  if (making === null || record === null || scope === null) return;
  const meaning = meaningOfMakeAnswer(event.answer);
  if (meaning.kind === "unsaid" && meaning.seconds !== null && meaning.seconds > TIMING.makeWaitS) {
    land(turn);
    notMade(turn, meaning.seconds);
    return;
  }
  if (meaning.kind === "unsaid") {
    turn.set({ making: { ...making, unsaid: true } });
    // Asked again under the same id, which makes one plan however often it is sent; and after a while the person is told, and can do something else.
    if ((flight?.tries ?? 0) + 1 < TIMING.makeAsked) {
      waitForTurn(turn, meaning.seconds);
    } else {
      land(turn);
      notMade(turn);
    }
    return;
  }
  land(turn);
  if (meaning.kind === "refused") {
    // An earlier asking that nobody answered may have made it all the same.
    notMade(turn);
    return;
  }
  const made = meaning.answer;
  const base = baseOfNewPlan(made);
  turn.emit({ type: "record", scope: scopeOf(scope.person, scope.venue, making.planId), record: { ...newPlansRecord(record, scope.person, making.planId), base } });
  // The one it was made of may be out of their reach: then this one is there in its place, and nobody is led to the other.
  const insteadOf = turn.state.stopped !== null && isOutOfReach(turn.state.stopped.cause) ? record.about.id : null;
  turn.emit({ type: "remember", plan: { planId: making.planId, code: made.code, venueId: scope.venue }, begunBy: { person: scope.person, insteadOf } });
  // Where they stay here all the same and press again, that is another plan.
  turn.set({ made: making.planId, making: null });
  goToNewPlan(turn, making.planId);
}

/** The tab that sends has made it. Where the press was made in this one, this one goes there too. */
export function goToNewPlan(turn: Turn, planId: string): void {
  // The new plan has the room, its groups and the count. What only this tab has beside them the browser asks about, as at a reload.
  turn.set({ ended: turn.state.onlyHere.length === 0, pressing: null, goesAlong: false });
  turn.emit({ type: "go", to: { kind: "plan", ref: planId } });
}

/**
 * After every event: a plan they have asked to put in an account goes there once nothing of it is on its way. With nobody
 * signed in the sign-in comes first, and the page they come back to goes on from here. Where the plan has not come to rest
 * as saved, or can be put nowhere any more, the press is over: nothing is done long after it, when nobody thinks of it.
 */
export function takesIntoAccount(turn: Turn): void {
  const { takes, passedOn, started, ended, person, timers, unchecked, stopped } = turn.state;
  if (takes === null || !started || ended) return;
  // By the time of day: the timers of a computer that sleeps stand still.
  const isInTime = Math.abs(Date.parse(turn.at) - Date.parse(takes.at)) < TIMING.pressWaitsMs;
  // Opened with what this device has of it, and the plan is being read still.
  if (isInTime && unchecked && stopped === null) return;
  const state = { ...turn.state, ...phaseOf(turn.state), takes: null };
  const isOffered = isInTime && state.record?.about.id === takes.plan && offered(state).includes("to-account");
  if (isOffered && state.phase === "saving") return;
  // Which tab sends for the plan is not said yet; or it has the press, and has not said what became of it: one that is put to sleep never does, and then this one takes over.
  if (isOffered && person !== NOBODY && !sends(turn) && (passedOn || timers.asked !== undefined)) return;
  if (isOffered && person !== NOBODY && !sends(turn)) {
    turn.set({ passedOn: true });
    turn.emit({ type: "ask-sender", action: "to-account", about: null });
    askSender(turn);
    return;
  }
  turn.set({ takes: null, passedOn: false });
  // The tab that had it has fallen silent: nobody does it any more, and within the minute this one finds out what became of it.
  if (!isInTime && passedOn && !sends(turn)) turn.set({ notice: { kind: "not-in-account", known: false } });
  if (!isOffered) return;
  if (person === NOBODY) {
    turn.emit({ type: "go", to: { kind: "sign-in" }, takes: { plan: takes.plan, for: null } });
    return;
  }
  turn.set({ pressing: "to-account", notice: null });
  fly(turn, "claim");
}

/** The plan is theirs by the platform's own word, or it is read who has it: a press before this one may have done it, and its answer was lost. */
export function answeredClaim(turn: Turn, { answer }: Extract<BridgeEvent, { readonly type: "answered" }>): void {
  land(turn);
  const { record, scope } = turn.state;
  // Any page can say yes. The platform's yes names the plan.
  const isDone = answer.kind === "response" && answer.status === 200 && answer.isJson && record !== null && namesPlan(answer.json, record.about.id);
  if (isDone && scope !== null) {
    const kept: BridgeRecordV1 = { ...record, about: inAnAccount(record.about) };
    turn.set({ record: kept });
    turn.emit({ type: "record", scope, record: kept });
    turn.emit({ type: "in-an-account", scope });
  }
  const code = refusalOf(answer)?.code, isAtWork = code === "CONFIGURATION_IN_VENUE_WORK";
  // Until the plan is read as one that can be put in an account again, that is the reason why not.
  if (isAtWork && record !== null) turn.set({ record: { ...record, about: { ...record.about, canClaim: false } } });
  giveUp(turn, isDone ? { kind: "in-account" } : { kind: "not-in-account", known: answer.kind === "no-token" || (saysNo(answer) && code !== "ALREADY_CLAIMED"), isAtWork });
  // What else they may do with a plan of their own is read; and after any other answer, whose it is.
  fly(turn, "load");
}

/** An earlier press to take the plan back had no answer, and the plan has not been read since. */
const isInDoubt = ({ notice }: Pick<BridgeState, "notice">): boolean => notice?.kind === "not-withdrawn" && !notice.known;

export function answeredWithdraw(turn: Turn, event: Extract<BridgeEvent, { readonly type: "answered" }>): void {
  const { answer } = event;
  land(turn);
  const { pressing, record } = turn.state;
  const stands = standsAfterWithdrawal(answer);
  // Refused from a state in which the plan is theirs again, it is no refusal: an earlier press did it, and its answer was lost, or the venue has answered. As after a send, that is said at once, and the plan is read all the same.
  const isTheirs = stands !== null && isPlannerEditable(stands);
  if (isTheirs || (answer.kind === "response" && answer.status >= 200 && answer.status < 300)) {
    if (isTheirs) {
      // The press is done: whether the plan can be read after it is no matter of the withdrawal's.
      turn.set({ pressing: null });
      goneFromTheVenue(turn, stands);
    }
    fly(turn, "load");
    return;
  }
  // The answer may have been lost on its way back: whether the plan is still with the venue is read, and not guessed.
  // A refusal of this press, for a reason that has nothing to do with where the plan is, says nothing of an earlier one.
  const known = saysNo(answer) && (stands !== null || !isInDoubt(turn.state));
  giveUp(turn, { kind: "not-withdrawn", known, sentAt: record?.about.sentAt ?? null });
  // Refused with nothing owed here, it is the venue that has moved: how the plan stands now is all there is to show.
  if (!known || pressing === "withdraw") fly(turn, "load");
}
