import type { ClientLetter, LetterClient, ProposalEmail, ProposalEmailedSince, ProposalEmails, ProposalStatus, SentEmail } from "@omnitwin/types";
import type { ApiError } from "../../../api/client.js";
import { proposalGone } from "../../../api/proposal-emails.js";
import type { DeskProposal } from "../../../api/proposals.js";
import { saidWhen, whyNot } from "../enquiries/letters-said.js";
import { isItsLetter, mayHaveGone, type EarlierPress, type ProposalPress, type Stopped } from "./proposal-press.js";

// ---------------------------------------------------------------------------
// What the desk says of a proposal's emails. An email is one of four things,
// and is never said to be more than is known: it went, it did not go, it is on
// its way, or nobody can tell. "Went" is that the email service took it: not
// that it arrived, or was read. That its link was opened is said, and never by
// whom.
// ---------------------------------------------------------------------------

/** " today at 10:12", " on Tue 22 Sep, 10:12"; nothing when the moment cannot be read. */
function dayAndTime(iso: string, nowMs: number): string {
  const at = saidWhen(iso, nowMs);
  return at.startsWith(" at ") ? ` today${at}` : at;
}

const versionSaid = (version: number | null): string => version === null ? "this proposal" : `version ${String(version)}`;
const TEST_VENUE_GOES = "This is a test venue, so it goes to the venue's own address and not to the client.";
export const testVenueWentSaid = "This is a test venue, so it went to the venue's own address and not to the client.";

// --- Before it goes ----------------------------------------------------------

/** "Send version 2 to Fiona Baird?" Where the client has no name on record, the address stands in its place. */
export function emailQuestion({ version, name, to }: ProposalEmails["sending"]): string {
  return `Send ${versionSaid(version)} to ${name ?? to ?? "the client"}?`;
}

export function goesToSaid({ to, answersTo, testVenue }: ProposalEmails["sending"]): string {
  const answer = `Their answer will come to ${answersTo}.`;
  return testVenue ? `${TEST_VENUE_GOES} ${answer}` : `It goes to ${to ?? ""}. ${answer}`;
}

/** What sending it does to the proposal, and to a link the client has. */
export function emailConsequence({ status, currentVersion, sentVersion }: Pick<DeskProposal, "status" | "currentVersion" | "sentVersion">): string {
  const version = `version ${String(currentVersion)}`;
  const had = (sentVersion ?? null) === null ? null
    : sentVersion === currentVersion ? "Links the client already has keep working." : `Links the client already has will show ${version} too.`;
  if (status === "sent") return had ?? "Links the client already has keep working.";
  const marks = "The proposal is marked Sent once the email has gone.";
  if (status !== "changes_requested" || had === null) return marks;
  return sentVersion === currentVersion
    ? `No version has been saved since the one they asked you to change, so they will read ${version} again. ${marks}`
    : `${marks} ${had}`;
}

// --- What became of a letter -------------------------------------------------

const STILL: Partial<Readonly<Record<ProposalStatus, string>>> = {
  draft: "It is still a draft.",
  changes_requested: "Changes are still asked for.",
  sent: "The proposal is still with the client, as it was.",
};

/** What is left to do where this page cannot send the same letter again. */
const ASK_THEM = "Ask them whether they have it.";

/** What is known of the latest letter. `status`: where the proposal stands. `again`: the same letter can be sent from this page. */
export function letterSaid({ email, to, version, openedAt }: Pick<ProposalEmail, "email" | "to" | "version" | "openedAt">, status: ProposalStatus, again: boolean, nowMs: number): string {
  switch (email.state) {
    case "sent": {
      const went = `Emailed to ${to ?? "the client"}${email.sentAt === null ? "" : dayAndTime(email.sentAt, nowMs)}${version === null ? "" : `, version ${String(version)}`}.`;
      if (openedAt !== null) return `${went} The link in it was first opened${dayAndTime(openedAt, nowMs)}.`;
      // They have answered since: by another link, or to somebody at the venue.
      return status === "accepted" || status === "changes_requested" ? went : `${went} Not opened yet.`;
    }
    case "going":
      return to === null ? "The email is on its way." : `The email to ${to} is on its way.`;
    case "not_sent":
      return [`The email did not go.${whyNot(email)}`, STILL[status]].filter((part) => part !== undefined).join(" ");
    case "unknown":
      return `Nobody can tell whether the email went: the email service did not say. ${again ? "Send it again: it is the same letter, and they get it once." : ASK_THEM}`;
  }
}

