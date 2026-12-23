import { describe, expect, it } from "vitest";
import { emptyDietarySummary, emptyEventInstructions, type EventInstructions, type UnreadInstruction } from "@omnitwin/types";
import { layoutReading, putBackSince, type LayoutReading } from "../event-details-put-back.js";

// T-1016: which fields of a save with no answer somebody has put back since,
// from two readings of the layout.

const EMPTY = emptyEventInstructions();
const CONTACT = { name: "Sarah Reid", role: "", phone: "111", email: "" };
const OPENED: EventInstructions = { ...EMPTY, specialInstructions: "Old", accessNotes: "South door.", dayOfContact: CONTACT };
const MINE: EventInstructions = { ...OPENED, specialInstructions: "Mine" };
const at = (minute: number, details: EventInstructions, row: object = {}, metadata: object = {}, unread: readonly UnreadInstruction[] = []): LayoutReading | null =>
  layoutReading({ updatedAt: `2026-12-12T09:0${String(minute)}:00.000Z`, revision: 4, name: "Winter dinner", reviewStatus: "draft", ...row, metadata: { ...metadata, instructions: details } }, { instructions: details, unread });
const dietary = (vegan: number, otherAllergies = ""): EventInstructions["dietary"] => ({ ...emptyDietarySummary(), vegan, otherAllergies });

describe("fields put back since a save with no answer (T-1016)", () => {
  it("are those at their opening value where the layout was written since and nothing else of it changed", () => {
    expect(putBackSince(OPENED, MINE, at(0, OPENED), at(2, OPENED))).toEqual([{ at: "specialInstructions", stored: "Old" }]);
    // Not written since: that save never arrived.
    expect(putBackSince(OPENED, MINE, at(0, OPENED), at(0, OPENED))).toEqual([]);
    // Written since, and that save's words are there.
    expect(putBackSince(OPENED, MINE, at(0, OPENED), at(2, MINE))).toEqual([]);
  });

  it("are none where something else of the layout changed with it, which writes the same time", () => {
    const before = at(0, OPENED);
    for (const now of [
      at(2, OPENED, { revision: 5 }), at(2, OPENED, { name: "Winter supper" }), at(2, OPENED, { userId: "user-2" }), at(2, OPENED, { reviewStatus: "submitted" }),
      at(2, OPENED, { submittedAt: "2026-12-12T09:01:00.000Z" }), at(2, OPENED, { approvedAt: "2026-12-12T09:01:00.000Z" }), at(2, OPENED, { reviewNote: "Aisles" }),
      at(2, OPENED, { state: "published" }), at(2, OPENED, { layoutStyle: "banquet" }), at(2, OPENED, { guestCount: 90 }), at(2, OPENED, { visibility: "public" }), at(2, OPENED, { isTemplate: true }),
      at(2, OPENED, {}, { eventKind: "wedding" }), at(2, OPENED, {}, { gangwayReview: { items: [] } }),
      at(2, { ...OPENED, accessNotes: "North door." }),
    ]) expect(putBackSince(OPENED, MINE, before, now)).toEqual([]);
  });

  it("are known without the time where the rest of that save is there, since a save writes all of it or nothing", () => {
    const both = { ...MINE, accessNotes: "Side door." };
    const now = at(2, { ...OPENED, accessNotes: "Side door." }, { revision: 5 });
    expect(putBackSince(OPENED, both, at(0, OPENED), now)).toEqual([{ at: "specialInstructions", stored: "Old" }]);
    expect(putBackSince(OPENED, both, null, now)).toEqual([{ at: "specialInstructions", stored: "Old" }]);
  });

  it("are known without it too where the field was read with other words in between", () => {
    const theirs = { ...OPENED, specialInstructions: "Theirs" };
    expect(putBackSince(OPENED, MINE, at(1, theirs), at(2, OPENED, { revision: 5 }))).toEqual([{ at: "specialInstructions", stored: "Old" }]);
  });

  it("are told of as the layout holds them, a space more or less being no change", () => {
    const spaced = { ...OPENED, specialInstructions: "Old " };
    expect(putBackSince(OPENED, MINE, at(0, OPENED), at(2, spaced))).toEqual([{ at: "specialInstructions", stored: "Old " }]);
    expect(putBackSince(OPENED, spaced, at(0, OPENED), at(2, OPENED))).toEqual([]);
  });

  it("are looked for inside a section, one added since included, and never in a field that save left alone", () => {
    const opened = { ...OPENED, dietary: dietary(3, "Nuts.") };
    expect(putBackSince(opened, { ...opened, dietary: dietary(5, "Nuts.") }, at(0, opened), at(2, opened))).toEqual([{ at: "dietary.vegan", stored: 3 }]);
    // That save added the section; somebody took one count of it back to nothing.
    const added = { ...OPENED, dietary: dietary(5, "Sesame.") };
    expect(putBackSince(OPENED, added, at(0, OPENED), at(2, { ...OPENED, dietary: dietary(0, "Sesame.") }))).toEqual([{ at: "dietary.vegan", stored: 0 }]);
    // That save never arrived; somebody else added the section, with a note of their own.
    expect(putBackSince(OPENED, added, at(0, OPENED), at(2, { ...OPENED, dietary: dietary(0, "Theirs.") }))).toEqual([]);
    // Added by that save, and removed whole.
    expect(putBackSince(OPENED, added, at(0, OPENED), at(2, OPENED))).toEqual([{ at: "dietary", stored: null }]);
    const premises = { ...OPENED, protectedPremises: { responsiblePerson: "The Trades House" } };
    expect(putBackSince(OPENED, premises, at(0, OPENED), at(2, OPENED))).toEqual([{ at: "protectedPremises.responsiblePerson", stored: undefined }]);
  });

  it("take a contact as one value where another person stands there", () => {
    const phone = { ...OPENED, dayOfContact: { ...CONTACT, phone: "222" } };
    const other = { ...OPENED, dayOfContact: { ...CONTACT, name: "Li Na" } };
    expect(putBackSince(OPENED, phone, at(0, OPENED), at(2, other))).toEqual([]);
    expect(putBackSince(OPENED, phone, at(0, OPENED), at(2, OPENED))).toEqual([{ at: "dayOfContact.phone", stored: "111" }]);
  });

  it("are none of those that do not read, which are blank only because they can't be shown", () => {
    const blank = { ...OPENED, specialInstructions: "" };
    const mine = { ...blank, specialInstructions: "Mine", accessNotes: "Side door." };
    const unread = [{ at: "specialInstructions", stored: "x".repeat(4001) }];
    expect(putBackSince(blank, mine, at(0, blank, {}, {}, unread), at(2, blank, {}, {}, unread))).toEqual([{ at: "accessNotes", stored: "South door." }]);
    // Nor is a field that stopped reading meanwhile a sign that nothing else changed.
    expect(putBackSince(OPENED, MINE, at(0, OPENED), at(2, OPENED, {}, {}, [{ at: "dayOfContact.email", stored: "anna.Erased" }]))).toEqual([]);
  });

  it("are none where a reading does not say when the layout was written, or its details do not read", () => {
    expect(layoutReading({ metadata: { instructions: OPENED } }, { instructions: OPENED, unread: [] })).toBeNull();
    expect(layoutReading({ updatedAt: "2026-12-12T09:00:00.000Z", metadata: {} }, null)).toBeNull();
    expect(putBackSince(OPENED, MINE, null, at(2, OPENED))).toEqual([]);
    expect(putBackSince(OPENED, MINE, at(0, OPENED), null)).toEqual([]);
  });
});
