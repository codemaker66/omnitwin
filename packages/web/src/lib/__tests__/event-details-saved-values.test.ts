import { describe, expect, it } from "vitest";
import {
  PROTECTION_PROCEDURES,
  emptyAccessibilityRequirements,
  emptyDietarySummary,
  emptyEventInstructions,
  type EventInstructions,
} from "@omnitwin/types";
import type { InstructionsCollision } from "../event-details-conflict.js";
import {
  cutWhereAlike,
  draftWithSaved,
  firstFewLines,
  openedWithSaved,
  placeInWords,
  savedFields,
  sectionTitlesOf,
  stillCollides,
  type SavedField,
} from "../event-details-saved-values.js";

// T-935: a refused save's collided values, in the sheet's own words and put
// into the sheet. Times are written as the sheet's own time fields show them,
// by the venue's clock (T-1016), whatever this device's says.

const at = (day: number, hour: number, minute = 0): string => new Date(Date.UTC(2026, 11, day, hour, minute)).toISOString();

const CONTACT = { name: "Sarah Reid", role: "Planner", phone: "+44 7700 900111", email: "sarah@example.test" };
const OPENED: EventInstructions = {
  ...emptyEventInstructions(),
  specialInstructions: "Board arriving at 18:45.",
  dayOfContact: CONTACT,
  accessNotes: "South door.",
  phaseDeadlines: [{ phase: "furniture", deadline: at(12, 16), reason: "" }],
  accessibility: { ...emptyAccessibilityRequirements(), wheelchairSpaces: 2 },
  dietary: { ...emptyDietarySummary(), vegetarian: 4, otherAllergies: "One guest: shellfish." },
  doorSchedule: { entries: [{ label: "Front door", events: [] }] },
  protectedPremises: { responsiblePerson: "The Trades House", notes: "Briefing in the saloon." },
};

/** One collided value as the notice shows it; the draft is the opening copy unless the case says otherwise. */
function shown(collision: InstructionsCollision, draft: EventInstructions = OPENED, opened: EventInstructions = OPENED, timeZone = "UTC"): SavedField {
  const [field] = savedFields([collision], opened, draft, draft, timeZone);
  if (field === undefined) throw new Error("nothing is shown");
  return field;
}
const inWords = (field: SavedField): string => `${field.title}${field.label === null ? "" : `, ${field.label}`}: ${field.words}`;

