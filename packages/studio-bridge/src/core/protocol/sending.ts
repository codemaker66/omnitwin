import { isPlannerEditable, type ConfigurationReviewStatus } from "@omnitwin/types";
import type { BridgeRecordV1, PlanAbout } from "../records/types.js";
import { meaningOfSendAnswer, type WithVenue } from "./answers.js";
import { maySend } from "./offered.js";
import { asksOfWords, hasUnsent, isChoosing, isClosed, isLeftOver, isLocked, isOutOfReach, isUnderWay, phaseOf } from "./phase.js";
import { saveNow, stop } from "./saving.js";
import type { BridgeEvent, BridgeState, SendPress, SendState, SendStop } from "./state.js";
import { TIMING } from "./timing.js";
import { askAgain, askSender, fly, flySendOnceKept, land, sendableForMs, sends, waitForTurn, type Turn } from "./turn.js";

// ---------------------------------------------------------------------------
// Sending a plan to its venue (contract 6.1).
//
// One press is one send. It names the version that was on screen at the press,
// and its key is on the device before it leaves, so that however often it has
// to be asked for, and whoever asks after it, it is that one. What is not saved
// goes first. A send that nobody answers is asked for again for two minutes,
// while the page stays open; then, and in a page that was opened again, the
// plan is read, and only what stands there is said. Nothing here says that a
// plan went, or did not, while nobody knows.
// ---------------------------------------------------------------------------

const NOTHING: Omit<SendState, "step"> = { why: null, press: null, unsaid: false, sent: null, shut: false };

const VIEW_REASONS: Readonly<Partial<Record<ConfigurationReviewStatus, "sent" | "in-review" | "approved" | "archived">>> = { submitted: "sent", under_review: "in-review", approved: "approved", archived: "archived" };

/** The name to send: null for the one the plan has, because a colleague may have given it another since. */
function nameTyped(typed: string, stands: string): { readonly name: string | null } | { readonly why: SendStop } {
  // A null character comes only with a paste, and no plan's name can keep one.
  const name = typed.replaceAll("\u0000", "").trim();
  if (name === stands.trim()) return { name: null };
  if (name === "") return { why: "no-name" };
  return name.length > TIMING.sendNameMax ? { why: "long-name" } : { name };
}

/** The form is opened, or shut. Shut while a send is under way it stops nothing, and opens again when there is something to read. */
export function sendForm(turn: Turn, open: boolean): void {
  const { send } = turn.state;
  if (isUnderWay(send)) turn.set({ send: { ...send, shut: !open } });
  else if (!open) turn.set({ send: null });
  else if (send === null && maySend(turn.state)) turn.set({ send: { ...NOTHING, step: "asking" } });
}

/** "Send it now". While one is under way another is not taken. */
export function sendPressed(turn: Turn, { key, name, isBehind }: Extract<BridgeEvent, { readonly type: "send-pressed" }>): void {
  const { send, record, reload } = turn.state;
  if (record === null || (send?.step !== "asking" && !(send?.step === "stopped" && (isBehind || maySend(turn.state))))) return;
  const typed = nameTyped(name, record.about.name);
  const press = { key, digest: null, held: record.base?.heldToken ?? null, at: turn.at };
  // The field keeps what they typed, to be put right.
  if ("why" in typed) turn.set({ send: { ...NOTHING, step: "asking", why: typed.why, press: { ...press, name } } });
  // Nobody sends what they have not seen. It is on their screen now, or comes there with the reload that this page waits for.
  else if (isBehind || reload !== null) turn.set({ send: { ...NOTHING, step: "stopped", why: reload === "removed" ? "words-removed" : "moved", press: { ...press, name: typed.name } } });
  else begin(turn, { ...press, name: typed.name });
}

/** Pressed in another tab at this plan, for the one that sends. A tab that slept meanwhile may hear of it when it is over, and that is no press any more. */
export function sendPassedOn(turn: Turn, press: SendPress): void {
  if (sends(turn) && turn.state.started && !isUnderWay(turn.state.send) && sendableForMs(turn, press) > 0) begin(turn, press);
}

