import { describe, expect, it } from "vitest";
import {
  BookingMovedAgainSchema,
  BRING_ALONG_MAX,
  BringAlongSchema,
  BroughtAlongSchema,
  coversDay,
  dayAtPlace,
  DayLeftBehindSchema,
  DiaryCommandAckSchema,
  eachDay,
  heldDays,
  HeldDaysSchema,
  isLeftOn,
  placeInBooking,
  ProposalOutOfDateSchema,
  sameDays,
} from "../index.js";

// ---------------------------------------------------------------------------
// The words between the page and the server about a moved booking (T-948).
// Both go live minutes apart, so what is new is left out, never required.
// ---------------------------------------------------------------------------

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const days = (from: string, to = from) => ({ from, to });
const LEFT = {
  held: days("2027-03-19", "2027-03-20"),
  enquiries: [{ id: id(1), name: "Ailsa Grant", day: "2027-03-13", place: { nth: 2, of: 2 }, mayBring: true }],
  deals: [{ id: id(2), title: "Grant wedding", day: "2027-03-13", place: { nth: 2, of: 2 }, mayBring: false }],
  proposals: [{ id: id(3), title: "A spring wedding", clientName: null, status: "sent", sentAt: null, madeFor: "2027-03-13", heldOn: [days("2027-03-19", "2027-03-20")] }],
  showing: [{ proposalId: id(3), title: "A spring wedding", sentAt: "2027-02-02T10:00:00.000Z", record: "deal", recordId: id(2) }],
};
const ASKED = { held: days("2027-03-19", "2027-03-20"), from: "2027-03-13", to: "2027-03-20", enquiryIds: [id(1)], dealIds: [id(2)] };

describe("the days of a booking, and a record's place in them", () => {
  const FRIDAY_SATURDAY = days("2027-03-12", "2027-03-13"), A_WEEK_LATER = days("2027-03-19", "2027-03-20");

  it("runs from the day it starts on to the Diary's day it ends in, on the venue's clock", () => {
    const held = (startsAt: string, endsAt: string, zone = "Europe/London") => heldDays({ startsAt, endsAt }, zone);
    expect(held("2027-03-13T14:00:00.000Z", "2027-03-13T23:00:00.000Z")).toEqual(days("2027-03-13"));
    // Ended at two, or at four sharp, the evening is one day; a minute later it reaches into the next.
    expect(held("2027-03-13T14:00:00.000Z", "2027-03-14T02:00:00.000Z")).toEqual(days("2027-03-13"));
    expect(held("2027-03-13T14:00:00.000Z", "2027-03-14T04:00:00.000Z")).toEqual(days("2027-03-13"));
    expect(held("2027-03-13T14:00:00.000Z", "2027-03-14T04:01:00.000Z")).toEqual(days("2027-03-13", "2027-03-14"));
    // Begun and ended before four in the morning: the day it starts on, and no day before it.
    expect(held("2027-03-13T01:00:00.000Z", "2027-03-13T03:00:00.000Z")).toEqual(days("2027-03-13"));
    // Midnight to four the next morning is all of one day.
    expect(held("2027-03-13T00:00:00.000Z", "2027-03-14T00:00:00.000Z")).toEqual(days("2027-03-13"));
    // Summer time, and another venue's clock.
    expect(held("2027-06-12T22:30:00.000Z", "2027-06-13T01:30:00.000Z")).toEqual(days("2027-06-12"));
    expect(held("2027-06-12T22:30:00.000Z", "2027-06-13T01:30:00.000Z", "Pacific/Auckland")).toEqual(days("2027-06-13"));
    expect(heldDays({ startsAt: new Date("2027-03-12T14:00:00.000Z"), endsAt: new Date("2027-03-13T23:00:00.000Z") }, "Europe/London")).toEqual(FRIDAY_SATURDAY);
  });

  it("are written in order, over the end of a month and the days the clocks change", () => {
    expect(eachDay(days("2027-02-27", "2027-03-01"))).toEqual(["2027-02-27", "2027-02-28", "2027-03-01"]);
    expect(eachDay(days("2027-03-27", "2027-03-29"))).toEqual(["2027-03-27", "2027-03-28", "2027-03-29"]);
    expect(eachDay(days("2027-10-31"))).toEqual(["2027-10-31"]);
    expect(eachDay(days("2027-10-30", "2027-11-01"))).toEqual(["2027-10-30", "2027-10-31", "2027-11-01"]);
    // A place is counted, not looked for: a booking that somebody made for a hundred years is as quick.
    expect(placeInBooking("2127-03-12", days("2027-03-13", "2127-03-13"))).toEqual({ nth: 36_524, of: 36_525 });
    expect([coversDay(FRIDAY_SATURDAY, "2027-03-11"), coversDay(FRIDAY_SATURDAY, "2027-03-12"), coversDay(FRIDAY_SATURDAY, "2027-03-13"), coversDay(FRIDAY_SATURDAY, "2027-03-14")]).toEqual([false, true, true, false]);
    expect([sameDays(FRIDAY_SATURDAY, { ...FRIDAY_SATURDAY }), sameDays(FRIDAY_SATURDAY, days("2027-03-12")), sameDays(FRIDAY_SATURDAY, days("2027-03-13"))]).toEqual([true, false, false]);
    expect(HeldDaysSchema.safeParse(days("2027-03-13", "2027-03-12")).success).toBe(false);
  });

  it("keep a record's place when the booking is moved, and say nothing where it has changed its length", () => {
    const wedding = placeInBooking("2027-03-13", FRIDAY_SATURDAY);
    expect(wedding).toEqual({ nth: 2, of: 2 });
    expect(dayAtPlace(wedding, A_WEEK_LATER)).toBe("2027-03-20");
    expect(dayAtPlace(placeInBooking("2027-03-12", FRIDAY_SATURDAY), A_WEEK_LATER)).toBe("2027-03-19");
    // One day is left to be: there is no other.
    expect(dayAtPlace(wedding, days("2027-03-26"))).toBe("2027-03-26");
    expect(dayAtPlace(wedding, days("2027-03-19", "2027-03-21"))).toBeNull();
    expect(dayAtPlace(placeInBooking("2027-03-13", days("2027-03-13")), A_WEEK_LATER)).toBeNull();
  });

  it("leave a record behind where its place is another day, or where its day is not held any more", () => {
    const left = (day: string, before: ReturnType<typeof days>, now: ReturnType<typeof days>) => isLeftOn(day, placeInBooking(day, before), now);
    expect(left("2027-03-13", FRIDAY_SATURDAY, A_WEEK_LATER)).toBe(true);
    expect(left("2027-03-13", FRIDAY_SATURDAY, FRIDAY_SATURDAY)).toBe(false);
    // By one day: the 13th is held, and is the first day now.
    expect(left("2027-03-13", FRIDAY_SATURDAY, days("2027-03-13", "2027-03-14"))).toBe(true);
    // A day added in front, or let go before the wedding: it is on its day.
    expect(left("2027-03-13", days("2027-03-13"), FRIDAY_SATURDAY)).toBe(false);
    expect(left("2027-03-13", FRIDAY_SATURDAY, days("2027-03-13"))).toBe(false);
    // Cut back to the day before, or longer on days that are all others.
    expect(left("2027-03-13", FRIDAY_SATURDAY, days("2027-03-12"))).toBe(true);
    expect(left("2027-03-13", FRIDAY_SATURDAY, days("2027-03-19", "2027-03-21"))).toBe(true);
  });
});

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
    for (const day of ["2027-02-30", "2027-3-1", "13 March", ""]) {
      expect([day, DayLeftBehindSchema.safeParse({ ...LEFT, held: days(day) }).success]).toEqual([day, false]);
      expect([day, DayLeftBehindSchema.safeParse({ ...LEFT, deals: [{ ...LEFT.deals[0], day }] }).success]).toEqual([day, false]);
    }
  });

  it("knows no third day of two", () => {
    expect(DayLeftBehindSchema.safeParse({ ...LEFT, deals: [{ ...LEFT.deals[0], place: { nth: 3, of: 2 } }] }).success).toBe(false);
  });
});

