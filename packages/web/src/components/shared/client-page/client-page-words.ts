import type { EventParticipant, InvitationRefusal, LetInCandidate, LetInSource, SentEmail } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { saidWhen } from "../../dashboard/enquiries/letters-said.js";
import type { Aim, LetInDraft, Pressed } from "./let-in-draft.js";

// ---------------------------------------------------------------------------
// What the office reads of who can open an event's own page. Two things are
// said apart: that somebody can open it, which is so from the press on, and
// what is known of the letter that tells them. Nobody is ever called invited,
// and whether an account with their address exists is not known here.
// ---------------------------------------------------------------------------

/** The name of a person, or the address where nobody wrote a name down. */
export function called(who: { readonly name: string | null; readonly email: string }): string {
  return who.name ?? who.email;
}

const FROM: Readonly<Record<LetInSource, string>> = {
  accepted_proposal: "From the accepted proposal.",
  proposal: "From their proposal.",
  deal: "From their deal.",
  enquiry: "From their enquiry.",
};

export function fromSaid({ from }: LetInCandidate): string {
  return FROM[from];
}

export const NOBODY_YET = "Nobody on the client’s side can open this event’s page yet.";
/** Once somebody has been taken off. */
export const NOBODY_NOW = "Nobody on the client’s side can open this event’s page now.";
export const NO_ADDRESS_KNOWN = "Nobody on the client’s side can open this event’s page yet, and no email address is written down for the client.";
export const NOT_GOING_AHEAD = "This event is not going ahead, so nobody new is let in and no letter goes.";
export const UNTIL_TAKEN_OFF = "Whoever is here can open the page until you take them off.";
export const OFFICE_LETS_IN = "The office lets people in and takes them off.";
export const UNREAD = "Who can open the client’s page could not be read. Nothing has been changed.";

export const CAN_OPEN = "the event’s times and rooms, and a place to ask the venue for something.";
export const CANNOT_OPEN = "the venue’s notes, anybody else’s prices, or any other event.";

/** Why no letter goes from here, said before anybody is let in. */
export const NO_LETTER_FROM_HERE: Readonly<Record<InvitationRefusal, string>> = {
  EMAIL_NOT_SET_UP: "No letter goes: sending email is not set up here.",
  NO_SENDER_OF_ITS_OWN: "No letter goes: the venue’s own sending address is not set up here.",
};
const PRESS: Readonly<Record<Aim["does"], string>> = { "lets in": "Let them in", "puts right": "Put it right", "puts the name right": "Put the name right" };
/** The one press of the form: what it does, and the letter only where one goes with it. */
export function letInPress(refusal: InvitationRefusal | null, { does, tells }: Aim): string {
  return `${PRESS[does]}${tells && refusal === null ? " and send the letter" : ""}`;
}
/** By the press that opens a form which was put aside for another. */
export const WORDS_WAIT = "What you typed waits here.";
/** Why no letter goes with the press, in the letter's place. */
export function noLetterSaid({ there, renames, keepsName }: Aim, insteadOf: LetInDraft["insteadOf"]): string {
  if (renames) return "The name is put right on the list. No letter goes for that.";
  if (there !== null && there.id === insteadOf?.id) return "No letter goes while the address stays as it is.";
  return `They can open it already, so no letter goes.${keepsName ? " They have signed in for it, so the name stays as it is." : ""}`;
}
export const TELL_THEM_YOURSELF = "Let them in, then tell them yourself. The page’s address stands here for that.";

// ---------------------------------------------------------------------------
// How somebody stands
// ---------------------------------------------------------------------------

export interface SaidAt {
  readonly nowMs: number;
  readonly timeZone: string;
}

export interface Standing {
  readonly says: string;
  /** Something is still to be done for them to hear of it. */
  readonly calls: boolean;
}

const WHY_NOT: Readonly<Record<NonNullable<SentEmail["why"]>, string>> = {
  address_refused: "The letter did not go: their address would not take it. Put it right, or tell them yourself.",
  service_busy: "The letter did not go: the email service takes no more for now. Send it again in a little while.",
  not_set_up: "No letter went: sending email is not set up here. Tell them yourself.",
};