/** While the plan is being put in an account nothing looks at the screen, so a press then waits to hear which version it was about. After a change nobody can tell the two apart any more, and nothing goes. */
export function changedSince(turn: Turn): void {
  const { send } = turn.state;
  if (isUnderWay(send) && send.press !== null && send.press.digest === null) end(turn, { step: "stopped", why: "moved" });
}

/** The screen shows what the device holds now, and the look that follows at once says which version that is. */
function begin(turn: Turn, press: SendPress): void {
  turn.set({ send: { ...NOTHING, press, step: sends(turn) ? "saving-first" : "passing-on" } });
  turn.timer("send", sendableForMs(turn));
  if (!sends(turn)) {
    // The version on screen is told with the press, so a change that no look has seen is looked at first.
    if (turn.state.changed) turn.look("peek");
    return;
  }
  if (hasUnsent(turn.state)) saveNow(turn);
  // Another tab may have opened a newer version of the same plan on this device, and not have been heard yet.
  else turn.look("peek");
}

/** The send as it stands in the plan's own record: against the version the platform has confirmed. */
function note(turn: Turn, press: SendPress): BridgeRecordV1["sending"] {
  const { record, scope } = turn.state;
  if (record === null || record.base === null) return null;
  const { revision, digest, removals } = record.base;
  const sending = { key: press.key, revision, digest, removals, ...(press.name === null ? {} : { name: press.name }), pressedAt: press.at };
  const noted = { ...record, sending };
  turn.set({ record: noted });
  if (scope !== null) turn.emit({ type: "record", scope, record: noted });
  return sending;
}

/** It has come to its end here. Where nobody knows what became of it, or only a sign-in is missing, the record keeps it: the next reading of the plan settles it. */
function end(turn: Turn, ends: Pick<SendState, "step"> & Partial<SendState>, stands: WithVenue | null = null): void {
  const { send, record, flight } = turn.state;
  if (send === null) return;
  if (flight?.what === "send") land(turn);
  turn.timer("send", null);
  turn.set({ send: { ...send, shut: false, unsaid: false, ...ends } });
  if (record === null || !sends(turn)) return;
  const over = { key: ends.unsaid === true || ends.why === "signed-out" ? null : send.press?.key ?? record.sending?.key ?? null, stands };
  const now = without(record, over);
  if (now === record) return;
  turn.set({ record: now, over });
  turn.look("peek");
}

/** What has ended is taken out of the plan's record as the device has it now: another tab may have written there since this one last looked, and that stands. On a device whose records have been cleared there is none, and nothing is written. */
export function withoutEnded(turn: Turn, record: BridgeRecordV1): BridgeRecordV1 {
  const { over, scope } = turn.state;
  if (over === null) return record;
  turn.set({ over: null });
  const now = without(record, over);
  if (now !== record && scope !== null) turn.emit({ type: "record", scope, record: now });
  return now;
}

function without(record: BridgeRecordV1, { key, stands }: NonNullable<BridgeState["over"]>): BridgeRecordV1 {
  const isNoted = key !== null && record.sending?.key === key;
  const about = stands === null ? record.about : asItStands(record.about, stands);
  return isNoted || about !== record.about ? { ...record, about, sending: isNoted ? null : record.sending } : record;
}

/** What the plan's own answer says of it until it has been read again. Whom a review does not hold goes on changing it. */
function asItStands(about: PlanAbout, { reviewStatus, sentAt }: WithVenue): PlanAbout {
  const viewReason = about.changesUnderReview && reviewStatus !== "archived" ? null : VIEW_REASONS[reviewStatus] ?? null;
  return { ...about, reviewStatus, sentAt, viewReason, mode: viewReason === null ? "edit" : "view", canSend: null, answeredAt: null, savedSinceSent: null };
}

/** The platform's own word that the plan is theirs again, after a withdrawal: what the record says of the venue is over, as at the end of a send. */
export function goneFromTheVenue(turn: Turn, reviewStatus: ConfigurationReviewStatus): void {
  const { record } = turn.state;
  if (record === null) return;
  const over = { key: null, stands: { reviewStatus, sentAt: null } };
  const now = without(record, over);
  // A form that says that it is there, and how to get it back, goes with it.
  turn.set({ record: now, over, send: isBackSince(turn.state.send, record, now) ? null : turn.state.send });
  turn.look("peek");
}

