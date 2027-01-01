import { describe, expect, it } from "vitest";
import { EMPTY_DRAFT, boxesToSettle, changedBoxes, meetSaved, settleBox, type Draft, type SupplierWords } from "../supplier-draft.js";

// ---------------------------------------------------------------------------
// A supplier's form against the supplier as they are saved, read again after a
// Save that did not go in: nothing typed is lost, nobody's change is undone,
// and one's own earlier Save is not taken for a colleague's.
// ---------------------------------------------------------------------------

const WAS: Draft = { ...EMPTY_DRAFT, supplierName: "The Kelvin Reelers", category: "band", arrives: "20:30", entrance: "the Glassford Street door", note: "Five players" };
const form = (typed: Partial<Draft>): SupplierWords => ({ was: WAS, draft: { ...WAS, ...typed }, asked: [] });

describe("a supplier's form when they are read again", () => {
  it("takes what changed in the boxes nobody typed in, and keeps what was typed", () => {
    const met = meetSaved(form({ note: "Six players" }), { ...WAS, entrance: "the Hutcheson Street door" }, []);
    expect(met.draft).toEqual({ ...WAS, note: "Six players", entrance: "the Hutcheson Street door" });
    expect(boxesToSettle(met)).toEqual([]);
    expect(changedBoxes(met)).toEqual(["note"]);
  });

  it("asks about a box that both changed, in either choice's words, also when it was emptied here", () => {
    const met = meetSaved(form({ arrives: "21:00", note: "" }), { ...WAS, arrives: "20:00", note: "Four players" }, []);
    expect(boxesToSettle(met)).toEqual(["arrives", "note"]);
    expect(met.draft).toMatchObject({ arrives: "21:00", note: "" });
    const saved = settleBox(met, "arrives", "saved");
    expect(saved.draft.arrives).toBe("20:00");
    const both = settleBox(saved, "note", "yours");
    expect(boxesToSettle(both)).toEqual([]);
    expect(changedBoxes(both)).toEqual(["note"]);
  });

  it("asks nothing where both say the same, but for the spaces round it, or once the box is typed to say it", () => {
    expect(boxesToSettle(meetSaved(form({ note: "Six players " }), { ...WAS, note: "Six players" }, []))).toEqual([]);
    const met = meetSaved(form({ arrives: "21:00" }), { ...WAS, arrives: "20:00" }, []);
    expect(boxesToSettle({ ...met, draft: { ...met.draft, arrives: "20:00" } })).toEqual([]);
    expect(boxesToSettle({ ...met, draft: { ...met.draft, arrives: "20:15" } })).toEqual(["arrives"]);
  });

  it("goes on asking when they are read once more before the choice is made", () => {
    const met = meetSaved(form({ arrives: "21:00" }), { ...WAS, arrives: "20:00" }, []);
    expect(meetSaved(met, { ...WAS, arrives: "20:00", note: "Four players" }, []).asked).toEqual(["arrives"]);
    expect(meetSaved(met, { ...WAS, arrives: "21:00" }, []).asked).toEqual([]);
  });

  it("knows its own earlier Save, whose answer never came, from a colleague's change", () => {
    const sent = { ...WAS, note: "Six players" };
    // Nothing typed since: nothing is left to save.
    const landed = meetSaved(form({ note: "Six players" }), sent, [sent]);
    expect(changedBoxes(landed)).toEqual([]);
    // Typed since: over one's own words, so not asked about.
    const more = meetSaved(form({ note: "Six players and a piper" }), sent, [sent]);
    expect(boxesToSettle(more)).toEqual([]);
    expect(changedBoxes(more)).toEqual(["note"]);
    // The first of two Saves is one's own as well; a colleague's words over it are not.
    expect(boxesToSettle(meetSaved(form({ note: "Seven" }), sent, [sent, { ...WAS, note: "Seven" }]))).toEqual([]);
    expect(boxesToSettle(meetSaved(form({ note: "Seven" }), { ...WAS, note: "Theirs" }, [sent]))).toEqual(["note"]);
  });
});