describe("a saved value in the sheet's words (T-935)", () => {
  it.each<[string, InstructionsCollision, string]>([
    ["text", { at: "specialInstructions", stored: "Board arriving at 18:30,\nside door." }, "Special instructions: Board arriving at 18:30,\nside door."],
    ["text that was removed", { at: "accessNotes", stored: "" }, "Access & load-in notes: Now empty"],
    ["another person as the contact", { at: "dayOfContact", stored: { name: "Tom Baird", role: "", phone: "0141 496 0000", email: "" } }, "Day-of contact: Tom Baird, 0141 496 0000"],
    ["a contact that was removed", { at: "dayOfContact", stored: null }, "Day-of contact: Now empty"],
    ["the contact's role", { at: "dayOfContact.role", stored: "Best man" }, "Day-of contact, Role: Best man"],
    ["the contact's phone", { at: "dayOfContact.phone", stored: "0141 496 0000" }, "Day-of contact, Phone: 0141 496 0000"],
    ["the contact's email, removed", { at: "dayOfContact.email", stored: "" }, "Day-of contact, Email: Now empty"],
    ["deadlines", {
      at: "phaseDeadlines",
      stored: [{ phase: "furniture", deadline: at(12, 15, 30), reason: "AV check" }, { phase: "final", deadline: at(12, 17), reason: "" }],
    }, "Phase deadlines: Furniture: Sat 12 Dec, 15:30 (AV check)\nFinal Touches: Sat 12 Dec, 17:00"],
    ["deadlines that were removed", { at: "phaseDeadlines", stored: [] }, "Phase deadlines: Now empty"],
    ["a box ticked", { at: "accessibility.hearingLoopRequired", stored: true }, "Accessibility, Hearing loop required: Yes"],
    ["a box not ticked", { at: "accessibility.signLanguageInterpreter", stored: false }, "Accessibility, Sign-language interpreter: No"],
    ["step-free access", { at: "accessibility.stepFreeRouteRequired", stored: true }, "Accessibility, Step-free access required: Yes"],
    ["the loop's zone", { at: "accessibility.hearingLoopZone", stored: "North wall" }, "Accessibility, Zone the loop should cover: North wall"],
    ["the loop's zone, removed", { at: "accessibility.hearingLoopZone", stored: null }, "Accessibility, Zone the loop should cover: Now empty"],
    ["wheelchair spaces", { at: "accessibility.wheelchairSpaces", stored: 0 }, "Accessibility, Wheelchair spaces: 0"],
    ["large-print programmes", { at: "accessibility.largePrintProgrammes", stored: 20 }, "Accessibility, Large-print programmes: 20"],
    ["accessibility notes", { at: "accessibility.notes", stored: "Assistance dog at table 3." }, "Accessibility, Notes: Assistance dog at table 3."],
    ["the whole of accessibility", {
      at: "accessibility", stored: { ...emptyAccessibilityRequirements(), hearingLoopRequired: true, hearingLoopZone: "Centre", wheelchairSpaces: 3 },
    }, "Accessibility: Hearing loop required: Yes\nZone the loop should cover: Centre\nWheelchair spaces: 3"],
    ["accessibility that was removed", { at: "accessibility", stored: null }, "Accessibility: Now empty"],
    ["a dietary count", { at: "dietary.glutenFree", stored: 6 }, "Dietary, Gluten-free: 6"],
    ["the allergy note", { at: "dietary.otherAllergies", stored: "Two guests: sesame, severe." }, "Dietary, Other allergies / notes: Two guests: sesame, severe."],
    ["the allergy note, removed at its date", { at: "dietary.otherAllergies", stored: "" }, "Dietary, Other allergies / notes: Now empty"],
    ["the whole of dietary", { at: "dietary", stored: { ...emptyDietarySummary(), vegan: 2, otherAllergies: "No nuts." } }, "Dietary: Vegan: 2\nOther allergies / notes: No nuts."],
    ["doors", {
      at: "doorSchedule.entries",
      stored: [
        { label: "Side door", events: [{ at: at(12, 17), kind: "open", note: "after VIP arrival" }, { at: at(12, 23, 30), kind: "lock", note: "" }] },
        { label: "Kitchen door", events: [] },
      ],
    }, "Door schedule: Side door: opens Sat 12 Dec, 17:00 (after VIP arrival); locks Sat 12 Dec, 23:30\nKitchen door: no times"],
    ["a door schedule that was removed", { at: "doorSchedule", stored: null }, "Door schedule: Now empty"],
    ["the responsible person", { at: "protectedPremises.responsiblePerson", stored: "Kirsty Boyd" }, "Martyn's Law readiness, Responsible person: Kirsty Boyd"],
    ["another lead on duty", { at: "protectedPremises.dutyLead", stored: { name: "Ewan Muir", role: "Duty manager" } }, "Martyn's Law readiness, Lead on duty: Ewan Muir, Duty manager"],
    ["the lead's role", { at: "protectedPremises.dutyLead.role", stored: "Head of security" }, "Martyn's Law readiness, Their role: Head of security"],
    ["a procedure briefed", { at: "protectedPremises.procedures.evacuation.briefed", stored: true }, "Martyn's Law readiness, Evacuation: Briefed"],
    ["a procedure not briefed", { at: "protectedPremises.procedures.lockdown.briefed", stored: false }, "Martyn's Law readiness, Lockdown: Not briefed"],
    // Absent is the sheet's own answer here, not a gap.
    ["a procedure back to not checked", { at: "protectedPremises.procedures.invacuation.briefed" }, "Martyn's Law readiness, Invacuation: Not checked"],
    ["a procedure's note", { at: "protectedPremises.procedures.communication.note", stored: "Plan C, page 4" }, "Martyn's Law readiness, Communication note or document reference: Plan C, page 4"],
    ["the briefing time", { at: "protectedPremises.briefingAt", stored: at(12, 17, 30) }, "Martyn's Law readiness, Team briefing time: Sat 12 Dec, 17:30"],
    ["the briefing time, removed", { at: "protectedPremises.briefingAt" }, "Martyn's Law readiness, Team briefing time: Now empty"],
    ["door supervision", { at: "protectedPremises.doorSupervision.arranged", stored: false }, "Martyn's Law readiness, Door supervision: Not arranged"],
    ["door supervision back to not set", { at: "protectedPremises.doorSupervision.arranged" }, "Martyn's Law readiness, Door supervision: Not set"],
    ["door supervision's note", { at: "protectedPremises.doorSupervision.note", stored: "Two at the front." }, "Martyn's Law readiness, Door supervision note: Two at the front."],
    ["its notes", { at: "protectedPremises.notes", stored: "Briefing moved to the hall." }, "Martyn's Law readiness, Notes: Briefing moved to the hall."],
  ])("%s", (_kind, collision, words) => {
    expect(inWords(shown(collision))).toBe(words);
  });

  it.each<[string, InstructionsCollision, string]>([
    ["a place this page does not know", { at: "menuNotes", stored: { course: ["fish"] } }, "Another part of this sheet: Saved, but it can't be shown here."],
    ["a part of a section it does not know", { at: "dietary.pescatarian", stored: 3 }, "Dietary: Saved, but it can't be shown here."],
    ["a value of the wrong kind", { at: "dietary.vegan", stored: "three" }, "Dietary, Vegan: Saved, but it can't be shown here."],
    ["a list that does not read", { at: "phaseDeadlines", stored: [{ phase: "decor", deadline: "soon" }] }, "Phase deadlines: Saved, but it can't be shown here."],
  ])("never shows a raw key or value: %s", (_kind, collision, words) => {
    expect(inWords(shown(collision))).toBe(words);
  });

  it("lists the values in the sheet's order, whatever order the refusal names them in, and one it does not know last", () => {
    const fields = savedFields([
      { at: "menuNotes", stored: 1 }, { at: "protectedPremises.notes", stored: "x" }, { at: "dietary.otherAllergies", stored: "x" },
      { at: "dietary.vegan", stored: 1 }, { at: "specialInstructions", stored: "x" },
    ], OPENED, OPENED, OPENED, "UTC");
    expect(fields.map((field) => field.at)).toEqual(["specialInstructions", "dietary.vegan", "dietary.otherAllergies", "protectedPremises.notes", "menuNotes"]);
    expect(sectionTitlesOf(fields)).toEqual(["Special instructions", "Dietary", "Martyn's Law readiness", "Another part of this sheet"]);
  });

  it.each<[string, InstructionsCollision, EventInstructions, string | null]>([
    ["a whole list", { at: "phaseDeadlines", stored: [{ phase: "final", deadline: at(12, 17), reason: "" }] }, OPENED, "Either answer replaces the whole list. The two are not combined."],
    ["a whole list of doors", { at: "doorSchedule.entries", stored: [{ label: "Side door", events: [] }] }, OPENED, "Either answer replaces the whole list. The two are not combined."],
    ["a whole list, the person's emptied", { at: "phaseDeadlines", stored: [{ phase: "final", deadline: at(12, 17), reason: "" }] }, { ...OPENED, phaseDeadlines: [] }, "Yours is empty, so replacing this removes the whole list."],
    ["a whole list that was removed", { at: "phaseDeadlines", stored: [] }, OPENED, "Either answer replaces the whole list. The two are not combined."],
    ["a whole contact", { at: "dayOfContact", stored: { name: "Tom Baird", role: "", phone: "", email: "" } }, OPENED, "Either answer replaces the whole contact. The two are not combined."],
    ["a contact the person removed", { at: "dayOfContact", stored: { ...CONTACT, phone: "0141 496 0000" } }, { ...OPENED, dayOfContact: null }, "Yours is empty, so replacing this removes the whole contact."],
    ["a section the person removed", { at: "dietary", stored: { ...emptyDietarySummary(), vegan: 2 } }, { ...OPENED, dietary: null }, "Yours is empty, so replacing this removes the whole section."],
    ["words the person cleared", { at: "specialInstructions", stored: "Their text" }, { ...OPENED, specialInstructions: " " }, "Yours is empty, so replacing this clears it."],
    ["words for words", { at: "specialInstructions", stored: "Their text" }, OPENED, null],
    ["empty for empty", { at: "specialInstructions", stored: "" }, { ...OPENED, specialInstructions: "" }, null],
  ])("says what choosing does there: %s", (_kind, collision, draft, note) => {
    expect(shown(collision, draft).note).toBe(note);
  });
});

