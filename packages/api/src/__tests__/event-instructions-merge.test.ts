import { describe, expect, it } from "vitest";
import { emptyAccessibilityRequirements, emptyDietarySummary, emptyDoorSchedule, emptyEventInstructions, type EventInstructions } from "@omnitwin/types";
import { mergeInstructions, settledInstructions, unreadIn } from "../lib/event-instructions-merge.js";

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

type Merge = ReturnType<typeof mergeInstructions>;

function merged(result: Merge): EventInstructions {
  if (result.kind !== "merged") throw new Error(`expected a merge, got a collision in ${result.sections.join(", ")}`);
  return result.instructions;
}

function refused(result: Merge): Extract<Merge, { kind: "conflict" }> {
  if (result.kind !== "conflict") throw new Error("expected a collision");
  return result;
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
    const refusal = refused(mergeInstructions(OPENED, mine, current));
    expect(refusal.sections).toEqual(["dietary"]);
    expect(refusal.collisions).toEqual([{ at: "dietary.otherAllergies", stored: "Sesame." }]);
    // Chosen over what is stored there, the sheet's note goes there and the other changes made elsewhere stay.
    expect(merged(mergeInstructions(OPENED, mine, current, refusal.collisions))).toEqual({ ...current, dietary: { ...current.dietary, otherAllergies: "Nuts." } });
  });

  it("puts the sheet's values over a collision only while the layout holds what the person was told", () => {
    const mine = { ...OPENED, specialInstructions: "Mine." };
    const { collisions } = refused(mergeInstructions(OPENED, mine, { ...OPENED, specialInstructions: "Theirs." }));
    const since = { ...OPENED, specialInstructions: "Theirs, changed again." };
    expect(refused(mergeInstructions(OPENED, mine, since, collisions)).collisions).toEqual([{ at: "specialInstructions", stored: "Theirs, changed again." }]);
  });

  it("refuses again where the person was told of one collision and now has another, naming both", () => {
    const mine = { ...OPENED, specialInstructions: "Mine." };
    const current = { ...OPENED, specialInstructions: "Theirs.", accessNotes: "Their access note." };
    const first = refused(mergeInstructions(OPENED, mine, current));
    expect(first.sections).toEqual(["specialInstructions"]);
    const more = { ...mine, accessNotes: "My access note." };
    const second = refused(mergeInstructions(OPENED, more, current, first.collisions));
    expect(second.sections).toEqual(["specialInstructions", "accessNotes"]);
    // Told of both, one more save settles both.
    expect(merged(mergeInstructions(OPENED, more, current, second.collisions))).toEqual({ ...current, specialInstructions: "Mine.", accessNotes: "My access note." });
  });

  it("does not take a change the person has put back for theirs, when they save over the collision it made", () => {
    const current = { ...OPENED, specialInstructions: "Theirs." };
    const { collisions } = refused(mergeInstructions(OPENED, { ...OPENED, specialInstructions: "Mine." }, current));
    expect(merged(mergeInstructions(OPENED, { ...OPENED, accessNotes: "South door." }, current, collisions))).toEqual({ ...current, accessNotes: "South door." });
  });

  it("does not call the same change made in both places a collision", () => {
    const mine = { ...OPENED, accessNotes: "Side door." };
    expect(merged(mergeInstructions(OPENED, mine, mine))).toEqual(mine);
  });

  const doors = (note: string): EventInstructions["doorSchedule"] => ({ entries: [{ label: "Side door", events: [{ kind: "open", at: "2027-03-12T15:00:00.000Z", note }] }] });

  it.each<{ what: string; opened: Partial<EventInstructions>; mine: Partial<EventInstructions>; theirs: Partial<EventInstructions> }>([
    { what: "a space after the same words", opened: {}, mine: { specialInstructions: "Doors at 7. " }, theirs: { specialInstructions: "Doors at 7." } },
    { what: "two spaces between the same words, a line break after them", opened: {}, mine: { specialInstructions: "Doors at 7.  Band at 8." }, theirs: { specialInstructions: "Doors at 7. Band at 8.\n" } },
    { what: "a space in the note of a door", opened: { doorSchedule: doors("") }, mine: { doorSchedule: doors("Ramp ") }, theirs: { doorSchedule: doors("Ramp") } },
    { what: "a section's only count put back to 0 here, the section taken off there", opened: {}, mine: { dietary: { ...emptyDietarySummary(), otherAllergies: "" } }, theirs: { dietary: null } },
    { what: "the section taken off here, its only count put back to 0 there", opened: {}, mine: { dietary: null }, theirs: { dietary: { ...emptyDietarySummary(), otherAllergies: "" } } },
    { what: "the last door taken off here, the whole schedule there", opened: { doorSchedule: doors("") }, mine: { doorSchedule: emptyDoorSchedule() }, theirs: { doorSchedule: null } },
  ])("asks nobody to choose between two values that read the same: $what", ({ opened, mine, theirs }) => {
    const base = { ...OPENED, ...opened };
    expect(merged(mergeInstructions(base, { ...base, ...mine }, { ...base, ...theirs }))).toMatchObject(mine);
  });

  it("still asks where the words differ, whatever their spaces, and names the value as it is stored", () => {
    const result = refused(mergeInstructions(OPENED, { ...OPENED, specialInstructions: "Doors at 7. " }, { ...OPENED, specialInstructions: "Doors at  8." }));
    expect(result.collisions).toEqual([{ at: "specialInstructions", stored: "Doors at  8." }]);
    // Two words run together are not the same words.
    expect(mergeInstructions(OPENED, { ...OPENED, specialInstructions: "Side door" }, { ...OPENED, specialInstructions: "Sidedoor" }).kind).toBe("conflict");
  });

  // The hallkeeper's screen, the PDF and the question itself draw line breaks: a paragraph put on lines reads differently.
  const PARAGRAPH = { ...OPENED, specialInstructions: "18:00 Doors 19:00 Dinner. No candles.", dietary: { ...emptyDietarySummary(), otherAllergies: "Table 4: nuts. Table 6: sesame." } };
  const LINES = "18:00 Doors\n19:00 Dinner.\nNo candles.";
  const NOTE_ON_LINES = { ...PARAGRAPH.dietary, otherAllergies: "Table 4: nuts.\nTable 6: sesame." };

  it("keeps line breaks that only one person put in, whoever it was, beside what the other changed elsewhere", () => {
    const lined = { ...PARAGRAPH, specialInstructions: LINES };
    const other = { ...PARAGRAPH, accessNotes: "South door." };
    for (const [mine, theirs] of [[lined, other], [other, lined]] as const) {
      expect(merged(mergeInstructions(PARAGRAPH, mine, theirs))).toMatchObject({ specialInstructions: LINES, accessNotes: "South door." });
    }
    // Inside one section as well.
    const note = { ...PARAGRAPH, dietary: NOTE_ON_LINES };
    const count = { ...PARAGRAPH, dietary: { ...PARAGRAPH.dietary, vegetarian: 6 } };
    for (const [mine, theirs] of [[note, count], [count, note]] as const) {
      expect(merged(mergeInstructions(PARAGRAPH, mine, theirs)).dietary).toEqual({ ...NOTE_ON_LINES, vegetarian: 6 });
    }
  });

  it("keeps every text as it was typed, to the space, where only one person touched it", () => {
    const spaced = { ...PARAGRAPH, specialInstructions: `${PARAGRAPH.specialInstructions} ` };
    const other = { ...PARAGRAPH, accessNotes: "South door." };
    for (const [mine, theirs] of [[spaced, other], [other, spaced]] as const) {
      expect(merged(mergeInstructions(PARAGRAPH, mine, theirs))).toMatchObject({ specialInstructions: spaced.specialInstructions, accessNotes: "South door." });
    }
    // Both typed the same access note, and the whole of the two sheets reads the same: a space there was put in by one alone.
    const both = { ...spaced, accessNotes: "South door." };
    expect(merged(mergeInstructions(PARAGRAPH, { ...PARAGRAPH, accessNotes: "South door. " }, both))).toMatchObject({ specialInstructions: spaced.specialInstructions, accessNotes: "South door. " });
  });

  it("asks where one person put a text on lines and the other changed its words, or both ended on the same words, set differently", () => {
    const lined = { ...PARAGRAPH, specialInstructions: LINES };
    const reworded = { ...PARAGRAPH, specialInstructions: "18:00 Doors 19:30 Dinner. No candles." };
    for (const [mine, theirs] of [[lined, reworded], [reworded, lined]] as const) {
      expect(refused(mergeInstructions(PARAGRAPH, mine, theirs)).collisions).toEqual([{ at: "specialInstructions", stored: theirs.specialInstructions }]);
    }
    const same = (specialInstructions: string): EventInstructions => ({ ...PARAGRAPH, specialInstructions });
    expect(mergeInstructions(PARAGRAPH, same("Doors 18:00. Bar 18:30."), same("Doors 18:00.\nBar 18:30.")).kind).toBe("conflict");
  });

  it("keeps a colleague's new words where the sheet only added a space to the old ones", () => {
    const current = { ...OPENED, specialInstructions: "Board arrives 18:30." };
    expect(merged(mergeInstructions(OPENED, { ...OPENED, specialInstructions: "Board arrives 18:45. " }, current)).specialInstructions).toBe("Board arrives 18:30.");
  });

  it("takes a contact whose name differs only by a space for the same person, and merges the rest part by part", () => {
    const contact = { name: "Sarah", role: "Planner", phone: "+44 7700 900000", email: "" };
    const mine = { ...OPENED, dayOfContact: { ...contact, name: "Sarah ", phone: "+44 7700 900111" } };
    const current = { ...OPENED, dayOfContact: { ...contact, email: "sarah@example.test" } };
    expect(merged(mergeInstructions(OPENED, mine, current)).dayOfContact).toMatchObject({ phone: "+44 7700 900111", email: "sarah@example.test" });
  });

  it("does not refuse a person's own choice again because what is stored has since gained only a space", () => {
    const mine = { ...OPENED, specialInstructions: "Mine" };
    const told = [{ at: "specialInstructions", stored: "Theirs" }];
    expect(merged(mergeInstructions(OPENED, mine, { ...OPENED, specialInstructions: "Theirs " }, told)).specialInstructions).toBe("Mine");
  });

  it("merges a block both people added from the block as the sheet first adds it", () => {
    const empty = emptyEventInstructions();
    const note = "One guest: peanuts, carries adrenaline.";
    // One adds dietary counts; the other adds the same block with an allergy note. Neither touched the other's.
    const count = { ...empty, dietary: { ...emptyDietarySummary(), vegan: 3 } };
    const noted = { ...empty, dietary: { ...emptyDietarySummary(), vegetarian: 12, otherAllergies: note } };
    expect(merged(mergeInstructions(empty, count, noted)).dietary).toEqual({ ...emptyDietarySummary(), vegan: 3, vegetarian: 12, otherAllergies: note });

    // A sheet filled in from a remembered note collides with the note alone: saved over it, the counts stay.
    const filled = { ...empty, dietary: { ...emptyDietarySummary(), otherAllergies: "Two guests: sesame." } };
    const refusal = refused(mergeInstructions(empty, filled, noted));
    expect(refusal.collisions).toEqual([{ at: "dietary.otherAllergies", stored: note }]);
    expect(merged(mergeInstructions(empty, filled, noted, refusal.collisions)).dietary).toEqual({ ...emptyDietarySummary(), vegetarian: 12, otherAllergies: "Two guests: sesame." });

    const loop = { ...empty, accessibility: { ...emptyAccessibilityRequirements(), hearingLoopRequired: true } };
    const spaces = { ...empty, accessibility: { ...emptyAccessibilityRequirements(), wheelchairSpaces: 2 }, doorSchedule: { entries: [{ label: "Side door", events: [] }] } };
    const both = merged(mergeInstructions(empty, { ...loop, doorSchedule: emptyDoorSchedule() }, spaces));
    expect(both.accessibility).toMatchObject({ hearingLoopRequired: true, wheelchairSpaces: 2 });
    expect(both.doorSchedule).toEqual(spaces.doorSchedule);

    const sarah = { name: "Sarah", role: "", phone: "", email: "" };
    expect(merged(mergeInstructions(empty, { ...empty, dayOfContact: { ...sarah, phone: "+44 7700 900111" } }, { ...empty, dayOfContact: { ...sarah, email: "sarah@example.test" } })).dayOfContact)
      .toEqual({ ...sarah, phone: "+44 7700 900111", email: "sarah@example.test" });
  });

  it("never puts one person's details under another's name", () => {
    const sarah = { name: "Sarah", role: "Planner", phone: "+44 7700 900000", email: "" };
    const tom = { name: "Tom", role: "Best man", phone: "+44 7700 900222", email: "" };
    const mine = { ...OPENED, dayOfContact: tom };
    const current = { ...OPENED, dayOfContact: { ...sarah, email: "sarah@example.test" } };
    const refusal = refused(mergeInstructions(OPENED, mine, current));
    expect(refusal.collisions).toEqual([{ at: "dayOfContact", stored: current.dayOfContact }]);
    expect(merged(mergeInstructions(OPENED, mine, current, refusal.collisions)).dayOfContact).toEqual(tom);
    // Two contacts added at once, and the Martyn's Law duty lead, are people too.
    const empty = emptyEventInstructions();
    expect(refused(mergeInstructions(empty, { ...empty, dayOfContact: { ...tom, role: "", phone: "" } }, { ...empty, dayOfContact: sarah })).collisions).toEqual([{ at: "dayOfContact", stored: sarah }]);
    const led = { ...empty, protectedPremises: { dutyLead: { name: "Ann" } } };
    expect(refused(mergeInstructions(led, { ...empty, protectedPremises: { dutyLead: { name: "Bea" } } }, { ...empty, protectedPremises: { dutyLead: { name: "Ann", role: "House manager" } } })).collisions)
      .toEqual([{ at: "protectedPremises.dutyLead", stored: { name: "Ann", role: "House manager" } }]);
  });

  it("settles a Martyn's Law collision with one save over it, and keeps an entry made elsewhere", () => {
    const empty = emptyEventInstructions();
    const opened = { ...empty, protectedPremises: { notes: "Plan v2" } };
    const mine = { ...empty, protectedPremises: { notes: "Plan v3", procedures: { evacuation: { briefed: true } } } };
    const current = { ...empty, protectedPremises: { responsiblePerson: "The venue", procedures: { lockdown: { briefed: true } } } };
    const refusal = refused(mergeInstructions(opened, mine, current));
    expect(refusal.collisions).toEqual([{ at: "protectedPremises.notes" }]);
    expect(merged(mergeInstructions(opened, mine, current, refusal.collisions)).protectedPremises)
      .toEqual({ responsiblePerson: "The venue", notes: "Plan v3", procedures: { evacuation: { briefed: true }, lockdown: { briefed: true } } });
  });

  it("treats a block removed whole, and a list, as one value", () => {
    const removed = { ...OPENED, dayOfContact: null };
    const phoneChanged = { ...OPENED, dayOfContact: { ...OPENED.dayOfContact!, phone: "+44 7700 900111" } };
    const removal = mergeInstructions(OPENED, removed, phoneChanged);
    expect(removal.kind === "conflict" ? removal.sections : []).toEqual(["dayOfContact"]);

    const deadline = { phase: "furniture", deadline: "2026-06-15T14:30:00.000Z", reason: "" } as const;
    const lists = mergeInstructions(OPENED, { ...OPENED, phaseDeadlines: [deadline] }, { ...OPENED, phaseDeadlines: [{ ...deadline, reason: "AV check" }] });
    expect(lists.kind === "conflict" ? lists.sections : []).toEqual(["phaseDeadlines"]);
  });

  it("names every collided section in the sheet's order", () => {
    const mine = { ...OPENED, specialInstructions: "Mine.", accessNotes: "Mine.", dietary: { ...OPENED.dietary!, otherAllergies: "Mine." } };
    const current = { ...OPENED, specialInstructions: "Theirs.", accessNotes: "Theirs.", dietary: { ...OPENED.dietary!, otherAllergies: "Theirs." } };
    // The copies' own keys in another order, as JSON may hold them.
    const { dietary, accessNotes, ...others } = OPENED;
    expect(refused(mergeInstructions({ dietary, accessNotes, ...others }, mine, current)).sections).toEqual(["specialInstructions", "accessNotes", "dietary"]);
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

// T-1016: a stored field that no longer reads (a person's erasure left some
// until T-993) is kept as it is stored. It used to make the whole stored set read as
// empty, and any save wrote over all of it, the guests' allergies included.
describe("a stored field that does not read as event details (T-1016)", () => {
  const TOO_LONG = "x".repeat(4001);
  const NO_ADDRESS = "anna.[name removed]";
  const HELD = {
    ...OPENED, specialInstructions: TOO_LONG,
    dayOfContact: { name: "Sarah", role: "Planner", phone: "+44 7700 900000", email: NO_ADDRESS },
  };
  // What a sheet that opened on it shows: the fields that read, and the two that do not left blank.
  const SHOWN: EventInstructions = { ...OPENED, specialInstructions: "" };
  const save = (base: EventInstructions, mine: EventInstructions, held: unknown = HELD, over: readonly { at: string; stored?: unknown }[] = []): Merge =>
    mergeInstructions(base, mine, settledInstructions(held), over, unreadIn(held));
  const stored = (result: Merge): unknown => {
    if (result.kind !== "merged") throw new Error(`expected a merge, got a collision in ${result.sections.join(", ")}`);
    return result.stored;
  };

  it("is left as it is stored by a save of another field, with everything else the layout holds", () => {
    expect(settledInstructions(HELD)).toEqual(SHOWN);
    expect(unreadIn(HELD)).toEqual([{ at: "specialInstructions", stored: TOO_LONG }, { at: "dayOfContact.email", stored: NO_ADDRESS }]);
    expect(stored(save(SHOWN, { ...SHOWN, accessNotes: "South door." }))).toEqual({ ...HELD, accessNotes: "South door." });
  });

  it("is left so by a sheet that opened before the field stopped reading, and by one that opened empty", () => {
    const before = { ...OPENED, specialInstructions: "Li Na arrives at six." };
    expect(stored(save(before, { ...before, accessNotes: "South door." }))).toEqual({ ...HELD, accessNotes: "South door." });
    const empty = emptyEventInstructions();
    expect(stored(save(empty, { ...empty, accessNotes: "South door." }))).toEqual({ ...HELD, accessNotes: "South door." });
  });

  it("is left so beside another field of its section, and under a contact's corrected name", () => {
    const contact = { name: "Sarah", role: "Planner", phone: "+44 7700 900000", email: "" };
    const corrected = { ...SHOWN, dayOfContact: { ...contact, name: "Sara", phone: "0141 552 2418" } };
    expect(stored(save(SHOWN, corrected))).toEqual({ ...HELD, dayOfContact: { ...HELD.dayOfContact, name: "Sara", phone: "0141 552 2418" } });
  });

  it("is written over only by a save that says it knows of it, and refuses any other", () => {
    const mine = { ...SHOWN, specialInstructions: "Board arrives 18:45." };
    expect(refused(save(SHOWN, mine)).collisions).toEqual([{ at: "specialInstructions", stored: TOO_LONG }]);
    expect(stored(save(SHOWN, mine, HELD, [{ at: "specialInstructions", stored: TOO_LONG }]))).toEqual({ ...HELD, specialInstructions: "Board arrives 18:45." });
    // It has changed since it was told of.
    expect(refused(save(SHOWN, mine, HELD, [{ at: "specialInstructions", stored: `${TOO_LONG}x` }])).sections).toEqual(["specialInstructions"]);
  });

  it("goes with its section when the person removes that, knowing of it", () => {
    const mine = { ...SHOWN, dayOfContact: null };
    expect(refused(save(SHOWN, mine)).collisions).toEqual([{ at: "dayOfContact", stored: HELD.dayOfContact }]);
    expect(stored(save(SHOWN, mine, HELD, [{ at: "dayOfContact", stored: HELD.dayOfContact }]))).toEqual({ ...HELD, dayOfContact: null });
  });

  it("is a whole list where one entry does not read, kept with a door or a deadline that does", () => {
    const deadline = { phase: "furniture", deadline: "2026-12-12T16:30:00.000Z", reason: "" };
    const held = { ...OPENED, phaseDeadlines: [deadline, { ...deadline, reason: "x".repeat(201) }], doorSchedule: { entries: [{ label: "", events: [] }] } };
    expect(unreadIn(held).map(({ at }) => at)).toEqual(["phaseDeadlines", "doorSchedule.entries"]);
    expect(stored(save(OPENED, { ...OPENED, accessNotes: "South door." }, held))).toEqual({ ...held, accessNotes: "South door." });
  });

  it("stays when the Martyn's Law record round it is changed or removed", () => {
    const held = { ...OPENED, protectedPremises: { responsiblePerson: "The Trades House", notes: "x".repeat(1501) } };
    const opened = settledInstructions(held);
    expect(opened.protectedPremises).toEqual({ responsiblePerson: "The Trades House" });
    expect(stored(save(opened, { ...opened, protectedPremises: { responsiblePerson: "The hirer" } }, held))).toEqual({ ...held, protectedPremises: { ...held.protectedPremises, responsiblePerson: "The hirer" } });
    expect(stored(save(opened, { ...opened, protectedPremises: undefined }, held))).toEqual({ ...held, protectedPremises: { notes: "x".repeat(1501) } });
  });
});
