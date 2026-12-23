import { describe, expect, it } from "vitest";
import {
  OPPORTUNITY_SEEN_FIELDS,
  OpportunitySeenSchema,
  UpdateOpportunitySchema,
  opportunityFieldsChangedSinceSeen,
  type OpportunitySeenField,
  type OpportunitySeenValue,
} from "../commercial-spine.js";

// ---------------------------------------------------------------------------
// What a person saw of a deal: a change names what was seen of exactly the
// fields it changes, and a field stored as neither what was seen nor what is
// being set was changed by someone else since.
// ---------------------------------------------------------------------------

const STORED: Record<OpportunitySeenField, OpportunitySeenValue> = {
  title: "Henderson wedding",
  clientAccountId: null,
  primaryContactId: null,
  sourceEnquiryId: null,
  eventType: "wedding",
  preferredDate: "2027-06-05",
  guestCount: 160,
  estimatedValueMinor: 1_840_000,
  currency: "GBP",
  nextAction: "Send the menus",
  nextActionDueAt: "2026-10-09T12:00:00.000Z",
};

describe("a deal's fields, as a person saw them", () => {
  it("names a field a colleague changed since, and none they left as it was seen", () => {
    expect(opportunityFieldsChangedSinceSeen(STORED, { nextAction: "Call the client" }, { nextAction: "Ask for numbers" }))
      .toEqual(["nextAction"]);
    expect(opportunityFieldsChangedSinceSeen(STORED, { nextAction: "Send the menus" }, { nextAction: "Ask for numbers" }))
      .toEqual([]);
  });

  it("lets a change through when the colleague set what this change sets", () => {
    expect(opportunityFieldsChangedSinceSeen(STORED, { estimatedValueMinor: 1_000_000 }, { estimatedValueMinor: 1_840_000 }))
      .toEqual([]);
  });

  it("reads a due moment by the instant it names, and tells a cleared one from a set one", () => {
    expect(opportunityFieldsChangedSinceSeen(STORED, { nextActionDueAt: "2026-10-09T13:00:00+01:00" }, { nextActionDueAt: null }))
      .toEqual([]);
    expect(opportunityFieldsChangedSinceSeen(STORED, { nextActionDueAt: null }, { nextActionDueAt: "2026-10-10T12:00:00.000Z" }))
      .toEqual(["nextActionDueAt"]);
    expect(opportunityFieldsChangedSinceSeen({ ...STORED, nextActionDueAt: null }, { nextActionDueAt: null }, { nextActionDueAt: "2026-10-10T12:00:00.000Z" }))
      .toEqual([]);
  });

  it("can be said of every field a change can name", () => {
    const changeable = Object.keys(UpdateOpportunitySchema.shape).filter((key) => !["stage", "note", "lostTo", "seen"].includes(key)).sort();
    expect([...OPPORTUNITY_SEEN_FIELDS].sort()).toEqual(changeable);
    expect(Object.keys(OpportunitySeenSchema.shape).sort()).toEqual(changeable);
  });

  it("takes what was seen of exactly the fields a change names", () => {
    expect(UpdateOpportunitySchema.safeParse({ nextAction: "Ask for numbers", seen: { nextAction: "Send the menus" } }).success).toBe(true);
    expect(UpdateOpportunitySchema.safeParse({ nextAction: "Ask for numbers", seen: {} }).success).toBe(false);
    expect(UpdateOpportunitySchema.safeParse({ nextAction: "Ask for numbers", seen: { estimatedValueMinor: 1 } }).success).toBe(false);
    expect(UpdateOpportunitySchema.safeParse({
      nextAction: "Ask for numbers", nextActionDueAt: null, seen: { nextAction: "Send the menus", nextActionDueAt: "2026-10-09T12:00:00.000Z" },
    }).success).toBe(true);
    // The stage itself is not a field a person says they saw: its own guard holds it.
    expect(UpdateOpportunitySchema.safeParse({ stage: "qualified", seen: { stage: "new" } }).success).toBe(false);
    // A change from a page from before says nothing, as before.
    expect(UpdateOpportunitySchema.safeParse({ nextAction: "Ask for numbers" }).success).toBe(true);
  });

  it("lets a move say what was seen of the step and its date it replaces, and of no other field it does not name", () => {
    const saw = { nextAction: "Send the menus", nextActionDueAt: "2026-10-09T12:00:00.000Z" };
    expect(UpdateOpportunitySchema.safeParse({ stage: "qualified", note: null, seen: saw }).success).toBe(true);
    // Either of the two alone, and a move that names its own step and says what it saw of both.
    expect(UpdateOpportunitySchema.safeParse({ stage: "qualified", seen: { nextAction: "Send the menus" } }).success).toBe(true);
    expect(UpdateOpportunitySchema.safeParse({ stage: "proposal_drafting", nextAction: "Draft it", seen: saw }).success).toBe(true);
    // Not of a field it neither names nor replaces.
    expect(UpdateOpportunitySchema.safeParse({ stage: "qualified", seen: { ...saw, estimatedValueMinor: 1_000 } }).success).toBe(false);
    // A change with no stage replaces no step or date but the ones it names.
    expect(UpdateOpportunitySchema.safeParse({ estimatedValueMinor: 1_000, seen: { estimatedValueMinor: 1, nextAction: "Send the menus" } }).success).toBe(false);
    // A field a move names is said of too.
    expect(UpdateOpportunitySchema.safeParse({ stage: "qualified", estimatedValueMinor: 1_000, seen: saw }).success).toBe(false);
  });

  it("compares the words exactly as they were shown, untrimmed", () => {
    const parsed = OpportunitySeenSchema.parse({ nextAction: "Send the menus " });
    expect(parsed.nextAction).toBe("Send the menus ");
  });
});