describe("a long saved value (T-935)", () => {
  it("is cut at a word to its first lines, and one only a little long is not cut", () => {
    const long = "The board arrives by the side door. ".repeat(12).trim();
    expect(firstFewLines(long)).toBe(`${"The board arrives by the side door. ".repeat(4)}The board…`);
    expect(firstFewLines("Word ".repeat(39).trim())).toBe("Word ".repeat(39).trim());
    expect(firstFewLines("One\nTwo\nThree\nFour")).toBe("One\nTwo\nThree\nFour");
    expect(firstFewLines("One\nTwo\nThree\nFour\nFive")).toBe("One\nTwo\nThree…");
    // The line a cut falls in goes too, when only a word or two of it would be left.
    expect(firstFewLines(`${"The board arrives by the side door. ".repeat(4).trim()}\nThe piper plays from the first landing as they come up.\nLast.`))
      .toBe(`${"The board arrives by the side door. ".repeat(4).trim()} …`);
    // A cut never leaves half a character, nor nothing at all of one long word.
    expect(firstFewLines(`${"x".repeat(159)}${"\u{1F3F0}".repeat(40)}`)).toBe(`${"x".repeat(159)}…`);
  });

  it("is cut beside the person's own where all that leaves out is the same in both", () => {
    const rest = "Two\nThree\nFour\nFive";
    expect(cutWhereAlike(`Theirs\n${rest}`, `Mine\n${rest}`)).toEqual({ saved: "Theirs\nTwo\nThree…", mine: "Mine\nTwo\nThree…" });
  });

  const PARAGRAPH = `${"The board arrives by the side door. ".repeat(4)}until about`;
  it.each<[string, string, string]>([
    ["the last line of each differs", "One\nTwo\nThree\nFour\nTheirs", "One\nTwo\nThree\nFour\nMine"],
    ["the saved one has a line more", "One\nTwo\nThree\nFour\nFive\nTheirs", "One\nTwo\nThree\nFour\nFive"],
    ["the person's own has a line more", "One\nTwo\nThree\nFour\nFive", "One\nTwo\nThree\nFour\nFive\nMine"],
    ["they differ in the word the cut falls in", `${PARAGRAPH} 19:30, when the front door opens for guests.`, `${PARAGRAPH} 19:45, when the front door opens for guests.`],
    ["the person has nothing there", "One\nTwo\nThree\nFour\nTheirs", ""],
    ["only the saved one is long", "One\nTwo\nThree\nFour\nTheirs", "Mine"],
    ["only the person's own is long", "Theirs", "One\nTwo\nThree\nFour\nMine"],
    ["neither is long", "Theirs", "Mine"],
  ])("is not cut where %s", (_where, saved, mine) => {
    expect(cutWhereAlike(saved, mine)).toBeNull();
  });
});

