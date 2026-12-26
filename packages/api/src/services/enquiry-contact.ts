import { normalisePhone } from "@omnitwin/types";

// ---------------------------------------------------------------------------
// How the person behind an enquiry is reached (T-1024).
//
// Until migration 0120 every enquiry had an email. A caller may give only a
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

/**
 * Whether a colleague wrote the enquiry down from a phone call. Its message is
 * then their note of the call, never words the client wrote: a note can hold
 * what the venue says among itself, so no AI draft is given it and nothing
 * that goes to the client is written from it.
 */
export function isNoteOfACall(enquiry: { readonly source: string | null }): boolean {
  return enquiry.source === "phone";
}

/** Only what a phone number is written with, from its first character to its last. */
const WRITTEN_AS_A_NUMBER = /^[+\d\s().-]+$/u;

/**
 * Whether a text is this phone number and nothing else: as it was written
 * down ("0141 552 2418 ext 4"), or the same number however it is spaced. The
 * database reads it the same way (enquiry_named_by_its_number, migration
 * 0120), for the night's join of old records.
 */
export function isPhoneNumberAlone(text: string, phone: string | null): boolean {
  const number = normalisePhone(phone);
  if (number === null) return false;
  const said = text.trim();
  return said === phone?.trim() || (WRITTEN_AS_A_NUMBER.test(said) && normalisePhone(said) === number);
}

/**
 * A title without the number of the caller it was made for. Someone who gave
 * no name is filed under their number, and a hold made for them is titled by
 * it ("07700 900123 — Wedding"). An event's name travels to the client's page,
 * the hallkeeper's sheet and supplier passes, so the event is never named by
 * it: what is left ("— Wedding") names the occasion, as eventNameFor reads it
 * for a title that held an email address.
 */
export function titleWithoutCallersNumber(title: string, phone: string | null): string {
  const written = phone?.trim() ?? "";
  const asWritten = written !== "" && title.startsWith(written) && /^(?:\s|$)/u.test(title.slice(written.length)) ? written : "";
  const opening = asWritten === "" ? /^[+\d\s().-]+/u.exec(title)?.[0] ?? "" : asWritten;
  return opening !== "" && isPhoneNumberAlone(opening, phone) ? title.slice(opening.length).trimStart() : title;
}
