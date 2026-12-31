import { ENQUIRY_REPLY_LIMITS, type AnsweredSince, type DecisionEmail, type EmailNotSentReason, type SentEmail } from "@omnitwin/types";
import { ApiError, reachedButUnread } from "../../../api/client.js";
import { saveMayHaveLanded } from "../../../lib/may-have-landed.js";
import { venueSince } from "./enquiry-desk-format.js";
import type { EarlierPress, ReplyWords } from "./reply-words.js";

// ---------------------------------------------------------------------------
// What the desk says of the emails it sends (T-1025): a reply, and the email
// that tells a client of a decision. An email is one of four things, and is
// never said to be more than is known: it went, it did not go, it is on its
// way, or nobody can tell. "Went" is that the email service took it: not that
// it arrived, or was read. Why one did not go is said only where somebody can
// do something about it.
// ---------------------------------------------------------------------------

const WHY_NOT: Readonly<Record<EmailNotSentReason, string>> = {
  address_refused: "The address would not take it: check it with them.",
  service_busy: "The email service takes no more for now: try again in a little while.",
  not_set_up: "Email is not set up to send from here: ask an administrator.",
};

/** Why an email did not go, where somebody can act on it: " The address …", or nothing. */
export function whyNot(email: SentEmail): string {
  return email.why === null ? "" : ` ${WHY_NOT[email.why]}`;
}

/** What stands in the way of sending the letter as it is written, at its own field. */
export interface LetterProblem {
  readonly at: "subject" | "body";
  readonly says: string;
}

const counted = (length: number): string => length.toLocaleString("en-GB");

export function letterProblem({ subject, body }: Pick<ReplyWords, "subject" | "body">): LetterProblem | null {
  const line = subject.trim().length;
  const letter = body.replace(/\r\n?/gu, "\n").trim().length;
  if (line === 0) return { at: "subject", says: "Give the letter a subject." };
  if (line > ENQUIRY_REPLY_LIMITS.subject) {
    return { at: "subject", says: `The subject is ${counted(line)} characters long, and can be ${counted(ENQUIRY_REPLY_LIMITS.subject)}.` };
  }
  if (letter === 0) return { at: "body", says: "Write the letter first." };
  if (letter > ENQUIRY_REPLY_LIMITS.body) {
    return { at: "body", says: `The letter is ${counted(letter)} characters long, and can be ${counted(ENQUIRY_REPLY_LIMITS.body)}.` };
  }
  return null;
}

/** Whether an earlier press of this letter, or of the words it had, may have gone for all anybody knows. */
export function mayHaveGone(earlier: EarlierPress): boolean {
  if (earlier === null) return false;
  return typeof earlier === "string" || earlier.email.state !== "not_sent";
}

/** What an earlier press of this letter came to, for as long as it is so. */
export function earlierSaid(earlier: EarlierPress): string | null {
  if (earlier === null) return null;
  if (earlier === "unanswered") {
    return "No answer came, so nobody can tell yet whether the letter went. When the connection is back, press Send it again: it is the same letter, and they get it once.";
  }
  if (earlier === "changed") {
    return "Nobody could tell whether the letter went as it was before you changed it. If it did, this one is stopped, and you are told.";
  }
  const { email } = earlier;
  switch (email.state) {
    case "not_sent":
      return `The letter did not go.${whyNot(email)}`;
    case "unknown":
      return email.canSendAgain
        ? "Nobody can tell whether the letter went: the email service did not say. Send it again: it is the same letter, and they get it once."
        : "Nobody can tell whether the letter went, and sending it again could make two. Ask them whether they have it.";
    case "going":
    case "sent":
      return null;
  }
}

/** " at 10:12", " on Tue 22 Sep, 10:12"; nothing when the moment cannot be read. */
export function saidWhen(iso: string, nowMs: number, zone?: string): string {
  const at = venueSince(iso, nowMs, zone);
  if (at === null) return "";
  return /^\d/u.test(at) ? ` at ${at}` : ` on ${at}`;
}

/** That a letter has gone, once it has: to whom, when, and where their answer will come. A test venue's goes to the venue itself.
 *  `sending` is null while it is not read. */
export function wentSaid(to: string, atIso: string, nowMs: number, sending: { readonly answersTo: string; readonly testVenue: boolean } | null): string {
  const at = saidWhen(atIso, nowMs);
  if (sending?.testVenue === true) return `Sent${at} to the venue’s own address and not to ${to}: this is a test venue.`;
  return `Sent to ${to}${at}.${sending === null ? "" : ` Their answer will come to ${sending.answersTo}.`}`;
}

