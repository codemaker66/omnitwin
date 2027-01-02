import { describe, expect, it } from "vitest";
import { ReviewNightSchema, type Night, type NightItem } from "@omnitwin/types";
import { CHAIR, chair, CLOSE, DOOR, door, LOOK, OFFICE_VENUE, officeNight, WINE, wine } from "../../../../test/office-night.js";
import { SATURDAY } from "../../../../test/night-board.js";
import {
  amountRefusal, chargeOf, chosen, isNightReviewUnsaved, isUntouched, keepThing, NOTHING_TO_CHARGE, readAmount, readReview, reviewBody, showsLook, stillStands,
  withAmount, withNote, withNothing, type NightReviewWords, type ReviewRead, type ThingDraft, type ThingRead,
} from "../night-review-draft.js";

const AT = { venueId: OFFICE_VENUE, day: SATURDAY };
const LATER = "00000000-0000-4000-8000-0000000000aa";
const wordsOf = (item: NightItem): string => item.words;
const read = (night: Night, kept: NightReviewWords | null = null): ReviewRead => readReview(night, wordsOf, kept);
function thing(review: ReviewRead, id: string): ThingRead {
  const found = review.things.get(id);
  if (found === undefined) throw new Error("That thing is not on the night.");
  return found;
}
/** What is kept once a person has done `changes` on the night as it stands. */
function typed(night: Night, changes: Readonly<Record<string, readonly ((read: ThingRead) => ThingDraft)[]>>): NightReviewWords | null {
  return Object.entries(changes).reduce<NightReviewWords | null>((kept, [id, steps]) =>
    steps.reduce<NightReviewWords | null>((now, step) => keepThing(now, AT, id, step(thing(read(night, now), id))), kept), null);
}
const amount = (text: string) => (one: ThingRead): ThingDraft => withAmount(one, text);
const note = (text: string) => (one: ThingRead): ThingDraft => withNote(one, text);
const nothing = (one: ThingRead): ThingDraft => withNothing(one, true);
const decided = (chargeMinor: number | null, chargeNote: string | null = null) => ({ decided: true, chargeMinor, chargeNote });

describe("the amount", () => {
  it.each([
    ["45", 4500], ["45.5", 4550], ["£2,800", 280_000], [" 0.29 ", 29], ["1,000,000", 100_000_000],
    ["", null], ["0", null], ["0.00", null], ["42,50", null], ["-4", null], ["forty", null], ["1,000,000.01", null], ["12345678", null],
  ])("%s", (text, minor) => { expect(readAmount(text)).toBe(minor); });

  it("says what is wrong with one that cannot be used", () => {
    expect(["", "0", "forty", "42,50", "1,000,000.01", "12345678"].map(amountRefusal)).toEqual([
      "Write an amount, or tick Nothing to charge.", "Write an amount, or tick Nothing to charge.", "Write the amount in pounds, like 45 or 2,800.",
      "Write the amount in pounds, like 45 or 2,800. A comma is for thousands, as in 2,800. The pence come after a point, as in 42.50.",
      "The most that can be entered is £1,000,000.", "The most that can be entered is £1,000,000.",
    ]);
  });
});