/** What is known of the letter; null while it is on its way, which the page shows as work. */
function letterSaid(letter: SentEmail, { email }: EventParticipant, { nowMs, timeZone }: SaidAt, event: { readonly goingAhead: boolean; readonly testVenue: boolean }): Standing | null {
  switch (letter.state) {
    case "going":
      return null;
    case "sent": {
      const at = letter.sentAt === null ? "" : saidWhen(letter.sentAt, nowMs, timeZone);
      return { calls: false, says: event.testVenue
        ? `The letter went${at} to the venue’s own address and not to ${email}: this is a test venue.`
        : `The letter went${at}. They have not opened the page yet.` };
    }
    case "not_sent":
      if (!event.goingAhead) return { calls: false, says: "The letter did not go." };
      return { calls: true, says: letter.why === null ? "The letter did not go. Send it again, or tell them yourself." : WHY_NOT[letter.why] };
    case "unknown":
      if (!event.goingAhead) return { calls: false, says: "Nobody can tell whether the letter went." };
      return { calls: true, says: letter.canSendAgain
        ? "Nobody can tell whether the letter went: the email service did not say. Send it again: it is the same letter, and they get it once."
        : "Nobody can tell whether the letter went, and sending it again could make two. Ask them whether they have it." };
  }
}

/** What is known of somebody who can open the page, past that they can; null while their letter is on its way. */
export function standingOf(who: EventParticipant, at: SaidAt, event: { readonly goingAhead: boolean; readonly testVenue: boolean }): Standing | null {
  if (who.takenUp) return { calls: false, says: who.takenUpAt === null ? "They could open it before this list was kept." : `They signed in for it${saidWhen(who.takenUpAt, at.nowMs, at.timeZone)}.` };
  if (who.letter === null) return { calls: false, says: "They have not opened it yet." };
  return letterSaid(who.letter, who, at, event);
}

/** Who let them in, and when; null where neither is on record. */
export function letInSaid({ addedAt, addedByName }: EventParticipant, { nowMs, timeZone }: SaidAt): string | null {
  if (addedAt === null) return null;
  return `Let in${addedByName === null ? "" : ` by ${addedByName}`}${saidWhen(addedAt, nowMs, timeZone)}.`;
}

export function takenOffSaid({ removedAt, removedByName }: EventParticipant, { nowMs, timeZone }: SaidAt): string {
  return `Taken off${removedByName === null ? "" : ` by ${removedByName}`}${removedAt === null ? "" : saidWhen(removedAt, nowMs, timeZone)}.`;
}

export function noLongerSaid(count: number): string {
  return count === 1 ? "1 person who can no longer open the page" : `${String(count)} people who can no longer open the page`;
}

/** One sentence of somebody just let in or written to, for whoever has gone on to something else. */
export function letInAwaySaid(who: EventParticipant, at: SaidAt, event: { readonly goingAhead: boolean; readonly testVenue: boolean }): string {
  return `${called(who)} can open the event’s page. ${standingOf(who, at, event)?.says ?? "The letter is on its way."}`;
}

export function letterWentSaid(who: EventParticipant): string {
  return `The letter to ${called(who)} went.`;
}

const NAME_PUT_RIGHT = "The name was put right.";
/** What a press on the form did, for how somebody stands on the list now. `signedBy` is who pressed. */
export function landedSaid(who: EventParticipant, { name, insteadOf, aim: { there, renames, keepsName, tells } }: Pressed, signedBy: string | null): string {
  if (there === null) {
    // Somebody had let them in before this press.
    if (who.addedByName !== null && who.addedByName !== signedBy) return `${who.addedByName} had let ${called(who)} in already. Nothing was done twice.`;
    return `${called(who)} was let in.`;
  }
  const renamed = there.name !== name && who.name === name;
  const takenOff = insteadOf === null || insteadOf.id === who.id ? null : insteadOf.email;
  if (renamed && takenOff === null) return NAME_PUT_RIGHT;
  const did = [
    takenOff === null ? null : `${takenOff} was taken off.`,
    renamed ? NAME_PUT_RIGHT : null,
    there.letter?.state !== "sent" && who.letter?.state === "sent" ? letterWentSaid(who) : null,
  ].filter((one) => one !== null);
  // They may have come since the page read the list.
  const kept = (renames || keepsName) && who.takenUp && who.name !== name;
  return ["They could open it already.", ...did, ...(kept ? ["The name stays as it is: they have signed in for it."] : []), ...(did.length === 0 && !tells ? ["Nothing was changed."] : [])].join(" ");
}

