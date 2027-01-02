import type { PlanBrief } from "@omnitwin/types/plan-brief";
import type { Sending, SendingForm, VenueAnswered } from "../../ports/studio-surface.js";
import type { BridgeRecordV1, PlanAbout } from "../records/types.js";
import { standingLines } from "../records/names.js";
import { maySend, offered } from "./offered.js";
import { asksOfWords, hasUnsent, isAClients, isAnswered, isToldLittle, isUnderWay, isWithheld, unreadAnswer } from "./phase.js";
import type { BridgeState, SendState, SendStop } from "./state.js";
import { actionsFor, isSaidWithTheAnswer, seesWhatWent, venueOf } from "./status.js";
import { TIMING } from "./timing.js";
import { ANSWER_CHANGED_SINCE, ANSWER_UNREAD, ANSWER_WORDS, CAME_BACK_WORDS, FOR_THE_VENUE, SEND_NEXT_WORDS, SEND_STOPPED_WORDS, SEND_UNKNOWN_WORDS, SEND_WORDS, kindsIn, whenOf, wholeDay } from "./words.js";

// ---------------------------------------------------------------------------
// The button and the form of a send, from what is known (contract 6.1, 8.6).
// Like the status it decides nothing.
// ---------------------------------------------------------------------------

/** Of these there is no button for as long as they are so. That a plan is with its venue ends with a reading, which says so itself. */
/** Another version is on the screen than the one that was pressed for, so it is looked over like the first time. */
export const LOOKS_AGAIN: ReadonlySet<string> = new Set(["moved", "words-removed", "not-finished"] satisfies SendStop[]);
const NO_BUTTON: ReadonlySet<SendStop> = new Set(["empty", "words-in-doubt", "not-open", "signed-out", "no-access"]);

/** What the platform calls a plan that nobody has given a name. It is no name for a venue to find it by, so the field does not hold it. */
export const UNNAMED = "Untitled Layout";

/** Stopped, with nothing gone: the title says so. Of the others it is not known, or the plan has gone, or it can simply be sent. */
const NOT_SENT: ReadonlySet<SendStop> = new Set(["not-saved", "empty", "moved", "words-removed", "words-in-doubt", "not-open", "signed-out", "no-access", "gone", "busy", "failed"]);

export function sendingOf(state: BridgeState, wallNow: number): Sending {
  const { send, record } = state;
  if (record === null) return { button: null, isThere: false, form: null, answer: null };
  const isAway = isUnderWay(send) && send.shut;
  return {
    // Beside an open form that says it goes there is nothing to press.
    button: isAway ? SEND_WORDS.goesOn(venueOf(record)) : maySend(state) && !isUnderWay(send) ? buttonWords(record) : null,
    isThere: false,
    form: send === null || isAway ? null : formOf(state, record, send, wallNow),
    answer: answered(state, record, wallNow),
  };
}

/** A colleague's plan goes to colleagues. */
const isAmongThem = ({ about }: BridgeRecordV1): boolean => about.reader === "venue";
const buttonWords = (record: BridgeRecordV1): string => (isAmongThem(record) ? FOR_THE_VENUE.send : SEND_WORDS.button(venueOf(record)));

/** It went, was answered or taken back, and may go once more. */
const WENT_BEFORE: ReadonlySet<PlanAbout["reviewStatus"]> = new Set(["changes_requested", "rejected", "withdrawn"]);
const askWords = (record: BridgeRecordV1): string =>
  isAmongThem(record) ? FOR_THE_VENUE.asks : (WENT_BEFORE.has(record.about.reviewStatus) ? SEND_WORDS.asksAgain : SEND_WORDS.asks)(venueOf(record));

/** What they had written with their answer, for whoever is about to send it once more: the very words that stand beside the plan, or none. */
function theyWrote(state: BridgeState, record: BridgeRecordV1, wallNow: number): readonly string[] {
  const note = answered(state, record, wallNow)?.note ?? "";
  return note.trim() === "" ? [] : [SEND_WORDS.theyWrote(note)];
}

