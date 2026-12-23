import { normalisePhone } from "@omnitwin/types";

// ---------------------------------------------------------------------------
// How the person behind an enquiry is reached (T-1024).
//
// Until migration 0119 every enquiry had an email. A caller may give only a
// phone number, so an enquiry's email can be missing now, and whatever writes
// to its person asks here first: an address is one that can be written to, or
// null, never a blank and never one made up.
// ---------------------------------------------------------------------------

/** The enquiry's email address, the guest's own first; null when it holds none. */
export function enquiryAddress(enquiry: { readonly guestEmail: string | null; readonly email: string | null }): string | null {
  for (const address of [enquiry.guestEmail, enquiry.email]) {
    const written = address?.trim() ?? "";
    if (written !== "") return written;
  }
  return null;
}

/** Only what a phone number is written with, from its first character to its last. */
const WRITTEN_AS_A_NUMBER = /^[+\d\s().-]+$/u;

/** Whether a text is this phone number and nothing else, however it is spaced. */
export function isPhoneNumberAlone(text: string, phone: string | null): boolean {
  const number = normalisePhone(phone);
  return number !== null && WRITTEN_AS_A_NUMBER.test(text) && normalisePhone(text) === number;
}

/**
 * A title without the number of the caller it was made for. Someone who gave
 * no name is filed under their number, and a hold made for them is titled by
 * it ("07700 900123 — Wedding"). An event's name travels to the client's page,
 * the hallkeeper's sheet and supplier passes, so the event is never named by
 * it: what is left (" — Wedding") names the occasion, as eventNameFor reads it
 * for a title that held an email address.
 */
export function titleWithoutCallersNumber(title: string, phone: string | null): string {
  const opening = /^[+\d\s().-]+/u.exec(title)?.[0] ?? "";
  return opening !== "" && isPhoneNumberAlone(opening, phone) ? title.slice(opening.length) : title;
}
