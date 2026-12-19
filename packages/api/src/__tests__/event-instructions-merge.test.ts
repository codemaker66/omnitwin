import { describe, expect, it } from "vitest";
import { emptyDietarySummary, emptyEventInstructions, type EventInstructions } from "@omnitwin/types";
import { mergeInstructions, settledInstructions } from "../lib/event-instructions-merge.js";

// T-935: an Event details save is merged onto the instructions as stored now,
// from the copy its sheet opened with. A field the sheet left alone keeps
// what is stored; a field changed only on the sheet takes the sheet's value;
// a field changed on the sheet and elsewhere, differently, is a collision.

const OPENED: EventInstructions = {
  ...emptyEventInstructions(),
  specialInstructions: "Board arrives 18:45.",
  dayOfContact: { name: "Sarah", role: "Planner", phone: "+44 7700 900000", email: "" },
  dietary: { ...emptyDietarySummary(), vegetarian: 4, otherAllergies: "One guest: shellfish." },
};

function merged(result: ReturnType<typeof mergeInstructions>): EventInstructions {
  if (result.kind !== "merged") throw new Error(`expected a merge, got a collision in ${result.sections.join(", ")}`);
  return result.instructions;
}

describe("mergeInstructions", () => {
  it("keeps a change made elsewhere to a field the sheet left alone, and takes the sheet's own change", () => {
    const mine = { ...OPENED, accessNotes: "South door." };
    const current = { ...OPENED, specialInstructions: "Board arrives 18:30." };
    expect(merged(mergeInstructions(OPENED, mine, current))).toMatchObject({ specialInstructions: "Board arrives 18:30.", accessNotes: "South door." });
  });

  it("merges inside a block: one person's dietary count and another's allergy note both stay", () => {
    const mine = { ...OPENED, dietary: { ...OPENED.dietary!, otherAllergies: "One guest: shellfish. Two: sesame." } };
    const current = { ...OPENED, dietary: { ...OPENED.dietary!, vegan: 2 } };
    expect(merged(mergeInstructions(OPENED, mine, current)).dietary).toEqual({ ...emptyDietarySummary(), vegetarian: 4, vegan: 2, otherAllergies: "One guest: shellfish. Two: sesame." });
  });

  it("calls two different changes to the same field a collision, naming its section", () => {
    const mine = { ...OPENED, dietary: { ...OPENED.dietary!, otherAllergies: "Nuts." } };
    const current = { ...OPENED, specialInstructions: "Changed elsewhere.", dietary: { ...OPENED.dietary!, vegan: 2, otherAllergies: "Sesame." } };
    const result = mergeInstructions(OPENED, mine, current);
    if (result.kind !== "conflict") throw new Error("expected a collision");
    expect(result.sections).toEqual(["dietary"]);
    // The copy to save over it from holds what is stored there now, and nothing else of it.
    expect(result.baseToOverwrite).toEqual({ ...OPENED, dietary: { ...OPENED.dietary!, otherAllergies: "Sesame." } });
    // Saved from that copy, the sheet's note goes there and the other changes made elsewhere stay.
    expect(merged(mergeInstructions(result.baseToOverwrite, mine, current))).toEqual({ ...current, dietary: { ...current.dietary!, otherAllergies: "Nuts." } });
  });

  it("does not call the same change made in both places a collision", () => {
    const mine = { ...OPENED, accessNotes: "Side door." };
    expect(merged(mergeInstructions(OPENED, mine, mine))).toEqual(mine);
  });

  it("treats a block added, removed or replaced whole as one value", () => {
    const removed = { ...OPENED, dayOfContact: null };
    const phoneChanged = { ...OPENED, dayOfContact: { ...OPENED.dayOfContact!, phone: "+44 7700 900111" } };
    const removal = mergeInstructions(OPENED, removed, phoneChanged);
    expect(removal.kind === "conflict" ? removal.sections : []).toEqual(["dayOfContact"]);

    const empty = emptyEventInstructions();
    const added = mergeInstructions(empty, { ...empty, accessibility: { hearingLoopRequired: true, hearingLoopZone: null, wheelchairSpaces: 0, stepFreeRouteRequired: false, signLanguageInterpreter: false, largePrintProgrammes: 0, notes: "" } },
      { ...empty, accessibility: { hearingLoopRequired: false, hearingLoopZone: null, wheelchairSpaces: 2, stepFreeRouteRequired: false, signLanguageInterpreter: false, largePrintProgrammes: 0, notes: "" } });
    expect(added.kind === "conflict" ? added.sections : []).toEqual(["accessibility"]);

    const deadline = { phase: "furniture", deadline: "2026-06-15T14:30:00.000Z", reason: "" } as const;
    const lists = mergeInstructions(OPENED, { ...OPENED, phaseDeadlines: [deadline] }, { ...OPENED, phaseDeadlines: [{ ...deadline, reason: "AV check" }] });
    expect(lists.kind === "conflict" ? lists.sections : []).toEqual(["phaseDeadlines"]);
  });

  it("names every collided section in the sheet's order", () => {
    const mine = { ...OPENED, specialInstructions: "Mine.", accessNotes: "Mine.", dietary: { ...OPENED.dietary!, otherAllergies: "Mine." } };
    const current = { ...OPENED, specialInstructions: "Theirs.", accessNotes: "Theirs.", dietary: { ...OPENED.dietary!, otherAllergies: "Theirs." } };
    const result = mergeInstructions(OPENED, mine, current);
    expect(result.kind === "conflict" ? result.sections : []).toEqual(["specialInstructions", "accessNotes", "dietary"]);
  });

  it("does not take an empty Martyn's Law record for a change", () => {
    const opened = { ...OPENED, protectedPremises: {} };
    const mine = { ...opened, specialInstructions: "Mine." };
    const current = { ...OPENED, protectedPremises: { responsiblePerson: "  The venue  " } };
    expect(merged(mergeInstructions(opened, mine, current))).toMatchObject({ specialInstructions: "Mine.", protectedPremises: { responsiblePerson: "The venue" } });
  });
});

describe("settledInstructions", () => {
  it("holds an older record with the defaults the sheet opens it with, so its missing keys are no change", () => {
    const stored = settledInstructions({ specialInstructions: "Older note." });
    expect(stored).toEqual({ ...emptyEventInstructions(), specialInstructions: "Older note." });
    const opened = { ...emptyEventInstructions(), specialInstructions: "Older note." };
    expect(merged(mergeInstructions(opened, { ...opened, accessNotes: "Side door." }, stored))).toMatchObject({ specialInstructions: "Older note.", accessNotes: "Side door." });
  });

  it("holds nothing stored, or a value that does not read as instructions, as the empty set", () => {
    expect(settledInstructions(undefined)).toEqual(emptyEventInstructions());
    expect(settledInstructions({ phaseDeadlines: "not a list" })).toEqual(emptyEventInstructions());
  });
});
