import { describe, expect, it } from "vitest";
import {
  EventInstructionsSchema, HallkeeperSheetV2Schema, ProposalVersionPayloadSchema, PROPOSAL_VERSION_PAYLOAD_SCHEMA_VERSION, SETUP_PHASES,
  emptyDietarySummary, emptyEventInstructions, type EventInstructions, type HallkeeperSheetV2, type ProposalVersionPayload,
} from "@omnitwin/types";
import { readableProposalVersion, readableSheet, withReadableEventDetails } from "../services/people-erasure-documents.js";
import { deepWithoutNames, namesToErase, withoutNames } from "../services/people-erasure-text.js";
import { PRICE, THREE_PAYMENTS } from "./helpers/agreed-payments.js";
import { QUOTE_VAT_ADDED, QUOTE_VAT_INCLUDED } from "./helpers/quote-with-vat.js";

// ---------------------------------------------------------------------------
// A document an erasure has reworded can still be read by the page that reads
// it (T-993). "Erased" is a character longer than "Li Na": a text that was at
// its field's length comes out over it, and one such text made the whole
// document unreadable. Each text here is written at the very length its schema
// allows, with her name in it.
// ---------------------------------------------------------------------------

const NAME = "Li Na";
const names = namesToErase([NAME]);
/** A text of exactly this many characters that begins with her name. */
const filled = (length: number): string => `${NAME} ${"x".repeat(length - NAME.length - 1)}`;
/** What is left of it: reworded, and cut to the length it had. */
const cut = (length: number): string => (withoutNames(filled(length), names) ?? "").slice(0, length);

const DETAILS: EventInstructions = EventInstructionsSchema.parse({
  ...emptyEventInstructions(),
  specialInstructions: filled(4000),
  dayOfContact: { name: "Anna Reid", role: filled(120), phone: "0141 496 0000", email: "anna@example.test" },
  phaseDeadlines: [{ phase: SETUP_PHASES[0], deadline: "2027-01-01T10:00:00.000Z", reason: filled(200) }],
  accessNotes: filled(1500),
  dietary: { ...emptyDietarySummary(), vegetarian: 4, otherAllergies: "One guest, shellfish, severe." },
});
const DETAILS_AFTER: EventInstructions = {
  ...DETAILS, specialInstructions: cut(4000), accessNotes: cut(1500),
  dayOfContact: { name: "Anna Reid", role: cut(120), phone: "0141 496 0000", email: "anna@example.test" },
  phaseDeadlines: DETAILS.phaseDeadlines.map((one) => ({ ...one, reason: cut(200) })),
};

const SHEET: HallkeeperSheetV2 = HallkeeperSheetV2Schema.parse({
  config: { id: "11111111-1111-4111-8111-111111111111", name: `Dinner for ${NAME}`, guestCount: 40, layoutStyle: "dinner-rounds" },
  venue: { name: "TEST ONLY hall", address: "TEST ONLY street" }, space: { name: "TEST ONLY room", widthM: 10, lengthM: 21, heightM: 8 },
  timing: null, instructions: DETAILS,
  phases: [{ phase: SETUP_PHASES[0], zones: [{ zone: "Centre", rows: [{
    key: "table|centre|round|0", name: filled(200), category: "table", qty: 1, afterDepth: 0, isAccessory: false, notes: `${filled(500)} · ${filled(500)}`, positions: [], labels: [filled(80), "Table 9"],
    dressing: [{ part: "centrepiece", words: `Centrepiece: ${filled(80)}`, tables: 1, names: [filled(80)] }, { part: "chairs", words: `Chairs: ${filled(192)}`, tables: 1 }],
  }] }] }],
  totals: { entries: [], totalRows: 1, totalItems: 1 }, diagramUrl: null, webViewUrl: "https://example.test/hallkeeper", generatedAt: "2026-12-01T10:00:00.000Z",
  floorPlan: { coordinateSpace: "real_m_v1", outline: [{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 21 }], objects: [{
    objectId: "22222222-2222-4222-8222-222222222222", assetDefinitionId: "33333333-3333-4333-8333-333333333333", name: "Round", category: "table",
    x: 1, z: 1, rotationY: 0, scale: 1, widthM: 1.8, depthM: 1.8, collisionType: "cylinder", label: filled(80), note: filled(500),
  }] },
  approval: { version: 1, approvedAt: "2026-12-01T10:00:00.000Z", approverName: "TEST ONLY approver" },
});

