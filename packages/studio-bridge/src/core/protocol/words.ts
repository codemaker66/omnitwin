import type { ActionId, EnquiryField, OutcomeCode, OutcomeKind, ReadOnlyReason } from "../../ports/studio-surface.js";
import type { ConfigurationReviewStatus } from "@omnitwin/types";
import { PLAN_GUEST_LIMITS } from "@omnitwin/types/plan-guests";
import type { SetAsideWhy } from "../records/types.js";
import type { EnquiryStop } from "./enquiry.js";
import type { Places, SendStop } from "./state.js";

// ---------------------------------------------------------------------------
// Every sentence the bridge says, in one table (contract 4.5, 5.1 and 5.3).
//
// Studio prints them as they are and writes none of its own. A sentence says
// what is known, and what the person can do; none says that something is saved
// or kept before the server or the device has said so.
// ---------------------------------------------------------------------------

const counted = (n: number, one: string, many: string): string => `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;
const pieces = (count: number): string => `${count.toLocaleString("en-GB")} ${count === 1 ? "piece" : "pieces"}`;
/** Where words stood that went, or may have gone: on pieces, in what `event` calls the event's details, or both. */
const places = ({ pieces: count, event: inEvent }: Places, on: string, event: string): string => [...(count > 0 || !inEvent ? [`${on}${pieces(count)}`] : []), ...(inEvent ? [event] : [])].join(" and ");
/** On one line, and of a long note as much as shows which it is. */
function quoted(text: string): string {
  const letters = Array.from(text.trim().replace(/\s+/gu, " "));
  return `“${letters.length > 100 ? `${letters.slice(0, 99).join("")}…` : letters.join("")}”`;
}
const kilobytes = (bytes: number): string => Math.ceil(bytes / 1024).toLocaleString("en-GB");

export const STATE_WORDS = {
  opening: "Opening",
  saved: "Saved",
  saving: "Saving",
  offline: "Offline: kept on this device",
  notSaved: "Not saved: kept on this device",
  /** For what the person can put right where they are looking. */
  notSavedYet: "Not saved",
  paused: "Saving is paused for a moment. Kept on this device.",
  changed: "Changed elsewhere",
} as const;

/** The same words for work that only this tab holds. Never "on this device" then (5.1), nor that nothing is lost: it goes with the tab. */
export function inThisTab(words: string): string {
  return words.replaceAll("on this device", "in this tab").replace(" Nothing is lost.", "").replace(/^Not saved$/u, "Not saved: kept in this tab");
}

export const REASON_WORDS = {
  signedOut: "Your sign-in has ended. Changes save when you sign in.",
  signedOutChoosing: "Your sign-in has ended. Sign in to choose.",
  noAccess: "You can no longer change this plan.",
  gone: "This plan is no longer on Venviewer.",
  signInOrNotFound: "This plan was not found. If it is saved to an account, sign in to save these changes.",
  /** The same with nothing unsent. */
  signInToOpen: "This plan was not found. If it is saved to an account, sign in to open it.",
  savingNotOpen: "Changes stay on this device",
  tooManyPieces: (count: number, limit: number) =>
    `This plan has ${pieces(count)}. Venviewer keeps up to ${limit.toLocaleString("en-GB")}. Remove ${(count - limit).toLocaleString("en-GB")} to save.`,
  tooLarge: (bytes: number, limit: number, byLink: boolean) =>
    `This plan is too large to save from here: ${kilobytes(bytes)} KB, and Venviewer takes up to ${kilobytes(limit)} KB${byLink ? " from a plan opened by its link" : ""}.`,
  outside: (count: number) => (count === 1
    ? "1 piece is outside the room as Venviewer has it. Move it in to save."
    : `${count === 0 ? "Some pieces" : pieces(count)} are outside the room as Venviewer has it. Move them in to save.`),
  held: "A piece with a note that cannot be shown here was removed. Put it back to save.",
  noteThere: "The other version has a note that cannot be shown here, and yours would take its place. Show the other version to go on.",
  document: "This plan could not be saved as it is. Nothing is lost.",
  fault: "This device’s records of the plan are missing or cannot be read. Reload to open the plan again.",
  wordsRemoved: "Words were removed from this plan for privacy. Reload to remove them here. Your changes stay.",
  /** Work that only this tab holds goes with a reload, and the words cannot leave it while the page is open. */
  wordsRemovedInTab: "Words were removed from this plan for privacy, and this tab still has them. Nothing more is saved from here, and a reload loses your changes.",
  wordsInDoubt: (where: Places, named: readonly string[], more: number) => `Words ${places(where, "on ", "in the event details")} may have been removed from this plan for privacy: ${named.map(quoted).join(", ")}${more === 0 ? "" : ` and ${more.toLocaleString("en-GB")} more`}. Do they stay?`,
  answerFirst: "The plan can be changed again once you have answered.",
  earlierPlanner: "This device holds changes made in the earlier planner. Once this plan is saved here, they can no longer be saved there.",
  notFurnished: "This room opens in the earlier planner.",
  newerDocument: "Reload to continue.",
} as const;

export const CHANGED_WORDS = {
  /** They themselves, on another device or in another window. */
  you: "You",
  by: (who: string | null, when: string | null) => `${who === null ? "This plan was changed" : `${who} changed this plan`}${when === null ? " elsewhere" : ` ${when}`}.`,
  /** Beside the line above it, which names the newest: two changes can fall within one minute, and this tells them apart. */
  further: (count: number) => `${count.toLocaleString("en-GB")} versions have been saved since the one you changed.`,
  /** A version of theirs that was brought back, where no other has been saved since the one it was made from: only more of that one is shown to them by now. */
  differs: "The saved plan differs from your version.",
  asked: "Your changes are only on this device until you choose.",
  /** Whose the other version is, where the page has been told. */
  theirs: (who: string | null) => (who === null || who === CHANGED_WORDS.you ? "The other version" : `${who}’s version`),
  /** To whoever may look back. Without this nobody could tell what a press takes from a colleague. */
  staysThere: (theirs: string) => `${theirs} stays in “${HISTORY_WORDS.button}”, without its notes.`,
  /** Opened by "Open that work", over the version it was made from. */
  fromNobody: "This work was made here with nobody signed in. Nothing is saved until you choose.",
  /** The same while saving is closed, and there is nothing yet to keep it with. */
  madeByNobody: "This work was made here with nobody signed in.",
  sent: {
    sent: "This plan was sent to the venue, so it cannot be changed now.",
    "in-review": "The venue is reviewing this plan, so it cannot be changed now.",
    approved: "This plan is approved, so it cannot be changed now.",
    archived: "This plan is archived, so it cannot be changed now.",
    snapshot: "This is the version that was sent, so it cannot be changed.",
  },
  since: "Your changes since then are kept on this device.",
  wordsFirst: "Your changes are kept on this device. Words were removed from this plan for privacy. Reload to remove them here, and then choose.",
} as const;

export const NOTICE_WORDS = {
  restored: (when: string | null) => (when === null ? "Restored changes on this device." : `Restored changes from ${when} on this device.`),
  notChecked: (when: string) => `Not checked against Venviewer since ${when}.`,
  broughtIn: "The newer saved version is open.",
  /** Not "the newest": with no connection nobody can know that. */
  cameIn: "Changed elsewhere. The newer version is on your screen.",
  /** Not "you": a computer may be used by others too. */
  begun: (when: string) => `This plan was begun here ${when}.`,
  begunToo: (when: string, isNobodys: boolean) => `Another plan was begun here ${when}${isNobodys ? ", with nobody signed in" : ""}.`,
  /** They brought an earlier version back from the plan's history, and the page has opened on it. */
  broughtBack: (from: string) => `The room is as it was ${from}. What stood here before is under “${HISTORY_WORDS.button}”.`,
  notBroughtBack: "The earlier room was not brought back. “Earlier versions” says why.",
  broughtBackUnknown: "Nobody can say yet whether the earlier room was brought back. See “Earlier versions”.",
  loadedAgain: "This plan was loaded again.",
  wordsChanged: (where: Places) => `Words were removed from ${places(where, "", "the event details")} for privacy.`,
  wordsNotRemoved: "The words could not be taken out on this device. Nothing was changed.",
  mineNotKept: "Your version could not be kept on this device, so nothing was replaced.",
  theirsNotKept: "The other version could not be kept on this device. Press Keep mine again to go on without it.",
  changedMeanwhile: "Something was changed here meanwhile, so nothing was replaced.",
  otherNotTaken: "This device could not take the other version, so nothing was replaced.",
  tenKept: "Ten versions are kept on this device already.",
  savedVersionUnread: "The saved version could not be read. Nothing was changed.",
  notWithdrawn: "The plan was not withdrawn. Nothing was changed.",
  withdrawnUnknown: "No answer came, so it is not known whether the plan was withdrawn.",
  inAccount: "This plan is in your account now.",
  notInAccount: "The plan was not saved to your account.",
  venueAtWork: "The venue is working with this plan, so it was not saved to your account.",
  inAccountUnknown: "It is not known yet whether the plan is in your account.",
  notMade: "The new plan was not made. Your work is kept on this device.",
  tooManyMade: (after: string) => `The new plan was not made, because too many were asked for from this network. Try again after ${after}. Your work is kept on this device.`,
  madeUnknown: "It is not known whether the new plan was made. Your work is kept on this device.",
  notRestored: "That version could not be brought back. Nothing was replaced.",
  notBrought: "That work could not be opened here. It is still on this device, and nothing was replaced.",
} as const;

/** The parts of an event's day beside a plan, for the venue's people: what each goes by, and a press that chooses this plan for it (6.8). */
export const ACT_WORDS = {
  title: "Through the day",
  when: (time: string | null, room: string) => (time === null ? room : `${time}, ${room}`),
  none: "No layout yet.",
  byThis: "Uses this plan as it is now.",
  byEarlier: (when: string) => `Uses this plan as it was ${when}.`,
  /** Its name stands after it. */
  byAnother: (when: string) => `Uses another layout, as it was ${when}:`,
  opensAsItIs: "It may have changed since",
  opensElsewhere: "Opens in the earlier planner. It may have changed since",
  see: "See that version",
  use: "Use this plan",
  useNow: "Use it as it is now",
  useInstead: "Use this plan instead",
  working: "Choosing this plan…",
  trouble: {
    offline: "You’re offline, so nothing was chosen. Try again when you’re back online.",
    unsaved: "Your last changes are not saved yet, so nothing was chosen. Press again once they are.",
    changed: "This plan has a newer version than the one you have open, so nothing was chosen. Look at that first, and press again.",
    "no-answer": "No answer came, so nobody can say yet whether this plan was chosen. Press again: it will not be chosen twice.",
    busy: "That was asked for too often in a short time. Try again in a few minutes.",
    "signed-out": "Your sign-in has ended, so nothing was chosen. Sign in, and press again.",
    "not-theirs": "Your account cannot choose layouts for this event, so nothing was chosen.",
    "not-there": "The venue’s diary does not have this part of the day any more, so nothing was chosen.",
    refused: "The venue’s diary did not take this plan for it. Nothing was chosen.",
    unread: "This plan was chosen. The diary could not be read again just now, so what stands here is from before.",
  },
} as const;

/** A plan that is nobody's is removed some days after its last save, and says so for as long as nothing keeps it. */
export const NOBODYS_WORDS = { keptUntil: (when: string) => `Not in an account: kept until ${when}.`, over: "Not in an account: it can be removed at any time.", plainly: "Not in an account." } as const;
/** Beside "Save to your account": whose that is, on a computer that others use too. */
export const signedInAs = (name: string): string => `You are signed in as ${name}.`;

export const ASIDE_WORDS: Readonly<Record<SetAsideWhy, (from: string, until: string) => string>> = {
  mine: (from, until) => `Your version from ${from} is kept on this device until ${until}.`,
  "open-saved-version": (from, until) => `Your version from ${from} is kept on this device until ${until}.`,
  nobodys: (from, until) => `Work made here with nobody signed in, set aside at ${from}, is kept on this device until ${until}.`,
  theirs: (from, until) => `The other version, set aside at ${from}, is kept on this device until ${until}.`,
  "own-last-save": (from, until) => `Your last saved version, set aside at ${from}, is kept on this device until ${until}.`,
  unreadable: (from, until) => `A copy that could not be read, set aside at ${from}, is kept on this device until ${until}.`,
};

export const RELOAD_WORDS = {
  newer: "A newer version is ready. Reload to open it.",
  /** Where it comes in by itself as soon as nothing is under way here. */
  newerHere: "A newer version is ready. It opens here when you have finished, or reload to open it now.",
  opened: "This plan can be changed again. Reload to change it.",
  held: "Reload to continue.",
  notes: "This plan has notes that can be shown to you now. Reload to show them.",
  /** The event is one of the things that they were not given until now. */
  more: "More of this plan is open to you now. Reload to see it.",
  removed: "Words were removed from this plan for privacy. Reload to open it without them.",
} as const;

/**
 * Sending a plan to its venue, which goes by the name the load gives it (6.1). None says that a plan went, or that it did
 * not, while nobody knows.
 */
export const SEND_WORDS = {
  button: (venue: string) => `Send to ${venue}`,
  asks: (venue: string) => `Send this plan to ${venue}?`,
  /** After an answer that asked for something, or a withdrawal. */
  asksAgain: (venue: string) => `Send it to ${venue} again?`,
  theyWrote: (note: string) => `They wrote: ${quoted(note)}`,
  goes: (venue: string) => `Sending to ${venue}`,
  went: (venue: string, when: string | null) => `Sent to ${venue}${when === null ? "" : ` ${when}`}`,
  /** Of a press that sent nothing. */
  notSent: (venue: string) => `Not sent to ${venue}`,
  notAgain: "Not sent again",
  /** While nobody can say whether it has gone. */
  whether: (venue: string) => `Did it reach ${venue}?`,
  /** On the button while it goes and its form is shut. */
  goesOn: (venue: string) => `Sending to ${venue}\u2026`,
  carriesOn: "You can close this. It carries on, and this opens again when there is something to tell you.",
  savedFirst: "Your last changes are saved first, and go with it.",
  details: "Event details saved with the plan go too.",
  guests: "the number of guests",
  order: "the running order",
  exclusive: "your question about exclusive hire",
  date: (when: string, more: readonly string[]) => `The date, ${when},${more.length === 0 ? " goes" : ` ${more.length === 1 ? "and " : ""}${listed(more)} go`} with it.`,
  /** The field stands in Studio's own form, under that name. */
  noDate: (more: readonly string[]) => `${more.length === 0 ? "" : `${listed(more).replace(/^./u, (first) => first.toUpperCase())} ${more.length === 1 ? "goes" : "go"} with it. `}This plan gives no date yet. You can add one in Event details.`,
  stays: (what: string) => `${what} stay on this device and do not go.`,
  locks: "While they have it, you can only look at it or withdraw it.",
  toChange: "Until then you can look at it here. To change it, withdraw it first.",
  /** A colleague had given the plan another name meanwhile. */
  wentAs: (name: string) => `It went under the name it has now: ${name}.`,
  name: "The plan’s name",
  /** Nobody has given it one yet. */
  nameIt: "Give it a name the venue will know",
  noName: "Give the plan a name first.",
  longName: (limit: number) => `A name can have up to ${limit.toLocaleString("en-GB")} characters.`,
  send: "Send it now",
  sendAgain: "Send it again",
  /** After one that did not go. */
  tryAgain: "Try again",
  gotNoAnswer: (when: string | null) => `The send${when === null ? "" : ` ${when}`} got no answer`,
  notNow: "Not now",
  close: "Close",
  saving: "Saving your last changes first\u2026",
  /** Under a title that names the venue. */
  sending: "The plan is on its way\u2026",
  /** Before it goes: the plan is being read once more. */
  checking: "Checking the plan before it goes\u2026",
  noAnswer: "No answer yet. The plan may have gone. Checking again.",
  approved: (venue: string) => `${atStart(venue)} has approved this plan already.`,
  archived: "This plan is archived.",
  changedSince: "The venue has changed this plan since it was sent.",
} as const;
/** What comes next, for whoever sends it: the platform writes to the plan's owner when the venue answers, and to those of the venue who review plans when one comes in. */
export const SEND_NEXT_WORDS = {
  owner: "They look at it and answer you by email, and on this page. Sending it does not book the room.",
  venue: "Colleagues who review plans get an email. Their answer shows on this page.",
  other: "They look at it, and their answer shows on this page. Sending it does not book the room.",
  ownerSent: "Their answer comes to you by email, and shows on this page.",
  otherSent: "Their answer shows on this page.",
} as const;
const atStart = (name: string): string => `${name.charAt(0).toUpperCase()}${name.slice(1)}`;

/** What became of a plan that went and is not with the venue any more. */
export const CAME_BACK_WORDS: Readonly<Partial<Record<ConfigurationReviewStatus, (venue: string) => string>>> = {
  changes_requested: (venue) => `This plan went to ${venue}, and they have asked for changes.`,
  rejected: (venue) => `This plan went to ${venue}, and they have turned it down.`,
  withdrawn: (venue) => `This plan went to ${venue}, and has been withdrawn since.`,
};

/** What the venue has answered, at the plan's own line for as long as it stands so. What it wrote with that follows, in its own words. */
export const ANSWER_WORDS: Readonly<Partial<Record<ConfigurationReviewStatus, (venue: string, when: string | null) => string>>> = {
  changes_requested: (venue, when) => `${atStart(venue)} asked for changes${when === null ? "" : ` ${when}`}.`,
  rejected: (venue, when) => `${atStart(venue)} turned this plan down${when === null ? "" : ` ${when}`}.`,
  approved: (venue, when) => `${atStart(venue)} approved this plan${when === null ? "" : ` ${when}`}.`,
};
/** Beside that the plan is no longer on the platform. */
export const WHEN_GONE = "What you see is only on this device.";
/** Nobody compares the two rooms: it may have been brought back to what it was. */
export const ANSWER_CHANGED_SINCE = "It has been changed since, so what you see may not be what they approved.";
export const ANSWER_UNREAD = "Their note has not loaded yet. It will show here.";

/** Why it has stopped, under a title that says where nothing was sent. `when` is the time of the send that this is about: theirs, or the one that stands at the venue. */
export const SEND_STOPPED_WORDS: Readonly<Record<Exclude<SendStop, "no-name" | "long-name">, (venue: string, when: string | null) => string>> = {
  "not-saved": () => "Your last changes were not saved in time.",
  empty: () => "There is nothing in the room yet.",
  moved: () => "The plan changed. Check it and send again.",
  "words-removed": () => "Some words were taken out of this plan for privacy. Look at it and send again.",
  "words-in-doubt": () => "Words may have been removed from this plan for privacy. Say first whether they stay.",
  "already-there": () => "It was with them already, so it was not sent again.",
  "not-open": () => "Plans can’t be sent from this page yet.",
  "signed-out": () => "Sign in to send this plan.",
  "no-access": () => "You can no longer send this plan.",
  gone: () => "This plan is no longer on Venviewer.",
  busy: () => "Venviewer was busy. Try again.",
  failed: () => "Nothing was sent. Something went wrong on our side. Try again, or come back to it later.",
  "not-finished": (venue, when) => `This plan is not with ${venue}. A send${when === null ? "" : ` ${when}`} was not finished.`,
  /** The title says that it had no answer. */
  "not-known": (venue) => `The plan is not with ${venue} now, so you can send it again.`,
  "taken-back": (venue) => `This plan went to ${venue}, and it is not with them any more.`,
};
/** The same where one of its sendings had no answer, and the plan could not be read after it. */
export const SEND_UNKNOWN_WORDS = {
  signedOut: "Sign in to see whether this plan has gone.",
  noAccess: "You can no longer change this plan, and it is not known whether it was sent.",
  gone: "This plan is no longer on Venviewer, and it is not known whether it was sent.",
  failed: "It is not known whether this plan has gone. Reload to see.",
} as const;

/**
 * A visitor, whose plan is in no account, sends it with an enquiry (6.1). It holds the plan up in nothing, and the venue
 * keeps the version that went.
 */
export const ENQUIRY_WORDS = {
  sendChanges: "Send the changes",
  sendAgain: "Send it again",
  hasOlder: (when: string) => `You last sent it ${when}. This sends it as it is now.`,
  hasThis: (when: string) => `They have it as it is now: you sent it ${when}.`,
  next: "Their events team gets an email and answers you by email. Sending it does not book the room, and you can go on changing the plan here.",
  answersTo: (address: string) => `They will answer you at ${address}.`,
  putRight: "Use another email address",
  sayItArrived: "You also get an email to say that it arrived, unless you had one in the last 24 hours.",
  keepsThat: "They keep the plan as you sent it. If you change it, you can send it again.",
  /** Their message was kept, and no version of the plan with it. */
  withoutPlan: "They open the plan as it was last saved.",
  noAnswer: "No answer yet. It may have arrived. Checking again.",
  /** Nothing has left yet. */
  goesAsItIs: "You can close this. If you change the plan before it has left, it is not sent, and this opens again to tell you.",
  askAgain: "Try again",
  /** Of a connection that failed. The venue's people are said to answer, and nobody is to take this for their silence. */
  noAnswerTo: (when: string) => `We could not find out whether what you sent ${when} arrived.`,
  notTwice: "Trying again does not send it twice.",
  another: "You have changed it since, so this goes as another enquiry, and they may then have both.",
  noEmail: "Enter your email address, so that they can answer you.",
  wrongEmail: "Check this address. It should look like name@example.com.",
  tooLong: (limit: number, over: number) => `This can have up to ${limit.toLocaleString("en-GB")} characters. Take out ${over.toLocaleString("en-GB")}.`,
  notTaken: "This could not be taken as it stands. Write it another way.",
  /** Nothing takes it along any more, and it is theirs to copy. */
  hadWritten: (message: string) => `You had written: “${message}”`,
  /** At the plan's own line. */
  changed: "It has changed since then.",
  /** The same to the venue's own people. */
  came: (when: string) => `This plan came with an enquiry ${when}.`,
} as const;
export const ENQUIRY_FIELD_WORDS: Readonly<Record<EnquiryField, string>> = {
  email: "Your email address", name: "Your name (optional)", phone: "Your phone number (optional)", message: "Your message to them (optional)",
};
const asOfAReview = (why: "not-saved" | "empty" | "moved" | "words-removed" | "words-in-doubt" | "not-open" | "failed") => (venue: string): string => SEND_STOPPED_WORDS[why](venue, null);
/** Why it has stopped, under a title that says that nothing went, or that nobody knows. */
export const ENQUIRY_STOPPED_WORDS: Readonly<Record<Exclude<EnquiryStop, "not-known">, (venue: string, until: { readonly at: string; readonly isHourly: boolean } | null) => string>> = {
  offline: () => "You’re offline. What you wrote stays in this tab. Try again when you’re back online.",
  "not-saved": asOfAReview("not-saved"),
  empty: asOfAReview("empty"),
  moved: asOfAReview("moved"),
  "words-removed": asOfAReview("words-removed"),
  "words-in-doubt": asOfAReview("words-in-doubt"),
  "already-there": () => "They are working with this plan already, so it was not sent again.",
  "not-open": asOfAReview("not-open"),
  "no-access": () => "This plan can no longer be sent from this browser.",
  // The platform says no more than that it knows of no such plan here to send. It may be in an account by now.
  gone: () => "This plan could not be sent from here.",
  busy: (_venue, until) => (until === null ? "Venviewer was busy. Try again." : `${until.isHourly ? "Too many enquiries have been sent in the last hour." : "Too much came from this network at once."} Try again after ${until.at}.`),
  failed: asOfAReview("failed"),
  "not-finished": () => "The page was loaded again before it could leave. Check it and send it.",
  "in-account": () => "This plan is in an account now, and goes to them from there.",
  "in-account-since": () => "Nothing has gone to them since then. This plan is in an account now, and goes to them from there.",
  "signed-out": () => "Your sign-in ended before it could leave.",
  "signed-out-since": () => "Your sign-in ended before an answer came. Sign in to see whether this plan has gone.",
  "in-account-unsaid": () => "We could not find out whether it arrived. This plan is in an account now, and goes to them from there.",
};

/** One state has one name: with whom the plan is, or how it stands, and that it can only be looked at. */
const lookedAt = (what: string): string => `${what} · view only`;
export const withTheVenue = (venue: string): string => lookedAt(`With ${venue}`);
export const READ_ONLY_WORDS: Readonly<Record<Exclude<ReadOnlyReason, "sent" | "in-review">, string>> = {
  approved: lookedAt("Approved"),
  archived: lookedAt("Archived"),
  snapshot: lookedAt("The version that was sent"),
  "saving-not-open": "View only: saving is not open yet",
  "refused-layout": "View only: this plan cannot be shown exactly",
  "newer-document": "View only",
  "too-many-pieces": "View only: this plan has too many pieces",
  "older-table-numbers": "View only: this plan’s tables would be numbered differently",
  "words-in-doubt": "View only until you have answered",
};
export const tooManyToChange = (count: number, limit: number): string => `View only: this plan has ${pieces(count)}. Venviewer keeps up to ${limit.toLocaleString("en-GB")}.`;

export const ACTION_WORDS: Readonly<Record<ActionId, string>> = {
  mine: "Keep mine",
  theirs: "Show the other version",
  restore: "Restore",
  "open-saved-version": "Open the saved version",
  reload: "Reload",
  retry: "Try again",
  "sign-in": "Sign in",
  "open-without-sign-in": "Open without signing in",
  "keep-as-new-plan": "Keep it as a new plan",
  "withdraw-and-keep": "Withdraw and keep my changes",
  withdraw: "Withdraw it to change it",
  "show-sent-plan": "Show the sent plan",
  "words-stay": "They stay",
  "words-go": "Take them out",
  "open-device-draft": "Open the draft on this device",
  "open-earlier-planner": "Open the earlier planner",
  "continue-here": "Continue here",
  "bring-along": "Open that work",
  "go-home": "Go to your home page",
  "to-account": "Save to your account",
  reply: "Reply to this plan",
  "new-plan": "Start a new plan",
  "open-begun": "Open that plan",
  "see-what-went": "See what was sent",
};
/** The same once the venue has approved it. */
export const SEE_WHAT_WAS_APPROVED = "See what was approved";
export const showTheirs = (theirs: string): string => `Show ${theirs}`;
/** The same to somebody who signs in first. */
export const TO_AN_ACCOUNT = "Save to an account";
/** The same to the venue's own people, to whom a plan is sent: it is a client's as a rule, and may be a colleague's or their own. */
export const FOR_THE_VENUE = {
  sent: "Sent for review · view only",
  /** Between colleagues the venue is not called by its name. */
  send: "Send for review",
  asks: "Send this plan for review?",
  /** Of a client's plan: they answer it, and do not take it back. */
  locks: "While it is being reviewed, it can only be looked at.",
  toChange: "Until then it can only be looked at here.",
  went: (when: string, isAnswered: boolean) => `Sent ${when}.${isAnswered ? "" : " It stays as it is until you reply or the sender withdraws it."}`,
  withdraw: "Withdraw it from review",
  stopped: "This plan was sent for review, so it cannot be changed now.",
} as const;

/** To an administrator, whom a review doesn't hold (3.4). It judges the version that was sent, and the crew's sheet is made from the approved one. */
export const OVER_THE_LOCK = {
  sent: (when: string | null) => `Sent ${when ?? "for review"}. Only an administrator can change it now, and what you change is not in the version being reviewed.`,
  approved: "Approved. Only an administrator can change it now, and the setup sheet stays as it was approved.",
  archived: "Archived. Only an administrator can change it now.",
} as const;

/** Which version comes back is said on the control itself. */
export const RESTORE_WORDS: Readonly<Record<SetAsideWhy, string>> = {
  mine: "Restore your version", "open-saved-version": "Restore your version", theirs: "Restore the other version",
  nobodys: "Restore that work",
  "own-last-save": "Restore your last saved version", unreadable: "Restore",
};

/** The address names no plan at all: as a rule a link that was cut short on its way. */
export const NO_PLAN_HERE = { words: "There is no plan at this address", detail: "Check that you have the whole link." } as const;

export interface OutcomeWords { readonly words: string; /** What to do about it, or why; null where the words say it all. */ readonly detail: string | null }
/** What the page says when it opens, or cannot. `said` is the server's own sentence for a sign-in it refused. */
export function outcomeWords(kind: OutcomeKind, code: OutcomeCode, said: string | null, count: number): OutcomeWords {
  const notOpened = (detail: string): OutcomeWords => ({ words: "This plan couldn’t be opened", detail });
  switch (kind) {
    case "plan":
    case "empty": return { words: "", detail: null };
    case "refused": return { words: count === 0 ? "This plan cannot be shown exactly." : `This plan cannot be shown exactly: ${pieces(count)}.`, detail: null };
    case "newer": return { words: "Reload to continue", detail: null };
    // Said by `beginWords`: these two have no plan.
    case "not-begun":
    case "begun-before": return { words: BEGIN_WORDS.notBegun, detail: null };
    case "other-planner": return { words: "This room opens in the earlier planner", detail: null };
    case "no-access":
      if (code !== "sign-in") return { words: "This plan isn’t open to you", detail: "Ask whoever sent it for a link, or sign in with the account it belongs to." };
      return { words: "Your sign-in has ended", detail: said ?? "Sign in again, or open this without signing in." };
    case "not-found": return { words: "We can’t find this plan", detail: code === "not-found" ? "Check the link, or ask whoever sent it for a new one." : "If it is saved to an account, sign in to open it." };
    case "unreachable":
      if (code === "device") return notOpened("This device could not keep it.");
      if (code === "sign-in-unchecked") return { words: "Your sign-in couldn’t be checked", detail: "Try again in a moment, or open this without signing in." };
      if (code === "too-many") return notOpened("Too many plans were opened from this network. Try again in a minute.");
      return notOpened(code === "offline" ? "You’re offline. Try again when you’re back online." : "Venviewer did not answer. Try again in a moment.");
  }
}

/** On the link to where another plan is begun, and on the card of a page that has none to open. */
export const BEGIN_WORDS = {
  another: "New plan",
  withoutSignIn: "Start without signing in",
  before: "A plan was begun here before you signed in",
  whose: (when: string) => `It was begun ${when}, with nobody signed in. If it is yours, open it, and save it to your account.`,
  /** The platform removes a plan that is in no account after a while. */
  whoseAndGone: (when: string) => `It was begun ${when}, with nobody signed in. It was not found on Venviewer, and this device still has it. If it is yours, open it, and keep it as a new plan.`,
  /** On the card of a plan that is not found, to somebody signed in who may have begun it before they were. */
  stillHere: "This device still has what was laid out in it with nobody signed in. If it is yours, open it, and keep it as a new plan.",
  openLast: "Open the last plan",
  openOther: "Open the other plan",
  notBegun: "A new plan couldn’t be started",
  tooMany: (after: string) => `Too many were asked for from this network. Try again after ${after}.`,
  closed: "New plans can’t be started just now",
  closedWhy: "Try again later. Plans that were started before still open.",
} as const;
export function beginWords(begun: { readonly kind: "asks"; readonly begun: { readonly at: string }; readonly stands: "there" | "gone" | "unsaid" } | { readonly kind: "not-begun"; readonly code: OutcomeCode; readonly after: number | null; readonly sentence: string | null }, isSomebody: boolean, wallNow: number): OutcomeWords {
  if (begun.kind === "asks") return { words: BEGIN_WORDS.before, detail: BEGIN_WORDS[begun.stands === "gone" ? "whoseAndGone" : "whose"](whenOf(begun.begun.at, wallNow)) };
  const { code, after, sentence } = begun;
  const not = (detail: string): OutcomeWords => ({ words: BEGIN_WORDS.notBegun, detail });
  switch (code) {
    case "sign-in": return { words: "Your sign-in has ended", detail: sentence ?? "Sign in again, or start without signing in." };
    case "sign-in-unchecked": return { words: "Your sign-in couldn’t be checked", detail: "Try again in a moment, or start without signing in." };
    case "closed": return { words: BEGIN_WORDS.closed, detail: BEGIN_WORDS.closedWhy };
    case "device": return isSomebody ? { words: "Your last plan couldn’t be found here", detail: "This browser keeps nothing for this page. Your plans are on your home page." } : not("This browser keeps nothing for this page, so you couldn’t open the plan again. A private window can be the reason.");
    case "offline": return not("You’re offline. Try again when you’re back online.");
    // In whole minutes, and never a moment too early.
    case "too-many": return not(after === null ? "Too many were asked for from this network. Try again in a minute." : BEGIN_WORDS.tooMany(moment(new Date(Math.ceil((wallNow / 1000 + after) / 60) * 60_000).toISOString(), wallNow)));
    default: return not("Venviewer did not answer. Trying again doesn’t make a second plan.");
  }
}

export const STANDING_WORDS = {
  earlierPlanner: "This device holds changes made in the earlier planner",
  /** It may be the reader's own, or, on a computer that others use too, somebody else's: only they can say. */
  signedOut: "This device holds work on this plan from when nobody was signed in",
} as const;

/** Guests' names and needs, kept with the plan (7). What the platform promises is said here and nowhere else. */
export const GUEST_WORDS = {
  only: "Only on this device.",
  some: "Some of the guests are only on this device.",
  /** Nobody here has said yes, and somebody whom the plan has was changed here. */
  changes: "What you changed about the guests is only on this device. The plan still has them as they were.",
  someAndChanges: "Some of the guests, and what you changed about others, are only on this device.",
  /** Who can see them, to whoever reads it. */
  seenBy: {
    owner: (venue: string) => `You and ${venue} can see them.`,
    client: "The client and your office can see them.",
    colleagues: "You and your office can see them.",
  },
  until: (date: string) => `They are removed on ${date}.`,
  seats: (count: number) => `${counted(count, "seat is", "seats are")} taken. Only the plan’s owner and the venue’s office see by whom.`,
  /** To whoever is told of taken seats alone, and has written names down here before. */
  stillHere: "Names that were written here earlier are only on this device.",
  went: (date: string, afterTheEvent: boolean) => `The guests’ names were removed on ${date}${afterTheEvent ? ", 30 days after the event" : ""}.`,
  tooLate: "This event is over, so its guests’ names are not kept with the plan any more. They stay on this device.",
  /** The same where no date of an event is known here. */
  dayHasCome: "The day on which this plan’s guests are removed has come. What is written here stays on this device.",
  /** Everybody is still to be saved for the first time, or the last changes are and it takes longer than a moment. */
  noneYet: "None of them are with the plan yet.",
  notAllYet: "The last changes are not with the plan yet.",
  /** All of them were taken out here, and the platform has not heard of it. */
  stillThere: "They are still with the plan.",
  takenOff: "Some guests were taken off this plan since you were last here.",
  moved: (now: string | null, before: string) => `${now ?? "Somebody else"} had been given the seat of ${before}, who is now among the guests without a seat.`,
  stayed: (name: string) => `${name} is still with the plan: somebody else was changing their card when you took them out.`,
  movedMore: (count: number) => `So ${count === 1 ? "is" : "are"} ${counted(count, "other guest", "other guests")}.`,
  saving: "Guests’ names are being saved.",
  removing: "Guests’ names are being removed.",
  notSaved: "Guests’ names not saved",
  notRemoved: "Guests’ names not removed yet",
  stopped: {
    refused: "One of the guests cannot be saved as written. Look at the last one you changed.",
    "too-many": `A plan keeps up to ${PLAN_GUEST_LIMITS.cards.toLocaleString("en-GB")} guests with a seat and ${PLAN_GUEST_LIMITS.waiting.toLocaleString("en-GB")} without. Take some out to save the others.`,
    "no-room": "This device has no space left, so the guests could not be changed here. Make some, and come back to this page.",
    "out-of-date": "Reload to save them: what you have to know before that has changed.",
    unreadable: "The guests’ names on this device cannot be read here. Nothing is written over them.",
    unknown: "This page cannot show this plan’s guests. Reload to see them.",
    closed: "They cannot be kept with the plan at the moment. What you have written stays on this device.",
    "no-answer": "Venviewer has not answered yet. They are kept on this device, and sent again by themselves.",
    offline: "They are kept on this device, and saved when you are back online.",
    behind: "Reload to save them: this plan has a newer version, and they are saved with that one.",
  },
  /** The same where nobody is left here, and what is to be done is to take them out of the plan. */
  goingOut: {
    refused: "They could not be taken out of the plan. Reload, and try again.",
    closed: "They cannot be taken out of the plan at the moment. It is tried again when you come back to this page.",
    "no-answer": "Venviewer has not answered yet. They are taken out as soon as it does.",
    offline: "They are taken out of it when you are back online.",
    behind: "Reload to take them out: this plan has a newer version.",
  },
  /** After "Remove all names". */
  removed: {
    going: "Every guest was taken out here, and goes from the plan now.",
    offline: "Every guest was taken out here. They go from the plan when you are back online.",
    stillThere: "Every guest was taken out here, but they are still with the plan.",
    here: "Every guest was taken out on this device.",
    notHere: "The guests could not be taken out: this device has no space left.",
  },
  offer: "Keep them with the plan",
  notice: {
    title: "Keep your guests’ names with this plan?",
    what: "What you write about your guests is kept with the plan: their names, where they sit, who they came with, and what they need, such as a meal, an allergy or a wheelchair. You find it on your other devices too.",
    who: "Who sees it.",
    seenByOwner: (venue: string) => `You, and the office and events team of ${venue}. Whoever sets out the room sees which seats are taken, and not by whom. Somebody you send a link to sees no guests at all.`,
    seenByClient: "The person this plan belongs to, and the office and events team here. Whoever sets out the room sees which seats are taken, and not by whom.",
    seenByColleagues: "You, and the office and events team here. Whoever sets out the room sees which seats are taken, and not by whom.",
    when: "Until when.",
    untilAfter: (date: string) => `All of it is removed on ${date}, 30 days after the event.`,
    untilThen: (date: string) => `All of it is removed on ${date}.`,
    untilSome: "All of it is removed 30 days after the event.",
    untilNone: "This plan has no date yet. Without one, all of it is removed 90 days after the last change. With one, it is kept until 30 days after the event.",
    changed: "Changed your mind?",
    take: "You can take out one guest or all of them at any time, and they are gone from the plan at once.",
    stays: "Who should sit apart, and the names you give to tables, stay on this device.",
    small: "Another device that they were written on keeps its own copy until the plan is opened there again.",
    yes: "Keep them with the plan",
    no: "Keep them on this device",
  },
  /** Where the plan's own date cannot be changed any more, and the event is on another day, or was never given one. */
  day: {
    label: "The event has moved",
    title: "Which day is the event now?",
    none: { label: "Give the day of the event", title: "Which day is the event?" },
    text: "This plan can’t be changed at the moment, and neither can its date. The day you give here is only for the guests’ names: they are kept until 30 days after it.",
    notTold: (venue: string) => `${venue} is not told of it by this, so let them know too.`,
    nothingElse: "Nothing else of the plan goes by it.",
    field: "Day of the event",
    yes: "Save this day",
    no: "Go back",
    notADay: "Give the day, the month and the year in four figures.",
    /** The window stood open, and meanwhile the day can be given here no more. */
    notHere: "The day was not saved, because it can’t be given here any more. Go back to see how the plan stands now.",
    said: {
      goes: () => "The day is being saved.",
      taken: (date: string) => `Day saved for the names: ${date}.`,
      unheard: (date: string) => `Venviewer has not answered, so nobody can say yet whether ${date} was saved.`,
      offline: () => "This device was offline, so the day was not saved.",
      refused: () => "The day was not saved.",
      over: (date: string) => `Names are kept until 30 days after the event, and ${date} is at least that long ago. Nothing was changed.`,
      "in-diary": (_date: string, venue: string | null) => `${venue === null ? "Your diary" : `${venue}’s diary`} has this event, and its day there counts for the names. Nothing was changed here.`,
      closed: () => "Guests’ names cannot be kept with the plan at the moment, so the day was not saved.",
    },
    /** Said after it while the day can still be given here. */
    again: { unheard: "You can give the day again.", offline: "Give it again once it is online.", refused: "Give it again in a moment." },
  },
  remove: {
    label: "Remove all names",
    title: "Remove every guest from this plan?",
    text: "Everybody who is written down goes from the plan, with their seat and what they need, for you and for everybody else who sees it. This cannot be undone. Whoever you write down afterwards is kept with the plan only if you say so again.",
    yes: "Remove them all",
    no: "Keep them",
  },
  removeHere: {
    label: "Remove the names here",
    title: "Remove the names on this device?",
    text: "The names that were written here earlier go from this device. They were never kept with the plan, so they are nowhere else. This cannot be undone.",
    yes: "Remove them",
    no: "Keep them",
  },
} as const;

/** Who else has the plan open. "Also in this plan", and never that they look at it now: a line that died is found out within a minute. */
export const COMPANY_WORDS = {
  /** What the platform calls each of its own people on a venue's plan. */
  support: "Venviewer support",
  also: (names: readonly string[]) => {
    const more = names.length - 3, said = more > 1 ? [...names.slice(0, 3), `${String(more)} others`] : names;
    return `${listed(said)} ${names.length === 1 ? "is" : "are"} also in this plan.`;
  },
} as const;

/** The sheet "Share this plan" (6.5). A link shows the plan and no more, and says so before it is made. */
export const SHARE_WORDS = {
  /** Short, for it stands beside "Send to …" on the line of a phone. */
  button: "Share",
  title: "Share this plan",
  /** A plan with no name gets one as it is sent, and whoever has a link by then sees it too. */
  shows: (name: string | null) => `Anyone with the link can look, not change. They see the room and the plan’s name${name === null ? ", once it has one" : `, ${quoted(name)}`}, as last saved, with changes you make later. No guests, notes, date or running order.`,
  unsent: "Your last changes are not saved yet. The link shows them once they are.",
  lasts: "It works for 30 days. You can stop it sooner.",
  lastsPastTheClaim: "It works for 30 days, even after you save the plan to an account. You can stop it sooner.",
  make: "Make a link",
  makeAnother: "Make another link",
  again: "Show my links again",
  close: "Close",
  stop: "Stop this link",
  /** Asked before it is stopped: a link that is stopped never works again. */
  stopAsks: "Stop this link? Whoever has it can no longer open the plan.",
  made: (made: string, until: string) => `Made ${made} · works until ${until}`,
  copyNow: "Copy it now. It can’t be shown again after you leave this page.",
  /** One of the older planner's links ends when the plan gets an account, as that planner said beside it. */
  elsewhere: (made: string, until: string, endsAtTheClaim: boolean) => `Made ${made} · works until ${until}${endsAtTheClaim ? " or until you save the plan to an account" : ""}. Its address can’t be shown again. If you need it, make another link.`,
  working: { read: "Reading your links…", make: "Making the link…", stop: "Stopping the link…" },
  tryingAgain: "No answer yet. Asking again…",
  done: { made: "Your link is ready.", stopped: "Stopped. Nobody can open the plan by that link any more.", stoppedOne: (made: string) => `The link made ${made} is stopped. Nobody can open the plan with it any more.` },
  offline: { read: "You’re offline, so your links can’t be shown.", make: "You’re offline. Make the link when you’re back online.", stop: "You’re offline, so the link still works. Stop it when you’re back online." },
  noAnswer: {
    read: "Your links could not be read.",
    make: "No answer came, so nobody can say yet whether the link was made. Press again: it will not be made twice.",
    stop: "No answer came, so the link may still work. Stop it again.",
  },
  busy: (seconds: number | null) => `That was asked for too often in a short time. Try again in ${aWhile(seconds)}.`,
  full: (limit: number) => `This plan has ${limit.toLocaleString("en-GB")} links, and that is the most it can have. Stop one to make another.`,
  roomGone: "The venue is not using this room now, so a plan of it cannot be shared.",
  roomAway: "The venue is not using this room now. Until it does, your links open nothing, and you cannot make another.",
  notMade: "No link was made. Press again to make one.",
  notStopped: "The link was not stopped. Press again to stop it.",
  /** The answer to the press was lost, and the link was stopped from another page before they pressed again. */
  taken: "That link was made and has been stopped since. Press again to make another.",
  signedOut: "Your sign-in has ended. Sign in to share this plan.",
  notTheirs: "This plan is not yours to share any more.",
} as const;

/** On the link to the page that tells the venue what the room does not show: that page's own title, and what is there for whoever is about to send. */
export const DETAILS_WORDS = {
  words: "Details for the venue",
  holds: "A contact for the day, access and dietary needs. They can’t be changed while the venue has the plan.",
} as const;
/** The one name of what the venue's crew works from, as its own page has it. */
export const SHEET_WORDS = "Setup sheet";

/** The plan's own address, in the sheet of "Share this plan". Who can open a plan by it follows from whose the plan is (3.2, 3.3). */
export const ADDRESS_WORDS = {
  title: "On another device",
  /** Said before all else, where whoever has the address could do more than look. */
  nobodysFirst: "This address is for you. Until you save the plan to an account, anyone who has it can change the room.",
  nobodys: "They don’t see your notes or the event’s details, but the venue does. Only this browser can send the plan or save it to an account.",
  owned: "This address opens the plan itself, wherever you sign in. Apart from you, only the venue’s own people and Venviewer’s administrators can open it.",
  venues: "This address opens the plan itself, for you and your colleagues, wherever you sign in.",
  copy: "Copy the address",
} as const;

/** The plan on paper, in the sheet of "Share this plan". */
export const PAPER_WORDS = {
  title: "As a PDF",
  holds: "The plan’s name, the room, where each piece stands, how many there are of each, the tables’ numbers, and whether the venue has approved the plan. No guests, notes, prices, date or running order. Later changes are not in it.",
  make: "Make a PDF",
  again: "Make it again",
  waiting: "Saving your last changes first…",
  working: "Making the PDF…",
  save: "Download",
  send: "Send it…",
  shows: (when: string) => `It shows the plan as saved ${when}.`,
  /** Somebody else has saved since this page read the plan. */
  isNewer: (when: string) => `It shows a newer version than this page does, saved ${when}.`,
  changed: "The plan has changed since the PDF was made.",
  offline: "You’re offline. Make the PDF when you’re back online.",
  noAnswer: "The PDF could not be made. Try again.",
  unsaved: "Your last changes are not saved yet, and the PDF would leave them out. Make it once they are.",
  held: "Your last changes cannot be saved now, and the PDF would leave them out.",
  roomGone: "The venue is not using this room now, so there is no PDF of the plan.",
  signedOut: "Your sign-in has ended. Sign in to make the PDF.",
  notTheirs: "This plan is not yours to share any more.",
  notSent: "Your device couldn’t open its share menu. Download it, and send it from there.",
} as const;

/** Earlier versions of the plan. What stood in the room, when, and who saved it; and nothing that somebody wrote. */
export const HISTORY_WORDS = {
  button: "Earlier versions",
  title: "Earlier versions",
  about: "What stood in the room each time somebody stopped working on it. Notes, guest lists and the running order are not shown here.",
  /** Who saved, for a reader who is given no name. */
  who: { you: "You", owner: "The client", someone: "Somebody with an account", "signed-out": "Not signed in", colleague: "A colleague", venue: "The venue" },
  sitting: (day: string, from: string, to: string) => `${day}, ${from === to ? to : `${from} to ${to}`}`,
  today: "Today",
  empty: "An empty room",
  tables: (n: number) => counted(n, "table", "tables"),
  chairs: (n: number) => counted(n, "chair", "chairs"),
  others: (n: number) => counted(n, "other piece", "other pieces"),
  pieces: (n: number) => counted(n, "piece", "pieces"),
  guests: (n: number) => `planned for ${counted(n, "guest", "guests")}`,
  now: "As it is now",
  /** The venue counts the versions it was sent, and names one by its number at its own desk and on the setup sheet. */
  sent: (venue: string, when: string, version: number | null) => `Sent to ${venue} ${when}${version === null ? "" : ` as version ${String(version)}`}`,
  approved: (when: string) => `Approved ${when}`,
  /** The parts of an event's day that are set up from this version. Of several events, each says of which it is. */
  acts: (acts: readonly { readonly name: string; readonly eventName: string }[], isOfSeveral: boolean) =>
    `${listed(acts.map(({ name, eventName }) => (isOfSeveral ? `${name} (${eventName})` : name)))} ${acts.length === 1 ? "goes" : "go"} by this version`,
  broughtBack: (from: string | null) => (from === null ? "An earlier version, brought back" : `Brought back as it was ${from}`),
  gap: "Versions from between these two were not kept.",
  saves: (n: number) => `Show each of ${n.toLocaleString("en-GB")} saves`,
  savesAway: "Show fewer",
  more: "Show earlier ones",
  moreSaves: "Show earlier saves",
  begins: {
    "with-the-plan": "This is where the plan began.",
    "after-the-older-planner": "Before this the plan was laid out in the earlier planner. What stood then is not in this list.",
    "when-first-sent": "What was drawn before this is the client’s own, and is not shown.",
  },
  /** They may have sent it from the earlier planner: nobody says here that it was never sent. */
  notSentYet: "The client has not sent a version from this planner yet. Versions are shown from the first one that is sent.",
  none: "There are no earlier versions of this plan yet.",
  back: "Back to the list",
  isNow: "This is how the room stands now.",
  /** Where nobody can say that no newer version was saved. */
  isHere: "This is the version that you have open.",
  bring: "Bring this room back",
  /** What goes for good is said where the answer is given: on a low window the lines above it can be out of sight. */
  bringAsks: (notes: number) => `Bring this room back? It takes the place of what stands there now, and that stays in this list.${notes === 0 ? "" : notes === 1 ? " One note will be permanently deleted." : ` ${notes.toLocaleString("en-GB")} notes will be permanently deleted.`}`,
  /** `someGo`: at least one note stands on a piece that was not there then. */
  stays: (someGo: boolean) => `The event, the number of guests and ${someGo ? "all other" : "the"} notes stay as they are today.`,
  notesGo: (n: number) => (n === 1 ? "One note goes: it is on a piece that was not there then." : `${n.toLocaleString("en-GB")} notes go: they are on pieces that were not there then.`),
  onlyLooked: "The plan can only be looked at now, so this room cannot be brought back.",
  whenApproved: "This plan is approved, so no earlier room can be brought back.",
  /** To whoever may take it back. */
  withdrawFirst: (venue: string) => `This plan is with ${venue}. Withdraw it to bring this room back.`,
  unsent: "Your last changes are not saved yet. Once they are, you can bring this room back.",
  moved: "The plan has changed since you opened it. Close this to see it as it is now.",
  choose: "The plan has a newer version, and changes of yours are not in it. Close this and choose which one to keep.",
  onItsWay: "The plan is being sent, so this room cannot be brought back just now.",
  notNow: "This room cannot be brought back just now.",
  loadFirst: "This page has to be loaded again before a room can be brought back. Close this first.",
  working: { list: "Reading the earlier versions…", more: "Reading further back…", saves: "Reading each save…", version: "Fetching this version…", "bring-back": "Bringing the room back…" },
  tryingAgain: "No answer yet. Asking again…",
  again: "Try again",
  close: "Close",
  offline: "You’re offline. Nothing was changed. Try again when you’re back online.",
  offlineStill: "You’re offline. Try again when you’re back online.",
  noConnection: "You’re offline, so earlier versions can’t be shown.",
  versionOffline: "You’re offline, so this version can’t be shown.",
  notRead: "The earlier versions could not be read.",
  versionNotRead: "This version could not be read.",
  noAnswer: "No answer came, so nobody can say yet whether the room was brought back. Press again: it will not be done twice.",
  busy: (seconds: number | null) => `That was asked for too often in a short time. Try again in ${aWhile(seconds)}.`,
  changed: "The plan has changed since you opened it, so nothing was brought back. Close this to see it as it is now.",
  locked: "The venue has the plan now, so nothing was brought back.",
  lockedNow: "The venue has the plan now, so it can only be looked at.",
  notOpen: "The plan cannot be saved here now, so nothing was brought back.",
  notOpenNow: "The plan cannot be saved here now.",
  heldNote: "A piece in the room now has a note that cannot be read, and it was not there then. So that the note is not lost, nothing was brought back.",
  heldNoteNow: "A piece in the room now has a note that cannot be read, and it was not there then. So that the note is not lost, this room cannot be brought back.",
  unfit: "This room cannot be laid out again: a piece in it is no longer offered, or no longer fits. Nothing was changed.",
  unfitNow: "This room cannot be laid out again: a piece in it is no longer offered, or no longer fits.",
  refused: "This room could not be brought back. Nothing was changed.",
  refusedNow: "This room cannot be brought back.",
  unreadable: "This version can no longer be read.",
  notThere: "This version is no longer in the list.",
  /** They followed the address of one part of an event's day. */
  goesByAnother: "None of these versions is marked as the one for that part of the day. The venue’s diary, beside the plan, says what it goes by.",
  signedOut: "Your sign-in has ended. Sign in to see the earlier versions.",
  notTheirs: "The earlier versions of this plan are not shown to you any more.",
} as const;


/** How long to wait, never said shorter than it is. */
function aWhile(seconds: number | null): string {
  if (seconds === null) return "a few minutes";
  const minutes = Math.ceil(seconds / 60);
  return minutes <= 1 ? "a minute" : minutes <= 55 ? `${minutes.toLocaleString("en-GB")} minutes` : "an hour";
}

/** Whose clock and calendar: the reader's own where none is named. */
interface Clock { readonly timeZone?: string }
const yearOf = (then: Date, clock: Clock): string => then.toLocaleDateString("en-GB", { year: "numeric", ...clock });
/** The day of a moment and its time, apart: today, a day of this week by its name, and a date past that, with its year once that is not this one. */
export function dayAndTime(iso: string, wallNow: number, clock: Clock = {}): readonly [string, string] {
  const [then, now] = [new Date(iso), new Date(wallNow)];
  const time = then.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", ...clock });
  if (then.toLocaleDateString("en-GB", clock) === now.toLocaleDateString("en-GB", clock)) return [HISTORY_WORDS.today, time];
  const isNear = Math.abs(wallNow - then.getTime()) < 6 * 86_400_000;
  return [then.toLocaleDateString("en-GB", isNear ? { weekday: "long", ...clock } : { day: "numeric", month: "long", ...clock, ...(yearOf(then, clock) === yearOf(now, clock) ? {} : { year: "numeric" }) }), time];
}
/** A moment as a person says it: a time today, and a day and a time else. */
/** For a time from which something can be tried again: by the minute that is said it can be. */
export const upToTheMinute = (iso: string): string => new Date(Math.ceil(Date.parse(iso) / 60_000) * 60_000).toISOString();
export function moment(iso: string, wallNow: number): string {
  const [day, time] = dayAndTime(iso, wallNow);
  return day === HISTORY_WORDS.today ? time : `${day} ${time}`;
}
/** The same in a line about a send, which can stand there for days. */
export function whenOf(iso: string, wallNow: number, clock?: Clock): string {
  const [day, time] = dayAndTime(iso, wallNow, clock);
  return day === HISTORY_WORDS.today ? `today at ${time}` : `on ${day} at ${time}`;
}
/** The same by the venue's clock, as a paper of the plan says it, and that it is the venue's where the reader's own says something else. */
export function whenThere(iso: string, wallNow: number, timeZone: string): string {
  const here = whenOf(iso, wallNow);
  try {
    const there = whenOf(iso, wallNow, { timeZone });
    return there === here ? here : `${there}, by the venue’s clock`;
  } catch {
    return here;
  }
}
/** "One", "one and two", "one, two and three". */
export const listed = (words: readonly string[]): string => [words.slice(0, -1).join(", "), ...words.slice(-1)].filter((part) => part !== "").join(" and ");
/** What several standing lines name, in one breath: "Guest names, stall lists and light scenes". */
export const kindsIn = (lines: readonly string[]): string => listed(lines.map((line, at) => { const kind = line.replace(" stay on this device", ""); return at === 0 ? kind : `${kind.charAt(0).toLowerCase()}${kind.slice(1)}`; }));
/** A day of the calendar, wherever the reader is: "Saturday 2 October 2027". */
export const wholeDay = (date: string): string => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).replace(",", "");
/** The same without the day of the week: "24 July 2027". */
export const dayAndYear = (date: string): string => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
export const day = (iso: string): string => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long" });