/** Not to somebody whose sign-in has ended, or who may not open the plan any more: what the venue wrote was for them. An approval has no note, and one that came with an earlier answer isn't shown beside it. */
function answered(state: BridgeState, record: BridgeRecordV1, wallNow: number): VenueAnswered | null {
  const { reviewStatus, answeredAt } = record.about;
  const words = ANSWER_WORDS[reviewStatus];
  if (words === undefined || isWithheld(state)) return null;
  const isUnread = unreadAnswer(state) !== null, seesIt = seesWhatWent(state, null), isChanged = isSaidWithTheAnswer(state) && (seesIt || record.about.savedSinceSent === true);
  return { words: words(venueOf(record), answeredAt === null ? null : whenOf(answeredAt, wallNow)), note: isUnread || isToldLittle(record) || !isAnswered(reviewStatus) ? null : state.answer?.note ?? null, missing: isUnread ? ANSWER_UNREAD : null, approved: reviewStatus === "approved" && !isChanged, changed: isChanged ? ANSWER_CHANGED_SINCE : null, see: isChanged && seesIt ? actionsFor(["see-what-went"], state)[0] ?? null : null };
}

function formOf(state: BridgeState, record: BridgeRecordV1, send: SendState, wallNow: number): SendingForm {
  const venue = venueOf(record);
  const { step, why, press } = send;
  const canPress = step === "asking" || (step === "stopped" && maySend(state));
  // What stood in the way of their press does no more once the plan can be sent.
  const isOver = canPress && !send.unsaid && why !== null && NO_BUTTON.has(why);
  const problem = why === "no-name" ? SEND_WORDS.noName : why === "long-name" ? SEND_WORDS.longName(TIMING.sendNameMax) : null;
  const stopped = step === "stopped" && !isOver;
  // Whoever has pressed it already has read what goes with it, and is told only that they can press again.
  const hadNoAnswer = stopped && !send.unsaid && why === "not-known";
  const isThere = stopped && !send.unsaid && why === "already-there" && !CANNOT_COME_BACK.has(record.about.reviewStatus);
  const first = !stopped || isThere ? null : !send.unsaid && (why === "taken-back" || (why === "already-there" && record.about.reviewStatus === "approved")) ? "news" : "stopped";
  // One that did not go says that and no more. What goes along and what comes next they have read before they pressed.
  const didNotGo = canPress && first === "stopped" && !send.unsaid && why !== null && !LOOKS_AGAIN.has(why);
  // A plan that nobody has named is offered the name of its event.
  const name = press?.name ?? (record.about.name === UNNAMED ? state.copy?.brief?.title ?? "" : record.about.name);
  return {
    title: stopped || step === "sent" ? endedTitle(record, send, canPress, wallNow) : canPress ? askWords(record) : SEND_WORDS.goes(venue),
    lines: [
      ...(stopped ? [stoppedWords(state, record, send, wallNow)] : []), ...(step === "sent" || isThere ? sentWords(record, send) : []),
      ...(canPress && !didNotGo ? asksWords(state, record, wallNow) : []), ...(isUnderWay(send) ? [SEND_WORDS.carriesOn] : []),
    ],
    first,
    name: canPress ? { label: name === "" ? SEND_WORDS.nameIt : SEND_WORDS.name, value: name, maxLength: TIMING.sendNameMax, problem } : null,
    ask: null,
    working: isUnderWay(send) ? workingWords(state, send) : null,
    sendWords: !canPress ? null : hadNoAnswer ? SEND_WORDS.sendAgain : didNotGo ? SEND_WORDS.tryAgain : SEND_WORDS.send,
    isEarly: false, isForACall: stopped && !canPress && why === "not-open",
    sendsNow: canPress && !didNotGo,
    putRight: null,
    closeWords: canPress ? SEND_WORDS.notNow : SEND_WORDS.close,
    actions: actionsFor(step === "stopped" ? offered(state).filter((id) => id === "sign-in" || id === "reload") : [], state),
  };
}

/** Whoever gets the plan asks first when it is. Whether they are told is said before the press, and where a date can be given. */
export function eventWords(brief: PlanBrief | null): string {
  if (brief === null) return SEND_WORDS.noDate([]);
  const { date, guests, schedule, exclusive } = brief;
  const more = [...(guests === "" ? [] : [SEND_WORDS.guests]), ...(schedule.length === 0 ? [] : [SEND_WORDS.order]), ...(exclusive ? [SEND_WORDS.exclusive] : [])];
  return date === "" ? SEND_WORDS.noDate(more) : SEND_WORDS.date(wholeDay(date), more);
}

/** By the words of the standing lines, "Guest names stay on this device", which name each kind the person has used. */
export function staysWords(names: readonly string[]): readonly string[] {
  const lines = standingLines(names, true);
  return lines.length === 0 ? [] : [SEND_WORDS.stays(kindsIn(lines))];
}

