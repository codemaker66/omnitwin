import { describe, expect, it } from "vitest";
import type { VenueDetail } from "../../../api/spaces.js";
import {
  NOT_THERE, afterSave, changedFields, isVenueUnsaved, meetStored, openVenueDesk, reopenVenueWords, settleField, venueWords, type VenueDesk, type VenueWords,
} from "../venue-settings-form.js";

const VENUE: VenueDetail = {
  id: "v1", name: "Trades Hall", slug: "trades-hall", address: "85 Glassford Street", logoUrl: null, brandColour: "#c9a96a", spaces: [],
};
const typed = (form: Partial<VenueDesk["form"]>): VenueDesk => {
  const desk = openVenueDesk(VENUE);
  return { ...desk, form: { ...desk.form, ...form } };
};

describe("the venue's form against the venue as it is stored", () => {
  it("counts neither spaces round a value nor an empty box over nothing as a change", () => {
    expect(changedFields(typed({ name: " Trades Hall ", logoUrl: "  " }))).toEqual([]);
    expect(changedFields(typed({ brandColour: "" }))).toEqual(["brandColour"]);
  });

  it("keeps what was typed after the press when the save comes back", () => {
    const pressed = typed({ name: "The Hall", address: "Mine" });
    const since = { ...pressed, form: { ...pressed.form, address: "Mine, and more" } };
    const after = afterSave(since, { ...VENUE, name: "The Hall", address: "Mine" }, pressed.form);
    expect(after.form).toMatchObject({ name: "The Hall", address: "Mine, and more" });
    expect(changedFields(after)).toEqual(["address"]);
  });

  it("asks about a box typed in after the press when the answer brings a colleague's words for it", () => {
    const pressed = typed({ name: "The Hall" });
    const since = { ...pressed, form: { ...pressed.form, address: "Mine" } };
    const after = afterSave(since, { ...VENUE, name: "The Hall", address: "Theirs", brandColour: "#000000" }, pressed.form);
    expect(after.asked).toEqual(["address"]);
    expect(after.form).toMatchObject({ name: "The Hall", address: "Mine", brandColour: "#000000" });
    expect(after.venue.address).toBe("Theirs");
    // The same words from both are no question.
    expect(afterSave(since, { ...VENUE, name: "The Hall", address: "Mine" }, pressed.form).asked).toEqual([]);
  });

  it("asks nothing about a box typed in after the press while nobody else changed it", () => {
    const pressed = typed({ name: "The Hall" });
    const since = { ...pressed, form: { ...pressed.form, address: "Mine" } };
    const after = afterSave(since, { ...VENUE, name: "The Hall" }, pressed.form);
    expect(after.asked).toEqual([]);
    expect(after.form.address).toBe("Mine");
    expect(changedFields(after)).toEqual(["address"]);
  });

  it("asks about a box emptied here and changed there", () => {
    const met = meetStored(typed({ brandColour: "" }), { ...VENUE, brandColour: "#000000" });
    expect(met.asked).toEqual(["brandColour"]);
    expect(met.form.brandColour).toBe("");
    expect(settleField(met, "brandColour", "saved").form.brandColour).toBe("#000000");
    expect(changedFields(settleField(met, "brandColour", "yours"))).toEqual(["brandColour"]);
  });

  it("goes on asking when the venue is read once more before the choice is made", () => {
    const met = meetStored(typed({ name: "Mine" }), { ...VENUE, name: "Theirs" });
    expect(meetStored(met, { ...VENUE, name: "Theirs" }).asked).toEqual(["name"]);
    expect(meetStored(met, { ...VENUE, name: "Mine" }).asked).toEqual([]);
  });
});

describe("the venue's form come back to", () => {
  /** The form as it was left: what was typed, and what became of its saves. */
  const left = (form: Partial<VenueDesk["form"]>, saves: Partial<VenueWords> = {}): VenueWords => ({ ...venueWords(VENUE), desk: typed(form), ...saves });

  it("shows the venue as it now stands when nothing was typed, and drops what was said of an old save", () => {
    const now = { ...VENUE, name: "Trades Hall of Glasgow" };
    const words = reopenVenueWords(left({}, { said: "Saved." }), now);
    expect(words.desk).toEqual(openVenueDesk(now));
    expect(words.said).toBeNull();
  });

  it("keeps what was typed, takes a colleague's change to another box, and asks about one to the same box", () => {
    const words = reopenVenueWords(left({ name: "Mine" }), { ...VENUE, name: "Theirs", address: "Their address" });
    expect(words.desk.form).toMatchObject({ name: "Mine", address: "Their address" });
    expect(words.desk.asked).toEqual(["name"]);
    expect(words.said).toBeNull();
  });

  it.each([
    ["is still on its way", { sending: { name: "Mine" } }],
    ["was never answered", { unanswered: [{ name: "Mine" }] }],
  ] as const)("takes a save that %s for the person's own when it is what now stands", (_, saves) => {
    const words = reopenVenueWords(left({ name: "Mine" }, saves), { ...VENUE, name: "Mine" });
    expect(words.desk.asked).toEqual([]);
    expect(isVenueUnsaved(words)).toBe(false);
    expect(words.said).toBeNull();
    // What was typed after that press is still theirs, over their own earlier words.
    const more = reopenVenueWords(left({ name: "Mine, and more" }, saves), { ...VENUE, name: "Mine" });
    expect(more.desk).toMatchObject({ asked: [], form: { name: "Mine, and more" }, venue: { name: "Mine" } });
    expect(isVenueUnsaved(more)).toBe(true);
  });

  it("says that a save nobody answered is not there, and never says it of one still on its way", () => {
    expect(reopenVenueWords(left({ name: "Mine" }, { unanswered: [{ name: "Mine" }] }), VENUE).said).toBe(NOT_THERE);
    expect(reopenVenueWords(left({ name: "Mine" }, { unanswered: [{ name: "Mine" }], sending: { name: "Mine" } }), VENUE).said).toBeNull();
    expect(reopenVenueWords(left({ name: "Mine" }), VENUE).said).toBeNull();
  });

  it("asks about a colleague's words that were never sent from here, though a save is on its way", () => {
    const words = reopenVenueWords(left({ name: "Mine" }, { sending: { name: "Mine" } }), { ...VENUE, name: "Theirs" });
    expect(words.desk.asked).toEqual(["name"]);
    expect(words.sending).toEqual({ name: "Mine" });
  });
});
