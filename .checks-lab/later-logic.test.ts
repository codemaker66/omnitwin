import { appendFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EventInstructionsSchema, emptyDietarySummary, emptyEventInstructions, type EventInstructions } from "@omnitwin/types";
import { mergeInstructions } from "../../../../api/src/lib/event-instructions-merge.js";
import { normalizeForSave } from "../../components/editor/EventDetailsPanel.js";
import { openedAfterUnanswered } from "../event-details-unanswered-save.js";
import { draftWithSaved, openedWithSaved, stillCollides } from "../event-details-saved-values.js";

// Checks lab, measuring only: the sheet's own helpers against the API's own merge, on the paths a person takes after
// a save with no answer and after using what is saved. Each case states what a person needs.

const OUT = process.env["LAB_OUT"] ?? process.env["PROBE_OUT"] ?? "";
const saw = (label: string, value: unknown): void => {
  if (OUT !== "") appendFileSync(`${OUT}/r3-logic-observed.txt`, `${label} ${JSON.stringify(value)}\n`, "utf8");
};
const json = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const read = (value: EventInstructions): EventInstructions => EventInstructionsSchema.parse(json(value));

const O: EventInstructions = { ...emptyEventInstructions(), specialInstructions: "Old text" };
const S: EventInstructions = { ...O, specialInstructions: "Mine" };
const H: EventInstructions = { ...O, specialInstructions: "Theirs" };

describe("the opening copy put right after a save with no answer (T-935)", () => {
  it("L1: after the refusal that follows, typing the lost words again is either still a collision or saved by the next save", () => {
    // The lost save never landed; a colleague wrote "Theirs"; the person put the old words back and saved.
    const checked = openedAfterUnanswered(O, S, H, normalizeForSave(O));
    expect(checked).not.toBeNull();
    const base = checked?.opened ?? O;
    const first = mergeInstructions(read(base), read(O), read(H));
    expect(first.kind).toBe("conflict");
    const collision = first.kind === "conflict" ? first.collisions[0] : undefined;
    expect(collision).toEqual({ at: "specialInstructions", stored: "Theirs" });
    // They type their own words again. The sheet's opening copy is still `base`.
    const draft = normalizeForSave(S);
    const asked = collision === undefined ? false : stillCollides(collision, base, draft);
    const unsaved = JSON.stringify(draft) !== JSON.stringify(base);
    const next = mergeInstructions(read(base), read(draft), read(H));
    saw("L1", { baseSpecial: base.specialInstructions, stillAsked: asked, unsaved, next: next.kind === "merged" ? next.instructions.specialInstructions : "conflict" });
    expect(asked || unsaved).toBe(true);
  });

  it("L2: (seen, not a need) with the opening words in the field after that refusal, the notice still stands", () => {
    const checked = openedAfterUnanswered(O, S, H, normalizeForSave(O));
    const base = checked?.opened ?? O;
    const asked = stillCollides({ at: "specialInstructions", stored: "Theirs" }, base, normalizeForSave(O));
    saw("L2", { baseSpecial: base.specialInstructions, stillAskedWithTheOpeningWords: asked });
    expect(asked).toBe(true);
  });
});

describe("using what is saved over a section removed since (T-935)", () => {
  it("M1: a Martyn's Law section the person removed after the refusal comes back whole, as a removed dietary section does", () => {
    const opened: EventInstructions = read({ ...emptyEventInstructions(), protectedPremises: { responsiblePerson: "Duty manager", notes: "Old" } });
    const sent: EventInstructions = read({ ...opened, protectedPremises: { responsiblePerson: "Duty manager", notes: "Mine" } });
    const current: EventInstructions = read({ ...opened, protectedPremises: { responsiblePerson: "Duty manager", notes: "Theirs" } });
    const refusal = mergeInstructions(opened, sent, current);
    expect(refusal.kind).toBe("conflict");
    const collisions = refusal.kind === "conflict" ? refusal.collisions : [];
    const draft = normalizeForSave({ ...sent, protectedPremises: undefined });
    const saved = openedWithSaved(collisions, opened, sent);
    expect(saved).not.toBeNull();
    const taken = draftWithSaved(collisions, draft, saved ?? opened);
    saw("M1", { collisions, sectionInTheSheet: taken.protectedPremises ?? null, sectionInTheOpeningCopy: saved?.protectedPremises ?? null });
    expect(taken.protectedPremises).toEqual(saved?.protectedPremises);
  });

  it("M2: (control) a dietary section the person removed after the refusal comes back whole", () => {
    const opened: EventInstructions = read({ ...emptyEventInstructions(), dietary: { ...emptyDietarySummary(), vegan: 2, otherAllergies: "Old" } });
    const sent: EventInstructions = read({ ...opened, dietary: { ...emptyDietarySummary(), vegan: 2, otherAllergies: "Mine" } });
    const current: EventInstructions = read({ ...opened, dietary: { ...emptyDietarySummary(), vegan: 2, otherAllergies: "Theirs" } });
    const refusal = mergeInstructions(opened, sent, current);
    const collisions = refusal.kind === "conflict" ? refusal.collisions : [];
    const draft = normalizeForSave({ ...sent, dietary: null });
    const saved = openedWithSaved(collisions, opened, sent);
    const taken = draftWithSaved(collisions, draft, saved ?? opened);
    saw("M2", { collisions, sectionInTheSheet: taken.dietary });
    expect(taken.dietary).toEqual(saved?.dietary);
  });
});
