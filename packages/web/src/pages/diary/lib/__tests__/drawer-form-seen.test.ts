import { describe, expect, it } from "vitest";
import { bookingFieldsChangedSinceSeen, type Booking, type CalendarBookingEntry } from "@omnitwin/types";
import {
  changedHoldDetails,
  combinedNote,
  draftsNoLongerShown,
  draftsOnEnded,
  entryAsItStands,
  fieldOnNewerCopy,
  formToUpdatePayload,
  initialDrawerForm,
  initialPromotionForm,
  namedFromBoard,
  promotionDraft,
  promotionSeen,
  rebaseDrawerForm,
  rebasePromotionForm,
  seenForChange,
  seenForSave,
  shownFields,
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

  it("gives a step its standing, room, event and hours, and a step to provisional the hold details it gives", () => {
    const interest = entry({ kind: "prospect", state: "prospect", rank: null, nextAction: null });
    expect(standingSeen(entry())).toEqual({
      state: "hold", spaceId: SPACE, eventId: EVENT, startsAt: "2026-09-19T17:00:00.000Z", endsAt: "2026-09-19T22:30:00.000Z",
    });
    expect(promotionSeen({ nextAction: "Send the menus.", rank: 2 }, interest)).toEqual({
      ...standingSeen(interest), nextAction: null, rank: null,
    });
  });

  it("says a hold was seen beside a change of a hold's details, and nothing of the standing beside any other change", () => {
    expect(seenForSave({ nextAction: "Send the menus by Friday." }, entry())).toEqual({ nextAction: "Send the menus.", state: "hold" });
    expect(seenForSave({ jointFlag: true, notes: "Doors at 18:30" }, entry())).toEqual({ jointFlag: false, notes: "Doors at 18:00", state: "hold" });
    expect(seenForSave({ notes: "Doors at 18:30", spaceId: OTHER_SPACE }, entry())).toEqual({ notes: "Doors at 18:00", spaceId: SPACE });
  });

  it("sends in a step to provisional only the details the person changed, and those the booking had none of", () => {
    const interest = entry({ kind: "prospect", state: "prospect", rank: null });
    const filled = initialPromotionForm(interest, 2);
    const form = { ...filled, nextActionDueAt: "2026-07-26T09:00" };
    expect(changedHoldDetails({
      decisionAt: "2026-08-01T11:00:00.000Z", nextAction: "Send the menus.", nextActionDueAt: "2026-07-26T08:00:00.000Z", rank: 2,
    }, form, filled, interest)).toEqual({ nextActionDueAt: "2026-07-26T08:00:00.000Z", rank: 2 });
  });

  it("leaves out a detail left as shown, though it is stored with seconds", () => {
    const interest = entry({ kind: "prospect", state: "prospect", rank: null, decisionAt: "2026-08-01T11:00:30.000Z" });
    const filled = initialPromotionForm(interest, 2);
    expect(changedHoldDetails({
      decisionAt: "2026-08-01T11:00:00.000Z", nextAction: "Send the menus.", nextActionDueAt: "2026-07-25T08:00:00.000Z", rank: 2,
    }, filled, filled, interest)).toEqual({ rank: 2 });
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

  it("after a refusal over the hours shows both hours as they are saved, each in its field or beside the draft, for every way the two can differ (T-1000)", () => {
    const at = (hour: number): string => `2026-09-19T${String(hour)}:00:00.000Z`;
    const was = entry({ startsAt: at(17), endsAt: at(21) });
    const filled = initialDrawerForm({ kind: "edit", booking: was });
    const wall = (start: number, end: number): { startsAt: string; endsAt: string } => {
      const { startsAt, endsAt } = initialDrawerForm({ kind: "edit", booking: entry({ startsAt: at(start), endsAt: at(end) }) });
      return { startsAt, endsAt };
    };
    const refusedWithout: string[] = [];
    let refused = 0;
    let saved = 0;
    for (const start of [16, 17, 18]) for (const end of [20, 21, 22]) for (const theirStart of [16, 17, 18]) for (const theirEnd of [20, 21, 22]) {
      const form = { ...filled, ...wall(start, end) };
      const result = formToUpdatePayload(form, was);
      if (!result.ok) throw new Error("The hours of this case can be saved");
      if (!result.changed) continue;
      const now = entry({ startsAt: at(theirStart), endsAt: at(theirEnd) });
      if (bookingFieldsChangedSinceSeen(shownFields(now), seenForSave(result.payload, was), result.payload).length === 0) {
        saved += 1;
        continue;
      }
      refused += 1;
      const rebased = rebaseDrawerForm(form, was, now);
      const stands = initialDrawerForm({ kind: "edit", booking: now });
      for (const field of ["startsAt", "endsAt"] as const) {
        const inField = rebased.form[field] === stands[field];
        if (inField === rebased.contested.includes(field)) refusedWithout.push(`${String(start)}-${String(end)} over ${String(theirStart)}-${String(theirEnd)}: ${field}`);
      }
    }
    expect(refusedWithout).toEqual([]);
    // 8 drafts over 9 saved versions. A draft of one hour (4) is refused over the 3 versions that changed that hour to
    // something else; a draft of both (4) over all but the version seen and the very same hours.
    expect({ refused, saved }).toEqual({ refused: 40, saved: 32 });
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

describe("one rule for both of the drawer's forms", () => {
  it("lets a field left as it was filled take the newer value, keeps a changed one, and contests only one changed differently on both sides", () => {
    expect(fieldOnNewerCopy("Doors at 18:00", "Doors at 18:00", "Doors at 18:30")).toBe("takes-newer");
    expect(fieldOnNewerCopy("Doors at 18:00 ", "Doors at 18:00", "Doors at 18:30")).toBe("takes-newer");
    expect(fieldOnNewerCopy("Cake", "Doors at 18:00", "Doors at 18:00")).toBe("keeps-draft");
    expect(fieldOnNewerCopy("Cake", "Doors at 18:00", "Cake")).toBe("keeps-draft");
    expect(fieldOnNewerCopy("Cake", "Doors at 18:00", "Doors at 18:30")).toBe("contested");
    expect(fieldOnNewerCopy(true, false, false)).toBe("keeps-draft");
  });

  it("brings the question that makes interest only provisional up to date by that rule, and carries what was written in it", () => {
    const interest = entry({ kind: "prospect", state: "prospect", rank: null });
    const filled = initialPromotionForm(interest, 2);
    const asked = { ...filled, nextAction: "Call on Monday.", nextActionDueAt: "2026-07-26T09:00" };
    const now = { ...interest, decisionAt: "2026-08-05T11:00:00.000Z", nextAction: "Call on Wednesday." };
    const newer = initialPromotionForm(now, 2);
    const rebased = rebasePromotionForm(asked, filled, newer, now);
    expect(rebased.form).toEqual({ ...newer, nextAction: "Call on Monday.", nextActionDueAt: "2026-07-26T09:00" });
    expect(rebased.contested).toEqual(["nextAction"]);
    expect(promotionDraft(asked, filled)).toEqual({ nextAction: "Call on Monday.", nextActionDueAt: "2026-07-26T09:00" });
  });
});

describe("what the edit form sends", () => {
  it("sends no time the person left, though it is stored with seconds", () => {
    const original = entry({ startsAt: "2026-09-19T17:00:30.000Z" });
    const result = formToUpdatePayload({ ...initialDrawerForm({ kind: "edit", booking: original }), notes: "Cake" }, original);
    expect(result.ok && result.payload).toEqual({ notes: "Cake" });
  });

  it("sends no note the person left, though it is stored with spaces around it", () => {
    const original = entry({ notes: " Doors at 18:00\n" });
    const result = formToUpdatePayload({ ...initialDrawerForm({ kind: "edit", booking: original }), title: "Guild breakfast" }, original);
    expect(result.ok && result.payload).toEqual({ title: "Guild breakfast" });
  });

  it("sends no time the person left in the hour the clocks go back", () => {
    // 01:30 on Sunday 25 October 2026 comes twice on the venue's clock; this is the second.
    const original = entry({ startsAt: "2026-10-25T01:30:00.000Z", endsAt: "2026-10-25T03:00:00.000Z" });
    const result = formToUpdatePayload({ ...initialDrawerForm({ kind: "edit", booking: original }), title: "Guild breakfast" }, original);
    expect(result.ok && result.payload).toEqual({ title: "Guild breakfast" });
  });

  it("says that it must end after it starts when either time alone is moved past the other, and sends nothing", () => {
    const original = entry();
    const refused = { ok: false, fieldErrors: { endsAt: "It must end after it starts." } };
    const form = initialDrawerForm({ kind: "edit", booking: original });
    expect(formToUpdatePayload({ ...form, startsAt: form.endsAt }, original)).toEqual(refused);
    expect(formToUpdatePayload({ ...form, endsAt: form.startsAt }, original)).toEqual(refused);
    expect(formToUpdatePayload({ ...form, startsAt: form.endsAt, endsAt: form.startsAt }, original)).toEqual(refused);
  });

  it("sends none of a hold's details from a form that does not show them", () => {
    const original = entry({ kind: "ink", state: "ink", rank: null });
    const form = { ...initialDrawerForm({ kind: "edit", booking: original }), rank: "3", jointFlag: true, nextAction: "Call again.",
      title: "Guild dinner and dance" };
    const result = formToUpdatePayload(form, original);
    expect(result.ok && result.payload).toEqual({ title: "Guild dinner and dance" });
  });

  it("never says a hold's detail was changed elsewhere once the booking is confirmed and the form no longer shows it", () => {
    const was = entry();
    const now = entry({ kind: "ink", state: "ink", rank: null });
    const rebased = rebaseDrawerForm({ ...initialDrawerForm({ kind: "edit", booking: was }), rank: "3" }, was, now);
    expect(rebased.contested).toEqual([]);
    expect(rebased.form).toMatchObject({ kind: "ink", rank: "3" });
    expect(formToUpdatePayload(rebased.form, now)).toMatchObject({ ok: true, changed: false });
  });

  it("never contests or sends a time stored with seconds that the person never touched", () => {
    const was = entry({ startsAt: "2026-09-19T17:00:30.000Z" });
    const now = { ...was, notes: "Piper at 18:45" };
    const rebased = rebaseDrawerForm({ ...initialDrawerForm({ kind: "edit", booking: was }), notes: "Cake" }, was, now);
    expect(rebased.contested).toEqual(["notes"]);
    const result = formToUpdatePayload(rebased.form, now);
    expect(result.ok && result.payload).toEqual({ notes: "Cake" });
  });
});

describe("what the question and the form say once the booking has changed elsewhere", () => {
  it("never says an option the board only suggested was saved elsewhere", () => {
    const interest = entry({ kind: "prospect", state: "prospect", rank: null });
    const filled = initialPromotionForm(interest, 2);
    // Moved elsewhere, so the suggestion is now 3; the person had typed 4.
    const rebased = rebasePromotionForm({ ...filled, rank: "4" }, filled, initialPromotionForm(interest, 3), interest);
    expect(rebased.contested).toEqual([]);
    expect(rebased.form.rank).toBe("4");
  });

  it("names each detail the person wrote that the booking, confirmed elsewhere, no longer has", () => {
    const was = entry();
    const draft = { ...initialDrawerForm({ kind: "edit", booking: was }), rank: "3", nextAction: "Call again.", title: "Guild reception" };
    expect(draftsNoLongerShown(draft, was, "ink")).toEqual(["rank", "nextAction"]);
    expect(draftsNoLongerShown(draft, was, "hold")).toEqual([]);
  });

  // An ended booking takes no change at all, so nothing typed for it can be
  // sent: the drawer has every one of these to say.
  it("names everything the person wrote for a booking that has ended elsewhere, but not what it now says anyway", () => {
    const was = entry();
    const draft = { ...initialDrawerForm({ kind: "edit", booking: was }), title: "Guild reception", nextAction: "Call again.", notes: "Allergy at table 4." };
    expect(draftsOnEnded(draft, was, { ...was, status: "released", state: "released" })).toEqual(["title", "nextAction", "notes"]);
    expect(draftsOnEnded(draft, was, { ...was, status: "released", state: "released", title: "Guild reception" })).toEqual(["nextAction", "notes"]);
    expect(draftsOnEnded(initialDrawerForm({ kind: "edit", booking: was }), was, { ...was, status: "cancelled", state: "cancelled", title: "Renamed" })).toEqual([]);
  });
});
