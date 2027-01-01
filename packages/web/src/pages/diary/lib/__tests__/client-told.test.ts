import { describe, expect, it } from "vitest";
import type { BookingClient, SentEmail } from "@omnitwin/types";
import { clientTold, confirmedTells, confirmingTells, enquiryHref } from "../client-told.js";

// Whom confirming a booking tells, in the drawer's words: every reason why
// nobody is emailed says so, and nothing says more than is known.

const ENQUIRY = "00000000-0000-4000-8000-0000000000f1";
const NOW = Date.parse("2026-06-01T09:00:00.000Z");
const client = (over: Partial<BookingClient> = {}): BookingClient => ({
  enquiryId: ENQUIRY, name: "Isla Brannan", address: "isla@example.test", phone: null, settles: false, unsent: null, email: null, ...over,
});
const email = (over: Partial<SentEmail>): SentEmail => ({ state: "sent", sentAt: null, why: null, canSendAgain: false, ...over });

describe("before the press", () => {
  it("names who is emailed, at which address, and that it approves an enquiry nobody has decided", () => {
    expect(confirmingTells(client())).toBe("Confirming emails Isla Brannan, at isla@example.test, that they are booked.");
    expect(confirmingTells(client({ settles: true }))).toBe("Confirming emails Isla Brannan, at isla@example.test, that they are booked, and approves their enquiry.");
    expect(confirmingTells(client({ name: null }))).toBe("Confirming emails isla@example.test that they are booked.");
  });

  it("says that they are to be rung where they gave no address", () => {
    expect(confirmingTells(client({ unsent: "no_address", address: null, phone: "0141 496 0000", settles: true })))
      .toBe("Confirming emails nobody: Isla Brannan gave no address. Ring 0141 496 0000 to tell them. It approves their enquiry.");
    expect(confirmingTells(client({ unsent: "no_address", address: null, name: null })))
      .toBe("Confirming emails nobody: the client gave no address. Tell them yourselves.");
  });

  it.each([
    ["no_enquiry", "Confirming emails nobody: this booking has no enquiry, so nobody’s address is known here."],
    ["several_enquiries", "Confirming emails nobody: its event has more than one enquiry."],
    ["declined", "Confirming emails nobody: Isla Brannan’s enquiry was declined."],
    ["withdrawn", "Confirming emails nobody: Isla Brannan’s enquiry was withdrawn."],
    ["put_away", "Confirming emails nobody: Isla Brannan’s enquiry was put away before anybody decided it."],
    ["confirmed_before", "Confirming emails nobody: this booking was confirmed before."],
    ["sample", "Confirming emails nobody: this is a sample enquiry, which nobody wrote."],
    ["over", "Confirming emails nobody: its day has gone."],
  ] as const)("says why nobody is: %s", (unsent, says) => {
    expect(confirmingTells(client({ unsent }))).toBe(says);
  });
});

describe("after it", () => {
  it("adds to what the press says only what there is to look for, or to do", () => {
    expect(confirmedTells(client(), "Open it again")).toBe("Open it again to see whether the email telling Isla Brannan went.");
    expect(confirmedTells(client({ unsent: "no_address", address: null, phone: "0141 496 0000" }), "Open it again")).toBe("Isla Brannan gave no address: ring 0141 496 0000 to tell them.");
    for (const none of [client({ unsent: "declined" }), client({ unsent: "no_enquiry", enquiryId: null, address: null })]) expect(confirmedTells(none, "Open it again")).toBeNull();
  });

  it("says what became of the email, and nothing where none was to go", () => {
    expect(clientTold(client(), NOW)).toBeNull();
    expect(clientTold(client({ email: email({ sentAt: "2026-06-01T08:12:00.000Z" }) }), NOW)).toEqual({ says: "The email telling Isla Brannan that they are booked went at 09:12.", lacks: false });
    expect(clientTold(client({ email: email({ state: "not_sent", canSendAgain: true }) }), NOW)).toEqual({ says: "The email telling Isla Brannan that they are booked did not go.", lacks: true });
    expect(clientTold(client({ name: null, email: email({ state: "unknown" }) }), NOW)).toEqual({ says: "Nobody can tell whether the email telling the client that they are booked went.", lacks: true });
    expect(clientTold(client({ email: email({ state: "going" }) }), NOW)).toEqual({ says: null, lacks: false });
  });

  it("says what is left to do where it was confirmed without telling them, and their enquiry is still to be decided", () => {
    expect(clientTold(client({ settles: true }), NOW)).toEqual({ says: "Nobody has emailed Isla Brannan that they are booked. Approving their enquiry does.", lacks: true });
    expect(clientTold(client({ settles: true, unsent: "no_address", address: null }), NOW)).toEqual({ says: "Isla Brannan’s enquiry has not been decided yet.", lacks: true });
    expect(clientTold(client({ settles: true, unsent: "no_address", address: null, name: null }), NOW)).toEqual({ says: "The client’s enquiry has not been decided yet.", lacks: true });
  });

  it.each([
    ["confirmed_before", "Nobody was emailed when it was last confirmed. If Isla Brannan has not heard, write to them from their enquiry."],
    ["declined", "Nobody was emailed about it: Isla Brannan’s enquiry was declined."],
    ["withdrawn", "Nobody was emailed about it: Isla Brannan’s enquiry was withdrawn."],
    ["no_address", "Nobody was emailed about it: Isla Brannan gave no address."],
  ] as const)("says that nobody was emailed, and why: %s", (unsent, says) => {
    expect(clientTold(client({ unsent }), NOW)).toEqual({ says, lacks: true });
  });

  it("has no enquiry to lead to where there are several, and says nothing where nobody waits to hear", () => {
    expect(clientTold(client({ unsent: "several_enquiries", enquiryId: null, name: null, address: null }), NOW)).toEqual({ says: "This does not say whether anybody was emailed: its event has more than one enquiry.", lacks: false });
    for (const unsent of ["no_enquiry", "sample", "over"] as const) expect(clientTold(client({ unsent }), NOW)).toBeNull();
  });

  it("leads to the enquiry itself", () => {
    expect(enquiryHref(ENQUIRY)).toBe(`/dashboard?view=enquiries&enquiry=${ENQUIRY}`);
  });
});
