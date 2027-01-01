import { describe, expect, it } from "vitest";
import type { DayLeftBehind, HeldDays } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import {
  askedOf, bringWords, bringingWords, broughtWords, choiceWords, dayWords, movedAgainWords, notBroughtWords, offersOf, outOfDateWords as markWords, readsRecordWords,
  showingWords, standsWords, staysWords, stillOnWords, takesDayWords, whichDayWords, writtenForWords as historyWords,
} from "../moved-date-words.js";

// ---------------------------------------------------------------------------
// The words of a moved date (T-948), said the same way on the Diary and on
// every desk.
// ---------------------------------------------------------------------------

const days = (from: string, to = from): HeldDays => ({ from, to });
const SATURDAY = "2027-03-13";
const enquiry = (id: string, mayBring = true, name = "Ailsa Grant") => ({ id, name, day: SATURDAY, mayBring });
const deal = (id: string, mayBring = true, title = "Grant wedding") => ({ id, title, day: SATURDAY, mayBring });
const proposal = (over: Partial<DayLeftBehind["proposals"][number]> = {}) => ({
  id: "p1", title: "A spring wedding", clientName: "Ailsa Grant", status: "sent", sentAt: "2027-02-02T10:00:00.000Z",
  madeFor: "2027-03-13", heldOn: [days("2027-03-12")], takesFrom: null, ...over,
});
const left = (over: Partial<DayLeftBehind> = {}): DayLeftBehind =>
  ({ held: days("2027-03-12"), eventDays: [days("2027-03-12")], enquiries: [enquiry("e1")], deals: [deal("d1")], proposals: [proposal()], showing: [], ...over });
const ASKED = { eventDays: [days("2027-03-12")], from: "2027-03-13", to: "2027-03-12", enquiryIds: ["e1"], dealIds: ["d1"] };
/** The Friday to set up and the wedding on the Saturday, moved a week: every record says the 13th. */
const WEEK = days("2027-03-19", "2027-03-20");
const [OFFER] = offersOf(left());
if (OFFER === undefined) throw new Error("no offer");

describe("what is still on the old day", () => {
  it("is named in a sentence, one, two or three of them", () => {
    expect(stillOnWords(left())).toBe("Still on Saturday 13 March: the enquiry, the deal, and the proposal Ailsa Grant has (sent 2 February).");
    expect(stillOnWords(left({ proposals: [] }))).toBe("Still on Saturday 13 March: the enquiry and the deal.");
    expect(stillOnWords(left({ enquiries: [], proposals: [] }))).toBe("Still on Saturday 13 March: the deal.");
  });

  it("counts several of a kind, and names a proposal by what is known of it", () => {
    expect(stillOnWords(left({ enquiries: [enquiry("e1"), enquiry("e2")], deals: [], proposals: [proposal({ clientName: null, sentAt: null })] })))
      .toBe("Still on Saturday 13 March: the 2 enquiries and the proposal “A spring wedding”.");
    expect(stillOnWords(left({ enquiries: [], deals: [], proposals: [proposal({ status: "accepted" })] })))
      .toBe("Still on Saturday 13 March: the proposal Ailsa Grant accepted (sent 2 February).");
  });

  it("says the year only where the days are not all in one", () => {
    expect(dayWords("2027-03-13")).toBe("Saturday 13 March");
    expect(dayWords("2027-03-13", ["2027-12-31"])).toBe("Saturday 13 March");
    expect(stillOnWords(left({ held: days("2026-12-31"), enquiries: [], deals: [{ ...deal("d1"), day: "2027-01-02" }], proposals: [proposal({ madeFor: "2027-01-02", sentAt: "2026-12-05T10:00:00.000Z" })] })))
      .toBe("Still on Saturday 2 January 2027: the deal and the proposal Ailsa Grant has (sent 5 December 2026).");
  });

  it("is a sentence for each day that is still said, in order", () => {
    expect(stillOnWords(left({ held: days("2027-03-26"), deals: [{ ...deal("d1"), day: "2027-03-12" }] })))
      .toBe("Still on Friday 12 March: the deal. Still on Saturday 13 March: the enquiry and the proposal Ailsa Grant has (sent 2 February).");
  });
});