const PROPOSAL: ProposalVersionPayload = ProposalVersionPayloadSchema.parse({
  schemaVersion: PROPOSAL_VERSION_PAYLOAD_SCHEMA_VERSION, title: filled(200), clientMessage: `For ${NAME}`, configurationId: null, layoutRevision: null, capacityNote: null,
  roomSummary: filled(1000), layoutSummary: filled(1000), packageSummary: [filled(300), "Coffee"],
  quote: { quoteId: null, currency: "GBP", subtotalMinor: 100, totalMinor: 100, lineItems: [{ description: `Dinner for ${NAME}`, quantity: 1, unitAmountMinor: 100, lineTotalMinor: 100 }] },
  facts: { eventDate: "2027-06-05", guestCount: 40, occasion: filled(200), roomName: "TEST ONLY room", roomSlug: "room" },
});

describe("Event details an erasure has reworded", () => {
  it("can still be opened, each text at its length, and everything else in them as it was", () => {
    const before = { instructions: DETAILS, eventKind: "wedding" };
    const reworded = deepWithoutNames(before, names);
    // The fault this is about: the plain rewording cannot be read as Event details at all.
    expect(EventInstructionsSchema.safeParse(reworded.instructions).success).toBe(false);
    expect(withReadableEventDetails(before, reworded)).toEqual({ instructions: DETAILS_AFTER, eventKind: "wedding" });
    expect(EventInstructionsSchema.parse(DETAILS_AFTER)).toEqual(DETAILS_AFTER);
    expect(DETAILS_AFTER.dietary?.otherAllergies).toBe("One guest, shellfish, severe.");
  });

  it("leave a contact's address blank when it is no longer one, and keep the contact", () => {
    const before = { instructions: { ...DETAILS, specialInstructions: "Doors at six." } };
    const after = { instructions: { ...before.instructions, dayOfContact: { ...DETAILS.dayOfContact, role: "Planner", email: "anna.Erased" }, accessNotes: "", phaseDeadlines: [] } };
    expect(EventInstructionsSchema.safeParse(after.instructions).success).toBe(false);
    expect(withReadableEventDetails(before, after as typeof before).instructions.dayOfContact).toEqual({ ...DETAILS.dayOfContact, role: "Planner", email: "" });
  });

  it("are the very same document when nothing in them outgrew its field, or when there are none", () => {
    const short = { instructions: { ...emptyEventInstructions(), specialInstructions: `${NAME} arrives at six.` } };
    const reworded = deepWithoutNames(short, names);
    expect(withReadableEventDetails(short, reworded)).toBe(reworded);
    const bare = { eventKind: "wedding" };
    expect(withReadableEventDetails(bare, bare)).toBe(bare);
    expect(withReadableEventDetails(null, null)).toBeNull();
  });

  it("that could not be read before are reworded and otherwise left as they are", () => {
    const damaged = { instructions: { specialInstructions: filled(4001), later: { note: `${NAME} said so` } } };
    const reworded = deepWithoutNames(damaged, names);
    expect(withReadableEventDetails(damaged, reworded)).toBe(reworded);
    expect(reworded.instructions.specialInstructions).toHaveLength(4002);
    expect(reworded.instructions.later.note).toBe("Erased said so");
  });

  it("lose one character for the one they gained, an emoji counted as one and never halved", () => {
    for (const rest of [`${"x".repeat(1493)}🎂`, "🎂".repeat(1494)]) {
      const before = { instructions: EventInstructionsSchema.parse({ ...emptyEventInstructions(), accessNotes: `${NAME} ${rest}` }) };
      expect(Array.from(before.instructions.accessNotes)).toHaveLength(1500);
      const after = withReadableEventDetails(before, deepWithoutNames(before, names));
      expect(after.instructions.accessNotes).toBe(`Erased ${Array.from(rest).slice(0, -1).join("")}`);
      expect(EventInstructionsSchema.parse(after.instructions)).toEqual(after.instructions);
    }
  });
});