const HOW: Readonly<Record<string, string>> = {
  phone: "by phone", email: "by email", in_person: "in person", video_call: "on a video call", text_message: "by text message", proposal: "with a proposal",
};

/** Who answered the enquiry while the letter was being written, and when. `viewer` is who reads this; `unsure`: an earlier
 *  press of the letter may have gone, so it is not said that it has not. */
export function sinceSaid(since: AnsweredSince, nowMs: number, viewer: string | null, unsure: boolean): string {
  const mine = since.byName !== null && since.byName === viewer;
  const who = mine ? "You" : since.byName ?? "Somebody";
  const at = saidWhen(since.at, nowMs);
  const so = (whose: string): string => unsure ? `. Nobody can tell whether ${whose} went before.` : `, so ${whose} has not gone.`;
  switch (since.what) {
    case "replied":
      return `${who} sent them a letter${at}${so(mine ? "this one" : "yours")} What was sent is in the timeline.`;
    case "written":
      // A proposal's letter is no reply of the enquiry's: what became of it is said with the proposal.
      if (since.channel === "proposal") return `${who} emailed them a proposal${at}, and nobody can tell yet whether it went${so(mine ? "this one" : "yours")} It is with the proposal.`;
      return `${who} wrote them a letter${at}, and nobody can tell yet whether it went${so(mine ? "this one" : "yours")} It is in the timeline.`;
    case "recorded": {
      const how = since.channel === null ? undefined : HOW[since.channel];
      return `${mine ? "You" : since.byName ?? "Your team"} replied to them${how === undefined ? "" : ` ${how}`}${at}${so("your letter")}`;
    }
    case "approved":
      return `${who} approved this enquiry${at}${so("your letter")}`;
    case "declined":
      return `${who} declined this enquiry${at}${so("your letter")}`;
    case "withdrawn":
      return `This enquiry was withdrawn${at}${so("your letter")}`;
    case "archived":
      return `${who} put this enquiry away${at}${so("your letter")}`;
  }
}

const UNREAD = "The Diary could not be read just now, so nobody has checked that what the letter says of the day still holds.";
const UNSURE = "Nothing went this time, and nobody can tell yet whether the letter went before";

/** Why the Diary held a press up, and what to do. `changed` is what has changed on the day, null when it could not be read;
 *  `writtenAgain`: nobody had touched the letter, so the rules have written it again. */
export function heldUpSaid(changed: string | null, earlier: EarlierPress, writtenAgain: boolean): string {
  if (mayHaveGone(earlier)) return changed === null ? `${UNREAD} ${UNSURE}: press Send to send it as it is.` : `${changed} ${UNSURE}: press Send to send it as it is, or change it first.`;
  if (changed === null) return `${UNREAD} It has not gone: press Send again to send it as it is.`;
  return writtenAgain ? `${changed} The letter is written again, and nothing has been sent.` : `${changed} Your letter has not gone: change it if it needs it, then press Send.`;
}

/** The same, for somebody who has gone on to another enquiry. */
export function heldUpAwaySaid(name: string, changed: string | null, earlier: EarlierPress): string {
  const stands = mayHaveGone(earlier) ? `Nobody can tell yet whether the reply to ${name} went, and it was not sent again` : `The reply to ${name} has not gone`;
  return changed === null ? `${stands}: the Diary could not be read to check it.` : `${stands}. ${changed}`;
}

/** The API's refusals that are written for whoever is at the desk. */
const SAID_AS_IS: ReadonlySet<string> = new Set([
  "NOT_A_BOOKING", "ENQUIRY_NOT_SENT", "NO_ADDRESS", "EMAIL_NOT_SET_UP", "NO_SENDER_OF_ITS_OWN", "TOO_MANY_REPLIES", "VALIDATION_ERROR", "NOT_FOUND",
]);