// ---------------------------------------------------------------------------
// What stopped a press
// ---------------------------------------------------------------------------

/** The API's refusals that are written for whoever reads them. */
const SAID_AS_IS: ReadonlySet<string> = new Set(["EVENT_ENDED", "EVENT_CHANGED", "ALREADY_TAKEN_UP", "PARTICIPANT_REMOVED", "PARTICIPANT_NOT_FOUND", "EMAIL_NOT_SET_UP", "NO_SENDER_OF_ITS_OWN", "TOO_MANY_LET_IN"]);

/** Refusals after which the page shows something that is no longer so. */
const SHOWS_OLD: ReadonlySet<string> = new Set(["EVENT_ENDED", "EVENT_CHANGED", "ALREADY_TAKEN_UP", "PARTICIPANT_REMOVED", "PARTICIPANT_NOT_FOUND"]);
export function showsOld(failure: unknown): boolean {
  return failure instanceof ApiError && SHOWS_OLD.has(failure.code);
}

/** `so` is what did not happen: "nobody was let in". `press` names the press to make again. */
export function refusedSaid(failure: unknown, so: string, press: string): string {
  if (!(failure instanceof ApiError)) return `Venviewer could not do that, so ${so}. Try again in a moment.`;
  if (failure.code === "EVENT_CHANGED") return `${failure.message} The letter here is as it stands now: read it, then press ${press}.`;
  if (SAID_AS_IS.has(failure.code)) return failure.message;
  if (failure.status === 401) return `Your sign-in has expired, so ${so}. Sign in again in another tab, then press ${press}.`;
  if (failure.status === 403) return `Your account may not change who opens this event’s page, so ${so}.`;
  if (failure.status === 404) return `This event is no longer there, so ${so}.`;
  if (failure.status === 429) return `Too much was asked of Venviewer in a short time, so ${so}. Wait a minute, then press ${press}.`;
  if (failure.status === 503) return `Venviewer could not check your sign-in just now, so ${so}. Wait a minute, then press ${press}.`;
  return `Venviewer could not take that as it is, so ${so}.`;
}

/** What one kind of press says of itself when it did not end as it should. */
export interface PressWords {
  /** What did not happen, where it was refused. */
  readonly so: string;
  /** No answer came, and the list could not be read either. */
  readonly unanswered: string;
  /** No answer came, and the list says that it was not done. */
  readonly still: string;
  /** What nobody can tell of an earlier one: whether the press before ... */
  readonly before: string;
}

/** A press on the form. */
export function ofTheForm({ there }: Aim, refusal: InvitationRefusal | null): PressWords {
  if (there !== null) return OF_PUTTING_RIGHT;
  const once = `they are let in once${refusal === null ? ", and get one letter" : ""}.`;
  return {
    so: "nobody was let in", before: "let them in",
    unanswered: `No answer came, so nobody can tell yet whether they were let in. When the connection is back, press again: ${once}`,
    still: `No answer came, and they are not on the list. Press again: ${once}`,
  };
}
/** For somebody who is on the list already. */
const OF_PUTTING_RIGHT: PressWords = {
  so: "nothing was changed", before: "put it right",
  unanswered: "No answer came, so nobody can tell yet whether it was put right. When the connection is back, press again: it does no harm.",
  still: "No answer came, and nothing was changed. Press again: it does no harm.",
};
export const OF_TAKING_OFF: PressWords = {
  so: "nobody was taken off", before: "took them off",
  unanswered: "No answer came, so nobody can tell yet whether they were taken off. When the connection is back, press again: it does no harm.",
  still: "No answer came, and they can still open the page. Press again: it does no harm.",
};
export function ofTheLetter({ letter }: EventParticipant): PressWords {
  return {
    // Of an earlier try nobody may know, and this refusal says nothing of it.
    so: letter?.state === "unknown" ? "nothing was sent now" : "the letter has not gone", before: "sent the letter",
    unanswered: "No answer came, so nobody can tell yet whether the letter went. When the connection is back, press Send the letter again: they get it once.",
    still: "No answer came, and the letter has not gone. Press Send the letter again: they get it once.",
  };
}

/** A press refused after one that nobody heard: why this one was, and that nobody can tell about the first. */
export function refusedAfterUnheard(failure: unknown, { before }: PressWords, press: string): string {
  return `${refusedSaid(failure, "this press did nothing", press)} Nobody can tell yet whether the press before ${before}.`;
}
