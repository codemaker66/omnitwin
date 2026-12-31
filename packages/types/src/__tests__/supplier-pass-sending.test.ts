import { describe, expect, it } from "vitest";
import { SupplierPassBoardSchema, SupplierPassSummarySchema } from "../supplier-coordination.js";
import {
  SendNewSupplierPassSchema,
  SendSupplierPassSchema,
  SentSupplierPassSchema,
  SupplierPassHeldBackSchema,
  supplierPassesChasedUntil,
} from "../supplier-pass-sending.js";

const ID = "00000000-0000-4000-8000-000000000001";
const KEY = "0B6E6D4C-6F0B-4C59-9A3B-4C1B0A9F1E11";
const making = {
  clientKey: KEY,
  pass: { handoffPackId: ID, supplierInstructionIds: [ID], supplierId: ID, title: "Clyde Catering" },
  to: " bookings@clyde.example ",
  supersedesPackId: null,
  seen: [],
  seenEmails: [],
};
const again = { clientKey: KEY, to: "bookings@clyde.example", seenEmail: null, seenAddress: null, supersedesPackId: null };

describe("a press on Send pass", () => {
  it("carries its own key, one whole address and the passes its sheet knew of", () => {
    const read = SendNewSupplierPassSchema.parse(making);
    expect(read.clientKey).toBe(KEY.toLowerCase());
    expect(read.to).toBe("bookings@clyde.example");
    expect(SendSupplierPassSchema.parse(again)).toMatchObject({ seenEmail: null, seenAddress: null });
  });

  it("must say what its page knew of, or what a colleague did since could be missed", () => {
    expect(SendNewSupplierPassSchema.safeParse(making).success).toBe(true);
    expect(SendNewSupplierPassSchema.safeParse({ ...making, seenEmails: undefined }).success).toBe(false);
    expect(SendSupplierPassSchema.safeParse(again).success).toBe(true);
    expect(SendSupplierPassSchema.safeParse({ ...again, seenEmail: undefined }).success).toBe(false);
    expect(SendSupplierPassSchema.safeParse({ ...again, seenAddress: undefined }).success).toBe(false);
  });

  it.each([
    ["two addresses", { to: "bookings@clyde.example, rowan@clyde.example" }],
    ["a line break after the address", { to: "bookings@clyde.example\r\nBcc: rowan@clyde.example" }],
    ["no address", { to: "" }],
    ["a second address on the pass itself", { pass: { ...making.pass, contactEmail: "rowan@clyde.example" } }],
    ["a key that is no random one", { clientKey: "00000000-0000-0000-0000-000000000000" }],
    ["anything it does not know", { cc: "rowan@clyde.example" }],
  ])("refuses %s", (_what, more) => {
    expect(SendNewSupplierPassSchema.safeParse({ ...making, ...more }).success).toBe(false);
  });
});

describe("what a press is answered", () => {
  const emailed = { id: ID, to: "bookings@clyde.example", sentByName: "Isla Reid", writtenAt: "2026-09-29T13:05:00.000Z", email: { state: "sent", sentAt: "2026-09-29T13:05:01.000Z", why: null, canSendAgain: false } };
  const said = { venueName: "Trades Hall Glasgow", day: null, rooms: null, arrivals: [], address: null, contact: null, until: null };

  it("never holds the supplier's link", () => {
    const answer = { packId: ID, emailed, said, replay: false, closedEarlier: true };
    expect(SentSupplierPassSchema.parse(answer)).toEqual(answer);
    expect(SentSupplierPassSchema.parse({ ...answer, token: "mail-abc", emailed: { ...emailed, link: "/supplier-share/mail-abc" } })).toEqual(answer);
  });

  it("says who was first, where a colleague was", () => {
    const back = { code: "PASS_MADE_SINCE", error: "Isla sent it.", mayHaveGone: false, since: { packId: ID, what: "sent", at: emailed.writtenAt, byName: "Isla Reid" } };
    expect(SupplierPassHeldBackSchema.parse(back)).toEqual(back);
    expect(SupplierPassHeldBackSchema.safeParse({ ...back, code: "SOMETHING_ELSE" }).success).toBe(false);
  });
});

// Older web code reads the board strictly, so the parts below come only to a page that asks (`emails=true`), and a new
// page still reads the board of an API from before them.
describe("the board's parts about emails", () => {
  const board = {
    eventId: ID, venueName: null, venueAddress: null, venueTimeZone: "Europe/London", eventStartsAt: null, eventLastMomentAt: null, rooms: [],
    defaultExpiresAt: null, latestExpiresAt: "2026-10-31T23:00:00.000Z", canIssue: true, handoff: null, issuer: null, scope: [], suppliers: [], passes: [],
  };
  it("may be left out, or say why nothing can be emailed", () => {
    expect(SupplierPassBoardSchema.parse(board)).toEqual(board);
    const emailing = { refusal: { code: "EVENT_ENDED", error: "This event is cancelled." }, testVenue: false, answersTo: "office@venue.test" };
    expect(SupplierPassBoardSchema.parse({ ...board, emailing }).emailing).toEqual(emailing);
    expect(SupplierPassSummarySchema.shape.emailed.safeParse(null).success).toBe(true);
    expect(SupplierPassSummarySchema.shape.emailed.safeParse(undefined).success).toBe(true);
  });
});

it.each<[what: string, now: string, until: string]>([
  ["end with the fourteenth after today, on the venue's clock", "2027-01-15T23:30:00.000Z", "2027-01-30T00:00:00.000Z"],
  ["keep the midnight where the clock goes forward between", "2027-03-20T12:00:00.000Z", "2027-04-03T23:00:00.000Z"],
])("the days in which a supplier without a page is looked for %s", (_what, now, until) => {
  expect(new Date(supplierPassesChasedUntil(Date.parse(now), "Europe/London")).toISOString()).toBe(until);
});