describe("a night as the office decides on it", () => {
  it("asks about each thing used or damaged, and about no note on the building", () => {
    const review = read(officeNight());
    expect([...review.things.keys()]).toEqual([WINE, CHAIR]);
    expect(review.lacking.map((one) => [one.item.id, one.lacks])).toEqual([[WINE, "choose"], [CHAIR, "choose"]]);
    expect(reviewBody(officeNight(), review)).toBeNull();
  });

  it("sends every item as it was read, once each thing is chosen", () => {
    const night = officeNight({ items: [wine({ revision: 2 }), chair(), door({ revision: 4 })] });
    const review = read(night, typed(night, { [WINE]: [amount("132"), note(" Sent to the family ")], [CHAIR]: [nothing] }));
    const body = reviewBody(night, review);
    expect(body).toEqual({ closeId: CLOSE.id, was: null, note: null, items: [
      { id: WINE, revision: 2, chargeMinor: 13_200, note: "Sent to the family" },
      { id: CHAIR, revision: 1, chargeMinor: null, note: null },
      { id: DOOR, revision: 4, chargeMinor: null, note: null },
    ] });
    expect(ReviewNightSchema.safeParse(body).success).toBe(true);
  });

  it("does not send an amount it cannot read, and says which it is", () => {
    const night = officeNight();
    const review = read(night, typed(night, { [WINE]: [amount("42,50")], [CHAIR]: [nothing] }));
    expect(review.lacking.map((one) => [one.item.id, one.lacks])).toEqual([[WINE, "correct"]]);
    expect(reviewBody(night, review)).toBeNull();
  });

  it("keeps the amount under a tick, and an amount written over a tick takes it off", () => {
    const night = officeNight();
    const kept = typed(night, { [WINE]: [amount("45"), nothing] });
    expect([kept?.things[WINE]?.amount, thing(read(night, kept), WINE).draft.nothing]).toEqual(["45", true]);
    expect(chargeOf(withNothing(thing(read(night, kept), WINE), false))).toBe("£45.00");
    expect(chargeOf(withAmount(thing(read(night, kept), WINE), "5"))).toBe("£5.00");
  });

  it("keeps nothing for a thing whose fields stand as they are saved, and keeps a space typed after a saved note", () => {
    const night = officeNight({ standing: "closed", review: LOOK, items: [chair(decided(4500, "Repair"))] });
    const one = thing(read(night), CHAIR);
    expect(isUntouched(one, withNote({ ...one, draft: withNote(one, "Repair, new") }, "Repair"))).toBe(true);
    expect(isUntouched(one, withNote(one, "Repair "))).toBe(false);
    expect(read(night, keepThing(null, AT, CHAIR, withNote(one, "Repair "))).mine).toBe(false);
    expect(keepThing(keepThing(null, AT, CHAIR, withNote(one, "New")), AT, CHAIR, null)).toBeNull();
  });

  it("asks only about what came in after the look, and sends the others as they were decided", () => {
    const night = officeNight({ review: LOOK, items: [wine(decided(13_200, "Sent")), chair(), door({ decided: true, chargeNote: "Told the joiner" })] });
    expect(read(night).lacking.map((one) => one.item.id)).toEqual([CHAIR]);
    const body = reviewBody(night, read(night, typed(night, { [CHAIR]: [amount("45")] })));
    expect([body?.was, body?.items.map((item) => [item.chargeMinor, item.note])]).toEqual([LOOK.at, [[13_200, "Sent"], [4500, null], [null, "Told the joiner"]]]);
  });

  it("has an amount that is saved in its field as somebody would type it, to the penny", () => {
    const field = (minor: number | null): string => thing(read(officeNight({ items: [wine(decided(minor))] })), WINE).draft.amount;
    expect([4505, 4550, 4500, 5, null].map(field)).toEqual(["45.05", "45.50", "45", "0.05", ""]);
  });

  it("charges nothing for a thing that is ticked so, whatever was typed before the tick", () => {
    const night = officeNight();
    const body = reviewBody(night, read(night, typed(night, { [WINE]: [amount("132")], [CHAIR]: [amount("45"), nothing] })));
    expect(body?.items.map((item) => item.chargeMinor).slice(0, 2)).toEqual([13_200, null]);
  });

  it("carries the note on the whole night, which the page does not ask for", () => {
    const night = officeNight({ standing: "reviewed", review: { ...LOOK, note: "Told the family" }, items: [wine(decided(null))] });
    expect(reviewBody(night, read(night))?.note).toBe("Told the family");
  });
});

