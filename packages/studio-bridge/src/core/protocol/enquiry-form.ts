import { planBriefGuests } from "@omnitwin/types/plan-brief";
import { isPlannerEditable } from "@omnitwin/types/configuration-review";
import type { EnquiryField, Sending, SendingField, SendingForm } from "../../ports/studio-surface.js";
import type { BridgeRecordV1 } from "../records/types.js";
import { besideWhatWent, lastWent } from "./enquired.js";
import { asksAfter, ENQUIRY_LIMITS, isOnItsWay, overBy, type EnquiryState, type EnquiryStop, type PlanStands, type Went } from "./enquiry.js";
import { mayEnquire, offered } from "./offered.js";
import { asksOfWords, hasUnsent, isChoosing, isLocked, isOutOfReach } from "./phase.js";
import { eventWords, LOOKS_AGAIN, sendingOf, staysWords, UNNAMED } from "./send-form.js";
import type { BridgeState } from "./state.js";
import { actionsFor, venueOf } from "./status.js";
import { ENQUIRY_FIELD_WORDS, ENQUIRY_STOPPED_WORDS, ENQUIRY_WORDS, moment, SEND_WORDS, upToTheMinute, whenOf } from "./words.js";

// ---------------------------------------------------------------------------
// The button and the form of an enquiry, and what it has to know of the plan,
// from what is known (contract 6.1, 8.6). Like the status it decides nothing.
// ---------------------------------------------------------------------------

/** How the plan stands for a press. */
export function standsOf(state: BridgeState): PlanStands {
  const { record, copy, changed } = state;
  const seen = changed || copy === null ? null : copy.digest;
  const why = inTheWay(state);
  if (why !== null || record === null || record.base === null || hasUnsent(state)) return { why, seen, saved: null };
  const { about, base } = record, brief = copy?.brief ?? null;
  const title = brief?.title.trim() ?? "";
  return {
    why, seen,
    saved: {
      configurationId: about.id, date: brief?.date ?? "", guests: brief === null ? null : planBriefGuests(brief),
      // Nobody is asked for a name here. A plan that has none goes by the name of its event, and once it has gone the platform knows whether that is still the event's.
      plan: { revision: base.revision, digest: base.digest, removals: base.removals, ...((about.name === UNNAMED || about.enquiry !== null) && title !== "" && title !== about.name ? { name: title } : {}) },
    },
  };
}

/** Why a press can come to nothing, whatever it waits for; null while it still may go. */
function inTheWay(state: BridgeState): EnquiryStop | null {
  const { record, copy, stopped, reload, readOnly, changed } = state;
  if (state.personGone || stopped?.cause === "signed-out") return "no-access";
  if (stopped !== null && isOutOfReach(stopped.cause)) return stopped.cause === "no-access" ? "no-access" : "gone";
  if (record === null) return "not-saved";
  if (isLocked(state) || !isPlannerEditable(record.about.reviewStatus)) return "already-there";
  if (asksOfWords(state)) return "words-in-doubt";
  if (record.about.canSend !== "enquiry") return "not-open";
  if (record.personDecides === "opened" || isChoosing(state)) return "moved";
  if (reload === "removed" || stopped?.reason?.kind === "words-removed") return "words-removed";
  if (reload !== null && reload !== "held") return "moved";
  if (stopped !== null || readOnly !== null) return hasUnsent(state) ? "not-saved" : "failed";
  return !changed && copy?.pieces === 0 ? "empty" : null;
}

/** Whether an enquiry is what the page shows of a send: how the plan goes to its venue from here, or what is left to say of one. */
export const isAnEnquiry = ({ record }: BridgeState, enquiry: EnquiryState): boolean => record?.about.canSend === "enquiry" || enquiry.isOpen || isOnItsWay(enquiry) || enquiry.unsaid !== null;

export function enquiringOf(state: BridgeState, enquiry: EnquiryState, wallNow: number): Sending {
  const { record } = state;
  const own = sendingOf(state, wallNow);
  if (record === null) return own;
  // Once it is in an account the plan goes for review. What is left to say of an enquiry stands there until they have read it.
  const button = record.about.class === "preview" ? buttonOf(state, record, enquiry) : own.button;
  return { ...own, button, isThere: button === ENQUIRY_WORDS.sendAgain, form: enquiry.isOpen ? formOf(state, record, enquiry, wallNow) : own.form };
}

function buttonOf(state: BridgeState, record: BridgeRecordV1, enquiry: EnquiryState): string | null {
  const venue = venueOf(record);
  // Beside an open form that says it goes there is nothing to press.
  if (isOnItsWay(enquiry)) return enquiry.isOpen ? null : SEND_WORDS.goesOn(venue);
  if (enquiry.unsaid !== null) return SEND_WORDS.whether(venue);
  if (!mayEnquire(state)) return null;
  const went = lastWent(state, enquiry.went);
  return went === null ? SEND_WORDS.button(venue) : besideWhatWent(state, went) === "changed" ? ENQUIRY_WORDS.sendChanges : ENQUIRY_WORDS.sendAgain;
}

const FIELDS: readonly { readonly field: EnquiryField; readonly isNeeded: boolean }[] = [
  { field: "email", isNeeded: true }, { field: "name", isNeeded: false }, { field: "phone", isNeeded: false }, { field: "message", isNeeded: false },
];

function fieldsOf({ words, problem }: EnquiryState): readonly SendingField[] {
  return FIELDS.map(({ field, isNeeded }) => ({
    field, isNeeded, label: ENQUIRY_FIELD_WORDS[field], value: words[field], maxLength: ENQUIRY_LIMITS[field],
    problem: problem?.field !== field ? null : problem.why === "missing" ? ENQUIRY_WORDS.noEmail : problem.why === "long" ? ENQUIRY_WORDS.tooLong(ENQUIRY_LIMITS[field], overBy(field, words[field])) : field === "email" ? ENQUIRY_WORDS.wrongEmail : ENQUIRY_WORDS.notTaken,
  }));
}