/** The same of a letter that tells of one thing on the proposal, which this page never sends a second time. */
export function clientLetterSaid(letter: ClientLetter, nowMs: number): string {
  const said = letterSaid({ ...letter, version: null }, "accepted", false, nowMs);
  return letter.email.state === "not_sent" ? `${said} Make a link and send it to them yourself.` : said;
}

/** Where an answer goes that its client is emailed of. */
export function answerGoesSaid({ to, testVenue }: LetterClient): string {
  return `${testVenue ? TEST_VENUE_GOES : `The email goes to ${to ?? ""}.`} It has the reply in it, and a link of its own to the proposal.`;
}

/** That an answer is posted, and what is known of its letter; `letter` is null where nobody was written to, and undefined where none was asked for. */
export function answerPostedSaid(letter: ClientLetter | null | undefined): string {
  if (letter === undefined) return "The reply is posted.";
  if (letter === null) return "The reply is posted. No email went with it.";
  const to = letter.to ?? "the client";
  switch (letter.email.state) {
    case "sent":
      return `The reply is posted, and emailed to ${to}.`;
    case "going":
      return `The reply is posted. The email to ${to} is on its way.`;
    case "not_sent":
      return "The reply is posted, but the email did not go.";
    case "unknown":
      return "The reply is posted, but nobody can tell whether the email went.";
  }
}

/** An earlier letter, on one line: version, to whom, by whom, when, and what became of it. `viewer` is who reads this. */
export function earlierLetterSaid({ version, to, sentBy, writtenAt, email, openedAt }: ProposalEmail, viewer: string, nowMs: number): string {
  const what = version === null ? "An email" : `Version ${String(version)}`;
  const by = sentBy === null ? "" : `, by ${sentBy.id === viewer ? "you" : sentBy.name}`;
  const line = `${what}${to === null ? "" : ` to ${to}`}${by},${dayAndTime(email.sentAt ?? writtenAt, nowMs)}.`;
  switch (email.state) {
    case "sent":
      return `${line} It went, and ${openedAt === null ? "its link has not been opened." : `its link was first opened${dayAndTime(openedAt, nowMs)}.`}`;
    case "going":
      return `${line} It is on its way.`;
    case "not_sent":
      return `${line} It did not go.`;
    case "unknown":
      return `${line} Nobody can tell whether it went.`;
  }
}

// --- What stopped a press ----------------------------------------------------

/** Said with what stopped a press whose letter may have gone before it. */
export const doubtSaid = "Nobody can tell whether your letter went before.";

/** Said of a press that no answer came to. `now`: what would go from here, null until it is read. Where that is another
 *  letter, it is not called the same one, and it is read before it goes. */
export function unansweredSaid(press: ProposalPress, now: ProposalEmails["sending"] | null): string {
  const unknown = "No clear answer came, so nobody can tell yet whether";
  if (now !== null && now.refusal !== null) return `${unknown} the email went. ${ASK_THEM}`;
  if (now === null || isItsLetter(press, now)) {
    return `${unknown} the email went. When the connection is back, press Send it again: it is the same letter, and they get it once.`;
  }
  return now.version === press.version
    ? `${unknown} the email went. The client's address is ${now.to ?? "another"} now, so read the letter before you send it.`
    : `${unknown} ${versionSaid(press.version)} went. Another version has been saved since, so read its letter before you send it.`;
}

