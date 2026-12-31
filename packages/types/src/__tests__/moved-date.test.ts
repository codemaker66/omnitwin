import { describe, expect, it } from "vitest";
import {
  BookingMovedAgainSchema,
  BRING_ALONG_MAX,
  BringAlongSchema,
  BroughtAlongSchema,
  DayLeftBehindSchema,
  DiaryCommandAckSchema,
  ProposalOutOfDateSchema,
} from "../index.js";

// ---------------------------------------------------------------------------
// The words between the page and the server about a moved booking (T-948).
// Both go live minutes apart, so what is new is left out, never required.
// ---------------------------------------------------------------------------

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const LEFT = {
  from: "2027-03-13", to: "2027-03-12",
  enquiries: [{ id: id(1), name: "Ailsa Grant", mayBring: true }],
  deals: [{ id: id(2), title: "Grant wedding", mayBring: false }],
  proposals: [{ id: id(3), title: "A spring wedding", clientName: null, status: "sent", sentAt: null }],
  showing: [{ proposalId: id(3), title: "A spring wedding", sentAt: "2027-02-02T10:00:00.000Z", record: "deal", recordId: id(2) }],
};
const ASKED = { from: "2027-03-13", to: "2027-03-12", enquiryIds: [id(1)], dealIds: [id(2)] };

describe("what a moved booking left behind", () => {
  it("rides on the answer to a move, and is told apart from an answer that says nothing of it", () => {
    const ack = { type: "diary.ack", commandId: id(9), outcome: "applied", status: 200, replay: false };
    expect(DiaryCommandAckSchema.parse({ ...ack, leftBehind: LEFT }).leftBehind).toEqual(LEFT);
    expect(DiaryCommandAckSchema.parse({ ...ack, leftBehind: null }).leftBehind).toBeNull();
    // An older server's answer.
    expect(DiaryCommandAckSchema.parse(ack)).not.toHaveProperty("leftBehind");
  });

  it("names days of the calendar", () => {
    expect(DayLeftBehindSchema.safeParse(LEFT).success).toBe(true);
    for (const day of ["2027-02-30", "2027-3-1", "13 March", ""]) expect([day, DayLeftBehindSchema.safeParse({ ...LEFT, from: day }).success]).toEqual([day, false]);
  });
});

describe("the press that brings dates along", () => {
  it("names one record or more, each kind up to its limit, and two different days", () => {
    expect(BringAlongSchema.safeParse(ASKED).success).toBe(true);
    expect(BringAlongSchema.safeParse({ ...ASKED, enquiryIds: [] }).success).toBe(true);
    expect(BringAlongSchema.safeParse({ ...ASKED, dealIds: [] }).success).toBe(true);
    expect(BringAlongSchema.safeParse({ ...ASKED, enquiryIds: [], dealIds: [] }).success).toBe(false);
    expect(BringAlongSchema.safeParse({ ...ASKED, to: ASKED.from }).success).toBe(false);
    const many = (n: number) => Array.from({ length: n }, (_, index) => id(index + 1));
    expect(BringAlongSchema.safeParse({ ...ASKED, dealIds: many(BRING_ALONG_MAX) }).success).toBe(true);
    expect(BringAlongSchema.safeParse({ ...ASKED, dealIds: many(BRING_ALONG_MAX + 1) }).success).toBe(false);
  });

  it("has no word for a proposal: none is changed by it", () => {
    expect(BringAlongSchema.safeParse({ ...ASKED, proposalIds: [id(3)] }).success).toBe(false);
  });

  it("is answered with what came along, what was left and why, and what is left behind now", () => {
    const answer = { brought: { enquiryIds: [id(1)], dealIds: [] }, left: [{ record: "deal", id: id(2), why: "changed", date: "2027-03-20" }] };
    expect(BroughtAlongSchema.parse(answer)).not.toHaveProperty("leftBehind");
    expect(BroughtAlongSchema.parse({ ...answer, leftBehind: null }).leftBehind).toBeNull();
    expect(BroughtAlongSchema.safeParse({ ...answer, left: [{ ...answer.left[0], why: "because" }] }).success).toBe(false);
    expect(BookingMovedAgainSchema.parse({ day: null, leftBehind: null })).toEqual({ day: null, leftBehind: null });
  });
});

describe("the mark on a sent proposal", () => {
  it("says the day it was made for and every day the hall is held, one at least", () => {
    const mark = { madeFor: "2027-03-13", heldOn: ["2027-03-12"], bookingId: id(4), takesFrom: { record: "deal", id: id(2), day: "2027-03-13" }, readsIt: false };
    expect(ProposalOutOfDateSchema.safeParse(mark).success).toBe(true);
    expect(ProposalOutOfDateSchema.safeParse({ ...mark, heldOn: ["2027-03-12", "2027-03-27"], bookingId: null }).success).toBe(true);
    expect(ProposalOutOfDateSchema.safeParse({ ...mark, takesFrom: null }).success).toBe(true);
    expect(ProposalOutOfDateSchema.safeParse({ ...mark, heldOn: [] }).success).toBe(false);
  });
});