describe("a sheet an erasure has reworded", () => {
  it("can still be opened by the hallkeeper: every text at its length, a row's gathered notes whole", () => {
    const reworded = deepWithoutNames(SHEET, names);
    expect(HallkeeperSheetV2Schema.safeParse(reworded).success).toBe(false);
    const after = readableSheet(SHEET, reworded);
    expect(HallkeeperSheetV2Schema.parse(after)).toEqual(after);
    expect(after.config.name).toBe("Dinner for Erased");
    expect(after.instructions).toEqual(DETAILS_AFTER);
    const row = after.phases[0]?.zones[0]?.rows[0];
    expect(row).toMatchObject({ name: cut(200), labels: [cut(80), "Table 9"], notes: withoutNames(`${filled(500)} · ${filled(500)}`, names) });
    // A typed centrepiece can hold a name, and a table can be called by one: the same words in both places.
    expect(row?.dressing).toEqual([
      { part: "centrepiece", words: `Centrepiece: Erased ${"x".repeat(74)}`, tables: 1, names: [cut(80)] }, { part: "chairs", words: `Chairs: Erased ${"x".repeat(185)}`, tables: 1 },
    ]);
    expect(after.floorPlan?.objects[0]).toMatchObject({ label: cut(80), note: cut(500) });
    expect(after.approval).toEqual(SHEET.approval);
  });

  it("frozen before it was approved is put right too, and is given no stamp", () => {
    const { approval: _stamp, ...unapproved } = SHEET;
    const after = readableSheet(unapproved, deepWithoutNames(unapproved, names));
    expect("approval" in after).toBe(false);
    expect(HallkeeperSheetV2Schema.safeParse({ ...after, approval: null }).success).toBe(true);
  });
});

describe("a proposal version an erasure has reworded", () => {
  it("can still be shown: every text at its length", () => {
    const reworded = deepWithoutNames(PROPOSAL, names);
    expect(ProposalVersionPayloadSchema.safeParse(reworded).success).toBe(false);
    const after = readableProposalVersion(PROPOSAL, reworded);
    expect(ProposalVersionPayloadSchema.parse(after)).toEqual({
      ...PROPOSAL, title: cut(200), clientMessage: "For Erased", roomSummary: cut(1000), layoutSummary: cut(1000), packageSummary: [cut(300), "Coffee"],
      quote: { ...PROPOSAL.quote, lineItems: [{ description: "Dinner for Erased", quantity: 1, unitAmountMinor: 100, lineTotalMinor: 100 }] },
      facts: { ...PROPOSAL.facts, occasion: cut(200) },
    });
  });

  it("keeps every figure of its VAT", () => {
    for (const quote of [QUOTE_VAT_INCLUDED, QUOTE_VAT_ADDED]) {
      const [room, ...others] = quote.lineItems;
      if (room === undefined) throw new Error("the quote has no lines");
      const named = ProposalVersionPayloadSchema.parse({ ...PROPOSAL, quote: { ...quote, lineItems: [{ ...room, description: `Room for ${NAME}` }, ...others] } });
      const after = readableProposalVersion(named, deepWithoutNames(named, names));
      expect(ProposalVersionPayloadSchema.parse(after).quote).toEqual({ ...quote, lineItems: [{ ...room, description: "Room for Erased" }, ...others] });
    }
  });

  it("keeps every word and figure of when it is to be paid, whoever is erased", () => {
    // People whose names hold the words that a payment is stored in; and what is no full name is in no list.
    const people = ["Ada Rest", "Percent Rest", "Rest", "Acceptance Date", "Event Before", "rest", "percent"];
    for (const erased of [names, ...people.map((name) => namesToErase([name])), namesToErase(people)]) {
      const paid = ProposalVersionPayloadSchema.parse({ ...PROPOSAL, title: `Dinner for ${NAME} and Ada Rest`, quote: PRICE, schedule: THREE_PAYMENTS });
      const reworded = deepWithoutNames(paid, erased);
      expect(reworded.schedule).toEqual(THREE_PAYMENTS);
      expect(ProposalVersionPayloadSchema.parse(readableProposalVersion(paid, reworded)).schedule).toEqual(THREE_PAYMENTS);
    }
    const ada = deepWithoutNames({ title: "Dinner for Ada Rest", schedule: THREE_PAYMENTS }, namesToErase(["Ada Rest"]));
    expect(ada).toEqual({ title: "Dinner for Erased", schedule: THREE_PAYMENTS });
  });
});
