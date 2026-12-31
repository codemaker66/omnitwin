import type { BookingClient, ClientUnsentReason } from "@omnitwin/types";
import { saidWhen, whyNot } from "../../../components/dashboard/enquiries/letters-said.js";

// ---------------------------------------------------------------------------
// Who hears that a booking is confirmed, in the drawer's words: before the
// press, whom it emails and at which address, or why nobody is; after it, what
// became of that email. The server decides (services/booked-client.ts in the
// API); nothing here works it out again.
// ---------------------------------------------------------------------------

/** The enquiry itself, where an email that did not go is sent again. */
export function enquiryHref(enquiryId: string): string {
  return `/dashboard?view=enquiries&enquiry=${encodeURIComponent(enquiryId)}`;
}

const theirs = (client: BookingClient): string => client.name === null ? "their enquiry" : `${client.name}\u2019s enquiry`;

const WHY_NOBODY: Readonly<Record<ClientUnsentReason, (client: BookingClient) => string>> = {
  no_address: (client) => `${client.name ?? "the client"} gave no address`,
  no_enquiry: () => "this booking has no enquiry, so nobody\u2019s address is known here",
  several_enquiries: () => "its event has more than one enquiry",
  declined: (client) => `${theirs(client)} was declined`,
  withdrawn: (client) => `${theirs(client)} was withdrawn`,
  put_away: (client) => `${theirs(client)} was put away before anybody decided it`,
  confirmed_before: () => "this booking was confirmed before",
  sample: () => "this is a sample enquiry, which nobody wrote",
  over: () => "its day has gone",
};

/** Said beside Confirm, before it is pressed. */
export function confirmingTells(client: BookingClient): string {
  const { unsent, name, address, phone, settles } = client;
  if (unsent === null && address !== null) {
    return `Confirming emails ${name === null ? address : `${name}, at ${address},`} that they are booked${settles ? ", and approves their enquiry" : ""}.`;
  }
  if (unsent === null || unsent === "no_address") {
    return `Confirming emails nobody: ${name ?? "the client"} gave no address. ${phone === null ? "Tell them yourselves" : `Ring ${phone} to tell them`}.${settles ? " It approves their enquiry." : ""}`;
  }
  return `Confirming emails nobody: ${WHY_NOBODY[unsent](client)}.${settles ? " It approves the enquiry." : ""}`;
}

/** Said to a press on Confirm while that is still being read: nobody is emailed whom the person was not told of, so it waits. */
export const TELLS_READING = "Whom this emails is still being read. Press Confirm once it is said below.";

/** Said where confirming it would tell somebody else by now than was said beside it: nothing was saved. */
export const TELLS_OTHERWISE = "Whom confirming it tells has changed since this was read, so it was not confirmed, and nobody was emailed. Read below whom it tells now, then confirm it.";

/** Said beside Confirm where that could not be read: then nobody is emailed (`tellClient` in the request). */
export const TELLS_UNREAD = "Whom this emails could not be read, so confirming it now emails nobody.";

/** Said of a confirmed booking where what became of telling its client could not be read. */
export const TOLD_UNREAD = "Whether the client was told of it could not be read.";

/** Said with a confirmation pressed where that could not be read. */
export const NOBODY_TOLD = "Nobody was emailed about it.";

/** Said with the press once it has landed; null where there is nothing to do or to look for. The email goes after the
 *  answer, so it never says that it has gone. `open`: how the booking is looked at from there. */
export function confirmedTells(client: BookingClient, open: string): string | null {
  if (client.unsent === null && client.address !== null) return `${open} to see whether the email telling ${client.name ?? "them"} went.`;
  if (client.unsent !== "no_address") return null;
  return `${client.name ?? "The client"} gave no address: ${client.phone === null ? "tell them yourselves" : `ring ${client.phone} to tell them`}.`;
}

/** Why a confirmed booking's client was not emailed; null where that is no matter. */
function nobodyWas(client: BookingClient): string | null {
  switch (client.unsent) {
    case null:
    case "no_enquiry":
    case "sample":
    case "over":
      return null;
    case "several_enquiries":
      return "This does not say whether anybody was emailed: its event has more than one enquiry.";
    case "confirmed_before":
      return `Nobody was emailed when it was last confirmed. If ${client.name ?? "the client"} has not heard, write to them from their enquiry.`;
    default:
      return `${NOBODY_TOLD.replace(/\.$/u, "")}: ${WHY_NOBODY[client.unsent](client)}.`;
  }
}

/** What became of telling the client of a confirmed booking: null where there is nothing to say of it, and `says` null while the email is on its way. */
export function clientTold(client: BookingClient, nowMs: number): { readonly says: string | null; readonly lacks: boolean } | null {
  const { email } = client;
  if (email === null) {
    if (!client.settles) {
      const says = nobodyWas(client);
      return says === null ? null : { says, lacks: client.enquiryId !== null };
    }
    return { says: client.unsent === null
      ? `Nobody has emailed ${client.name ?? "the client"} that they are booked. Approving their enquiry does.`
      : `${client.name === null ? "The client’s enquiry" : theirs(client)} has not been decided yet.`, lacks: true };
  }
  const it = `The email telling ${client.name ?? "the client"} that they are booked`;
  switch (email.state) {
    case "sent":
      return { says: `${it} went${email.sentAt === null ? "" : saidWhen(email.sentAt, nowMs)}.`, lacks: false };
    case "not_sent":
      return { says: `${it} did not go.${whyNot(email)}`, lacks: true };
    case "unknown":
      return { says: `Nobody can tell whether ${it.replace(/^The/u, "the")} went.`, lacks: true };
    case "going":
      return { says: null, lacks: false };
  }
}
