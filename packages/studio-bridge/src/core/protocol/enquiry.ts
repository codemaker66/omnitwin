import { digestOfEnquiryKey } from "@omnitwin/types/plan-enquiry-key";
import { PlanSendRequestSchema } from "@omnitwin/types/plan-send-request";
import type { EnquiryRequest } from "../../ports/index.js";
import type { EnquiryField } from "../../ports/studio-surface.js";
import { known, listOf, number, orAbsent, orNull, shape, text as isText, time, yesOrNo, type Checks } from "../records/checks.js";
import { NOBODY } from "../records/scope.js";
import { parsed } from "../records/studio-texts.js";
import { meaningOfEnquiryAnswer, type Heard } from "./answers.js";
import { TIMING } from "./timing.js";

// ---------------------------------------------------------------------------
// A visitor sends their plan with an enquiry (contract 6.1): a machine of its
// own, beside the plan's. It holds the plan up in nothing, so it needs neither
// the plan's lock nor a word in its record, and it may go from any tab.
//
// What somebody types here is their address and their own words to the venue.
// It stands in this page and in this tab's own storage, never in what a device
// keeps nor in what tabs tell each other, and it is gone from both as soon as
// the platform has said that it arrived.
//
// One press is one enquiry: it goes under a key made for it, and is asked for
// again under that key, letter for letter. So asking again is also how to find
// out whether it arrived; and the plan itself says which one went last, by the
// digest of its key.
// ---------------------------------------------------------------------------

/** The waits before each further asking, for as long as a press may leave by itself. */
const WAITS_S = [1, 2, 5, 15, 30] as const;
/** How long a press waits for the last change to be saved. */
const SAVED_WITHIN_MS = 10_000;
/** How long "asked for too often" stands where the platform names no time. */
const REST_S = 300;
/** The platform takes a form that was open for less than this for a program's, keeps what it says and emails nobody: the press of whoever is as quick waits for the rest of it. */
const LEAST_OPEN_MS = 3_000;

