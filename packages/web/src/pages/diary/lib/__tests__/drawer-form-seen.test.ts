import { describe, expect, it } from "vitest";
import type { Booking, CalendarBookingEntry } from "@omnitwin/types";
import {
  changedHoldDetails,
  combinedNote,
  entryAsItStands,
  initialDrawerForm,
  namedFromBoard,
  promotionSeen,
  rebaseDrawerForm,
  seenForChange,
  standingSeen,
} from "../drawer-form.js";

// ---------------------------------------------------------------------------
// What the drawer says the person saw, and how it takes a booking changed
// elsewhere since it opened (the owner's decision of 5 December 2026): a
// field left alone takes the saved value, a field the person changed keeps
// their draft, and where both changed it the two are shown side by side.
// ---------------------------------------------------------------------------

const SPACE = "00000000-0000-4000-8000-0000000000b1";
const OTHER_SPACE = "00000000-0000-4000-8000-0000000000b2";
const OWNER = "00000000-0000-4000-8000-0000000000cc";
const EVENT = "00000000-0000-4000-8000-0000000000e1";

function entry(overrides: Partial<CalendarBookingEntry> = {}): CalendarBookingEntry {
  return {
    entryType: "booking",
    id: "00000000-0000-4000-8000-0000000000c2",
    spaceId: SPACE,
    kind: "hold",
    status: "active",
    state: "hold",
    title: "Guild dinner",
    eventType: "wedding",
    startsAt: "2026-09-19T17:00:00.000Z",
    endsAt: "2026-09-19T22:30:00.000Z",
    rank: 1,
    jointFlag: false,
    decisionAt: "2026-08-01T11:00:00.000Z",
    ownerUserId: OWNER,
    nextAction: "Send the menus.",
    nextActionDueAt: "2026-07-25T08:00:00.000Z",
    eventId: EVENT,
    seriesId: null,
    notes: "Doors at 18:00",
    ownerName: "Owner one",
    eventName: "Guild dinner",
    clientName: "Client one",
    guestCount: 120,
    ...overrides,
  };
}

function asSaved(from: CalendarBookingEntry, overrides: Partial<Booking> = {}): Booking {
  return {
    id: from.id, venueId: "00000000-0000-4000-8000-000000000001", spaceId: from.spaceId, eventId: from.eventId,
    kind: from.kind, status: from.status, state: from.state, title: from.title, eventType: from.eventType,
    startsAt: from.startsAt, endsAt: from.endsAt, rank: from.rank, jointFlag: from.jointFlag, decisionAt: from.decisionAt,
    ownerUserId: from.ownerUserId, nextAction: from.nextAction, nextActionDueAt: from.nextActionDueAt, seriesId: from.seriesId,
    notes: from.notes ?? null, createdBy: null, enquiryId: null,
    createdAt: "2026-07-01T09:00:00.000Z", updatedAt: "2026-09-16T14:32:00.000Z",
    ...overrides,
  };
}

describe("what a change says it saw", () => {
  it("names exactly the fields the change makes, as the drawer showed them", () => {
    expect(seenForChange({ notes: "Doors at 18:30", spaceId: OTHER_SPACE }, entry())).toEqual({ notes: "Doors at 18:00", spaceId: SPACE });
    expect(seenForChange({ notes: null }, entry())).toEqual({ notes: "Doors at 18:00" });
  });

  it("reads a note missing from an older server's entry as no note, as the form does", () => {
    const { notes: _none, ...older } = entry();
    expect(seenForChange({ notes: "New note." }, older)).toEqual({ notes: null });
  });

  it("gives a step its standing, room and hours, and a step to provisional the hold details it gives", () => {
    const interest = entry({ kind: "prospect", state: "prospect", rank: null, nextAction: null });
    expect(standingSeen(entry())).toEqual({ state: "hold", spaceId: SPACE, startsAt: "2026-09-19T17:00:00.000Z", endsAt: "2026-09-19T22:30:00.000Z" });
    expect(promotionSeen({ nextAction: "Send the menus.", rank: 2 }, interest)).toEqual({
      ...standingSeen(interest), nextAction: null, rank: null,
    });
  });

  it("leaves out of a step to provisional each detail left as the booking shows it", () => {
    const interest = entry({ kind: "prospect", state: "prospect", rank: null });
    expect(changedHoldDetails({
      decisionAt: "2026-08-01T11:00:00+00:00", nextAction: "Send the menus.", nextActionDueAt: "2026-07-26T08:00:00.000Z", rank: 2,
    }, interest)).toEqual({ nextActionDueAt: "2026-07-26T08:00:00.000Z", rank: 2 });
  });
});

