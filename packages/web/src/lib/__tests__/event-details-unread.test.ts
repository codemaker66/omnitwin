import { describe, expect, it } from "vitest";
import { emptyDietarySummary, emptyEventInstructions, type EventInstructions } from "@omnitwin/types";
import { allergyNoteIn, detailsIn, detailsSaved } from "../event-details-conflict.js";
import { hidesWhatWasSent, unreadOutcome, unreadToReplace, unreadWords } from "../event-details-unread.js";

// T-1016: a layout's event details read field by field, and what saving does to
// a field that can't be shown.

const EMPTY = emptyEventInstructions();
const LONG = "x".repeat(4001);
const CONTACT = { name: "Anna Reid", role: "Planner", phone: "0141 000 0000", email: "" };
/** As the sheet holds a layout whose special instructions and contact email do not read. */
const OPENED: EventInstructions = { ...EMPTY, dayOfContact: CONTACT, dietary: { ...emptyDietarySummary(), vegetarian: 4 } };
const TEXT = { at: "specialInstructions", stored: LONG };
const EMAIL = { at: "dayOfContact.email", stored: "anna.Erased" };

describe("a layout's event details (T-1016)", () => {
  it("are what reads of them, with the fields that do not named", () => {
    const held = { ...OPENED, specialInstructions: LONG, dayOfContact: { ...CONTACT, email: "anna.Erased" } };
    expect(detailsIn({ instructions: held })).toEqual({ instructions: OPENED, unread: [TEXT, EMAIL] });
    // Something else in the metadata that does not read is not theirs.
    expect(detailsIn({ instructions: OPENED, eventKind: "gala" })).toEqual({ instructions: OPENED, unread: [] });
  });

  it("are none where none are saved, and not known where what is there is no set of them", () => {
    for (const metadata of [undefined, null, {}, { instructions: null }]) expect(detailsIn(metadata)).toBeUndefined();
    for (const metadata of ["text", [], { instructions: "text" }, { instructions: [] }]) expect(detailsIn(metadata)).toBeNull();
    expect(detailsSaved({ id: "cfg" })).toBeUndefined();
    expect(detailsSaved({ metadata: null })).toEqual({ instructions: EMPTY, unread: [] });
    expect(detailsSaved({ metadata: { instructions: 5 } })).toBeNull();
  });

  it("give up their allergy note only where it reads", () => {
    const dietary = { ...emptyDietarySummary(), otherAllergies: "Shellfish." };
    expect(allergyNoteIn({ instructions: { ...EMPTY, dietary, specialInstructions: LONG } })).toBe("Shellfish.");
    expect(allergyNoteIn({ instructions: { ...EMPTY, dietary: { ...dietary, otherAllergies: LONG } } })).toBeNull();
    expect(allergyNoteIn({ instructions: { ...EMPTY, dietary: "text" } })).toBeNull();
    expect(allergyNoteIn({ instructions: { ...EMPTY, dietary }, eventKind: "gala" })).toBeNull();
    expect(allergyNoteIn(null)).toBe("");
  });
});

describe("a field that can't be shown (T-1016)", () => {
  it("stays unless something is put in its place or its section is removed", () => {
    expect(unreadOutcome(TEXT, OPENED, OPENED)).toBe("kept");
    expect(unreadOutcome(TEXT, OPENED, { ...OPENED, specialInstructions: " " })).toBe("kept");
    expect(unreadOutcome(TEXT, OPENED, { ...OPENED, specialInstructions: "Mine." })).toBe("replaced");
    expect(unreadOutcome(EMAIL, OPENED, { ...OPENED, dayOfContact: { ...CONTACT, name: "Li Na", phone: "1" } })).toBe("kept");
    expect(unreadOutcome(EMAIL, OPENED, { ...OPENED, dayOfContact: { ...CONTACT, email: "anna@example.test" } })).toBe("replaced");
    expect(unreadOutcome(EMAIL, OPENED, { ...OPENED, dayOfContact: null })).toBe("removed");
    // A whole contact, a list, and a part of the Martyn's Law record, which its removal leaves.
    expect(unreadOutcome({ at: "dayOfContact", stored: "text" }, EMPTY, { ...EMPTY, dayOfContact: CONTACT })).toBe("replaced");
    expect(unreadOutcome({ at: "doorSchedule.entries", stored: [5] }, EMPTY, { ...EMPTY, doorSchedule: { entries: [{ label: "Side", events: [] }] } })).toBe("replaced");
    expect(unreadOutcome({ at: "doorSchedule.entries", stored: [5] }, EMPTY, { ...EMPTY, doorSchedule: { entries: [] } })).toBe("kept");
    const premises = { ...OPENED, protectedPremises: { responsiblePerson: "The venue" } };
    expect(unreadOutcome({ at: "protectedPremises.notes", stored: LONG }, premises, { ...premises, protectedPremises: undefined })).toBe("kept");
    expect(unreadOutcome({ at: "protectedPremises.notes", stored: LONG }, premises, { ...premises, protectedPremises: { notes: "Mine." } })).toBe("replaced");
  });

  it("is named by its field, or as part of a section where the sheet has no such field", () => {
    expect(unreadWords(EMAIL, "kept")).toBe("What is saved under Email can't be shown. It stays saved as it is, unless you put something in its place.");
    expect(unreadWords(TEXT, "replaced")).toBe("Saving replaces what is saved here, which can't be shown.");
    expect(unreadWords({ at: "protectedPremises.procedures", stored: 5 }, "kept")).toMatch(/^Part of what is saved here can't be shown\./u);
  });

  it("is written over with the API told what stands there, it and every section round it", () => {
    expect(unreadToReplace([TEXT, EMAIL], OPENED, OPENED)).toEqual([]);
    expect(unreadToReplace([TEXT, EMAIL], OPENED, { ...OPENED, specialInstructions: "Mine." })).toEqual([TEXT]);
    const whole = { at: "dayOfContact", stored: { ...CONTACT, email: "anna.Erased" } };
    expect(unreadToReplace([TEXT, EMAIL], OPENED, { ...OPENED, dayOfContact: null })).toEqual([whole, EMAIL]);
    expect(unreadToReplace([TEXT, EMAIL], OPENED, { ...OPENED, dayOfContact: { ...CONTACT, name: "Li Na", email: "li@example.test" } })).toEqual([whole, EMAIL]);
  });

  it("hides what a save sent only where that save changed it, and it was not so already", () => {
    const sent = { ...OPENED, specialInstructions: "Mine." };
    expect(hidesWhatWasSent([TEXT], [], OPENED, sent)).toBe(true);
    expect(hidesWhatWasSent([TEXT], [TEXT], OPENED, sent)).toBe(false);
    expect(hidesWhatWasSent([TEXT], [{ ...TEXT, stored: `${LONG}x` }], OPENED, sent)).toBe(true);
    expect(hidesWhatWasSent([EMAIL], [], OPENED, sent)).toBe(false);
  });
});