/** The two copies once the saved values are in the sheet. */
function taken(collisions: readonly InstructionsCollision[], opened: EventInstructions, draft: EventInstructions, refused = draft): { readonly opened: EventInstructions; readonly draft: EventInstructions } {
  const saved = openedWithSaved(collisions, opened, refused);
  if (saved === null) throw new Error("the saved values cannot be put in the sheet");
  return { opened: saved, draft: draftWithSaved(collisions, draft, saved) };
}

describe("the saved values put into the sheet (T-935)", () => {
  it("go into the collided fields of both copies, and leave everything else typed as the person's change", () => {
    const draft: EventInstructions = { ...OPENED, specialInstructions: "Piper at 18:40.", accessNotes: "Side door only.", dietary: { ...emptyDietarySummary(), vegetarian: 5, otherAllergies: "Mine" } };
    const after = taken([{ at: "specialInstructions", stored: "Theirs" }, { at: "dietary.otherAllergies", stored: "Two guests: sesame." }], OPENED, draft);
    expect(after.draft).toEqual({ ...draft, specialInstructions: "Theirs", dietary: { ...emptyDietarySummary(), vegetarian: 5, otherAllergies: "Two guests: sesame." } });
    expect(after.opened).toEqual({ ...OPENED, specialInstructions: "Theirs", dietary: { ...emptyDietarySummary(), vegetarian: 4, otherAllergies: "Two guests: sesame." } });
  });

  it("leave the two copies written alike when nothing else was typed, so the sheet has nothing to save", () => {
    const collisions: readonly InstructionsCollision[] = [
      { at: "dayOfContact.phone", stored: "0141 496 0000" }, { at: "phaseDeadlines", stored: [{ reason: "", deadline: at(12, 17), phase: "final" }] },
      { at: "protectedPremises.procedures.evacuation.briefed", stored: true },
    ];
    const draft: EventInstructions = {
      ...OPENED, dayOfContact: { ...CONTACT, phone: "999" }, phaseDeadlines: [],
      protectedPremises: { responsiblePerson: "The Trades House", notes: "Briefing in the saloon.", procedures: { evacuation: { briefed: false } } },
    };
    const after = taken(collisions, OPENED, draft);
    expect(after.draft).toEqual(after.opened);
    expect(after.draft.phaseDeadlines).toEqual([{ phase: "final", deadline: at(12, 17), reason: "" }]);
  });

  it("take out a value that was removed, and not what was typed beside it", () => {
    const opened: EventInstructions = { ...OPENED, protectedPremises: { notes: "Briefing in the saloon." } };
    const draft: EventInstructions = { ...opened, protectedPremises: { notes: "Mine", responsiblePerson: "Kirsty Boyd" } };
    const after = taken([{ at: "protectedPremises.notes" }], opened, draft);
    expect(after.draft.protectedPremises).toEqual({ responsiblePerson: "Kirsty Boyd" });
    expect(after.opened.protectedPremises).toBeUndefined();
  });

  it("keep a draft that could not be saved as it stands, its contact still without a name", () => {
    const draft: EventInstructions = { ...OPENED, specialInstructions: "Mine", dayOfContact: { name: "", role: "Best man", phone: "", email: "" } };
    expect(taken([{ at: "specialInstructions", stored: "Theirs" }], OPENED, draft, { ...OPENED, specialInstructions: "Mine" }).draft).toEqual({ ...draft, specialInstructions: "Theirs" });
  });

  it("go into a section both sides added, from how it looks when first added", () => {
    const opened: EventInstructions = { ...OPENED, dietary: null };
    const draft: EventInstructions = { ...opened, dietary: { ...emptyDietarySummary(), vegan: 3, otherAllergies: "Mine" } };
    const after = taken([{ at: "dietary.otherAllergies", stored: "Theirs" }], opened, draft);
    expect(after.opened.dietary).toEqual({ ...emptyDietarySummary(), otherAllergies: "Theirs" });
    expect(after.draft.dietary).toEqual({ ...emptyDietarySummary(), vegan: 3, otherAllergies: "Theirs" });
  });

  it("go into a contact both sides added under the name the refused save gave it, whatever name the sheet has now", () => {
    const opened: EventInstructions = { ...OPENED, dayOfContact: null };
    const refused: EventInstructions = { ...opened, dayOfContact: { ...CONTACT, phone: "999" } };
    const renamed: EventInstructions = { ...opened, dayOfContact: { ...CONTACT, name: "Sara Reid", phone: "999" } };
    const after = taken([{ at: "dayOfContact.phone", stored: "0141 496 0000" }], opened, renamed, refused);
    expect(after.opened.dayOfContact).toEqual({ name: "Sarah Reid", role: "", phone: "0141 496 0000", email: "" });
    expect(after.draft.dayOfContact).toEqual({ ...CONTACT, name: "Sara Reid", phone: "0141 496 0000" });
  });

  it("bring back whole a section the person has removed since, not a blank one with one value in it", () => {
    const after = taken([{ at: "dietary.otherAllergies", stored: "Theirs" }], OPENED, { ...OPENED, dietary: null });
    expect(after.draft.dietary).toEqual({ ...emptyDietarySummary(), vegetarian: 4, otherAllergies: "Theirs" });
  });

  it("put only the saved value into a Martyn's Law record the person has removed, as the API merges inside one: the parts they took out stay out", () => {
    const after = taken([{ at: "protectedPremises.notes", stored: "Theirs" }], OPENED, { ...OPENED, protectedPremises: undefined });
    expect(after.draft.protectedPremises).toEqual({ notes: "Theirs" });
    // Still the person's change, to be saved: the responsible person comes off the layout with the next save.
    expect(after.opened.protectedPremises).toEqual({ responsiblePerson: "The Trades House", notes: "Theirs" });
  });

  it("put back only the value itself where a part deeper in is not filled in, not the parts beside it the person took out", () => {
    const opened: EventInstructions = { ...OPENED, protectedPremises: { procedures: { evacuation: { briefed: true }, lockdown: { briefed: true } } } };
    const after = taken([{ at: "protectedPremises.procedures.evacuation.briefed", stored: false }], opened, { ...opened, protectedPremises: { notes: "Mine" } });
    expect(after.draft.protectedPremises).toEqual({ notes: "Mine", procedures: { evacuation: { briefed: false } } });
  });

  it("cannot go in where one does not read, or is in a place this page does not know", () => {
    expect(openedWithSaved([{ at: "specialInstructions", stored: "Theirs" }, { at: "dietary.vegan", stored: "three" }], OPENED, OPENED)).toBeNull();
    expect(openedWithSaved([{ at: "menuNotes", stored: "Fish" }], OPENED, OPENED)).toBeNull();
    expect(openedWithSaved([{ at: "dietary.pescatarian", stored: 3 }], OPENED, OPENED)).toBeNull();
  });
});

