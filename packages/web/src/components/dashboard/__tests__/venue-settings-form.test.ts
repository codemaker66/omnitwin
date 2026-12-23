import { describe, expect, it } from "vitest";
import type { VenueDetail } from "../../../api/spaces.js";
import { afterSave, changedFields, meetStored, openVenueDesk, settleField, type VenueDesk } from "../venue-settings-form.js";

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