/** What stands on the screen is not the plan before they have answered: whether some words stay (4.6), or whether work from when nobody was signed in is kept (row 60). */
function notYetThePlan(state: BridgeState): SendStop | null {
  if (asksOfWords(state)) return "words-in-doubt";
  return state.record?.personDecides === "opened" ? "moved" : null;
}

/** What had not been saved, or else the plan could not be read in time. */
const notInTime = (state: BridgeState): SendStop => (hasUnsent(state) ? "not-saved" : "failed");

/** Why a press that waits for Saved cannot be carried out, or null while it still may be. */
function whyNot(turn: Turn, press: SendPress, isSaved: boolean): SendStop | null {
  const { state } = turn;
  const { record, copy, stopped, reload, readOnly, changed } = state;
  if (state.personGone || stopped?.cause === "signed-out") return "signed-out";
  if (stopped !== null && isOutOfReach(stopped.cause)) return stopped.cause === "no-access" ? "no-access" : "gone";
  if (record === null) return "not-saved";
  if (isLocked(state) || !isPlannerEditable(record.about.reviewStatus)) return "already-there";
  const unsettled = notYetThePlan(state);
  if (unsettled !== null) return unsettled;
  if (record.about.canSend !== "review") return "not-open";
  if (isChoosing(state)) return "moved";
  if (reload === "removed" || stopped?.reason?.kind === "words-removed") return "words-removed";
  // Notes, or a newer version. "held" is this page's own matter, and so are the table numbers that it is closed for: another, which was loaded again, may have been pressed in.
  const isOwnMatter = readOnly === "older-table-numbers";
  if (reload !== null && reload !== "held" && !(isOwnMatter && reload === "opened")) return "moved";
  if (stopped !== null || (readOnly !== null && !isOwnMatter) || sendableForMs(turn) === 0) return notInTime(state);
  if (!changed && copy?.pieces === 0) return "empty";
  // What goes is what was on screen at the press, and nothing that came after it.
  return isSaved && (record.base?.digest !== press.digest || record.base.heldToken !== press.held) ? "moved" : null;
}

/** After every event: a press that waits goes on by itself as soon as it can, or stops and says why. */
export function sendGoesOn(turn: Turn): void {
  // What the device holds is about to be read, and this comes again after that.
  if (turn.state.ended || turn.effects.some(({ type }) => type === "look")) return;
  const { send, record, copy, changed, personGone, flight, reload } = turn.state;
  if (send?.step === "asking" && record !== null && record.about.canSend !== "review") {
    end(turn, { step: "stopped", why: isPlannerEditable(record.about.reviewStatus) ? notYetThePlan(turn.state) ?? "not-open" : "already-there", sent: { at: record.about.sentAt, name: null } });
    return;
  }
  if (!isUnderWay(send) || send.press === null) {
    readsLeftOver(turn);
    return;
  }
  // Their person has gone, and nothing more goes in their name. What has left is still answered.
  if (personGone) {
    if (flight?.what !== "send" || flight.request === null) end(turn, { step: "stopped", why: "signed-out", unsaid: send.unsaid || (send.step === "sending" && flight === null) });
    return;
  }
  // This page's records are gone: nothing more leaves here, and what the other tabs say is not heard. What has left may have come.
  if (reload === "fault") {
    const mayBeThere = send.step === "sending" || (send.step === "passing-on" && send.press.digest !== null);
    end(turn, { step: "stopped", why: send.step === "saving-first" ? "not-saved" : "failed", unsaid: mayBeThere });
    return;
  }
  // The version on screen at the press, as the first look since then has it.
  const seen = !changed && copy !== null && send.press.digest === null;
  const press = seen ? { ...send.press, digest: copy.digest ?? "" } : send.press;
  if (seen) turn.set({ send: { ...send, press } });
  if (send.step === "passing-on") passesOn(turn, press, seen);
  else if (!sends(turn)) return;
  else if (send.step === "saving-first") goes(turn, press);
  else if (flight === null) end(turn, { step: "stopped", why: unread(turn.state), unsaid: true });
}

