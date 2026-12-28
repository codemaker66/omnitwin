import { isCalendarDate } from "./calendar-date.js";
import { greetedAs } from "./enquiry-letter.js";
import type { InvitationEvent } from "./event-participation.js";
import { rotaDayMonthYear, rotaWeekdayName } from "./staff-rota-checks.js";

// ---------------------------------------------------------------------------
// The one letter that tells somebody the venue has opened their event's page
// to them (T-NNN).
//
// The desk shows it before it goes and the API sends it, and both make it here,
// so what a colleague reads is what the client gets. It says only what the
// venue has written down, and leaves out what it has not. Its link is the
// page's plain address: it opens for whoever signs in with the address the
// letter went to, and for nobody else who holds it.
// ---------------------------------------------------------------------------

export interface InvitationLetterFacts extends InvitationEvent {
  /** As the venue calls them; null when nobody wrote a name down. */
  readonly name: string | null;
  /** The address they were let in by, which is the one they sign in with. */
  readonly email: string;
}

/** The letter in its order: its words, the button, and what is said under it. Paragraphs have an empty line between them. */
export interface InvitationLetter {
  readonly subject: string;
  readonly opening: string;
  readonly button: string;
  readonly closing: string;
}

/** As long as any subject the desk sends. */
const SUBJECT_LENGTH = 200;

/** One line of what somebody typed: a line break in it is a space. */
function oneLine(text: string): string {
  return text.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").trim();
}

/** Cut between two characters, never through one written as a pair. */
function cutTo(text: string, length: number): string {
  return text.length <= length ? text : `${text.slice(0, length - 1).replace(/[\uD800-\uDBFF]$/u, "").trimEnd()}…`;
}

/** ", on Saturday 14 November 2026"; nothing where no day is known, or where the event is called by its day already:
 *  by that very day, not by one that ends in the same figures (4 March and 14 March). */
function onItsDay(day: string | null, eventName: string): string {
  if (day === null || !isCalendarDate(day)) return "";
  const date = rotaDayMonthYear(day);
  return eventName === date || eventName.endsWith(` ${date}`) ? "" : `, on ${rotaWeekdayName(day)} ${date}`;
}

export function eventInvitationLetter(facts: InvitationLetterFacts): InvitationLetter {
  const [venue, eventName] = [oneLine(facts.venueName), oneLine(facts.eventName)];
  const greeted = greetedAs(oneLine(facts.name ?? ""));
  // An account can be named by its email address, which is no way to sign.
  const signedBy = oneLine(facts.signedBy ?? "");
  return {
    subject: cutTo(`Your event at ${venue}: ${eventName}`, SUBJECT_LENGTH),
    opening: [
      greeted === null ? "Hello," : `Hello ${greeted},`,
      `${venue} has opened a page for your event, ${eventName}${onItsDay(facts.day, eventName)}.`,
      "On it you can see the times and rooms, and ask the venue for something.",
    ].join("\n\n"),
    button: "Open your event",
    closing: [
      `The page opens for you when you sign in with this address: ${facts.email}. If you have no account yet, you can make one there with the same address.`,
      "Kind regards,",
      [...(signedBy === "" || signedBy.includes("@") ? [] : [signedBy]), venue].join("\n"),
    ].join("\n\n"),
  };
}
