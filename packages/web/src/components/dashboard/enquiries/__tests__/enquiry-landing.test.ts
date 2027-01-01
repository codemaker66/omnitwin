import { describe, expect, it } from "vitest";
import type { Enquiry, EnquiryPage } from "../../../../api/enquiries.js";
import { offersDecision } from "../decision-note.js";
import { fresher, landPage, rereadLimit, rereadList } from "../enquiry-landing.js";

function enquiry(n: number, overrides: Partial<Enquiry> = {}): Enquiry {
  return {
    id: `e${String(n)}`, venueId: "v", spaceId: "s", configurationId: null, userId: null, guestEmail: null, guestPhone: null, guestName: null,
    state: "under_review", name: `Client ${String(n)}`, email: "c@example.com", preferredDate: null, eventType: null, estimatedGuests: null,
    message: null, createdAt: "2026-09-20T00:00:00.000Z", updatedAt: "2026-09-20T00:00:00.000Z", ...overrides,
  };
}
const LATER = "2026-09-21T00:00:00.000Z";
const page = (rows: readonly Enquiry[], total = rows.length): EnquiryPage => ({ rows, total, limit: 20, offset: 0, order: "created_desc" });

describe("the newer copy of an enquiry stands", () => {
  it("whichever lands last", () => {
    const old = enquiry(1);
    const newer = enquiry(1, { state: "approved", updatedAt: LATER });
    expect(fresher(old, newer)).toBe(newer);
    expect(fresher(newer, old)).toBe(newer);
    expect(fresher(undefined, old)).toBe(old);
  });

  it("and never forgets a reply known here, which the server does not count as an update", () => {
    const replied = enquiry(1, { firstResponseAt: LATER, firstResponseBy: "u", firstResponseChannel: "phone" });
    expect(fresher(replied, enquiry(1))).toEqual(replied);
    const theirs = enquiry(1, { firstResponseAt: "2026-09-20T12:00:00.000Z", firstResponseBy: "x", firstResponseChannel: "email" });
    expect(fresher(replied, theirs)).toBe(theirs);
  });

  it("and never forgets that a layout came with it, which a read may leave out", () => {
    const planSent = { version: 2, sentAt: "2026-09-20T00:00:00.000Z", savedSince: false };
    const held = enquiry(1, { configurationId: "plan", planSent });
    expect(fresher(held, enquiry(1, { configurationId: "plan", state: "approved", updatedAt: LATER }))).toMatchObject({ state: "approved", planSent });
    // What the newer read does say of it stands.
    const since = enquiry(1, { configurationId: "plan", planSent: { ...planSent, savedSince: true } });
    expect(fresher(held, since)).toBe(since);
    // With both known here and both left out, both are kept.
    expect(fresher({ ...held, firstResponseAt: LATER }, enquiry(1, { configurationId: "plan" }))).toMatchObject({ firstResponseAt: LATER, planSent });
  });

  it("and leaves the filter's list once it has moved past it, with the rows after it one up", () => {
    const known = new Map([["e2", enquiry(2, { state: "approved", updatedAt: LATER })]]);
    expect(landPage(page([enquiry(1), enquiry(2), enquiry(3)], 30), "under_review", known)).toMatchObject({ rows: [{ id: "e1" }, { id: "e3" }], total: 29 });
    expect(landPage(page([enquiry(1), enquiry(2)]), "all", known).rows.map((row) => row.state)).toEqual(["under_review", "approved"]);
  });
});

describe("a quiet read of the list", () => {
  it("asks for all that is listed, up to what one read may ask for", () => {
    expect(rereadLimit({ rows: [], nextOffset: 3, total: 3 }, 20)).toBe(20);
    expect(rereadLimit({ rows: [], nextOffset: 60, total: 90 }, 20)).toBe(60);
    expect(rereadLimit({ rows: [], nextOffset: 140, total: 200 }, 20)).toBe(100);
  });

  it("puts the new rows in the place of the old, and says when a long list no longer matches", () => {
    const listed = { rows: [enquiry(1)], nextOffset: 1, total: 1 };
    expect(rereadList(listed, page([enquiry(2), enquiry(1)]))).toEqual({ rows: [enquiry(2), enquiry(1)], nextOffset: 2, total: 2, changedBelow: false });
    const rows = Array.from({ length: 120 }, (_, index) => enquiry(index));
    const long = { rows, nextOffset: 120, total: 150 };
    const approved = enquiry(4, { state: "approved", updatedAt: LATER });
    const same = rereadList(long, page(rows.slice(0, 100).map((row) => row.id === "e4" ? approved : row), 150));
    expect(same).toMatchObject({ nextOffset: 120, total: 150, changedBelow: false });
    expect(same.rows).toHaveLength(120);
    expect(same.rows[4]).toBe(approved);
    expect(rereadList(long, page([enquiry(900), ...rows.slice(0, 99)], 151)).changedBelow).toBe(true);
  });
});

describe("the decisions an enquiry offers", () => {
  it("are review from New, a decision from In review, and done for a request", () => {
    expect(offersDecision("submitted", false, "under_review")).toBe(true);
    expect(offersDecision("submitted", false, "rejected")).toBe(false);
    expect(offersDecision("under_review", false, "approved")).toBe(true);
    expect(offersDecision("approved", false, "rejected")).toBe(false);
    expect(offersDecision("submitted", true, "archived")).toBe(true);
    expect(offersDecision("submitted", true, "under_review")).toBe(false);
    expect(offersDecision("submitted", false, "archived")).toBe(false);
  });
});
