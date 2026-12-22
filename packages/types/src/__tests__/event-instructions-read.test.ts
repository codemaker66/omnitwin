import { describe, expect, it } from "vitest";
import {
  EventInstructionsSchema,
  emptyAccessibilityRequirements,
  emptyDietarySummary,
  emptyEventInstructions,
  instructionsAsStored,
  readEventInstructions,
} from "../index.js";

// T-1016: stored event details are read field by field, so one that no longer
// reads costs nobody the rest.

const CONTACT = { name: "Sarah Reid", role: "Planner", phone: "0141 000 0000", email: "sarah@example.test" };
const FULL = {
  ...emptyEventInstructions(),
  specialInstructions: "Board arrives 18:45.",
  dayOfContact: CONTACT,
  accessNotes: "South door.",
  phaseDeadlines: [{ phase: "furniture", deadline: "2026-12-12T16:30:00.000Z", reason: "" }],
  accessibility: { ...emptyAccessibilityRequirements(), wheelchairSpaces: 2, notes: "BSL on stage left." },
  dietary: { ...emptyDietarySummary(), vegetarian: 4, otherAllergies: "One guest: shellfish." },
  doorSchedule: { entries: [{ label: "Side door", events: [{ at: "2026-12-12T17:00:00.000Z", kind: "open", note: "" }] }] },
  protectedPremises: { responsiblePerson: "The Trades House", dutyLead: { name: "Anna", role: "Duty manager" }, procedures: { evacuation: { briefed: true, note: "Card 4" } }, notes: "Bags checked." },
};
const long = (length: number): string => "x".repeat(length);

describe("readEventInstructions (T-1016)", () => {
  it("reads a set that is whole as the schema does, with nothing to name", () => {
    expect(readEventInstructions(FULL)).toEqual({ instructions: EventInstructionsSchema.parse(FULL), unread: [] });
    expect(readEventInstructions({ specialInstructions: "Older note." })).toEqual({ instructions: { ...emptyEventInstructions(), specialInstructions: "Older note." }, unread: [] });
  });

  it("is the empty set, with nothing to name, for a value that is no set of fields", () => {
    for (const value of [undefined, null, "text", 5, ["a"]]) expect(readEventInstructions(value)).toEqual({ instructions: emptyEventInstructions(), unread: [] });
  });

  it.each<[string, object, unknown, object]>([
    ["specialInstructions", { specialInstructions: long(4001) }, long(4001), { specialInstructions: "" }],
    ["accessNotes", { accessNotes: long(1501) }, long(1501), { accessNotes: "" }],
    ["dayOfContact.email", { dayOfContact: { ...CONTACT, email: "anna.Erased" } }, "anna.Erased", { dayOfContact: { ...CONTACT, email: "" } }],
    ["dayOfContact", { dayOfContact: { ...CONTACT, name: "" } }, { ...CONTACT, name: "" }, { dayOfContact: null }],
    ["dayOfContact", { dayOfContact: "Sarah" }, "Sarah", { dayOfContact: null }],
    ["phaseDeadlines", { phaseDeadlines: [...FULL.phaseDeadlines, { phase: "furniture", deadline: "2026-12-12T16:30:00.000Z", reason: long(201) }] },
      [...FULL.phaseDeadlines, { phase: "furniture", deadline: "2026-12-12T16:30:00.000Z", reason: long(201) }], { phaseDeadlines: [] }],
    ["accessibility.notes", { accessibility: { ...FULL.accessibility, notes: long(1001) } }, long(1001), { accessibility: { ...FULL.accessibility, notes: "" } }],
    ["dietary.otherAllergies", { dietary: { ...FULL.dietary, otherAllergies: long(1001) } }, long(1001), { dietary: { ...FULL.dietary, otherAllergies: "" } }],
    ["dietary.vegan", { dietary: { ...FULL.dietary, vegan: -1 } }, -1, { dietary: { ...FULL.dietary, vegan: 0 } }],
    ["doorSchedule.entries", { doorSchedule: { entries: [{ label: "", events: [] }] } }, [{ label: "", events: [] }], { doorSchedule: { entries: [] } }],
    ["protectedPremises.dutyLead", { protectedPremises: { ...FULL.protectedPremises, dutyLead: { name: long(121), role: "Duty manager" } } },
      { name: long(121), role: "Duty manager" }, { protectedPremises: { ...FULL.protectedPremises, dutyLead: undefined } }],
    ["protectedPremises.procedures.evacuation.note", { protectedPremises: { ...FULL.protectedPremises, procedures: { evacuation: { briefed: true, note: long(301) } } } },
      long(301), { protectedPremises: { ...FULL.protectedPremises, procedures: { evacuation: { briefed: true } } } }],
  ])("names %s where only that does not read, keeps what is stored there, and reads all the rest", (at, change, stored, read) => {
    const held = { ...FULL, ...change };
    expect(EventInstructionsSchema.safeParse(held).success).toBe(false);
    const result = readEventInstructions(held);
    expect(result.unread).toEqual([{ at, stored }]);
    expect(result.instructions).toEqual({ ...FULL, ...read });
    // Put back in its place, it is the set as it was stored.
    expect(instructionsAsStored(result.instructions, result.unread)).toEqual(held);
  });

  it("names each of several, in the order of the set", () => {
    const held = { ...FULL, dietary: { ...FULL.dietary, otherAllergies: long(1001) }, specialInstructions: long(4001) };
    expect(readEventInstructions(held).unread.map(({ at }) => at)).toEqual(["specialInstructions", "dietary.otherAllergies"]);
  });

  it("puts a field back into a section that the sheet holds as not added", () => {
    const alone = readEventInstructions({ dietary: { otherAllergies: long(1001) } });
    expect(instructionsAsStored({ ...alone.instructions, dietary: null }, alone.unread)["dietary"]).toEqual({ ...emptyDietarySummary(), otherAllergies: long(1001) });
  });
});