describe("the offer", () => {
  it("names what one press brings, and only what is this person's to change", () => {
    expect(offersOf(left())).toEqual([{ eventDays: [days("2027-03-12")], from: "2027-03-13", days: ["2027-03-12"], enquiryIds: ["e1"], dealIds: ["d1"] }]);
    expect(askedOf(OFFER, "2027-03-12")).toEqual(ASKED);
    expect(bringWords(ASKED)).toBe("Bring the enquiry and the deal to 12 March");
    expect(bringingWords(ASKED)).toBe("Bringing the enquiry and the deal to 12 March");
    expect(offersOf(left({ enquiries: [enquiry("e1", false)] }))).toMatchObject([{ enquiryIds: [], dealIds: ["d1"] }]);
    expect(bringWords({ ...ASKED, enquiryIds: [] })).toBe("Bring the deal to 12 March");
    expect(bringWords({ ...ASKED, dealIds: ["d1", "d2"] })).toBe("Bring the enquiry and the 2 deals to 12 March");
    expect(offersOf(left({ enquiries: [], deals: [deal("d1", false)] }))).toEqual([]);
  });

  it("asks for the day where the event is on several, with each of them in the order of the calendar", () => {
    const [offer, ...more] = offersOf(left({ held: WEEK, eventDays: [days("2027-03-14"), WEEK] }));
    if (offer === undefined) throw new Error("no offer");
    expect([offer.days, more]).toEqual([["2027-03-14", "2027-03-19", "2027-03-20"], []]);
    expect(whichDayWords(offer)).toBe("Which day is it now?");
    expect(offer.days.map((day) => choiceWords(day, offer))).toEqual(["Sunday 14 March", "Friday 19 March", "Saturday 20 March"]);
    expect(choiceWords("2028-01-01", { from: "2027-12-31", days: ["2028-01-01", "2028-01-02"] })).toBe("Saturday 1 January 2028");
    expect(readsRecordWords({ title: "A spring wedding", sentAt: "2027-02-02T10:00:00.000Z" }, offer))
      .toBe("The proposal sent on 2 February shows the deal’s date. If you move the deal, its client reads the day you choose.");
  });

  it("is one for each day that is said, and each question says what it is about", () => {
    const offers = offersOf(left({ held: WEEK, eventDays: [WEEK], deals: [{ ...deal("d1"), day: "2027-03-12" }, deal("d2")] }));
    expect(offers.map(({ from, days: to, enquiryIds, dealIds }) => [from, to, enquiryIds, dealIds])).toEqual([
      ["2027-03-12", ["2027-03-19", "2027-03-20"], [], ["d1"]], ["2027-03-13", ["2027-03-19", "2027-03-20"], ["e1"], ["d2"]],
    ]);
    expect(offers.map((offer) => whichDayWords(offer, false))).toEqual(["Which day is it now for the deal?", "Which day is it now for the enquiry and the deal?"]);
  });

  it("says what stays where the person says that it is right as it is", () => {
    expect(staysWords(OFFER)).toBe("The enquiry and the deal stay on Saturday 13 March.");
    expect(staysWords({ ...OFFER, enquiryIds: [] })).toBe("The deal stays on Saturday 13 March.");
  });

  it("says before the press that the client of an older version reads the date it would move", () => {
    const showing = [{ proposalId: "p1", title: "A spring wedding", sentAt: "2027-02-02T10:00:00.000Z", record: "deal" as const, recordId: "d1" }];
    expect(showingWords(left({ showing }), OFFER)).toEqual(["The proposal sent on 2 February shows the deal’s date. If you move the deal, its client reads 12 March."]);
    expect(showingWords(left({ showing: [{ proposalId: "p1", title: "A spring wedding", sentAt: null, record: "enquiry", recordId: "e1" }] }), OFFER))
      .toEqual(["The proposal “A spring wedding” shows the enquiry’s date. If you move the enquiry, its client reads 12 March."]);
    // Not of a record that the press leaves alone.
    expect(showingWords(left({ showing }), { ...OFFER, dealIds: [] })).toEqual([]);
  });
});