/** What has become of it, before any of the lines is read. A plan that was there already is shown as one that has gone, for it has. */
function endedTitle(record: BridgeRecordV1, { step, why, unsaid, sent, press }: SendState, canPress: boolean, wallNow: number): string {
  const venue = venueOf(record);
  if (step !== "sent") {
    if (unsaid) return SEND_WORDS.whether(venue);
    if (why === "already-there" && record.about.reviewStatus === "approved") return SEND_WORDS.notAgain;
    if ((why === "already-there" && record.about.reviewStatus === "archived") || why === null || NOT_SENT.has(why)) return SEND_WORDS.notSent(venue);
    if (why === "not-known") return SEND_WORDS.gotNoAnswer(press === null ? null : whenOf(press.at, wallNow));
    if (why !== "already-there") return canPress ? askWords(record) : buttonWords(record);
  }
  const at = sent?.at ?? null;
  return SEND_WORDS.went(venue, at === null ? null : whenOf(at, wallNow));
}

/** What they wrote, what goes, what comes next and what that means for them. The venue's own admin goes on changing a plan that it has, and its managers and staff do not. */
function asksWords(state: BridgeState, record: BridgeRecordV1, wallNow: number): readonly string[] {
  const { about, base } = record, { reader } = about;
  return [
    ...theyWrote(state, record, wallNow),
    // Beside a plan whose event this reader is not shown, nobody here can say what goes of it.
    base?.withheld.includes("brief") === true ? SEND_WORDS.details : eventWords(state.copy?.brief ?? null), ...staysWords(state.names), ...(hasUnsent(state) || base === null ? [SEND_WORDS.savedFirst] : []),
    // What happens then stands nearest to the press, in one breath.
    [reader === "owner" || reader === "venue" ? SEND_NEXT_WORDS[reader] : SEND_NEXT_WORDS.other, ...(about.changesUnderReview ? [] : [isAClients(record) ? FOR_THE_VENUE.locks : SEND_WORDS.locks])].join(" "),
  ];
}

/** Nobody can withdraw a plan from here on, so nobody is told to. */
const CANNOT_COME_BACK: ReadonlySet<PlanAbout["reviewStatus"]> = new Set(["approved", "archived"]);

function sentWords({ about }: BridgeRecordV1, { sent }: SendState): readonly string[] {
  const isOver = CANNOT_COME_BACK.has(about.reviewStatus);
  return [
    ...(sent === null || sent.name === null ? [] : [SEND_WORDS.wentAs(sent.name)]), ...(isOver ? [] : [about.reader === "owner" ? SEND_NEXT_WORDS.ownerSent : SEND_NEXT_WORDS.otherSent]),
    ...(isOver || about.changesUnderReview ? [] : [isAClients({ about }) ? FOR_THE_VENUE.toChange : SEND_WORDS.toChange]),
  ];
}

function workingWords(state: BridgeState, { step, unsaid }: SendState): string {
  if (step === "saving-first" && (hasUnsent(state) || state.flight?.what === "save")) return SEND_WORDS.saving;
  // Of a window that does not send, the step alone says that nothing has left yet.
  const reads = state.flight?.what === "load" || (state.sender === "waiting" && step === "saving-first");
  if (unsaid || (step === "sending" && reads)) return SEND_WORDS.noAnswer;
  return step === "saving-first" && reads ? SEND_WORDS.checking : SEND_WORDS.sending;
}

function stoppedWords(state: BridgeState, record: BridgeRecordV1, { why, unsaid, press }: SendState, wallNow: number): string {
  if (unsaid) return why === "signed-out" ? SEND_UNKNOWN_WORDS.signedOut : why === "no-access" ? SEND_UNKNOWN_WORDS.noAccess : why === "gone" ? SEND_UNKNOWN_WORDS.gone : SEND_UNKNOWN_WORDS.failed;
  if (why === null || why === "no-name" || why === "long-name") return SEND_STOPPED_WORDS.failed(venueOf(record), null);
  if (why === "already-there" && record.about.reviewStatus === "approved") return SEND_WORDS.approved(venueOf(record));
  if (why === "already-there" && record.about.reviewStatus === "archived") return SEND_WORDS.archived;
  if (why === "taken-back") return (CAME_BACK_WORDS[record.about.reviewStatus] ?? SEND_STOPPED_WORDS[why])(venueOf(record), null);
  // They have answered, and the plan is not saved again yet: nothing is asked of them here any more.
  if (why === "words-in-doubt" && !asksOfWords(state)) return SEND_STOPPED_WORDS.moved(venueOf(record), null);
  return SEND_STOPPED_WORDS[why](venueOf(record), press === null ? null : whenOf(press.at, wallNow));
}