/** Who emailed the proposal while the page stood open, and no more than the refusal says. `viewer` is the name of who reads this. */
function sinceSaid({ byName, what, version, at }: ProposalEmailedSince, unsure: boolean, viewer: string | null, nowMs: number): string {
  const mine = byName !== null && byName === viewer;
  const who = mine ? "You" : byName ?? "Somebody";
  const did = what === "sent" ? `emailed ${versionSaid(version)}${saidWhen(at, nowMs)}`
    : `wrote a letter with ${versionSaid(version)}${saidWhen(at, nowMs)}, and nobody can tell yet whether it went`;
  return unsure ? `${who} ${did}. ${doubtSaid}` : `${who} ${did}, so ${mine ? "this one" : "yours"} has not gone.`;
}

/** `now`: the version the page shows by now, which can be later still than the refusal's. */
export function stoppedSaid(stopped: Stopped, now: number | null, viewer: string | null, nowMs: number): string {
  switch (stopped.kind) {
    case "version":
      return `Version ${String(now ?? stopped.version)} has been saved since you opened this. ${now === null ? "" : "This is the letter now. "}${stopped.unsure ? doubtSaid : "Nothing has been sent."}`;
    case "since":
      return sinceSaid(stopped.since, stopped.unsure, viewer, nowMs);
    case "said":
      return stopped.says;
  }
}

/** Why a press sent nothing, where something other than the proposal stood in its way; and no more than is known of an earlier one. */
export function notTakenSaid(error: ApiError, earlier: EarlierPress | null): string {
  const doubt = mayHaveGone(earlier);
  const so = doubt ? "nobody can tell yet whether the email went" : "the email has not gone";
  if (error.status === 401) return `Your sign-in has expired, so ${so}. Sign in again in another tab, then press Send: the letter stays here.`;
  if (error.status === 403) return `Your account may not email this venue's clients, so ${so}.`;
  // The API's own sentence says that this one has not gone, which holds where no earlier press of it may have.
  if (error.code === "TOO_MANY_PROPOSAL_EMAILS") {
    return doubt ? `Your venue has emailed as many proposals as it can in an hour, so nothing went this time, and ${so}. Try again in a little while.` : error.message;
  }
  if (error.status === 429) return `Too much was asked of Venviewer in a short time, so ${so}. Wait a minute, then press Send.`;
  if (error.status === 503) return `Venviewer could not check your sign-in just now, so ${so}. Wait a minute, then press Send.`;
  if (proposalGone(error)) return `This proposal is no longer on the desk, so ${so}.`;
  if (error.status === 404) return `Venviewer cannot email a proposal just now, so ${so}. Make a link instead.`;
  return `Venviewer could not take the letter as it is, so ${so}.`;
}

/** Why the letter could not be read before it goes. */
export function letterUnreadSaid(error: unknown): string {
  const expired = typeof error === "object" && error !== null && "status" in error && error.status === 401;
  return expired ? "Your sign-in has expired, so the letter could not be read. Sign in again in another tab, then press Try again."
    : "The letter could not be read just now, so it cannot be emailed from here yet.";
}

// --- For somebody who has gone on to something else ---------------------------

const OPEN_IT = "Open it to see what to do.";

/** What became of a letter whose person has gone on. `email` is null where nobody could be told in time. */
export function emailLeftSaid(title: string, email: SentEmail | null): string {
  if (email === null) return `Nobody can tell yet whether the email with “${title}” went. ${OPEN_IT}`;
  switch (email.state) {
    case "sent":
      return `The email with “${title}” has gone.`;
    case "going":
      return `The email with “${title}” is on its way.`;
    case "not_sent":
      return `The email with “${title}” did not go.${whyNot(email)} ${OPEN_IT}`;
    case "unknown":
      return `Nobody can tell whether the email with “${title}” went. ${OPEN_IT}`;
  }
}

/** A press that was stopped: nothing went this time. */
export function stoppedLeftSaid(title: string, earlier: EarlierPress | null): string {
  return mayHaveGone(earlier) ? `Nobody can tell yet whether the email with “${title}” went, and it was not sent again. ${OPEN_IT}`
    : `The email with “${title}” has not gone. ${OPEN_IT}`;
}