function formOf(state: BridgeState, record: BridgeRecordV1, enquiry: EnquiryState, wallNow: number): SendingForm {
  const venue = venueOf(record);
  const { step, why, unsaid, press, sent, until } = enquiry, isGoing = isOnItsWay(enquiry);
  // Nobody can say what became of the last one. With its words a press asks after that one, whatever has stopped another since, and else it sends another.
  const isUnsaid = unsaid !== null && (step === "asking" || why === "not-known"), isAfter = asksAfter(enquiry);
  const isDoubtful = isUnsaid || isAfter || why === "in-account-unsaid" || why === "signed-out-since";
  const stopped = isUnsaid || (step === "stopped" && !(why !== null && !enquiry.isRefused && isPutRight(why, state) && mayEnquire(state)));
  // That nothing can be sent from here the platform has just said, whatever the page was told as it opened.
  const isClosed = step === "stopped" && why === "not-open" && enquiry.isRefused;
  const canPress = step === "asking" || isUnsaid || (step === "stopped" && !isClosed && (mayEnquire(state) || why === "offline" || why === "not-saved"));
  // One that did not go says that and no more. What goes along and what comes next they have read before they pressed.
  const didNotGo = canPress && stopped && !isUnsaid && !isAfter && why !== null && !LOOKS_AGAIN.has(why);
  const went = lastWent(state, enquiry.went);
  const title = step === "sent" && sent !== null ? SEND_WORDS.went(venue, whenOf(sent.at, wallNow))
    : why === "in-account-since" && went !== null ? SEND_WORDS.went(venue, whenOf(went.at, wallNow))
    : isGoing ? SEND_WORDS.goes(venue)
      : isDoubtful ? SEND_WORDS.whether(venue)
        : stopped ? SEND_WORDS.notSent(venue)
          : (went === null ? SEND_WORDS.asks : SEND_WORDS.asksAgain)(venue);
  return {
    title,
    lines: [
      ...(stopped && why !== null && why !== "not-known" ? [ENQUIRY_STOPPED_WORDS[why](venue, until === null ? null : { ...until, at: moment(upToTheMinute(until.at), wallNow) })] : []),
      // Also of one from before the one that this is about.
      ...(unsaid !== null && !isGoing ? [`${ENQUIRY_WORDS.noAnswerTo(whenOf(unsaid.at, wallNow))}${isAfter && canPress ? ` ${ENQUIRY_WORDS.notTwice}` : isUnsaid ? ` ${ENQUIRY_WORDS.another}` : ""}`] : []),
      // With no field for it any more, it is theirs to copy.
      ...(step === "stopped" && !canPress && enquiry.words.message.trim() !== "" ? [ENQUIRY_WORDS.hadWritten(enquiry.words.message.trim())] : []),
      ...(step === "sent" && sent !== null ? [...(sent.words === null ? [] : [ENQUIRY_WORDS.answersTo(sent.words.email)]), ENQUIRY_WORDS.sayItArrived, sent.revision === null ? ENQUIRY_WORDS.withoutPlan : ENQUIRY_WORDS.keepsThat] : []),
      ...(canPress && !isAfter && !didNotGo ? asksWords(state, went, wallNow) : []),
      ...(isGoing ? [step === "saving-first" ? ENQUIRY_WORDS.goesAsItIs : SEND_WORDS.carriesOn] : []),
    ],
    first: stopped ? "stopped" : null,
    name: null,
    ask: canPress ? fieldsOf(enquiry) : null,
    working: !isGoing ? null : step === "saving-first" && hasUnsent(state) ? SEND_WORDS.saving : unsaid === null || unsaid.key !== press?.key ? SEND_WORDS.sending : ENQUIRY_WORDS.noAnswer,
    sendWords: !canPress ? null : isAfter || didNotGo ? ENQUIRY_WORDS.askAgain : SEND_WORDS.send,
    isEarly: didNotGo && until !== null && wallNow < Date.parse(until.at), isForACall: stopped && !canPress && why === "not-open",
    sendsNow: canPress && !isAfter && !didNotGo,
    putRight: sent !== null && sent.words !== null && mayEnquire(state) ? ENQUIRY_WORDS.putRight : null,
    closeWords: canPress && !isAfter ? SEND_WORDS.notNow : SEND_WORDS.close,
    actions: actionsFor(step === "stopped" ? offered(state).filter((id) => id === "reload" || (id === "sign-in" && why === "signed-out-since")) : [], state),
  };
}

/** What stood in the way of their press does no more once the plan can be sent, by what this page knows of it. */
const isPutRight = (why: EnquiryStop, state: BridgeState): boolean => (why === "offline" && state.online) || why === "not-saved" || why === "empty" || why === "words-in-doubt" || why === "not-open" || why === "no-access" || why === "signed-out" || why === "signed-out-since";

/** What goes, who gets it, and what it means for them. */
function asksWords(state: BridgeState, went: Went | null, wallNow: number): readonly string[] {
  return [
    ...(went === null ? [] : [besideWhatWent(state, went) === "same" ? ENQUIRY_WORDS.hasThis(whenOf(went.at, wallNow)) : ENQUIRY_WORDS.hasOlder(whenOf(went.at, wallNow))]),
    // The questions for the venue are the message here, and so they go.
    eventWords(state.copy?.brief ?? null), ...staysWords(state.names.filter((name) => name !== "event/questions")), ...(hasUnsent(state) ? [SEND_WORDS.savedFirst] : []),
    ENQUIRY_WORDS.next,
  ];
}