/** The most each field takes, by the platform's own rule (GUEST_ENQUIRY_LIMITS), counted as it counts. */
export const ENQUIRY_LIMITS: Readonly<Record<EnquiryField, number>> = { email: 255, name: 200, phone: 30, message: 2000 };
/** The platform's own rule for an address (GuestEnquiryEmailSchema), which would bring half its schemas along with it. What it refuses all the same comes back to the field. */
const AN_ADDRESS = /^(?:[A-Za-z0-9_'+-]+\.)*[A-Za-z0-9_'+-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/u;
export const isAddress = (text: string): boolean => AN_ADDRESS.test(text) && overBy("email", text) === 0;
/** The largest number of guests that an enquiry can name. */
const GUESTS_MAX = 10_000;

export type EnquiryWords = Readonly<Record<EnquiryField, string>>;
export const NO_WORDS: EnquiryWords = { email: "", name: "", phone: "", message: "" };
const FIELDS = ["email", "name", "phone", "message"] as const;

export type EnquiryStop =
  | "offline" | "not-saved" | "empty" | "moved" | "words-removed" | "words-in-doubt" | "already-there" | "not-open" | "no-access" | "gone" | "busy" | "failed"
  /** The page was loaded again before it could leave. */
  | "not-finished"
  /** It left, and nobody can say whether it arrived. */
  | "not-known"
  /** The plan has gone into an account, and none of this was sent. */
  | "in-account"
  /** The same, with one that went before it: what they had begun after that one was not sent. */
  | "in-account-since"
  /** It has gone into an account, and another went last: nobody can say whether this one did before that. */
  | "in-account-unsaid"
  /** Their sign-in ended before it could leave. */
  | "signed-out"
  /** It ended while nobody could say whether it had arrived. */
  | "signed-out-since";
export interface FieldProblem { readonly field: EnquiryField; readonly why: "missing" | "wrong" | "long" }

/** How the plan stands, for a press: read from the plan's own machine, which this one never changes. */
export interface PlanStands {
  /** Why it cannot go, whatever is waited for. */
  readonly why: EnquiryStop | null;
  /** The digest of what is on the screen; null before it has been looked at. */
  readonly seen: string | null;
  /** The version that the platform has, once it is the one on the screen. */
  readonly saved: Pick<EnquiryRequest, "configurationId" | "plan"> & { readonly date: string; readonly guests: number | null } | null;
}

export interface EnquiryPress {
  readonly key: string;
  readonly at: string;
  readonly words: EnquiryWords;
  readonly trap: string;
  /** How long the form had been open. Null where it opened with an address in it already: that says nothing of who filled it in. */
  readonly openMs: number | null;
  /** The last that was known then to have gone, by the digest of its key. */
  readonly before: string | null;
  /** What was on the screen as they pressed, as the first look since has it. */
  readonly seen: string | null;
  /** What leaves, the same each time. Null before it has left. */
  readonly body: EnquiryRequest | null;
}

/** A version of the plan that went with an enquiry. `revision`: null where the plan is known to have been saved again since. `by`: the digest of the key it went under. */
export interface Went { readonly at: string; readonly revision: number | null; readonly by: string; readonly version?: number | undefined }

/** What is left to know a press by that has left: nothing of what its writer wrote. */
interface Left { readonly by: string; readonly before: string | null; readonly revision: number | null }

export interface EnquiryState {
  readonly isOpen: boolean;
  readonly words: EnquiryWords;
  /** The questions for the venue that the message was begun with, for as long as nothing else stands there. */
  readonly given: string;
  /** Every line of them that has been put there. One that they have taken out does not come back; one that this page took out does. */
  readonly offered: readonly string[];
  /** These have gone already. Where they stand in the fields to the letter, nothing of them is left behind. */
  readonly gone: EnquiryWords | null;
  readonly step: "asking" | "saving-first" | "sending" | "sent" | "stopped";
  readonly why: EnquiryStop | null;
  /** The platform itself said why. What this page has read of the plan does not say otherwise: it was read before. */
  readonly isRefused: boolean;
  readonly problem: FieldProblem | null;
  readonly press: EnquiryPress | null;
  /** A press that left and had no answer, for as long as nobody knows what became of it. */
  readonly unsaid: EnquiryPress | null;
  /** One like it whose writer's sign-in has ended. Nothing of what they wrote: by this the plan tells them whether it went, once they are back at this page. */
  readonly leftOut: Left | null;
  /**
   * `revision`: null where the message was kept and no version with it. `words`: for as long as they read it, so that a
   * wrong address can be put right. Null where their sign-in has ended since.
   */
  readonly sent: { readonly at: string; readonly revision: number | null; readonly words: EnquiryWords | null } | null;
  /** The last version that went from this page, for the plan's own line: nothing of what they wrote. */
  readonly went: Went | null;
  /** Until when no other is taken. Else it is a flood of requests that the platform has shut out, and not too many in an hour. */
  readonly until: { readonly at: string; readonly isHourly: boolean } | null;
  /** The request that is out. */
  readonly ask: number | null;
  /** How often this press has been asked for. */
  readonly tries: number;
  readonly requests: number;
}

export const NO_ENQUIRY: EnquiryState = {
  isOpen: false, words: NO_WORDS, given: "", offered: [], gone: null, step: "asking", why: null, isRefused: false, problem: null, press: null, unsaid: null, leftOut: null, sent: null, went: null, until: null, ask: null, tries: 0, requests: 0,
};

export const isOnItsWay = ({ step }: Pick<EnquiryState, "step">): boolean => step === "saving-first" || step === "sending";

interface At { /** By the time of day: a sleeping phone's timers stand still. */ readonly at: string }
export type EnquiryEvent = At & (
  /** `questions`: what they have noted for the venue, to begin the message with. */
  | { readonly type: "opened"; readonly questions: string }
  | { readonly type: "kept"; readonly words: EnquiryWords }
  | { readonly type: "pressed"; readonly key: string; readonly words: EnquiryWords; readonly trap: string; readonly openMs: number | null; readonly online: boolean; readonly stands: PlanStands }
  /** Something has happened to the plan. */
  | { readonly type: "stands"; readonly stands: PlanStands }
  /** The plan was changed, here or in another tab. */
  | { readonly type: "changed" }
  /** "waited": of a press that has left, and of one that was asked for too often. "put-right": back to what they wrote, from the page that says that it went. */
  | { readonly type: "waited" | "looked-again" | "shut" | "put-right" }
  /** What the plan itself says of the last enquiry that went with it. */
  | { readonly type: "read"; readonly went: Went | null }
  /**
   * Whoever wrote it is not here any more; or the plan is in an account, and goes to the venue from there. `went`: the
   * last enquiry that went with it, as the plan says since. `isRead`: it has been read since, and nothing can arrive any more.
   */
  | { readonly type: "over"; readonly isHere: boolean; readonly isRead: boolean; readonly went: Went | null }
  | { readonly type: "answered"; readonly request: number; readonly answer: Heard }
);

export type EnquiryEffect =
  | { readonly type: "ask"; readonly request: number; readonly key: string; readonly body: EnquiryRequest }
  | { readonly type: "wait"; readonly afterMs: number }
  /** What this tab is to have of it now. */
  | { readonly type: "keep" }
  /** The plan's own machine finds out how it stands. */
  | { readonly type: "check-plan" }
  /** The plan is read for this alone: whether an enquiry went with it, and whether it takes one. */
  | { readonly type: "read-plan" };

export interface Enquired { readonly state: EnquiryState; readonly effects: readonly EnquiryEffect[] }

const still = (state: EnquiryState): Enquired => ({ state, effects: [] });
const kept = (state: EnquiryState, ...effects: readonly EnquiryEffect[]): Enquired => ({ state, effects: [{ type: "keep" }, ...effects] });

export function onEnquiry(state: EnquiryState, event: EnquiryEvent): Enquired {
  switch (event.type) {
    case "opened": return opens(state, event.questions);
    // Not while it goes: what goes is what stood there at the press.
    case "kept": return state.isOpen && !isOnItsWay(state) && state.step !== "sent" ? kept({ ...state, words: event.words, problem: stillWrong(state, event.words) }) : still(state);
    case "pressed": return state.isOpen && !isOnItsWay(state) && state.step !== "sent" && !isOfAnAccount(state.why) ? pressed(state, event) : still(state);
    case "stands": return state.step === "saving-first" && state.press !== null ? goes(state, state.press, event) : still(state);
    // While the plan is being put in an account nothing looks at the screen. What it showed at the press cannot be told any more once it shows something else.
    case "changed": return state.step === "saving-first" && state.press?.seen === null ? ends(state, "moved") : still(state);
    case "waited":
      if (state.step === "sending") return state.ask === null ? again(state, event.at) : still(state);
      return still(state.why === "busy" ? rested(state) : state);
    case "looked-again": {
      if (state.step === "sending") return state.ask === null ? again(state, event.at) : still(state);
      // A sleeping phone's timer stood still.
      const now = state.why === "busy" && state.until !== null && Date.parse(event.at) >= Date.parse(state.until.at) ? rested(state) : state;
      return { state: now, effects: state.unsaid === null ? [] : [{ type: "read-plan" }] };
    }
    case "shut": return shuts(state);
    case "put-right": return state.sent !== null && state.sent.words !== null ? still({ ...state, step: "asking", words: state.sent.words, gone: state.sent.words, sent: null }) : still(state);
    case "read": return found(knows(state, event.went), event.went);
    case "over": return over(state, event);
    case "answered": return state.ask === event.request && state.press !== null ? answered(state, state.press, event) : still(state);
  }
}

/** What was said of a field is over once something else stands in it. */
const stillWrong = ({ problem, words }: EnquiryState, now: EnquiryWords): FieldProblem | null => (problem !== null && words[problem.field] === now[problem.field] ? problem : null);

const rested = (state: EnquiryState): EnquiryState => ({ ...state, step: "asking", why: null, until: null });
/** What stands in the fields has gone already. */
const isGone = ({ words, gone }: EnquiryState): boolean => gone !== null && sameWords(cleaned(words), gone);

const linesOf = (text: string): readonly string[] => text.split("\n").filter((line) => line.trim() !== "");
/** `text` without these lines, and without the gap that one of them leaves. */
function withoutLines(text: string, lines: readonly string[]): string {
  if (lines.length === 0) return text;
  return text.split("\n").filter((line) => !lines.includes(line)).join("\n").replace(/\n{3,}/gu, "\n\n").trim();
}

function opens(state: EnquiryState, questions: string): Enquired {
  if (state.isOpen) return still(state);
  // On its way, or nobody knows what became of it: that is what there is to read.
  if (isOnItsWay(state)) return still({ ...state, isOpen: true });
  if (state.unsaid !== null) return kept({ ...state, isOpen: true }, { type: "read-plan" });
  const { words, given, offered } = state, asked = questions.trim();
  // Questions that they have changed since go in, and out. Where they have written there themselves, the same is done line by line: what
  // this page put there and nobody has touched goes once it is asked no more, or the venue would read two numbers of one thing.
  const isBegun = words.message.trim() !== given, asks = linesOf(asked);
  const over = linesOf(words.message).filter((line) => offered.includes(line) && !asks.includes(line)), stays = withoutLines(words.message, over);
  const more = asks.filter((line) => !offered.includes(line) && !words.message.includes(line)).join("\n");
  const message = !isBegun ? asked : more === "" ? stays : [stays.trimEnd(), more].filter((part) => part !== "").join("\n\n");
  // Until when no other is taken is said for as long as it is so.
  const isBusy = state.why === "busy";
  return kept({ ...state, isOpen: true, step: isBusy ? "stopped" : "asking", why: isBusy ? "busy" : null, problem: null, press: null, words: { ...words, message }, given: isBegun ? given : asked, offered: isBegun ? [...new Set([...offered.filter((line) => !over.includes(line)), ...asks])] : asks });
}

function shuts(state: EnquiryState): Enquired {
  if (isOnItsWay(state)) return still({ ...state, isOpen: false });
  if (state.unsaid !== null) return kept({ ...state, isOpen: false });
  // What has gone stood there for as long as they read it, and so did what nothing takes along any more.
  if (state.step === "sent" || isGone(state) || isOfAnAccount(state.why)) return kept({ ...NO_ENQUIRY, went: state.went, requests: state.requests });
  return still({ ...state, isOpen: false, step: "asking", why: state.why === "busy" ? state.why : null, problem: null, press: null, leftOut: null });
}

/** What a page has read of it stays with that page: the tab that saves may put an older record on the device after it. */
const knows = (state: EnquiryState, went: Went | null): EnquiryState => (went !== null && (state.went === null || Date.parse(went.at) > Date.parse(state.went.at)) ? { ...state, went } : state);

const leftBy = ({ key, before, body }: EnquiryPress): Left => ({ by: digestOfEnquiryKey(key), before, revision: body?.plan.revision ?? null });

/**
 * What the plan says of a press that nobody could speak for. It names the last that went, and that by its key. Where that
 * is another one, and not the one that was last at the press, this one may have gone before it, or not at all.
 */
const became = ({ by, before }: Left, went: Went | null): "there" | "not" | "unsaid" => (went === null || went.by === before ? "not" : went.by === by ? "there" : "unsaid");

const toldOf = ({ at }: Went, { revision }: Left, words: EnquiryWords | null): Pick<EnquiryState, "isOpen" | "step" | "sent"> => ({ isOpen: true, step: "sent", sent: { at, revision, words } });

/** The plan has been read, while it is still theirs to send so. */
function found(state: EnquiryState, went: Went | null): Enquired {
  const { unsaid, words, isOpen, requests, leftOut } = state, left = unsaid === null ? leftOut : leftBy(unsaid);
  if (left === null || went === null || isOnItsWay(state) || became(left, went) !== "there") return still(state);
  // What they have changed since, or begun anew, stays there for them to send.
  const pressed = unsaid?.words ?? null;
  if (!sameWords(cleaned(words), pressed ?? NO_WORDS)) return kept({ ...state, step: "asking", why: null, press: null, unsaid: null, leftOut: null, gone: pressed, went });
  return kept({ ...NO_ENQUIRY, went, requests, ...(isOpen ? toldOf(went, left, pressed) : {}) });
}

const isOfAnAccount = (why: EnquiryStop | null): boolean => why === "in-account" || why === "in-account-since" || why === "in-account-unsaid";

/** What may have arrived is told by the plan itself, once it is in an account: "Sent" and "Not sent" are both known then. */
function over(state: EnquiryState, { isHere, isRead, went }: Extract<EnquiryEvent, { readonly type: "over" }>): Enquired {
  const { press, unsaid, step, words, given, gone, why, isOpen } = state;
  const forgotten: EnquiryState = { ...NO_ENQUIRY, went: state.went, requests: state.requests };
  const isHeld = step === "saving-first", isStopped = isOpen && step === "stopped";
  const mine = step === "sending" ? press : unsaid, left = mine === null ? state.leftOut : leftBy(mine);
  if (!isHere) {
    // Whoever sits here now is told no word of theirs. That something went, or did not, is said.
    if (mine === null && !isHeld) return isStopped && (why === "signed-out" || why === "signed-out-since") && FIELDS.every((field) => words[field] === "") ? still(state) : kept(forgotten);
    return kept({ ...forgotten, isOpen: true, step: "stopped", why: mine === null ? "signed-out" : "signed-out-since", leftOut: left });
  }
  if ((isOpen && step === "sent") || (isStopped && isOfAnAccount(why)) || (left !== null && !isRead)) return still(state);
  const now = knows(forgotten, went), told = left === null ? null : became(left, went);
  // What they wrote to the venue and has not gone is theirs to copy: a send of a plan in an account takes no message along.
  const had = told === "there" && mine !== null ? mine.words : gone;
  const message = (had !== null && sameWords(cleaned(words), had)) || words.message.trim() === given ? "" : words.message;
  if (told === "there" && left !== null && went !== null && message === "") return kept({ ...now, ...toldOf(went, left, mine?.words ?? null) });
  const isAsked = told !== null || isHeld || isStopped;
  if (!isAsked && message === "") return kept(now);
  // "Not sent" is an answer to a press. With none, and one that has gone, it would be said of that one.
  const isSince = told === "there" || (!isAsked && now.went !== null);
  return kept({ ...now, isOpen: true, step: "stopped", why: told === "unsaid" ? "in-account-unsaid" : isSince ? "in-account-since" : "in-account", words: { ...NO_WORDS, message } });
}

const lengthOf = (text: string): number => Array.from(text).length;
/** How many characters too many a field holds. */
export const overBy = (field: EnquiryField, text: string): number => Math.max(0, lengthOf(text) - ENQUIRY_LIMITS[field]);

/** A null character comes only with a paste, and nothing can keep one. */
const cleaned = (words: EnquiryWords): EnquiryWords => {
  const { email, name, phone, message } = words;
  const bare = (text: string): string => text.replaceAll("\u0000", "");
  return { email: bare(email).trim(), name: bare(name).trim(), phone: bare(phone).trim(), message: bare(message) };
};

function wrongIn(words: EnquiryWords): FieldProblem | null {
  if (words.email === "") return { field: "email", why: "missing" };
  if (!isAddress(words.email)) return { field: "email", why: "wrong" };
  const long = FIELDS.find((field) => overBy(field, words[field]) > 0);
  return long === undefined ? null : { field: long, why: "long" };
}

const sameWords = (one: EnquiryWords, other: EnquiryWords): boolean => FIELDS.every((field) => one[field] === other[field]);
/** Whether a press now asks after the one that nobody can speak for, and sends nothing new. */
export const asksAfter = ({ unsaid, words }: EnquiryState): boolean => unsaid !== null && sameWords(cleaned(words), unsaid.words);

function pressed(before: EnquiryState, event: Extract<EnquiryEvent, { readonly type: "pressed" }>): Enquired {
  const { key, at, trap, openMs, online, stands } = event;
  const words = cleaned(event.words);
  const state: EnquiryState = { ...before, words, problem: null, until: null, isRefused: false, leftOut: null, gone: null };
  const problem = wrongIn(words);
  // What was said of the last press stands until another one leaves.
  if (problem !== null) return kept({ ...state, step: before.unsaid === null ? "asking" : "stopped", why: before.unsaid === null ? null : "not-known", problem });
  // The very same once more: it goes under the key it had, and arrives once.
  if (before.unsaid !== null && sameWords(before.unsaid.words, words)) return asks({ ...state, press: { ...before.unsaid, at }, tries: 0 });
  const press: EnquiryPress = { key, at, words, trap, openMs, before: before.went?.by ?? null, seen: stands.seen, body: null };
  if (stands.why === null && !online) return ends({ ...state, press }, "offline");
  const told = goes({ ...state, step: "saving-first", why: null, press }, press, { stands, at });
  return told.state.step === "saving-first" ? { state: told.state, effects: [{ type: "keep" }, ...told.effects] } : told;
}

/**
 * A press that waits goes as soon as the platform has what was on the screen and the form has been open for long enough,
 * and never with anything that came after it. The page asks this each time it shows anything, and once the wait is over.
 */
function goes(state: EnquiryState, pressed: EnquiryPress, { stands: { why, seen: now, saved }, at }: { readonly stands: PlanStands; readonly at: string }): Enquired {
  const waitedMs = Math.abs(Date.parse(at) - Date.parse(pressed.at));
  // A page that slept hears how the plan stands before it hears that the time is over.
  if (waitedMs >= SAVED_WITHIN_MS) return ends(state, saved === null ? "not-saved" : "failed");
  if (why !== null) return ends(state, why);
  const press = { ...pressed, seen: pressed.seen ?? now };
  if (saved !== null && saved.plan.digest !== press.seen) return ends(state, "moved");
  const heldMs = press.openMs === null ? 0 : LEAST_OPEN_MS - press.openMs - waitedMs;
  // The same state where nothing is new.
  if (saved === null || heldMs > 0) return { state: press.seen === pressed.seen ? state : { ...state, press }, effects: [{ type: "wait", afterMs: heldMs > 0 ? heldMs : SAVED_WITHIN_MS - waitedMs }] };
  const { words, trap, openMs } = press, { date, guests } = saved;
  const body: EnquiryRequest = {
    configurationId: saved.configurationId, email: words.email,
    ...(words.name === "" ? {} : { name: words.name }), ...(words.phone === "" ? {} : { phone: words.phone }), ...(words.message.trim() === "" ? {} : { message: words.message }),
    // For the venue's own list, which is in the order of the days: the plan says them too.
    ...(date === "" ? {} : { eventDate: date }), ...(guests === null || guests > GUESTS_MAX ? {} : { guestCount: guests }),
    trap, ...(openMs === null ? {} : { openMs: Math.max(openMs, LEAST_OPEN_MS) }), plan: saved.plan,
  };
  return asks({ ...state, press: { ...press, body }, tries: 0 });
}

function asks(state: EnquiryState): Enquired {
  const { press } = state;
  if (press === null || press.body === null) return still(state);
  const request = state.requests + 1;
  // In the tab before it leaves: a page that is loaded again meanwhile asks under the same key.
  return kept({ ...state, step: "sending", why: null, problem: null, ask: request, tries: state.tries + 1, requests: request }, { type: "ask", request, key: press.key, body: press.body });
}

/** How long a press may still leave by itself. Where the time of day was put back meanwhile, not at all. */
const leftMs = (press: EnquiryPress, at: string): number => Math.max(0, TIMING.sendForMs - Math.abs(Date.parse(at) - Date.parse(press.at)));

function again(state: EnquiryState, at: string): Enquired {
  const { press } = state;
  if (press === null) return still(state);
  return leftMs(press, at) > 0 ? asks(state) : unanswered(state);
}

/** Its time is over, and nothing leaves by itself any more. */
const unanswered = (state: EnquiryState): Enquired => (state.unsaid === null ? ends(state, "busy") : ends(state, "not-known", { type: "read-plan" }));

function ends(state: EnquiryState, why: EnquiryStop, ...effects: readonly EnquiryEffect[]): Enquired {
  return kept({ ...state, isOpen: true, step: "stopped", why, ask: null }, ...effects);
}

function answered(state: EnquiryState, press: EnquiryPress, { answer, at }: Extract<EnquiryEvent, { readonly type: "answered" }>): Enquired {
  const meaning = meaningOfEnquiryAnswer(answer);
  const isAskedAfter = state.unsaid?.key === press.key;
  // Of this press alone: an earlier one, with other words, may still be the one that nobody can speak for.
  const settled: EnquiryState = { ...state, ask: null, unsaid: isAskedAfter ? null : state.unsaid };
  const waits = (now: EnquiryState, seconds: number | null): Enquired => {
    const wait = (seconds ?? WAITS_S[Math.min(state.tries, WAITS_S.length) - 1] ?? 30) * 1_000;
    return wait >= leftMs(press, at) ? unanswered(now) : kept({ ...now, ask: null }, { type: "wait", afterMs: wait });
  };
  switch (meaning.kind) {
    case "arrived": {
      const sentAt = meaning.at ?? at;
      const went = meaning.revision === null ? state.went : { at: sentAt, revision: meaning.revision, by: digestOfEnquiryKey(press.key) };
      return kept({ ...NO_ENQUIRY, isOpen: true, step: "sent", sent: { at: sentAt, revision: meaning.revision, words: press.words }, went, requests: state.requests }, { type: "check-plan" }, { type: "read-plan" });
    }
    // It is known by the time of its first press, however often it is asked after.
    case "lost": return waits({ ...state, unsaid: isAskedAfter ? state.unsaid : press }, null);
    case "again": return waits(state, null);
    case "wait":
      if (isAskedAfter) return waits(state, meaning.seconds);
      return ends({ ...settled, until: meaning.seconds === null ? null : { at: new Date(Date.parse(at) + meaning.seconds * 1_000).toISOString(), isHourly: meaning.isHourly } }, "busy", { type: "wait", afterMs: (meaning.seconds ?? REST_S) * 1_000 });
    case "field": return kept({ ...settled, isOpen: true, step: "asking", why: null, problem: { field: meaning.field, why: "wrong" } });
    case "stopped":
      // Said before its key was looked for, and an earlier asking had no answer: nobody can say that it did not arrive.
      return ends({ ...(meaning.asked ? settled : state), isRefused: true }, !meaning.asked && isAskedAfter ? "not-known" : meaning.why, { type: isOfThePlan(meaning.why) ? "check-plan" : "read-plan" });
  }
}

/** Said of what the plan holds or where it stands, which its own machine asks after. Else it is the sending that is refused. */
const isOfThePlan = (why: EnquiryStop): boolean => why === "moved" || why === "words-removed" || why === "already-there";

// What stands in the tab, for a page that is loaded again.

/** `isShut`: they were told that nobody knows what became of it, and shut that. */
interface Kept { readonly for: string; readonly given: string; readonly offered: readonly string[]; readonly words: EnquiryWords; readonly press: EnquiryPress | null; readonly isShut: boolean }
const someWords = shape({ email: isText, name: isText, phone: isText, message: isText } satisfies Checks<EnquiryWords>);
const aBody = shape({
  configurationId: isText, email: isText, name: orAbsent(isText), phone: orAbsent(isText), message: orAbsent(isText),
  eventDate: orAbsent(isText), guestCount: orAbsent(number), trap: isText, openMs: orAbsent(number), plan: known(PlanSendRequestSchema),
} satisfies Checks<EnquiryRequest>);
const aPress = shape({ key: isText, at: time, words: someWords, trap: isText, openMs: orNull(number), before: orNull(isText), seen: orNull(isText), body: orNull(aBody) } satisfies Checks<EnquiryPress>);
const isKept = shape({ for: isText, given: isText, offered: listOf(isText), words: someWords, press: orNull(aPress), isShut: yesOrNo } satisfies Checks<Kept>);

/** Null when there is nothing for the tab to have. `person`: whoever is at the page, by the id their copies are kept under. */
export function enquiryText(state: EnquiryState, person: string): string | null {
  const { words, given, offered, press, unsaid, isOpen } = state;
  if (isGone(state)) return null;
  const goes = isOnItsWay(state) ? press : unsaid;
  return given === "" && goes === null && FIELDS.every((field) => words[field] === "") ? null : JSON.stringify({ for: person, given, offered, words, press: goes, isShut: !isOpen && !isOnItsWay(state) } satisfies Kept);
}

const isTheirs = (kept: Kept, person: string, cameBack: boolean): boolean => kept.for === person || (cameBack && kept.for === NOBODY);

/** Whether what stands in the tab is somebody else's, or not to be read: whoever is here now has no use for it. */
export function isSomebodyElses(text: string, person: string, cameBack: boolean): boolean {
  const said = parsed(text);
  return !isKept(said) || !isTheirs(said as Kept, person, cameBack);
}

/**
 * What the page before this one has left, for the same person: anybody else is told nothing of it. `cameBack`: it was left
 * for the sign-in from here, by a press of theirs, and what they wrote as nobody goes with them.
 */
export function enquiryFrom(text: string | null, person: string, at: string, cameBack = false): Enquired {
  if (text === null) return still(NO_ENQUIRY);
  if (isSomebodyElses(text, person, cameBack)) return kept(NO_ENQUIRY);
  const said = parsed(text) as Kept, { words, given, offered, press, isShut } = said;
  const state: EnquiryState = { ...NO_ENQUIRY, words, given, offered };
  if (press === null) return said.for === person ? still(state) : kept(state);
  if (press.body === null) return ends(state, "not-finished");
  const left: EnquiryState = { ...state, isOpen: true, press, unsaid: press };
  if (leftMs(press, at) > 0) return asks(left);
  const told = ends(left, "not-known");
  return { ...told, state: { ...told.state, isOpen: !isShut } };
}