describe("what a press did", () => {
  const brought = { enquiryIds: ["e1"], dealIds: ["d1"] };

  it("says what is on the new day now, and what was left and why", () => {
    expect(broughtWords({ brought, left: [] }, ASKED)).toEqual(["The enquiry and the deal are now on Friday 12 March."]);
    const kept = (why: "changed" | "not_open" | "not_allowed", date: string | null) =>
      broughtWords({ brought: { ...brought, dealIds: [] }, left: [{ record: "deal", id: "d1", why, date }] }, ASKED);
    expect(kept("changed", "2027-03-20")).toEqual(["The enquiry is now on Friday 12 March.", "The deal was left as it is: its date has been changed to Saturday 20 March since."]);
    expect(kept("changed", null)[1]).toBe("The deal was left as it is: it has no date.");
    expect(kept("not_open", null)[1]).toBe("The deal was left as it is: it is no longer an open deal of this event.");
    expect(kept("not_allowed", null)[1]).toBe("The deal was left as it is: its date is for the venue’s office to change.");
  });

  it("names the one of several that was left", () => {
    const answer = { brought: { enquiryIds: [], dealIds: ["d1"] }, left: [{ record: "deal" as const, id: "d2", why: "not_open" as const, date: null }] };
    const asked = { ...ASKED, enquiryIds: [], dealIds: ["d1", "d2"] };
    expect(broughtWords(answer, asked, left({ deals: [deal("d1"), deal("d2", true, "Grant brunch")] }))[1])
      .toBe("The deal “Grant brunch” was left as it is: it is no longer an open deal of this event.");
    expect(broughtWords(answer, asked)[1]).toBe("One deal was left as it is: it is no longer an open deal of this event.");
  });

  it("says of a booking that moved again where it stands, and that nothing was changed", () => {
    const now = (held: HeldDays | null, eventDays = held === null ? [] : [held]) => movedAgainWords({ held, eventDays }, days("2027-03-12"), ASKED);
    expect(now(days("2027-03-11"))).toBe("This booking has been moved again and is now on Thursday 11 March, so nothing was changed.");
    expect(now(days("2027-03-11", "2027-03-12"))).toBe("This booking has been moved again and is now from Thursday 11 to Friday 12 March, so nothing was changed.");
    expect(now(null)).toBe("This booking no longer holds a day, so nothing was changed.");
    expect(now(days("2027-03-12"), [days("2027-03-12"), days("2027-03-13")])).toBe("The days of this event have changed since, so nothing was changed.");
  });

  it("says of a refusal that nothing was changed, and what to do", () => {
    for (const status of [401, 403, 404, 409]) expect(notBroughtWords(new ApiError(status, "no", "NO"))).toContain("nothing was changed");
    expect(notBroughtWords(new ApiError(401, "no", "NO"))).toContain("Sign in again");
  });
});

