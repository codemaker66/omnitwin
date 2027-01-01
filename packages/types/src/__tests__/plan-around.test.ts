import { describe, expect, it } from "vitest";
import { PLAN_AROUND_ACTS, PLAN_AROUND_EVENTS, PlanAroundSchema, type PlanAround } from "../plan-around.js";

const EVENT = "0c6f4a52-3f0e-4c53-9f0a-3f4b8a1f6d01", OTHER = "0c6f4a52-3f0e-4c53-9f0a-3f4b8a1f6d02", CHAIR = "ea8b110e-b4a6-5185-8ee3-932d77508721";
const BOOKED = { isConfirmed: true, roomName: "Grand Hall", roomSlug: "grand-hall", isThisRoom: true, startsAt: "2027-01-14T14:00:00.000Z", endsAt: "2027-01-14T23:00:00.000Z" };
const LAYOUT = { id: OTHER, name: "Ceremony", roomName: "Saloon", reviewStatus: "draft", opensHere: true };
const EVENT_OF_IT = { id: EVENT, name: "Reid wedding", isCalledOff: false, timeZone: "Europe/London", booked: [BOOKED], layouts: [LAYOUT], acts: null, mayChoose: false };
const GOES_BY = { planId: OTHER, name: "Dinner", isThisPlan: true, opensHere: true, chosenAt: "2026-12-20T10:12:00.000Z", revision: 4, isShown: true, hasChanged: true };
const ACT = { id: CHAIR, name: "Dinner", startsAt: "2027-01-14T18:00:00.000Z", roomName: "Grand Hall", isThisRoom: true, layout: GOES_BY };
const AROUND = { revision: 7, further: 0, events: [EVENT_OF_IT], stock: [{ assetDefinitionId: CHAIR, name: "Chiavari chair", usable: 200 }] };
const reads = (around: unknown): boolean => PlanAroundSchema.safeParse(around).success;

describe("what the venue's diary has around a plan", () => {
  it("is its events, when their rooms are kept, their other layouts, and what the hall can use", () => {
    const read: PlanAround = PlanAroundSchema.parse(AROUND);
    expect(read).toEqual(AROUND);
    // Most plans are linked to no event, and most people are shown no stock.
    const nothing = { revision: null, events: [], further: 0, stock: null };
    expect(PlanAroundSchema.parse(nothing)).toEqual(nothing);
    // An answer of a later release says more, and what this one knows of it stands.
    expect(PlanAroundSchema.parse({ ...AROUND, more: 1, events: [{ ...EVENT_OF_IT, room: "Saloon" }] })).toEqual(AROUND);
  });

  it("names the acts of the event's day, and the layout that each goes by", () => {
    const day = { ...AROUND, events: [{ ...EVENT_OF_IT, mayChoose: true, acts: [ACT, { ...ACT, startsAt: null, layout: null }, { ...ACT, layout: { ...GOES_BY, isThisPlan: false, revision: null, hasChanged: false } }] }] };
    expect(PlanAroundSchema.parse(day)).toEqual(day);
    // A platform that does not know of them yet says neither: nobody is told of any, and nobody can choose.
    const { acts: _acts, mayChoose: _mayChoose, ...older } = EVENT_OF_IT;
    // Nor beside which version it was read, or that there are more events than it tells.
    expect(PlanAroundSchema.parse({ events: [older], stock: AROUND.stock })).toEqual({ ...AROUND, revision: null });
  });

  it.each([
    ["more events than a plan is linked to", { events: Array.from({ length: PLAN_AROUND_EVENTS + 1 }, () => EVENT_OF_IT) }],
    ["an event without a name", { events: [{ ...EVENT_OF_IT, name: "" }] }],
    ["an event that does not say whether it still goes ahead", { events: [{ ...EVENT_OF_IT, isCalledOff: undefined }] }],
    ["a time that is none", { events: [{ ...EVENT_OF_IT, booked: [{ ...BOOKED, startsAt: "14:00" }] }] }],
    ["a time that does not say whether it is only held", { events: [{ ...EVENT_OF_IT, booked: [{ ...BOOKED, isConfirmed: undefined }] }] }],
    ["a layout that stands nowhere known", { events: [{ ...EVENT_OF_IT, layouts: [{ ...LAYOUT, reviewStatus: "lost" }] }] }],
    ["a layout that does not say whether this planner opens it", { events: [{ ...EVENT_OF_IT, layouts: [{ ...LAYOUT, opensHere: undefined }] }] }],
    ["more acts than a day has", { events: [{ ...EVENT_OF_IT, acts: Array.from({ length: PLAN_AROUND_ACTS + 1 }, () => ACT) }] }],
    ["an act that goes by a version numbered nought", { events: [{ ...EVENT_OF_IT, acts: [{ ...ACT, layout: { ...GOES_BY, revision: 0 } }] }] }],
    ["an act that does not say whether its version can be looked at", { events: [{ ...EVENT_OF_IT, acts: [{ ...ACT, layout: { ...GOES_BY, isShown: undefined } }] }] }],
    ["read beside a version numbered nought", { revision: 0 }],
    ["fewer than none of its events left out", { further: -1 }],
    ["an act that does not say whether its layout has changed", { events: [{ ...EVENT_OF_IT, acts: [{ ...ACT, layout: { ...GOES_BY, hasChanged: undefined } }] }] }],
    ["fewer than none of a piece", { stock: [{ assetDefinitionId: CHAIR, name: "Chiavari chair", usable: -1 }] }],
    ["no word on the stock", { stock: undefined }],
  ])("is not %s", (_what, more) => {
    expect(reads({ ...AROUND, ...more })).toBe(false);
  });
});
