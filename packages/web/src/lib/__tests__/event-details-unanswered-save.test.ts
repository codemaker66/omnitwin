import { describe, expect, it } from "vitest";
import { emptyAccessibilityRequirements, emptyDietarySummary, emptyEventInstructions, type EventInstructions } from "@omnitwin/types";
import { ApiError } from "../../api/client.js";
import { openedAfterUnanswered, saveMayBeStored } from "../event-details-unanswered-save.js";

// T-935: the copy the sheet opened with, put right from the layout after a save
// that had no answer. A field that save changed goes by what the layout holds;
// the sheet's next save is merged from the result.

const CONTACT = { name: "Sarah Reid", role: "", phone: "111", email: "" };
const OPENED: EventInstructions = { ...emptyEventInstructions(), specialInstructions: "Old", accessNotes: "South door.", dayOfContact: CONTACT };
const dietary = (vegan: number, otherAllergies: string): EventInstructions["dietary"] => ({ ...emptyDietarySummary(), vegan, otherAllergies });

describe("the opening copy after an unanswered save (T-935)", () => {
  it("holds what that save sent where the layout holds it, and is as it was where it does not", () => {
    const sent = { ...OPENED, specialInstructions: "Mine" };
    expect(openedAfterUnanswered(OPENED, sent, sent, sent)).toEqual({ opened: sent, stored: true });
    expect(openedAfterUnanswered(OPENED, sent, OPENED, sent)).toEqual({ opened: OPENED, stored: false });
  });

  it("takes nothing from the layout in a field that save left alone", () => {
    const sent = { ...OPENED, specialInstructions: "Mine" };
    const checked = openedAfterUnanswered(OPENED, sent, { ...sent, accessNotes: "North door." }, { ...OPENED, accessNotes: "Side door." });
    expect(checked).toEqual({ opened: sent, stored: true });
  });

  it("stands on the value the draft does not show where somebody has changed the field since", () => {
    const sent = { ...OPENED, specialInstructions: "Mine" };
    const held = { ...OPENED, specialInstructions: "Theirs" };
    expect(openedAfterUnanswered(OPENED, sent, held, OPENED)).toEqual({ opened: sent, stored: false });
    expect(openedAfterUnanswered(OPENED, sent, held, sent)).toEqual({ opened: OPENED, stored: false });
  });

  it("looks inside a section, a part added on both sides included", () => {
    const sent = { ...OPENED, dietary: dietary(2, "") };
    const both = { ...OPENED, dietary: dietary(2, "No nuts.") };
    expect(openedAfterUnanswered(OPENED, sent, both, sent)).toEqual({ opened: { ...OPENED, dietary: dietary(2, "") }, stored: true });
    // Not stored: the section the colleague added is not this person's, put back or not.
    expect(openedAfterUnanswered(OPENED, sent, { ...OPENED, dietary: dietary(0, "No nuts.") }, OPENED)).toEqual({ opened: OPENED, stored: false });
  });

  it("has a colleague's change asked about in a section that save added and the person has taken off again", () => {
    const sent = { ...OPENED, doorSchedule: { entries: [{ label: "Side door", events: [] }] } };
    const held = { ...OPENED, doorSchedule: { entries: [{ label: "Kitchen door", events: [] }] } };
    expect(openedAfterUnanswered(OPENED, sent, held, OPENED)).toEqual({ opened: sent, stored: false });
  });

  it("takes a contact as one value where the names differ, and part by part where they do not", () => {
    const sent = { ...OPENED, dayOfContact: { ...CONTACT, phone: "222" } };
    expect(openedAfterUnanswered(OPENED, sent, { ...OPENED, dayOfContact: { ...CONTACT, phone: "222", email: "sarah@example.test" } }, OPENED))
      .toEqual({ opened: sent, stored: true });
    const tom = { ...OPENED, dayOfContact: { name: "Tom Baird", role: "", phone: "222", email: "" } };
    expect(openedAfterUnanswered(OPENED, sent, tom, OPENED)).toEqual({ opened: sent, stored: false });
    const added = { ...OPENED, dayOfContact: null };
    expect(openedAfterUnanswered(added, sent, tom, added)).toEqual({ opened: { ...added, dayOfContact: { ...CONTACT, phone: "222" } }, stored: false });
  });

  it("knows a section taken off, and Martyn's Law answers that came and went", () => {
    const with2: EventInstructions = { ...OPENED, accessibility: { ...emptyAccessibilityRequirements(), wheelchairSpaces: 2 } };
    expect(openedAfterUnanswered(with2, OPENED, OPENED, with2)).toEqual({ opened: OPENED, stored: true });
    const sent: EventInstructions = { ...OPENED, protectedPremises: { notes: "Mine" } };
    const held: EventInstructions = { ...OPENED, protectedPremises: { notes: "Mine", responsiblePerson: "Kirsty Boyd" } };
    expect(openedAfterUnanswered(OPENED, sent, held, OPENED)).toEqual({ opened: sent, stored: true });
  });
});

describe("whether a failed save may be stored (T-935)", () => {
  it.each<[string, unknown, boolean]>([
    ["no connection, or an answer that did not read", new ApiError(0, "Network error", "NETWORK_ERROR"), true],
    ["the sheet's own time limit", new Error("The server did not answer in time."), true],
    ["a gateway that gave up", new ApiError(504, "Gateway timeout", "API_ERROR"), true],
    ["a refusal", new ApiError(409, "Nothing was saved.", "INSTRUCTIONS_CHANGED"), false],
    ["a save the server would not read", new ApiError(400, "Invalid", "VALIDATION_ERROR"), false],
  ])("%s", (_kind, error, may) => {
    expect(saveMayBeStored(error)).toBe(may);
  });
});
