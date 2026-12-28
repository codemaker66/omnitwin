import type { Sending, SendingForm, VenueAnswered } from "../../ports/studio-surface.js";
import type { BridgeRecordV1, PlanAbout } from "../records/types.js";
import { maySend, offered } from "./offered.js";
import { asksOfWords, hasUnsent, isToldLittle, isUnderWay, isWithheld, unreadAnswer } from "./phase.js";
import type { BridgeState, SendState, SendStop } from "./state.js";
import { actionsFor, venueOf } from "./status.js";
import { TIMING } from "./timing.js";
import { ANSWER_UNREAD, ANSWER_WORDS, CAME_BACK_WORDS, SEND_STOPPED_WORDS, SEND_UNKNOWN_WORDS, SEND_WORDS, whenOf } from "./words.js";

// ---------------------------------------------------------------------------
// The button and the form of a send, from what is known (contract 6.1, 8.6).
// Like the status it decides nothing.
// ---------------------------------------------------------------------------

/** Of these there is no button for as long as they are so. That a plan is with its venue ends with a reading, which says so itself. */
const NO_BUTTON: ReadonlySet<SendStop> = new Set(["empty", "words-in-doubt", "not-open", "signed-out", "no-access"]);

export function sendingOf(state: BridgeState, wallNow: number): Sending {
  const { send, record } = state;
  if (record === null) return { button: null, form: null, answer: null };
  const isAway = isUnderWay(send) && send.shut;
  return {
    // Beside an open form that says it goes there is nothing to press.
    button: isAway || (maySend(state) && !isUnderWay(send)) ? SEND_WORDS.button(venueOf(record)) : null,
    form: send === null || isAway ? null : formOf(state, record, send, wallNow),
    answer: answered(state, record, wallNow),
  };
}

/** Not to somebody whose sign-in has ended, or who may not open the plan any more: what the venue wrote was for them. */
function answered(state: BridgeState, record: BridgeRecordV1, wallNow: number): VenueAnswered | null {
  const { reviewStatus, answeredAt } = record.about;
  const words = ANSWER_WORDS[reviewStatus];
  if (words === undefined || isWithheld(state)) return null;
  const isUnread = unreadAnswer(state) !== null;
  return { words: words(venueOf(record), answeredAt === null ? null : whenOf(answeredAt, wallNow)), note: isUnread || isToldLittle(record) ? null : state.answer?.note ?? null, missing: isUnread ? ANSWER_UNREAD : null };
}

function formOf(state: BridgeState, record: BridgeRecordV1, send: SendState, wallNow: number): SendingForm {
  const venue = venueOf(record);
  const { step, why, press } = send;
  const canPress = step === "asking" || (step === "stopped" && maySend(state));
  // What stood in the way of their press does no more once the plan can be sent.
  const isOver = canPress && !send.unsaid && why !== null && NO_BUTTON.has(why);
  const problem = why === "no-name" ? SEND_WORDS.noName : why === "long-name" ? SEND_WORDS.longName(TIMING.sendNameMax) : null;
  const sentAt = send.sent?.at ?? null, stopped = step === "stopped" && !isOver;
  return {
    title: step === "sent" ? SEND_WORDS.went(venue, sentAt === null ? null : whenOf(sentAt, wallNow)) : canPress ? SEND_WORDS.asks(venue) : isUnderWay(send) ? SEND_WORDS.goes(venue) : SEND_WORDS.button(venue),
    lines: [...(stopped ? [stoppedWords(state, record, send, wallNow)] : []), ...(step === "sent" ? sentWords(record, send) : []), ...(canPress ? asksWords(state, record, wallNow) : [])],
    stopped,
    name: canPress ? { label: SEND_WORDS.name, value: press?.name ?? record.about.name, maxLength: TIMING.sendNameMax, problem } : null,
    working: isUnderWay(send) ? workingWords(state, send) : null,
    sendWords: canPress ? SEND_WORDS.send : null,
    closeWords: canPress ? SEND_WORDS.notNow : SEND_WORDS.close,
    actions: actionsFor(step === "stopped" ? offered(state).filter((id) => id === "sign-in" || id === "reload") : [], state),
  };
}

/** What goes, and what that means for them. The venue's own admin goes on changing a plan that it has, and its managers and staff do not. */
function asksWords(state: BridgeState, { about, base }: BridgeRecordV1, wallNow: number): readonly string[] {
  const what = hasUnsent(state) || base === null ? SEND_WORDS.savedFirst : SEND_WORDS.asSaved(whenOf(base.savedAt, wallNow));
  return [what, SEND_WORDS.details, ...(about.changesUnderReview ? [] : [SEND_WORDS.locks])];
}

/** Nobody can withdraw a plan from here on, so nobody is told to. */
const CANNOT_COME_BACK: ReadonlySet<PlanAbout["reviewStatus"]> = new Set(["approved", "archived"]);

function sentWords({ about }: BridgeRecordV1, { sent }: SendState): readonly string[] {
  return [...(sent === null || sent.name === null ? [] : [SEND_WORDS.wentAs(sent.name)]), ...(about.changesUnderReview || CANNOT_COME_BACK.has(about.reviewStatus) ? [] : [SEND_WORDS.toChange])];
}

function workingWords(state: BridgeState, { step, unsaid }: SendState): string {
  if (step === "saving-first" && (hasUnsent(state) || state.flight?.what === "save")) return SEND_WORDS.saving;
  // Of a window that does not send, the step alone says that nothing has left yet.
  const reads = state.flight?.what === "load" || (state.sender === "waiting" && step === "saving-first");
  if (unsaid || (step === "sending" && reads)) return SEND_WORDS.noAnswer;
  return step === "saving-first" && reads ? SEND_WORDS.checking : SEND_WORDS.sending;
}

function stoppedWords(state: BridgeState, record: BridgeRecordV1, { why, unsaid, press, sent }: SendState, wallNow: number): string {
  if (unsaid) return why === "signed-out" ? SEND_UNKNOWN_WORDS.signedOut : why === "no-access" ? SEND_UNKNOWN_WORDS.noAccess : why === "gone" ? SEND_UNKNOWN_WORDS.gone : SEND_UNKNOWN_WORDS.failed;
  if (why === null || why === "no-name" || why === "long-name") return SEND_STOPPED_WORDS.failed(venueOf(record), null);
  if (why === "already-there" && record.about.reviewStatus === "approved") return SEND_WORDS.approved(venueOf(record));
  if (why === "already-there" && record.about.reviewStatus === "archived") return SEND_WORDS.archived;
  if (why === "taken-back") return (CAME_BACK_WORDS[record.about.reviewStatus] ?? SEND_STOPPED_WORDS[why])(venueOf(record), null);
  // They have answered, and the plan is not saved again yet: nothing is asked of them here any more.
  if (why === "words-in-doubt" && !asksOfWords(state)) return SEND_STOPPED_WORDS.moved(venueOf(record), null);
  const at = why === "already-there" ? sent?.at ?? null : press?.at ?? null;
  return SEND_STOPPED_WORDS[why](venueOf(record), at === null ? null : whenOf(at, wallNow));
}