describe("the mark on a proposal", () => {
  const outOfDateWords = (mark: { madeFor: string; heldOn: HeldDays[] }) => markWords({ takesFrom: null, ...mark });
  const writtenForWords = (mark: { madeFor: string; heldOn: HeldDays[] }) => historyWords({ takesFrom: null, ...mark });

  it("says the day it was made for and the day the hall is held", () => {
    expect(outOfDateWords({ madeFor: "2027-03-13", heldOn: [days("2027-03-12")] })).toBe("Out of date: made for Saturday 13 March, the hall is held for Friday 12 March.");
    expect(outOfDateWords({ madeFor: "2027-03-13", heldOn: [days("2028-03-11")] })).toBe("Out of date: made for Saturday 13 March 2027, the hall is held for Saturday 11 March 2028.");
  });

  it("says from which day to which the hall is held, over the end of a month or of a year", () => {
    expect(outOfDateWords({ madeFor: "2027-03-13", heldOn: [WEEK] })).toBe("Out of date: made for Saturday 13 March, the hall is held from Friday 19 to Saturday 20 March.");
    expect(standsWords(WEEK)).toBe("from Friday 19 to Saturday 20 March");
    expect(standsWords(days("2027-03-12"))).toBe("on Friday 12 March");
    expect(standsWords(days("2027-03-31", "2027-04-01"))).toBe("from Wednesday 31 March to Thursday 1 April");
    expect(standsWords(days("2027-12-31", "2028-01-01"))).toBe("from Friday 31 December 2027 to Saturday 1 January 2028");
    expect(standsWords(WEEK, ["2028-01-01"])).toBe("from Friday 19 to Saturday 20 March 2027");
  });

  it("says of one whose day the hall is held on that its deal says another, there and in its history", () => {
    const mark = { madeFor: "2027-03-13", heldOn: [days("2027-03-13", "2027-03-14")], takesFrom: { record: "deal" as const, id: "d1", day: "2027-03-14" } };
    expect([markWords(mark), historyWords(mark)]).toEqual(Array(2).fill("Made for Saturday 13 March. Its deal now says Sunday 14 March."));
    expect(markWords({ ...mark, heldOn: [days("2027-03-14")] })).toBe("Out of date: made for Saturday 13 March, the hall is held for Sunday 14 March.");
  });

  it("says each day of an event held on several, and counts them where they are many", () => {
    const heldOn = ["2027-03-12", "2027-03-20", "2027-03-27", "2027-04-03"].map((day) => days(day));
    expect(outOfDateWords({ madeFor: "2027-03-13", heldOn: heldOn.slice(0, 2) })).toContain("held for Friday 12 March and Saturday 20 March.");
    expect(outOfDateWords({ madeFor: "2027-03-13", heldOn: heldOn.slice(0, 3) })).toContain("held for Friday 12 March, Saturday 20 March, and Saturday 27 March.");
    expect(outOfDateWords({ madeFor: "2027-03-13", heldOn })).toContain("held for Friday 12 March, Saturday 20 March, and 2 more days.");
    expect(outOfDateWords({ madeFor: "2027-03-13", heldOn: [days("2027-03-12"), days("2027-03-26", "2027-03-27")] })).toContain("held for Friday 12 March and from Friday 26 to Saturday 27 March.");
    expect(outOfDateWords({ madeFor: "2027-03-13", heldOn: [WEEK, ...heldOn] })).toContain("held from Friday 19 to Saturday 20 March, for Friday 12 March, and 3 more bookings.");
  });

  it("says why a new version is written, for the proposal's history", () => {
    expect(writtenForWords({ madeFor: "2027-03-13", heldOn: [days("2027-03-12")] })).toBe("Made for Saturday 13 March. The hall is held for Friday 12 March now.");
    expect(writtenForWords({ madeFor: "2027-03-13", heldOn: [days("2027-03-12"), days("2027-03-20")] })).toBe("Made for Saturday 13 March. The hall is held for Friday 12 March and Saturday 20 March now.");
    expect(writtenForWords({ madeFor: "2027-03-13", heldOn: [WEEK] })).toBe("Made for Saturday 13 March. The hall is held from Friday 19 to Saturday 20 March now.");
  });

  it("says which day a version written now would be for, and from which record", () => {
    const mark = (day: string | null, record: "deal" | "enquiry" = "deal") => ({
      madeFor: "2027-03-13", heldOn: [days("2027-03-11", "2027-03-12")], bookingId: null, readsIt: false, takesFrom: day === null ? null : { record, id: "r1", day },
    });
    const said = (day: string | null, record?: "deal" | "enquiry") => [takesDayWords(mark(day, record), true), takesDayWords(mark(day, record), false)];
    expect(said("2027-03-12")).toEqual(["A version written now is for Friday 12 March.", null]);
    expect(said("2027-03-13")).toEqual(["Its deal still says Saturday 13 March, so a version written now would be for that day too.", "Its deal still says Saturday 13 March."]);
    expect(said("2027-04-05", "enquiry")).toEqual(["Its enquiry says Monday 5 April, so a version written now would be for that day.", "Its enquiry says Monday 5 April."]);
    expect(said(null)).toEqual(["Neither its deal nor its enquiry has a date, so a version written now would have none.", null]);
    // The booking was put back and the deal was not.
    const back = { ...mark("2027-03-20"), heldOn: [days("2027-03-13")] };
    expect([markWords(back), takesDayWords(back, true), takesDayWords(back, false)]).toEqual([
      "Made for Saturday 13 March. Its deal now says Saturday 20 March.", "A version written now would be for Saturday 20 March, and no hall is held then.", "No hall is held on Saturday 20 March.",
    ]);
  });
});
