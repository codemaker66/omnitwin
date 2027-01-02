import { describe, expect, it } from "vitest";
import { guestDayOf, notedDays, type GuestRecordDays } from "../services/plan-guest-day.js";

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
/** Guests who are written down now, last changed at that moment, or nobody. */
const dayOf = (given: Facts, changedAt: Date | null, now: Date) => guestDayOf(given, null, changedAt === null ? "nobody" : { changedAt, are: "first" }, now);
const eventOf = (given: Facts): string | null => dayOf(given, NOW, NOW).event?.day ?? null;
const RECORD: GuestRecordDays = { removalDay: null, removalFrom: null, saidEventDay: null, saidInsteadOf: null };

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
    expect(dayOf(facts({ diaryEnd: at(end), briefDate: "2029-01-01", enquiryDay: "2029-01-01" }), NOW, NOW)).toMatchObject({ event: { day: eventDay, inDiary: true }, removeOn });
  });

  it.each([
    ["in summer time", "2027-07-02T18:00:00Z", "2027-07-31T22:59:59Z", "2027-07-31T23:00:00Z"],
    ["in winter", "2027-01-15T18:00:00Z", "2027-02-13T23:59:59Z", "2027-02-14T00:00:00Z"],
    ["when the clocks have gone back since", "2027-10-15T18:00:00Z", "2027-11-13T23:59:59Z", "2027-11-14T00:00:00Z"],
    ["when they have gone forward", "2027-03-10T18:00:00Z", "2027-04-08T22:59:59Z", "2027-04-08T23:00:00Z"],
  ])("comes at the hall's own midnight, and not on the evening before: %s", (_when, end, evening, midnight) => {
    const event = facts({ diaryEnd: at(end) });
    expect([dayOf(event, NOW, at(evening)).hasCome, dayOf(event, NOW, at(midnight)).hasCome]).toEqual([false, true]);
  });

  it("is counted by the clock of a hall elsewhere", () => {
    const end = at("2027-07-02T03:30:00Z");
    expect(eventOf(facts({ timeZone: "America/New_York", diaryEnd: end }))).toBe("2027-07-01");
    expect(eventOf(facts({ timeZone: "Asia/Tokyo", diaryEnd: at("2027-07-02T15:30:00Z") }))).toBe("2027-07-03");
  });

  it("with nothing in the diary goes by the later of the plan's own date and the enquiry's, and takes what is no date for none", () => {
    const day = (change: Partial<Facts>) => eventOf(facts(change));
    expect(day({ briefDate: "2027-08-20", enquiryDay: "2027-08-21" })).toBe("2027-08-21");
    expect(day({ briefDate: "2027-08-20", enquiryDay: "2027-08-19" })).toBe("2027-08-20");
    expect(day({ briefDate: "2027-08-20" })).toBe("2027-08-20");
    expect(day({ enquiryDay: "2027-08-19" })).toBe("2027-08-19");
    for (const none of ["", "next summer", "2027-02-30", "20/08/2027"]) expect(day({ briefDate: none }), none).toBeNull();
  });

  it("with no date at all is ninety days after they last changed, and no day while there never was a guest", () => {
    // Half past midnight by the hall's clock: the day has begun there.
    expect(dayOf(facts(), at("2027-06-14T23:30:00Z"), NOW)).toMatchObject({ event: null, removeOn: "2027-09-13", hasCome: false });
    expect(dayOf(facts(), at("2027-06-14T12:00:00Z"), at("2027-09-11T22:59:59Z")).hasCome).toBe(false);
    expect(dayOf(facts(), at("2027-06-14T12:00:00Z"), at("2027-09-11T23:00:00Z")).hasCome).toBe(true);
    expect(dayOf(facts(), null, NOW)).toEqual({ event: null, planDay: null, removeOn: null, hasCome: false, noted: null });
  });

  it("another day than the noted one takes nobody for a week, and what is noted then is not put off again", () => {
    const lapsed = facts({ briefDate: "2026-06-12" }), kept = { changedAt: at("2027-06-01T12:00:00Z"), are: "kept" } as const;
    const first = guestDayOf(lapsed, { ...RECORD, removalDay: "2027-09-01", removalFrom: "2027-09-01" }, kept, NOW);
    expect(first).toMatchObject({ removeOn: "2027-06-21", hasCome: false, noted: { day: "2026-07-12", from: "2027-06-21" } });
    const noted = { ...RECORD, ...notedDays(first.noted) };
    expect(guestDayOf(lapsed, noted, kept, at("2027-06-20T22:59:59Z"))).toMatchObject({ removeOn: "2027-06-21", hasCome: false });
    expect(guestDayOf(lapsed, noted, kept, at("2027-06-20T23:00:00Z"))).toMatchObject({ removeOn: "2027-06-21", hasCome: true });
    // Put right again, it is the event's day as before.
    expect(guestDayOf(facts({ briefDate: "2027-08-02" }), noted, kept, NOW)).toMatchObject({ removeOn: "2027-09-01", hasCome: false });
    // Nobody who is there, nobody to be given a week.
    expect(guestDayOf(lapsed, RECORD, "nobody", NOW)).toMatchObject({ removeOn: "2026-07-12", hasCome: true, noted: null });
  });

  it("a day that somebody said counts instead of the plan's own, until that one is another", () => {
    const record = { ...RECORD, saidEventDay: "2027-08-20", saidInsteadOf: "2027-07-01" }, kept = { changedAt: NOW, are: "kept" } as const;
    expect(guestDayOf(facts({ briefDate: "2027-07-01" }), record, kept, NOW)).toMatchObject({ event: { day: "2027-08-20", inDiary: false }, planDay: "2027-07-01", removeOn: "2027-09-19" });
    expect(guestDayOf(facts({ briefDate: "2027-07-02" }), record, kept, NOW)).toMatchObject({ event: { day: "2027-07-02", inDiary: false }, planDay: "2027-07-02" });
    expect(guestDayOf(facts({ briefDate: "2027-07-01", diaryEnd: at("2027-07-09T20:00:00Z") }), record, kept, NOW)).toMatchObject({ event: { day: "2027-07-09", inDiary: true } });
  });
});
