import { appendFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EventInstructionsSchema, emptyDietarySummary, emptyEventInstructions, type EventInstructions } from "@omnitwin/types";
import { mergeInstructions, type InstructionsCollision } from "../../../../api/src/lib/event-instructions-merge.js";
import { normalizeForSave } from "../../components/editor/EventDetailsPanel.js";
import { openedAfterUnanswered } from "../event-details-unanswered-save.js";
import { draftWithSaved, openedWithSaved, stillCollides } from "../event-details-saved-values.js";

// Checks lab, measuring only: the sheet's own helpers against the API's own merge, where the two meet. Each case states
// what a person needs, or (marked "holds") a decision of the change that should stay as it is.

const OUT = process.env["LAB_OUT"] ?? process.env["PROBE_OUT"] ?? "";
const saw = (label: string, value: unknown): void => {
  if (OUT !== "") appendFileSync(`${OUT}/r3-logic-observed.txt`, `${label} ${JSON.stringify(value)}\n`, "utf8");
};
const json = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const read = (value: EventInstructions): EventInstructions => EventInstructionsSchema.parse(json(value));
/** The route's merge, through JSON as a request and a stored row are. */
const save = (base: EventInstructions, mine: EventInstructions, current: EventInstructions, told: readonly InstructionsCollision[] = []): ReturnType<typeof mergeInstructions> =>
  mergeInstructions(read(base), read(mine), read(current), json(told));
const refusedOver = (base: EventInstructions, mine: EventInstructions, current: EventInstructions): readonly InstructionsCollision[] => {
  const merge = save(base, mine, current);
  return merge.kind === "conflict" ? json(merge.collisions) : [];
};

const O: EventInstructions = { ...emptyEventInstructions(), specialInstructions: "Old text", accessNotes: "Old access" };

describe("r3 logic: the opening copy put right after a save with no answer", () => {
  it("L1 once asked about a colleague's change, the lost words typed again are a change to save or a collision still asked about", () => {
    const sent: EventInstructions = { ...O, specialInstructions: "Mine" };
    const held: EventInstructions = { ...O, specialInstructions: "Theirs" };
    // The lost save never landed; the person put the old words back; the layout is read before the next save.
    const checked = openedAfterUnanswered(O, sent, held, normalizeForSave(O));
    const base = checked?.opened ?? O;
    const collisions = refusedOver(base, O, held);
    expect(collisions).toEqual([{ at: "specialInstructions", stored: "Theirs" }]);
    // They type their own words again.
    const draft = normalizeForSave(sent);
    const stillAsked = collisions.some((one) => stillCollides(one, base, draft));
    const unsaved = JSON.stringify(draft) !== JSON.stringify(base);
    const next = save(base, draft, held);
    saw("L1", { openingCopy: base.specialInstructions, stillAsked, unsaved, layoutAfterASave: next.kind === "merged" ? next.instructions.specialInstructions : "refused" });
    expect(stillAsked || unsaved).toBe(true);
  });
});