describe("the person's own value beside the saved one (T-935)", () => {
  it("is in the same words, and empty where they have nothing there", () => {
    const mine = { ...OPENED, specialInstructions: "Piper at 18:40", accessNotes: "" };
    expect(shown({ at: "specialInstructions", stored: "Theirs" }, mine).mine).toBe("Piper at 18:40");
    expect(shown({ at: "doorSchedule.entries", stored: [] }, mine).mine).toBe("Front door: no times");
    expect(shown({ at: "accessNotes", stored: "North door" }, mine)).toMatchObject({ mine: "", note: "Yours is empty, so replacing this clears it." });
    expect(shown({ at: "menuNotes", stored: "Fish" }, mine).mine).toBe("");
  });
});

describe("whether a collision still stands (T-935)", () => {
  const theirs: InstructionsCollision = { at: "dietary.otherAllergies", stored: "Theirs" };
  const noted = (otherAllergies: string): EventInstructions => ({ ...OPENED, dietary: { ...emptyDietarySummary(), vegetarian: 4, otherAllergies } });

  it("stands while the person's value differs from the opening one and from the saved one", () => {
    expect(stillCollides(theirs, OPENED, noted("Mine"))).toBe(true);
    expect(stillCollides(theirs, OPENED, noted("One guest: shellfish."))).toBe(false);
    expect(stillCollides(theirs, OPENED, noted("Theirs"))).toBe(false);
    // Typed as saved but for a space: the same words, so nothing is left to choose.
    expect(stillCollides(theirs, OPENED, noted("Theirs "))).toBe(false);
    expect(stillCollides(theirs, OPENED, { ...OPENED, dietary: null })).toBe(true);
  });

  it("goes by how a section looks when first added, where both sides added it", () => {
    const opened: EventInstructions = { ...OPENED, dietary: null };
    expect(stillCollides(theirs, opened, noted("Mine"))).toBe(true);
    expect(stillCollides(theirs, opened, noted(""))).toBe(false);
    expect(stillCollides(theirs, opened, opened)).toBe(false);
  });

  it("does not stand where the two read the same: a section emptied here and removed there, or put back but for a space", () => {
    // A colleague removed the section; the person, who had raised a count in it, has since emptied it.
    const removed: InstructionsCollision = { at: "dietary", stored: null };
    expect(stillCollides(removed, OPENED, noted("Mine"))).toBe(true);
    expect(stillCollides(removed, OPENED, { ...OPENED, dietary: emptyDietarySummary() })).toBe(false);
    // The other way about: removed here, and saved there with nothing in it.
    const emptied: InstructionsCollision = { at: "dietary", stored: emptyDietarySummary() };
    expect(stillCollides(emptied, OPENED, { ...OPENED, dietary: null })).toBe(false);
    // The note emptied there, and the whole section taken off here: nothing against nothing. Filled in there, it stands.
    expect(stillCollides({ at: "dietary.otherAllergies", stored: "" }, OPENED, { ...OPENED, dietary: null })).toBe(false);
    expect(stillCollides(theirs, OPENED, { ...OPENED, dietary: null })).toBe(true);
    // Set on lines by one of the two, the same words are drawn differently, and are two.
    expect(stillCollides({ at: "dietary.otherAllergies", stored: "Table 4: nuts.\nTable 6: sesame." }, OPENED, noted("Table 4: nuts. Table 6: sesame."))).toBe(true);
    // Put back as it opened, but for a space: the API keeps what is saved, and asks nobody.
    expect(stillCollides(theirs, OPENED, noted("One guest: shellfish. "))).toBe(false);
  });

  it("stands for a value that was removed, until the person removes theirs, and for a place this page does not know", () => {
    const gone: InstructionsCollision = { at: "protectedPremises.notes" };
    expect(stillCollides(gone, OPENED, { ...OPENED, protectedPremises: { notes: "Mine" } })).toBe(true);
    expect(stillCollides(gone, OPENED, { ...OPENED, protectedPremises: undefined })).toBe(false);
    expect(stillCollides({ at: "menuNotes", stored: "Fish" }, OPENED, OPENED)).toBe(true);
  });

  it("compares lists by what is in them", () => {
    const list: InstructionsCollision = { at: "phaseDeadlines", stored: [{ reason: "", phase: "final", deadline: at(12, 17) }] };
    expect(stillCollides(list, OPENED, { ...OPENED, phaseDeadlines: [{ phase: "final", deadline: at(12, 17), reason: "" }] })).toBe(false);
    expect(stillCollides(list, OPENED, { ...OPENED, phaseDeadlines: [{ phase: "final", deadline: at(12, 18), reason: "" }] })).toBe(true);
  });
});

it("has words for every procedure the sheet asks about", () => {
  for (const procedure of PROTECTION_PROCEDURES) expect(shown({ at: `protectedPremises.procedures.${procedure}.briefed`, stored: true }).words).toBe("Briefed");
});

describe("a place a refusal points at, as the sheet names it", () => {
  it("names a field by its section and its own label, and a section that is one field by its title", () => {
    expect(placeInWords(["dayOfContact", "email"])).toBe("Day-of contact, Email");
    expect(placeInWords(["dietary", "vegan"])).toBe("Dietary, Vegan");
    expect(placeInWords(["specialInstructions"])).toBe("Special instructions");
  });

  it("names a list by its title wherever inside it the place is", () => {
    expect(placeInWords(["doorSchedule", "entries", 1, "events", 0, "note"])).toBe("Door schedule");
    expect(placeInWords(["phaseDeadlines", 0, "reason"])).toBe("Phase deadlines");
  });

  it("names the section of a part it has no words for, and nothing outside the sheet", () => {
    expect(placeInWords(["accessibility", "somethingNew"])).toBe("Accessibility");
    expect(placeInWords(["runOrder", "items"])).toBeNull();
    expect(placeInWords([])).toBeNull();
  });
});
