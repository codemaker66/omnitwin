import { describe, expect, it } from "vitest";
import { emptyAccessibilityRequirements, emptyDietarySummary, emptyEventInstructions, type EventInstructions } from "@omnitwin/types";
import { ApiError } from "../../api/client.js";
import { stillCollides } from "../event-details-saved-values.js";
import { openedAfterUnanswered, openedFor, saveMayBeStored, unsettledApartFrom } from "../event-details-unanswered-save.js";

// T-935: the copy the sheet opened with, put right from the layout after a save
// that had no answer. A field that save changed goes by what the layout holds;
// the sheet's next save is merged from the result. Where somebody has changed
// the field since, it is unsettled: whichever of the person's two values the
// draft shows is sent as a change from the other, so they are asked.

const CONTACT = { name: "Sarah Reid", role: "", phone: "111", email: "" };
const OPENED: EventInstructions = { ...emptyEventInstructions(), specialInstructions: "Old", accessNotes: "South door.", dayOfContact: CONTACT };
const dietary = (vegan: number, otherAllergies: string): EventInstructions["dietary"] => ({ ...emptyDietarySummary(), vegan, otherAllergies });
const MINE: EventInstructions = { ...OPENED, specialInstructions: "Mine" };
const THEIRS: EventInstructions = { ...OPENED, specialInstructions: "Theirs" };