/** One that is noted still, though the plan is saved, as after a sign-in that came back: the plan is read, and there is a button again. Not while something keeps the plan from being read. Without a lock another tab may have it under way: not before its time is over. */
function readsLeftOver(turn: Turn): void {
  const { record, flight, sender, personGone, stopped } = turn.state;
  if (record === null || record.sending === null || flight !== null || personGone || stopped !== null || !sends(turn) || phaseOf(turn.state).phase !== "saved") return;
  if (sender === "held" || sendableForMs(turn, { at: record.sending.pressedAt }) === 0) fly(turn, "load");
}

/** The tab that sends hears of it. Where that one has gone this tab takes its place, and carries its own press out. */
function passesOn(turn: Turn, press: SendPress, seen: boolean): void {
  if (!sends(turn)) {
    if (!seen) return;
    turn.emit({ type: "pass-on", press });
    askSender(turn);
    return;
  }
  // The tab before it had taken the press, and may have sent it: that is asked of the plan.
  const taken = turn.state.record?.sending ?? null;
  const { send } = turn.state;
  if (send === null) return;
  turn.set({ send: { ...send, step: taken === null ? "saving-first" : "sending", unsaid: taken !== null } });
  if (taken === null) goes(turn, press);
  else if (turn.state.flight === null) fly(turn, "load");
}

function goes(turn: Turn, press: SendPress): void {
  const { state } = turn;
  const { phase } = phaseOf(state);
  const isSaved = state.flight === null && state.pressing === null && !state.changed && (phase === "saved" || (phase === "view-only" && state.readOnly === "older-table-numbers"));
  const why = whyNot(turn, press, isSaved);
  if (why !== null) {
    const { record } = state;
    end(turn, { step: "stopped", why, sent: why === "already-there" && record !== null ? { at: record.about.sentAt, name: null } : null });
    return;
  }
  // On the device from the press on: a page that is closed while its last changes are saved has sent nothing, and says so when it is opened again.
  // Not over another tab's: with no lock to be had, the two would write over each other without end.
  if (!isSaved) {
    if (state.record?.sending === null) note(turn, press);
    return;
  }
  const sending = note(turn, press);
  const { send } = turn.state;
  if (sending === null || send === null) return;
  const { key, pressedAt: _pressedAt, ...body } = sending;
  turn.set({ send: { ...send, step: "sending" } });
  flySendOnceKept(turn, { key, body });
}

/** The plan could not be read either, so what became of the send is not known. */
function unread({ stopped, personGone }: Pick<BridgeState, "stopped" | "personGone">): SendStop {
  if (personGone || stopped?.cause === "signed-out") return "signed-out";
  if (stopped?.cause === "no-access") return "no-access";
  return stopped !== null && isOutOfReach(stopped.cause) ? "gone" : "failed";
}