/** Why this press sent nothing, and no more than is known of an earlier one. */
export function refusedSaid(error: ApiError, earlier: EarlierPress): string {
  const doubt = mayHaveGone(earlier);
  const so = doubt ? "nobody can tell yet whether the letter went" : "the letter has not gone";
  if (error.status === 401) return `Your sign-in has expired, so ${so}. Sign in again in another tab, then press Send: the letter stays here.`;
  if (error.status === 403) return `Your account may not write to this venue’s clients, so ${so}.`;
  if (SAID_AS_IS.has(error.code)) return doubt ? `${error.message} Nobody can tell yet whether the letter went before.` : error.message;
  if (error.status === 429) return `Too much was asked of Venviewer in a short time, so ${so}. Wait a minute, then press Send.`;
  if (error.status === 503) return `Venviewer could not check your sign-in just now, so ${so}. Wait a minute, then press Send.`;
  return `Venviewer could not take the letter as it is, so ${so}.`;
}

/** What the page says once an enquiry has been decided: the decision, and what is known of the email that tells them.
 *  `email` is null where nobody was written to, and undefined where an older API does not say. */
export function decidedSaid(to: "approved" | "rejected", email: SentEmail | null | undefined): string {
  const done = to === "approved" ? "Approved" : "Declined";
  if (email === undefined) return `${done}.`;
  if (email === null) return `${done}. No email was sent.`;
  switch (email.state) {
    case "sent":
      return `${done}, and the email telling them has gone.`;
    case "going":
      return `${done}. The email telling them is on its way.`;
    case "not_sent":
      return `${done}, but the email telling them did not go.`;
    case "unknown":
      return `${done}, but nobody can tell whether the email telling them went.`;
  }
}

/** A reply that did not go, or of which nobody can tell, for somebody who has gone on to something else; null when it went or
 *  is on its way. `email` is null where nobody could be told in time what became of it. */
export function replyLeftSaid(name: string, email: SentEmail | null): string | null {
  if (email === null) return `Nobody can tell yet whether the reply to ${name} went. Open their enquiry to see.`;
  switch (email.state) {
    case "not_sent":
      return `The reply to ${name} did not go.${whyNot(email)} It is kept with their enquiry.`;
    case "unknown":
      return `Nobody can tell whether the reply to ${name} went. It is kept with their enquiry.`;
    case "going":
    case "sent":
      return null;
  }
}

/** The same of the email that tells them of a decision. */
export function decisionLeftSaid(name: string, to: "approved" | "rejected", email: SentEmail | null): string | null {
  if (email === null) return `Nobody can tell yet whether the email telling ${name} of the decision went. Open their enquiry to see.`;
  if (email.state === "going" || email.state === "sent") return null;
  return `For ${name}: ${decidedSaid(to, email)} Their enquiry says what to do.`;
}

const REACHED: Readonly<Record<string, string>> = {
  phone: "rang them", email: "wrote to them", in_person: "spoke to them in person", video_call: "spoke to them on a video call",
  text_message: "sent them a text message", proposal: "sent them a proposal",
};

/** How they were reached after the decision, where its own email did not reach them. `viewer` is who reads this. */
export function reachedSaid({ at, channel, by }: NonNullable<DecisionEmail["toldSince"]>, nowMs: number, viewer: string | null): string {
  const who = by === null ? "Your team" : by.id === viewer ? "You" : by.name;
  return `${who} ${REACHED[channel] ?? "reached them"}${saidWhen(at, nowMs)}.`;
}

/** Why "I rang them" was not recorded, or that nobody can tell. */
export function rangNotRecordedSaid(error: unknown): string {
  if (reachedButUnread(error)) return error.message;
  if (!(error instanceof ApiError) || saveMayHaveLanded(error)) {
    return "No clear answer came, so your call may or may not be recorded. If this page does not say so in a moment, press I rang them again: it does no harm.";
  }
  if (error.status === 401) return "Your sign-in has expired, so your call is not recorded. Sign in again in another tab, then press I rang them.";
  if (error.code === "ENQUIRY_CHANGED") return error.message;
  return "Your call could not be recorded, and nothing was changed. Try again in a moment.";
}

/** Why the email of a decision was not sent again, or that nobody can tell. */
export function notSentAgainSaid(error: unknown): string {
  if (!(error instanceof ApiError) || saveMayHaveLanded(error)) {
    return "No answer came, so nobody can tell yet whether the email went. When the connection is back, press Send it again: they get it once.";
  }
  if (error.status === 401) return "Your sign-in has expired, so nothing was sent. Sign in again in another tab, then press Send it again.";
  if (error.code === "NOT_FOUND") return error.message;
  if (error.status === 429 || error.status === 503) return "Venviewer could not take that just now, so nothing was sent. Wait a minute, then press Send it again.";
  return "The email could not be sent again, and nothing was sent.";
}