describe("the press that brings dates along", () => {
  it("names one record or more, each kind up to its limit, two different days, and one the booking stands on", () => {
    expect(BringAlongSchema.safeParse(ASKED).success).toBe(true);
    expect(BringAlongSchema.safeParse({ ...ASKED, enquiryIds: [] }).success).toBe(true);
    expect(BringAlongSchema.safeParse({ ...ASKED, dealIds: [] }).success).toBe(true);
    expect(BringAlongSchema.safeParse({ ...ASKED, enquiryIds: [], dealIds: [] }).success).toBe(false);
    expect(BringAlongSchema.safeParse({ ...ASKED, to: ASKED.from }).success).toBe(false);
    expect(BringAlongSchema.safeParse({ ...ASKED, held: days(ASKED.from), to: ASKED.from }).success).toBe(false);
    expect(BringAlongSchema.safeParse({ ...ASKED, to: "2027-03-19" }).success).toBe(true);
    expect(BringAlongSchema.safeParse({ ...ASKED, to: "2027-03-21" }).success).toBe(false);
    expect(BringAlongSchema.safeParse({ ...ASKED, held: undefined }).success).toBe(false);
    const many = (n: number) => Array.from({ length: n }, (_, index) => id(index + 1));
    expect(BringAlongSchema.safeParse({ ...ASKED, dealIds: many(BRING_ALONG_MAX) }).success).toBe(true);
    expect(BringAlongSchema.safeParse({ ...ASKED, dealIds: many(BRING_ALONG_MAX + 1) }).success).toBe(false);
  });

  it("has no word for a proposal: none is changed by it", () => {
    expect(BringAlongSchema.safeParse({ ...ASKED, proposalIds: [id(3)] }).success).toBe(false);
  });

  it("is answered with what came along, and what was left and why", () => {
    const answer = { brought: { enquiryIds: [id(1)], dealIds: [] }, left: [{ record: "deal", id: id(2), why: "changed", date: "2027-03-20" }] };
    expect(BroughtAlongSchema.parse(answer)).toEqual(answer);
    expect(BroughtAlongSchema.safeParse({ ...answer, left: [{ ...answer.left[0], why: "because" }] }).success).toBe(false);
    expect(BookingMovedAgainSchema.parse({ held: null })).toEqual({ held: null });
    expect(BookingMovedAgainSchema.parse({ held: days("2027-03-26") })).toEqual({ held: days("2027-03-26") });
    expect(BookingMovedAgainSchema.safeParse({}).success).toBe(false);
  });
});

describe("the mark on a sent proposal", () => {
  it("says the day it was made for and every day the hall is held, one at least", () => {
    const mark = { madeFor: "2027-03-13", heldOn: [days("2027-03-12")], bookingId: id(4), takesFrom: { record: "deal", id: id(2), day: "2027-03-13" }, readsIt: false };
    expect(ProposalOutOfDateSchema.safeParse(mark).success).toBe(true);
    expect(ProposalOutOfDateSchema.safeParse({ ...mark, heldOn: [days("2027-03-12"), days("2027-03-26", "2027-03-27")], bookingId: null }).success).toBe(true);
    expect(ProposalOutOfDateSchema.safeParse({ ...mark, takesFrom: null }).success).toBe(true);
    expect(ProposalOutOfDateSchema.safeParse({ ...mark, heldOn: [] }).success).toBe(false);
  });
});