describe("r3 logic: using what is saved", () => {
  it("L2 a Martyn's Law section the person removed after the refusal comes back whole, as the change says a removed section does", () => {
    const opened = read({ ...O, protectedPremises: { responsiblePerson: "Duty manager", notes: "Old" } });
    const sent = read({ ...opened, protectedPremises: { responsiblePerson: "Duty manager", notes: "Mine" } });
    const current = read({ ...opened, protectedPremises: { responsiblePerson: "Duty manager", notes: "Theirs" } });
    const collisions = refusedOver(opened, sent, current);
    const draft = normalizeForSave({ ...sent, protectedPremises: undefined });
    const saved = openedWithSaved(collisions, opened, sent);
    expect(saved).not.toBeNull();
    const taken = draftWithSaved(collisions, draft, saved ?? opened);
    const next = save(saved ?? opened, normalizeForSave(taken), current);
    saw("L2", { collisions, sectionInTheSheet: taken.protectedPremises ?? null, sectionInTheOpeningCopy: saved?.protectedPremises ?? null, layoutAfterTheNextSave: next.kind === "merged" ? next.instructions.protectedPremises ?? null : "refused" });
    expect(taken.protectedPremises).toEqual(saved?.protectedPremises);
  });

  it("L2b (control) a dietary section removed after the refusal does come back whole", () => {
    const opened = read({ ...O, dietary: { ...emptyDietarySummary(), vegan: 2, otherAllergies: "Old" } });
    const sent = read({ ...opened, dietary: { ...emptyDietarySummary(), vegan: 2, otherAllergies: "Mine" } });
    const current = read({ ...opened, dietary: { ...emptyDietarySummary(), vegan: 2, otherAllergies: "Theirs" } });
    const collisions = refusedOver(opened, sent, current);
    const saved = openedWithSaved(collisions, opened, sent);
    const taken = draftWithSaved(collisions, normalizeForSave({ ...sent, dietary: null }), saved ?? opened);
    saw("L2b", { collisions, sectionInTheSheet: taken.dietary });
    expect(taken.dietary).toEqual(saved?.dietary);
  });

  it("L3 (holds) the copy to save from takes the saved value only where the draft still collides: a field put back keeps the colleague's words", () => {
    const sent: EventInstructions = { ...O, specialInstructions: "Mine", accessNotes: "My access" };
    const current: EventInstructions = { ...O, specialInstructions: "Theirs", accessNotes: "Their access" };
    const told = refusedOver(O, sent, current);
    expect(told.map(({ at }) => at).sort()).toEqual(["accessNotes", "specialInstructions"]);
    // The access note is put back as it opened; "Use what is saved" is then about Special instructions alone.
    const draft: EventInstructions = { ...sent, accessNotes: "Old access" };
    const standing = told.filter((one) => stillCollides(one, O, normalizeForSave(draft)));
    expect(standing.map(({ at }) => at)).toEqual(["specialInstructions"]);
    const copy = openedWithSaved(standing, O, sent) ?? O;
    const after = save(copy, normalizeForSave(draftWithSaved(standing, draft, copy)), current);
    // Had the copy been made from every collision the person was told of, the put-back words would go over the colleague's, unasked.
    const wide = openedWithSaved(told, O, sent) ?? O;
    const afterWide = save(wide, normalizeForSave(draftWithSaved(standing, draft, wide)), current);
    saw("L3", {
      asTheChangeDoes: after.kind === "merged" ? after.instructions.accessNotes : "refused",
      fromEveryCollision: afterWide.kind === "merged" ? afterWide.instructions.accessNotes : "refused",
    });
    expect(after.kind === "merged" ? after.instructions.accessNotes : "refused").toBe("Their access");
  });

  it("L4 (holds) a value the colleague removed is taken out, and a section they removed goes, and neither is written by the next save", () => {
    const opened = read({ ...O, dietary: { ...emptyDietarySummary(), vegan: 2 }, protectedPremises: { dutyLead: { name: "Ewan Muir", role: "Duty manager" }, notes: "Keep" } });
    const sent = read({ ...opened, dietary: { ...emptyDietarySummary(), vegan: 4 }, protectedPremises: { dutyLead: { name: "Tom Baird", role: "Duty manager" }, notes: "Keep" } });
    const current = read({ ...opened, dietary: null, protectedPremises: { notes: "Keep" } });
    const collisions = refusedOver(opened, sent, current);
    const saved = openedWithSaved(collisions, opened, sent);
    const taken = saved === null ? null : draftWithSaved(collisions, sent, saved);
    const next = saved === null || taken === null ? null : save(saved, normalizeForSave(taken), current);
    saw("L4", { collisions, canGoInAlone: saved !== null, dietaryInTheSheet: taken?.dietary ?? null, leadInTheSheet: taken?.protectedPremises?.dutyLead ?? null, next: next?.kind ?? null });
    expect(collisions.map(({ at }) => at).sort()).toEqual(["dietary", "protectedPremises.dutyLead"]);
    expect(saved).not.toBeNull();
    expect(taken?.dietary).toBeNull();
    expect(taken?.protectedPremises?.dutyLead).toBeUndefined();
    expect(next?.kind === "merged" ? json(next.instructions) : null).toEqual(json(read(current)));
  });
});