/** The table of 6.1, carried out. Whatever ended it, what may be done now comes from the plan as it is read next. */
export function answeredSend(turn: Turn, event: Extract<BridgeEvent, { readonly type: "answered" }>): void {
  const { flight, send } = turn.state;
  if (flight === null || send === null) return;
  const meaning = meaningOfSendAnswer(event.answer, event.withToken);
  switch (meaning.kind) {
    case "sent": {
      const { reviewStatus, sentAt, name, replayed } = meaning.answer;
      const known = send.press?.name ?? turn.state.record?.about.name;
      // The first answer to a send that has been taken back since, or answered by the venue: it is not with them now.
      if (isPlannerEditable(reviewStatus)) end(turn, { step: "stopped", why: "taken-back" });
      else end(turn, { step: "sent", sent: { at: sentAt, name: replayed || name === known ? null : name } }, { reviewStatus, sentAt });
      fly(turn, "load");
      return;
    }
    case "lost":
      if (meaning.left) turn.set({ send: { ...send, unsaid: true } });
      waits(turn, null);
      return;
    case "wait":
      // Once more, where the two minutes allow the wait it names. One that may have gone is asked after for as long as any other.
      if (!send.unsaid && (flight.again || (meaning.seconds ?? 0) * 1000 >= sendableForMs(turn))) {
        end(turn, { step: "stopped", why: "busy" });
        fly(turn, "load");
        return;
      }
      turn.set({ flight: { ...flight, again: true } });
      waits(turn, meaning.seconds);
      return;
    case "retry-now":
      if (flight.atOnce < TIMING.retryAtOnce) askAgain(turn, { atOnce: flight.atOnce + 1 });
      else if (send.unsaid) waits(turn, null);
      else {
        end(turn, { step: "stopped", why: "busy" });
        fly(turn, "load");
      }
      return;
    case "signed-out":
      if (!flight.fresh && event.answer.kind === "response" && event.answer.status === 401) {
        askAgain(turn, { fresh: true });
        return;
      }
      end(turn, { step: "stopped", why: "signed-out", unsaid: send.unsaid });
      stop(turn, "signed-out", meaning.sentence === null ? null : { kind: "said", sentence: meaning.sentence });
      return;
    case "stopped":
      // Said before its key was looked for, and an earlier sending had no answer: that one is asked of the plan.
      if (meaning.asked || !send.unsaid) end(turn, { step: "stopped", why: meaning.why, sent: meaning.stands === null ? null : { at: meaning.stands.sentAt, name: null } }, meaning.stands);
      fly(turn, "load");
      return;
  }
}

function waits(turn: Turn, seconds: number | null): void {
  if (sendableForMs(turn) === 0) isOverdue(turn);
  else waitForTurn(turn, seconds);
}

/** Nothing leaves any more. What may have gone is asked of the plan; and what nobody can have taken was not sent. */
function isOverdue(turn: Turn): void {
  if (turn.state.send?.unsaid === false) end(turn, { step: "stopped", why: "busy" });
  fly(turn, "load");
}

/** Two minutes after the press. One that is on its way is waited for, for as long as any request; and then nothing leaves any more. */
export function sendTimeOver(turn: Turn): void {
  const { send, flight } = turn.state;
  if (!isUnderWay(send)) return;
  // The tab that sends has not said what became of it.
  if (send.step === "passing-on") end(turn, { step: "stopped", why: "failed", unsaid: true });
  else if (send.step === "saving-first" && sends(turn)) end(turn, { step: "stopped", why: notInTime(turn.state) });
  else if (send.step === "sending" && flight?.what === "send" && flight.request === null) isOverdue(turn);
}

/**
 * The plan has just been read, and that settles what is left over of a send: it is with the venue, or it is not. Nothing
 * is sent. `before`: where the plan's review stood as this device last knew it. The answer is the record without it.
 */
export function settledSend(turn: Turn, record: BridgeRecordV1, before: Standing | null): BridgeRecordV1 {
  const { send } = turn.state;
  if (!sends(turn)) {
    // Read while its person was signed out: what the form said of the plan at its venue is over all the same.
    if (turn.state.personGone && isBackSince(send, before === null ? null : { about: before }, record)) turn.set({ send: null });
    return record;
  }
  const { sending, about: { reviewStatus, sentAt } } = record;
  const isThere = !isPlannerEditable(reviewStatus);
  const isOwed = isLeftOver({ send, record });
  const press = sending !== null && isOwed ? { key: sending.key, name: sending.name ?? null, digest: sending.digest, held: null, at: sending.pressedAt } : send?.press ?? null;
  // Or it was not known, and the venue's answer is another one than this device last knew.
  const isAnsweredSince = hasBeenThere(send, reviewStatus) || (send?.why === "not-known" && before !== null && isAnother(record.about, before));
  if (isOwed) turn.timer("send", null);
  // The time is the platform's own. In a page that was opened again the plan's own words say it. One that was called unfinished may have come late.
  if (isThere && (isOwed || send?.why === "not-finished" || send?.why === "not-known")) turn.set({ send: send === null ? null : { ...NOTHING, step: "sent", press, sent: { at: sentAt, name: null } } });
  else if (isOwed || (!isThere && (send?.why === "already-there" || isAnsweredSince))) turn.set({ send: { ...NOTHING, step: "stopped", why: isOwed ? whatBecameOf(record.about, before) : "taken-back", press } });
  // What was last said here is over: the plan has been taken back since, or somebody else has sent it.
  else if (isThere ? isSentSince(send, reviewStatus) : send?.step === "sent") turn.set({ send: null });
  return isOwed ? { ...record, sending: null } : record;
}

