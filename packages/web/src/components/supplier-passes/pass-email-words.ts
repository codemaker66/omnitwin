import type { EmailNotSentReason, SentSupplierPass, SupplierPassEmailed, SupplierPassEmailing } from "@omnitwin/types";
import type { SupplierPassSummary } from "../../api/supplier-coordination.js";
import { dayAndTime, lineChangedWords, passState, wentOut } from "./supplier-pass-words.js";

// ---------------------------------------------------------------------------
// What the board and the sheet say of a pass that goes by email. An email is
// one of four things and is never said to be more than is known: "sent" is
// that the email service took it, not that it arrived or was read. Why one did
// not go is said where somebody can do something about it.
// ---------------------------------------------------------------------------

const WHY_NOT: Readonly<Record<EmailNotSentReason, string>> = {
  address_refused: "The email service refused it: check the address.",
  service_busy: "The email did not go: the email service takes no more for now. Send it again in a little while.",
  not_set_up: "The email did not go: email is not set up to send from here.",
};

/** What became of an email to `holder`. `testVenue`: every email of this venue goes to its own address. */
export function emailSaid(emailed: SupplierPassEmailed, holder: string, timeZone: string, testVenue: boolean): string {
  const { email } = emailed;
  switch (email.state) {
    case "sent": {
      const at = dayAndTime(email.sentAt, timeZone);
      const on = at === null ? "" : ` on ${at}`;
      return testVenue ? `Sent${on} to the venue's own address and not to ${holder}: this is a test venue.` : `Sent to ${holder}${on}.`;
    }
    case "going":
      return `The email to ${holder} is on its way.`;
    case "not_sent":
      return email.why === null ? "The email did not go. Send it again." : WHY_NOT[email.why];
    case "unknown":
      return "No answer came: we cannot tell whether it went. Send it again, or ask them.";
  }
}

/** The board's line on the email of a pass's newest link; null where none went, or an older API does not say. */
export function emailLine(pass: SupplierPassSummary, timeZone: string, testVenue: boolean): string | null {
  return pass.emailed === undefined || pass.emailed === null ? null : emailSaid(pass.emailed, pass.title, timeZone, testVenue);
}

/** Where it was to go and who pressed Send, under that line: "Emailed" only of one that went. */
export function emailedByWords({ to, sentByName, email }: SupplierPassEmailed): string | null {
  const by = sentByName === null ? "" : ` by ${sentByName}`;
  if (to === null) return by === "" ? null : `${email.state === "sent" ? "Emailed" : "Send was pressed"}${by}.`;
  return `${email.state === "sent" ? "Emailed" : "Addressed"} to ${to}${by}.`;
}

/** What a pass says first of the way it went out; null where the older words stand. */
export function emailKicker(emailed: SupplierPassSummary["emailed"]): string | null {
  if (emailed === undefined) return null;
  // A link was made on the desk, and nobody can know whether it was then sent.
  if (emailed === null) return "Copied, not sent from here";
  switch (emailed.email.state) {
    case "sent":
      return "Sent";
    case "going":
      return "On its way";
    case "not_sent":
      return "Not sent";
    case "unknown":
      return "No answer";
  }
}

/** Whether somebody has to look at how the email went. */
export function emailNeedsSomebody(pass: SupplierPassSummary): boolean {
  const state = pass.emailed?.email.state;
  return state === "not_sent" || state === "unknown";
}

// --- Before it goes ---------------------------------------------------------------

/** What the event's record says otherwise than a pass that goes as it was made; null where nothing does. */
export function movedOnWords(pass: SupplierPassSummary): readonly [what: string, then: string] | null {
  const lines = pass.eventLines?.changed ?? [];
  return lines.length === 0 ? null : [
    `The event has changed since this pass was made. ${lines.map(lineChangedWords).join(" ")}`,
    "Their page keeps what the pass was made with and tells them to ask which to go by. A fresh pass says what stands now.",
  ];
}

/** What stands of a pass before it is sent from its own sheet, and what sending it stops; null where there is nothing to say. */
export function beforeSending(pass: SupplierPassSummary, timeZone: string): string | null {
  if (passState(pass) === "draft") return `Made ${dayAndTime(pass.createdAt, timeZone) ?? "earlier"}${pass.madeBy === null ? "" : ` by ${pass.madeBy.name}`}, and not sent yet.`;
  if (pass.emailed?.email.state === "sent") return "The link we sent them stops opening as soon as this one goes.";
  return pass.emailed === null || wentOut(pass) ? "The link they may have stops opening as soon as this one goes." : null;
}

const testVenueGoes = (holder: string): string =>
  `This is a test venue, so it goes to the venue's own address and not to ${holder}.`;

export function goesToWords(to: string, holder: string, { testVenue }: SupplierPassEmailing): string {
  return testVenue ? testVenueGoes(holder) : `Goes to: ${to}`;
}

export function answerWords({ answersTo }: SupplierPassEmailing): string {
  return `Their answer will come to ${answersTo}.`;
}

const KEPT_HERE = "The one you type is kept on this pass and with its email, and nowhere else.";

/** Why the sheet asks for an address. `onFile` is what the record has, as somebody typed it there; `because` where it is
 *  not the record that is short of one: the last was refused, somebody wants another, or it was taken off the pass. */
export function askForAddressWords(holder: string, onFile: string | null, because: "refused" | "another" | "taken off" | null): string {
  if (because === "refused") return `The address could not take the email. ${KEPT_HERE}`;
  if (because === "taken off") return `The address was taken off this pass. ${KEPT_HERE}`;
  if (because === "another") return KEPT_HERE;
  return (onFile ?? "").trim() === "" ? `No email address is on file for ${holder}. ${KEPT_HERE}`
    : `The address on file for ${holder} is not one that an email can go to. ${KEPT_HERE}`;
}

// --- After a press ------------------------------------------------------------------

/** What the board says once a press was answered and its sheet has closed: what became of it, and what the email says
 *  otherwise than the sheet did. */
export function pressedSaid(sent: SentSupplierPass, holder: string, moved: readonly string[], timeZone: string, testVenue: boolean): string {
  return [emailSaid(sent.emailed, holder, timeZone, testVenue), ...moved].join(" ");
}

/** For a sheet that was closed while nobody could tell whether its press had landed. */
export function leftUnansweredSaid(holder: string): string {
  return `No answer came about the pass for ${holder}. If it stands below, it was made, and its line says what became of the email.`;
}
