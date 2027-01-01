import { describe, expect, it } from "vitest";
import { guestDayOf } from "../services/plan-guest-day.js";

// ---------------------------------------------------------------------------
// The day on which a plan's guests are taken away, from what the database has
// of its dates, without one: which date counts, and when its midnight is at
// the hall. That the dates are gathered so is plan-guests-postgres.test.ts and
// plan-guest-removal-postgres.test.ts; the rule itself is the types package's.
// ---------------------------------------------------------------------------

type Facts = Parameters<typeof guestDayOf>[0];
const facts = (change: Partial<Facts> = {}): Facts => ({ timeZone: "Europe/London", diaryEnd: null, briefDate: null, enquiryDay: null, ...change });
const at = (text: string): Date => new Date(text);
const NOW = at("2027-06-14T12:00:00Z");

describe("the day by which a plan's guests go", () => {
  it.each([
    // An event that ends after midnight is the next day's, by the hall's clock: in summer that is an hour before the server's.
    ["a summer's evening", "2027-07-02T22:59:59Z", "2027-07-02", "2027-08-01"],
    ["a summer's midnight", "2027-07-02T23:00:00Z", "2027-07-03", "2027-08-02"],
    ["a winter's evening", "2027-01-15T23:59:59Z", "2027-01-15", "2027-02-14"],
    ["a winter's midnight", "2027-01-16T00:00:00Z", "2027-01-16", "2027-02-15"],
    // The nights on which the clocks change.
    ["the night the clocks go forward", "2027-03-28T00:30:00Z", "2027-03-28", "2027-04-27"],
    ["the night the clocks go back", "2027-10-30T23:30:00Z", "2027-10-31", "2027-11-30"],
    ["the last day of a leap year's February", "2028-02-29T22:00:00Z", "2028-02-29", "2028-03-30"],
  ])("is thirty days after the event in the diary ends: %s", (_when, end, eventDay, removeOn) => {
    expect(guestDayOf(facts({ diaryEnd: at(end), briefDate: "2029-01-01", enquiryDay: "2029-01-01" }), NOW, NOW)).toMatchObject({ eventDay, removeOn });
  });

  it.each([
    ["in summer time", "2027-07-02T18:00:00Z", "2027-07-31T22:59:59Z", "2027-07-31T23:00:00Z"],
    ["in winter", "2027-01-15T18:00:00Z", "2027-02-13T23:59:59Z", "2027-02-14T00:00:00Z"],
    ["when the clocks have gone back since", "2027-10-15T18:00:00Z", "2027-11-13T23:59:59Z", "2027-11-14T00:00:00Z"],
    ["when they have gone forward", "2027-03-10T18:00:00Z", "2027-04-08T22:59:59Z", "2027-04-08T23:00:00Z"],
  ])("comes at the hall's own midnight, and not on the evening before: %s", (_when, end, evening, midnight) => {
    const event = facts({ diaryEnd: at(end) });
    expect([guestDayOf(event, NOW, at(evening)).hasCome, guestDayOf(event, NOW, at(midnight)).hasCome]).toEqual([false, true]);
  });

  it("is counted by the clock of a hall elsewhere", () => {
    const end = at("2027-07-02T03:30:00Z");
    expect(guestDayOf(facts({ timeZone: "America/New_York", diaryEnd: end }), NOW, NOW).eventDay).toBe("2027-07-01");
    expect(guestDayOf(facts({ timeZone: "Asia/Tokyo", diaryEnd: at("2027-07-02T15:30:00Z") }), NOW, NOW).eventDay).toBe("2027-07-03");
  });

  it("with nothing in the diary goes by the later of the plan's own date and the enquiry's, and takes what is no date for none", () => {
    const day = (change: Partial<Facts>) => guestDayOf(facts(change), NOW, NOW).eventDay;
    expect(day({ briefDate: "2027-08-20", enquiryDay: "2027-08-21" })).toBe("2027-08-21");
    expect(day({ briefDate: "2027-08-20", enquiryDay: "2027-08-19" })).toBe("2027-08-20");
    expect(day({ briefDate: "2027-08-20" })).toBe("2027-08-20");
    expect(day({ enquiryDay: "2027-08-19" })).toBe("2027-08-19");
    for (const none of ["", "next summer", "2027-02-30", "20/08/2027"]) expect(day({ briefDate: none }), none).toBeNull();
  });

  it("with no date at all is ninety days after they last changed, and no day while there never was a guest", () => {
    // Half past midnight by the hall's clock: the day has begun there.
    expect(guestDayOf(facts(), at("2027-06-14T23:30:00Z"), NOW)).toEqual({ eventDay: null, removeOn: "2027-09-13", hasCome: false });
    expect(guestDayOf(facts(), at("2027-06-14T12:00:00Z"), at("2027-09-11T22:59:59Z")).hasCome).toBe(false);
    expect(guestDayOf(facts(), at("2027-06-14T12:00:00Z"), at("2027-09-11T23:00:00Z")).hasCome).toBe(true);
    expect(guestDayOf(facts(), null, NOW)).toEqual({ eventDay: null, removeOn: null, hasCome: false });
  });
});