describe("the opening copy after an unanswered save (T-935)", () => {
  it("holds what that save sent where the layout holds it, and is as it was where it does not", () => {
    expect(openedAfterUnanswered(OPENED, MINE, MINE, MINE)).toEqual({ opened: MINE, stored: true, unsettled: [], mayStillLand: false });
    expect(openedAfterUnanswered(OPENED, MINE, OPENED, MINE)).toMatchObject({ opened: OPENED, stored: false, mayStillLand: false });
  });

  it("keeps a save that is not there in mind while the draft holds its words, so that taking them out later is a change to save", () => {
    const checked = openedAfterUnanswered(OPENED, MINE, OPENED, MINE);
    expect(checked?.unsettled).toEqual([{ at: "specialInstructions", was: "Old", mine: "Mine" }]);
    const unsettled = checked?.unsettled ?? [];
    // Still held: sent as a change from the opening copy, as before. Taken out: as a change from the words that may have landed.
    expect(openedFor(OPENED, unsettled, MINE).specialInstructions).toBe("Old");
    expect(openedFor(OPENED, unsettled, OPENED).specialInstructions).toBe("Mine");
    // Field by field, inside a section too: one taken out, the other left.
    const opened = { ...OPENED, dietary: dietary(1, "One: nuts.") };
    const sent = { ...OPENED, specialInstructions: "Mine", dietary: dietary(4, "One: nuts. Two: sesame.") };
    const inside = openedAfterUnanswered(opened, sent, opened, sent)?.unsettled ?? [];
    expect(inside.map(({ at }) => at)).toEqual(["specialInstructions", "dietary.vegan", "dietary.otherAllergies"]);
    const noteTakenOut = { ...sent, dietary: dietary(4, "One: nuts.") };
    expect(openedFor(opened, inside, noteTakenOut)).toMatchObject({ specialInstructions: "Old", dietary: { vegan: 1, otherAllergies: "One: nuts. Two: sesame." } });
  });

  it("takes words put back but for a space, and a section emptied that had not been there, as put back, as the API reads them", () => {
    const unsettled = openedAfterUnanswered(OPENED, MINE, OPENED, MINE)?.unsettled ?? [];
    for (const typed of ["Old ", "Old\n"]) expect(openedFor(OPENED, unsettled, { ...OPENED, specialInstructions: typed }).specialInstructions).toBe("Mine");
    // The section that save added, taken off again or emptied: either way what may have landed is to be taken out.
    const added = { ...OPENED, dietary: dietary(2, "No nuts.") };
    const kept = openedAfterUnanswered(OPENED, added, OPENED, added)?.unsettled ?? [];
    for (const emptied of [null, emptyDietarySummary()]) expect(openedFor(OPENED, kept, { ...OPENED, dietary: emptied }).dietary).toEqual(added.dietary);
    // A section that opened with nothing in it, filled in by that save and then taken off.
    const blank = { ...OPENED, dietary: emptyDietarySummary() };
    const filledIn = { ...OPENED, dietary: dietary(2, "") };
    expect(openedFor(blank, [{ at: "dietary", was: blank.dietary, mine: filledIn.dietary }], { ...OPENED, dietary: null }).dietary).toEqual(filledIn.dietary);
    // Only a space added: nothing to keep in mind.
    expect(openedAfterUnanswered(OPENED, { ...OPENED, specialInstructions: "Old " }, OPENED, { ...OPENED, specialInstructions: "Old " })?.unsettled).toEqual([]);
  });

  it("goes by a contact's parts where that save, or a colleague, only put a space after the name", () => {
    const spaced = { ...OPENED, dayOfContact: { ...CONTACT, name: "Sarah Reid ", phone: "222" } };
    const unsettled = openedAfterUnanswered(OPENED, spaced, OPENED, spaced)?.unsettled ?? [];
    expect(unsettled).toEqual([{ at: "dayOfContact.phone", was: "111", mine: "222" }]);
    const numberTakenOut = { ...OPENED, dayOfContact: { ...CONTACT, name: "Sarah Reid ", role: "Planner" } };
    expect(openedFor(OPENED, unsettled, numberTakenOut).dayOfContact?.phone).toBe("222");
    // That save landed on a contact whose name a colleague had put a space after: its number is found there.
    const sent = { ...OPENED, dayOfContact: { ...CONTACT, phone: "222" } };
    const landed = { ...OPENED, dayOfContact: { ...CONTACT, name: "Sarah Reid ", phone: "222" } };
    expect(openedAfterUnanswered(OPENED, sent, landed, numberTakenOut)).toMatchObject({ stored: true, unsettled: [], opened: { dayOfContact: { phone: "222" } } });
  });

  it("takes nothing from the layout in a field that save left alone", () => {
    const checked = openedAfterUnanswered(OPENED, MINE, { ...MINE, accessNotes: "North door." }, { ...OPENED, accessNotes: "Side door." });
    expect(checked).toEqual({ opened: MINE, stored: true, unsettled: [], mayStillLand: true });
  });

  it("leaves a field somebody has changed since unsettled, and the copy to save from holds whichever of the person's two values the draft does not show", () => {
    const checked = openedAfterUnanswered(OPENED, MINE, THEIRS, OPENED);
    expect(checked).toEqual({ opened: OPENED, stored: false, unsettled: [{ at: "specialInstructions", was: "Old", mine: "Mine" }], mayStillLand: true });
    const unsettled = checked?.unsettled ?? [];
    expect(openedFor(OPENED, unsettled, OPENED).specialInstructions).toBe("Mine");
    expect(openedFor(OPENED, unsettled, MINE).specialInstructions).toBe("Old");
    expect(openedFor(OPENED, unsettled, { ...OPENED, specialInstructions: "Something else" }).specialInstructions).toBe("Old");
    // Nothing unsettled: the copy itself, so that a save's answer still knows the sheet it was sent from.
    expect(openedFor(OPENED, [], MINE)).toBe(OPENED);
  });

  it("keeps asking once asked, whichever of their own two values the person types after that, until they take the saved one", () => {
    const unsettled = openedAfterUnanswered(OPENED, MINE, THEIRS, OPENED)?.unsettled ?? [];
    const collision = { at: "specialInstructions", stored: "Theirs" };
    for (const typed of ["Old", "Mine", "Mine, and more"]) {
      const draft = { ...OPENED, specialInstructions: typed };
      const base = openedFor(OPENED, unsettled, draft);
      // A change to save, which the API refuses over the colleague's words, and the notice stands.
      expect(base.specialInstructions).not.toBe(typed);
      expect(stillCollides(collision, base, draft)).toBe(true);
    }
    const typedTheirs = { ...OPENED, specialInstructions: "Theirs" };
    expect(stillCollides(collision, openedFor(OPENED, unsettled, typedTheirs), typedTheirs)).toBe(false);
  });

  it("looks inside a section, a part added on both sides included", () => {
    const sent = { ...OPENED, dietary: dietary(2, "") };
    const both = { ...OPENED, dietary: dietary(2, "No nuts.") };
    expect(openedAfterUnanswered(OPENED, sent, both, sent)).toEqual({ opened: { ...OPENED, dietary: dietary(2, "") }, stored: true, unsettled: [], mayStillLand: false });
    // Not stored, and the colleague's section asks nothing of the person who has put theirs back.
    expect(openedAfterUnanswered(OPENED, sent, { ...OPENED, dietary: dietary(0, "No nuts.") }, OPENED))
      .toEqual({ opened: OPENED, stored: false, unsettled: [], mayStillLand: true });
    // A count both added differently is unsettled inside the section, which stands as first added.
    const counted = openedAfterUnanswered(OPENED, sent, { ...OPENED, dietary: dietary(7, "") }, sent);
    expect(counted).toEqual({ opened: { ...OPENED, dietary: dietary(0, "") }, stored: false, unsettled: [{ at: "dietary.vegan", was: 0, mine: 2 }], mayStillLand: true });
    expect(openedFor(OPENED, counted?.unsettled ?? [], { ...OPENED, dietary: null }).dietary).toEqual(dietary(0, ""));
    expect(openedFor(OPENED, counted?.unsettled ?? [], { ...OPENED, dietary: dietary(0, "") }).dietary).toEqual(dietary(2, ""));
  });

  it("has a colleague's change asked about in a section that save added and the person has taken off again", () => {
    const sent = { ...OPENED, doorSchedule: { entries: [{ label: "Side door", events: [] }] } };
    const held = { ...OPENED, doorSchedule: { entries: [{ label: "Kitchen door", events: [] }] } };
    const checked = openedAfterUnanswered(OPENED, sent, held, OPENED);
    expect(checked?.unsettled).toEqual([{ at: "doorSchedule.entries", was: [], mine: [{ label: "Side door", events: [] }] }]);
    expect(checked?.opened.doorSchedule).toEqual({ entries: [] });
  });

  it("takes a contact as one value where the names differ, and part by part where they do not", () => {
    const sent = { ...OPENED, dayOfContact: { ...CONTACT, phone: "222" } };
    expect(openedAfterUnanswered(OPENED, sent, { ...OPENED, dayOfContact: { ...CONTACT, phone: "222", email: "sarah@example.test" } }, OPENED))
      .toEqual({ opened: sent, stored: true, unsettled: [], mayStillLand: true });
    const tom = { ...OPENED, dayOfContact: { name: "Tom Baird", role: "", phone: "222", email: "" } };
    expect(openedAfterUnanswered(OPENED, sent, tom, OPENED)?.unsettled).toEqual([{ at: "dayOfContact", was: CONTACT, mine: sent.dayOfContact }]);
    const added = { ...OPENED, dayOfContact: null };
    const checked = openedAfterUnanswered(added, sent, tom, added);
    expect(checked?.unsettled).toEqual([{ at: "dayOfContact", was: null, mine: sent.dayOfContact }]);
    expect(openedFor(added, checked?.unsettled ?? [], added).dayOfContact).toEqual(sent.dayOfContact);
  });

  it("knows a section taken off, and Martyn's Law answers that came and went", () => {
    const with2: EventInstructions = { ...OPENED, accessibility: { ...emptyAccessibilityRequirements(), wheelchairSpaces: 2 } };
    expect(openedAfterUnanswered(with2, OPENED, OPENED, with2)?.opened.accessibility).toBeNull();
    const sent: EventInstructions = { ...OPENED, protectedPremises: { notes: "Mine" } };
    const held: EventInstructions = { ...OPENED, protectedPremises: { notes: "Mine", responsiblePerson: "Kirsty Boyd" } };
    expect(openedAfterUnanswered(OPENED, sent, held, OPENED)).toMatchObject({ opened: sent, stored: true, unsettled: [] });
  });

  it("says whether, not there yet, the save could still land over something the draft no longer holds", () => {
    // The draft still sends what it sent: landing late, it writes the same.
    expect(openedAfterUnanswered(OPENED, MINE, OPENED, MINE)?.mayStillLand).toBe(false);
    // The words taken back out, or changed again, or a colleague's change in between.
    expect(openedAfterUnanswered(OPENED, MINE, OPENED, OPENED)?.mayStillLand).toBe(true);
    expect(openedAfterUnanswered(OPENED, MINE, OPENED, { ...OPENED, specialInstructions: "Mine, then more" })?.mayStillLand).toBe(true);
    expect(openedAfterUnanswered(OPENED, MINE, THEIRS, MINE)?.mayStillLand).toBe(true);
    // Found there while the draft no longer holds it: a colleague may have saved the same words, with that save still on
    // its way. Found there while the draft still holds it, landing late it writes the same.
    expect(openedAfterUnanswered(OPENED, MINE, MINE, OPENED)?.mayStillLand).toBe(true);
    expect(openedAfterUnanswered(OPENED, MINE, MINE, MINE)?.mayStillLand).toBe(false);
  });

  it("settles the places a choice was made for, and keeps the rest unsettled", () => {
    const unsettled = [{ at: "specialInstructions", was: "Old", mine: "Mine" }, { at: "dietary.vegan", was: 0, mine: 2 }, { at: "dayOfContact", was: null, mine: CONTACT }];
    expect(unsettledApartFrom(unsettled, ["dietary"]).map(({ at }) => at)).toEqual(["specialInstructions", "dayOfContact"]);
    expect(unsettledApartFrom(unsettled, ["dayOfContact.phone", "specialInstructions"]).map(({ at }) => at)).toEqual(["dietary.vegan"]);
  });
});

describe("whether a failed save may be stored (T-935)", () => {
  it.each<[string, unknown, boolean]>([
    ["no connection, or an answer that did not read", new ApiError(0, "Network error", "NETWORK_ERROR"), true],
    ["the sheet's own time limit", new Error("The server did not answer in time."), true],
    ["a gateway that gave up", new ApiError(504, "Gateway timeout", "API_ERROR"), true],
    ["a refusal", new ApiError(409, "Nothing was saved.", "INSTRUCTIONS_CHANGED"), false],
    ["a save the server would not read", new ApiError(400, "Invalid", "VALIDATION_ERROR"), false],
    ["a save the server received too late to write", new ApiError(503, "Nothing was saved.", "INSTRUCTIONS_SAVE_TOO_LATE"), false],
  ])("%s", (_kind, error, may) => {
    expect(saveMayBeStored(error)).toBe(may);
  });
});