describe("a night that changes under the person's hands", () => {
  const before = officeNight();
  const kept = typed(before, { [WINE]: [amount("132"), note("Sent")], [CHAIR]: [amount("45")] });

  it("keeps every amount and note while a new thing comes in, and asks only about that", () => {
    const review = read(officeNight({ items: [wine(), chair(), chair({ id: DOOR, words: "a cracked tumbler" })] }), kept);
    expect(review.lacking.map((one) => [one.item.id, one.lacks])).toEqual([[DOOR, "choose"]]);
    expect([thing(review, WINE).draft.amount, thing(review, WINE).draft.note, thing(review, CHAIR).draft.amount]).toEqual(["132", "Sent", "45"]);
  });

  it("asks once more about an amount that was typed for other words", () => {
    const changed = officeNight({ items: [wine(), chair({ revision: 2, words: "two gilt chairs" })] });
    const one = thing(read(changed, kept), CHAIR);
    expect([one.lacks, one.draft.amount]).toEqual(["check", "45"]);
    expect(thing(read(changed, keepThing(kept, AT, CHAIR, stillStands(one))), CHAIR).lacks).toBeNull();
    expect(thing(read(changed, keepThing(kept, AT, CHAIR, withAmount(one, "90"))), CHAIR).lacks).toBeNull();
    // Words added to the note say nothing of the amount.
    expect(thing(read(changed, keepThing(kept, AT, CHAIR, withNote(one, "Both"))), CHAIR).lacks).toBe("check");
  });

  it("stands a colleague's decision beside the person's own, field by field", () => {
    const reviewed = officeNight({ standing: "reviewed", review: LOOK, items: [wine(decided(9900, "Two were ours")), chair(decided(4500))] });
    const review = read(reviewed, kept);
    // The chair came to the same with both of them.
    expect([thing(review, CHAIR).lacks, thing(review, CHAIR).mine]).toEqual([null, false]);
    const one = thing(review, WINE);
    expect([one.lacks, one.ask, one.saved, chargeOf(one.draft), one.draft.note]).toEqual(["settle", ["charge", "note"], { charge: "£99.00", note: "Two were ours" }, "£132.00", "Sent"]);
    const halfway = keepThing(kept, AT, WINE, chosen(one, "charge", "yours"));
    const next = thing(read(reviewed, halfway), WINE);
    expect([next.lacks, next.ask]).toEqual(["settle", ["note"]]);
    const settled = thing(read(reviewed, keepThing(halfway, AT, WINE, chosen(next, "note", "saved"))), WINE);
    expect([settled.lacks, settled.mine, chargeOf(settled.draft), settled.draft.note]).toEqual([null, true, "£132.00", "Two were ours"]);
  });

  it("asks no second time about an amount that was chosen over a colleague's for the thing as it reads now", () => {
    const own = typed(before, { [WINE]: [amount("132")] });
    const reviewed = officeNight({ standing: "reviewed", review: LOOK, items: [wine({ ...decided(9900), revision: 2 }), chair(decided(null))] });
    const one = thing(read(reviewed, own), WINE);
    expect([one.lacks, one.ask]).toEqual(["settle", ["charge"]]);
    const settled = thing(read(reviewed, keepThing(own, AT, WINE, chosen(one, "charge", "yours"))), WINE);
    expect([settled.lacks, chargeOf(settled.draft)]).toEqual([null, "£132.00"]);
  });

  it("takes what a colleague wrote in a field nobody touched here, and a change of it afterwards is no quarrel", () => {
    const noted = typed(before, { [WINE]: [note("Sent")] });
    const reviewed = officeNight({ standing: "reviewed", review: LOOK, items: [wine(decided(9900)), chair(decided(null))] });
    const one = thing(read(reviewed, noted), WINE);
    expect([one.lacks, one.draft.amount, one.draft.note]).toEqual([null, "99", "Sent"]);
    expect(thing(read(reviewed, keepThing(noted, AT, WINE, withAmount(one, "88"))), WINE).lacks).toBeNull();
  });

  it("asks about a decision the change of a thing took off, with the amount still there", () => {
    const looked = officeNight({ standing: "reviewed", review: LOOK, items: [wine(decided(13_200))] });
    const changedHere = typed(looked, { [WINE]: [note("Ask her")] });
    const one = thing(read(officeNight({ review: { ...LOOK, decisionTakenOff: true }, items: [wine({ revision: 2, quantity: 5 })] }), changedHere), WINE);
    expect([one.lacks, one.draft.amount, one.draft.note]).toEqual(["check", "132", "Ask her"]);
  });

  it("says what was typed for a thing that has gone, and leaves it out of what is sent", () => {
    const night = officeNight({ items: [chair()] });
    const review = read(night, kept);
    expect(review.gone.map(({ id, draft }) => [id, draft.words, chargeOf(draft)])).toEqual([[WINE, "bottles of house red", "£132.00"]]);
    expect(reviewBody(night, review)?.items.map((item) => item.id)).toEqual([CHAIR]);
  });

  it("knows its own look again in a night that is read after a lost answer", () => {
    const body = reviewBody(before, read(before, typed(before, { [WINE]: [amount("132"), note("Sent")], [CHAIR]: [nothing] })));
    if (body === null) throw new Error("There was something to send.");
    const look = { standing: "reviewed", review: LOOK } as const;
    const noted = door({ decided: true });
    expect(showsLook(officeNight({ ...look, items: [wine(decided(13_200, "Sent")), chair(decided(null)), noted] }), body)).toBe(true);
    expect(showsLook(before, body)).toBe(false);
    expect(showsLook(officeNight({ ...look, items: [wine(decided(9900, "Sent")), chair(decided(null)), noted] }), body)).toBe(false);
    expect(showsLook(officeNight({ ...look, items: [wine(decided(13_200, "Sent")), noted] }), body)).toBe(false);
    // Something else has come in since, or the night was opened and closed again: that look is not the one that stands.
    const same = [wine(decided(13_200, "Sent")), chair(decided(null)), noted];
    expect(showsLook(officeNight({ ...look, items: [...same, chair({ id: LATER, words: "a cracked tumbler" })] }), body)).toBe(false);
    expect(showsLook(officeNight({ ...look, standing: "closed", items: same }), body)).toBe(false);
  });

  it("holds the page while anything is typed", () => {
    expect([kept, { ...AT, things: {} }].map((words) => words !== null && isNightReviewUnsaved(words))).toEqual([true, false]);
    expect(NOTHING_TO_CHARGE).toBe("Nothing to charge");
  });
});