type Standing = Pick<PlanAbout, "reviewStatus" | "answeredAt">;

/** Of a press that had no answer, for a plan that is not with the venue now. Only a plan that was sent is anything but a draft. Where it had been sent before, what is read tells the two sendings apart only if the venue's answer is another one, or was given at another time. */
function whatBecameOf(now: Standing, before: Standing | null): SendStop {
  if (now.reviewStatus === "draft") return "not-finished";
  return before === null || isAnother(now, before) ? "taken-back" : "not-known";
}

/** The venue's answer is another one than the one that was known, or was given at another time. */
const isAnother = (now: Standing, before: Standing): boolean =>
  now.reviewStatus !== before.reviewStatus || (now.answeredAt !== null && before.answeredAt !== null && now.answeredAt !== before.answeredAt);

/** It was called unfinished, which is said of a draft alone, and the plan is none now: it has been with the venue since. */
export const hasBeenThere = (send: SendState | null, reviewStatus: ConfigurationReviewStatus): boolean => send?.why === "not-finished" && reviewStatus !== "draft";

/** It says that the plan was not sent, and the venue has it: somebody has sent it since. */
export const isSentSince = (send: SendState | null, reviewStatus: ConfigurationReviewStatus): boolean => !isPlannerEditable(reviewStatus) && send?.step === "stopped" && send.why !== "already-there";

/** It says that the plan went, or is there, and another tab has read since that the venue does not have it any more. */
export const isBackSince = (send: SendState | null, before: { readonly about: Pick<PlanAbout, "reviewStatus"> } | null, now: { readonly about: Pick<PlanAbout, "reviewStatus"> }): boolean =>
  // A device can lose the note that it went without a word: this tab's own record had then never said so.
  (send?.step === "sent" || send?.why === "already-there") && before !== null && before.about.reviewStatus !== now.about.reviewStatus && isPlannerEditable(now.about.reviewStatus);

/** What the tab that sends says of a send, in one that does not: the same words in both. A form that is only open here, or not read yet, is this tab's own. */
export function sendAsTold({ send: mine, record }: Pick<BridgeState, "send" | "record">, { send: theirs, stopped, readOnly }: Pick<BridgeState, "send" | "stopped" | "readOnly">): SendState | null {
  const isTheSame = mine !== null && mine.press !== null && mine.press.key === theirs?.press?.key;
  // A press comes to its end once. What this tab knows of it stands, though the other has still to read it: or the two would hand it to each other without end.
  if (isUnderWay(theirs)) return isTheSame && !isUnderWay(mine) ? mine : { ...theirs, shut: isTheSame && mine.shut };
  if (isTheSame) return theirs;
  if (!isUnderWay(mine)) return mine;
  // Pressed here, and not heard yet.
  if (mine.step === "passing-on") return mine;
  // This tab was to send it, and had not begun when the other took its place.
  if (mine.step === "saving-first") return { ...mine, step: "stopped", why: "not-saved", shut: false };
  // A page that was opened since has no word of it. What it reads of the plan says that it went, or it is not known.
  // The venue may have answered it since, or it was taken back: only a plan that was sent is anything but a draft and not with the venue.
  if (record !== null && isPlannerEditable(record.about.reviewStatus) && record.about.reviewStatus !== "draft") return { ...mine, step: "stopped", why: "taken-back", shut: false };
  return isClosed({ readOnly }) ? null : { ...mine, step: "stopped", why: unread({ stopped, personGone: false }), unsaid: true, shut: false };
}