describe("rebaseDrawerForm", () => {
  it("takes the saved value of each field left alone, so the next save cannot put the old one back", () => {
    const was = entry();
    const now = entry({ title: "Guild dinner and dance", startsAt: "2026-09-19T18:00:00.000Z" });
    const form = { ...initialDrawerForm({ kind: "edit", booking: was }), notes: "Doors at 18:00\nCake by the south door" };
    const rebased = rebaseDrawerForm(form, was, now);
    expect(rebased.form).toEqual({ ...initialDrawerForm({ kind: "edit", booking: now }), notes: "Doors at 18:00\nCake by the south door" });
    expect(rebased.contested).toEqual([]);
  });

  it("keeps the person's draft of a field they changed, contested where it was changed elsewhere to something else", () => {
    const was = entry();
    const form = { ...initialDrawerForm({ kind: "edit", booking: was }), notes: "Doors at 18:00, cake", title: "Guild reception", spaceId: OTHER_SPACE };
    const now = entry({ notes: "Doors at 18:30", title: "Guild reception" });
    const rebased = rebaseDrawerForm(form, was, now);
    expect(rebased.form).toMatchObject({ notes: "Doors at 18:00, cake", title: "Guild reception", spaceId: OTHER_SPACE });
    // The title was changed to the same words elsewhere, the room only here.
    expect(rebased.contested).toEqual(["notes"]);
  });

  it("takes what the booking now is, which the drawer never changes", () => {
    const was = entry();
    const rebased = rebaseDrawerForm(initialDrawerForm({ kind: "edit", booking: was }), was, entry({ kind: "ink", state: "ink", rank: null }));
    expect(rebased.form).toMatchObject({ kind: "ink", rank: "" });
  });

  it("still judges a draft that cannot be saved as it stands, field by field", () => {
    const was = entry();
    const form = { ...initialDrawerForm({ kind: "edit", booking: was }), title: "", notes: "Cake" };
    const rebased = rebaseDrawerForm(form, was, entry({ title: "Guild reception", notes: "Piper" }));
    expect(rebased.form).toMatchObject({ title: "", notes: "Cake" });
    expect(rebased.contested).toEqual(["title", "notes"]);
  });
});

describe("combinedNote", () => {
  it("puts what the person added after what was saved elsewhere", () => {
    expect(combinedNote("Doors at 18:30", "Doors at 18:00\nCake by the south door", "Doors at 18:00"))
      .toBe("Doors at 18:30\nCake by the south door");
  });

  it("keeps a line the person rewrote beside the saved one, so neither is lost", () => {
    expect(combinedNote("Doors at 18:30", "Doors at 19:00", "Doors at 18:00")).toBe("Doors at 18:30\nDoors at 19:00");
  });

  it("is what was saved when the person added nothing, and what they added when nothing was saved", () => {
    expect(combinedNote("Doors at 18:30", "", "Doors at 18:00")).toBe("Doors at 18:30");
    expect(combinedNote("", "Doors at 18:00\nCake", "Doors at 18:00")).toBe("Cake");
  });
});

describe("the booking as it stands", () => {
  it("takes every field the API gives, and the board's names only while they name the same person and event", () => {
    const was = entry();
    expect(entryAsItStands(was, asSaved(was, { notes: "Doors at 18:30" }))).toEqual({ ...was, notes: "Doors at 18:30" });
    const handed = entryAsItStands(was, asSaved(was, { ownerUserId: "00000000-0000-4000-8000-0000000000dd", eventId: null }));
    expect(handed).toMatchObject({ ownerName: undefined, eventName: undefined, clientName: undefined, guestCount: undefined });
  });

  it("takes the names from the board's own newer read of the same booking", () => {
    const newOwner = "00000000-0000-4000-8000-0000000000dd";
    const handed = entryAsItStands(entry(), asSaved(entry(), { ownerUserId: newOwner }));
    expect(namedFromBoard(handed, entry({ ownerUserId: newOwner, ownerName: "Owner two" })).ownerName).toBe("Owner two");
    expect(namedFromBoard(handed, entry({ ownerName: "Owner one" })).ownerName).toBeUndefined();
    expect(namedFromBoard(handed, undefined)).toBe(handed);
  });
});
