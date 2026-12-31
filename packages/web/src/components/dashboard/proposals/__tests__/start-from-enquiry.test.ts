import { describe, expect, it } from "vitest";
import type { ProposalTemplate } from "@omnitwin/types";
import { chooseWords, stepLeft, stepSaid, stepStands, stepTaken, stepWorks, type StartStep } from "../start-from-enquiry.js";

// ---------------------------------------------------------------------------
// How far a proposal opened from its enquiry has come by itself, and what is
// said of it: when somebody else has it, when the person goes elsewhere, and
// when they take it into their own hands.
// ---------------------------------------------------------------------------

const template: ProposalTemplate = {
  id: "00000000-0000-4000-8000-0000000000f1", venueId: "00000000-0000-4000-8000-000000000001", spaceId: null, roomName: null, roomListed: true,
  occasion: "wedding", name: "Any wedding", message: "Thank you.", lines: [], readable: true,
  createdAt: "2026-09-29T10:00:00.000Z", updatedAt: "2026-09-29T10:00:00.000Z", updatedByName: null,
};
const STEPS = {
  arrived: { at: "arrived" }, here: { at: "here" }, reading: { at: "reading" }, starting: { at: "starting", template },
  saving: { at: "saving", name: "Any wedding", away: false }, saved: { at: "saved", name: "Any wedding", version: 1, ask: true, priced: [], notes: [] },
  asked: { at: "saved", name: "Any wedding", version: 1, ask: false, priced: [], notes: [] }, choose: { at: "choose", templates: [template], said: "Two templates fit this event. Choose one." },
  none: { at: "none", any: true }, yours: { at: "yours", why: null }, unsaved: { at: "unsaved", name: "Any wedding", unsure: false },
  noTemplates: { at: "unread", what: "templates" }, noPrices: { at: "unread", what: "prices", name: "Any wedding" }, typed: { at: "typed" }, left: { at: "left" },
} as const satisfies Readonly<Record<string, StartStep>>;
type Name = keyof typeof STEPS;
const names = Object.keys(STEPS) as Name[];
/** Which steps come through as they are, which as another, and which go. */
const through = (move: (step: StartStep) => StartStep | null): Partial<Record<Name, StartStep["at"] | "gone">> => Object.fromEntries(
  names.flatMap((name) => { const next = move(STEPS[name]); return next === STEPS[name] ? [] : [[name, next?.at ?? "gone"]]; }));

describe("a step beside the proposal as it now reads", () => {
  it("stands on a draft that nobody has saved a version of", () => {
    expect(through((step) => stepStands(step, { status: "draft", currentVersion: 0 }))).toEqual({});
  });

  it("starts nothing in one that has a version by now, and keeps what this person's own save says", () => {
    expect(through((step) => stepStands(step, { status: "draft", currentVersion: 1 }))).toEqual({
      arrived: "here", reading: "here", starting: "here", noTemplates: "here", noPrices: "here",
      choose: "gone", none: "gone", yours: "gone", unsaved: "gone", typed: "gone", left: "gone",
    });
  });

  it("no longer says that nothing has gone once a later version stands, or it has been sent", () => {
    expect(stepStands(STEPS.asked, { status: "draft", currentVersion: 2 })).toBeNull();
    for (const status of ["sent", "approved", "archived"] as const) {
      expect(stepStands(STEPS.asked, { status, currentVersion: 1 })).toBeNull();
      expect(stepStands(STEPS.saving, { status, currentVersion: 1 })).toBeNull();
      expect(stepStands(STEPS.arrived, { status, currentVersion: 1 })).toEqual({ at: "here" });
      expect(stepStands(STEPS.here, { status, currentVersion: 1 })).toBe(STEPS.here);
    }
    // Put aside before anything was written in it.
    expect(stepStands(STEPS.arrived, { status: "archived", currentVersion: 0 })).toEqual({ at: "here" });
  });
});

describe("a step once the person does something themselves", () => {
  it("gives way to templates they open, but for what is kept already or on its way", () => {
    expect(through(stepTaken)).toEqual({
      arrived: "gone", reading: "gone", starting: "gone", choose: "gone", none: "gone", yours: "gone", noTemplates: "gone", noPrices: "gone", typed: "gone", left: "gone",
    });
  });

  it("goes no further once they have gone elsewhere, and says so only where nothing was put in", () => {
    expect(through(stepLeft)).toEqual({
      arrived: "left", reading: "left", starting: "left", noTemplates: "left", noPrices: "left", saving: "saving", saved: "saved",
      here: "gone", asked: "gone", choose: "gone", none: "gone", yours: "gone", unsaved: "gone", typed: "gone", left: "gone",
    });
    // What was being saved is saved, and opens no question over what they went to.
    expect(stepLeft(STEPS.saving)).toMatchObject({ away: true });
    expect(stepLeft(STEPS.saved)).toMatchObject({ ask: false });
  });
});

describe("what is said of a step", () => {
  it("is work only while something happens by itself", () => {
    expect(names.filter((name) => stepWorks(STEPS[name]))).toEqual(["arrived", "reading", "starting", "saving"]);
    expect(stepWorks(null)).toBe(false);
  });

  it("offers another try only of what could not be read", () => {
    expect(names.filter((name) => stepSaid(STEPS[name]).again === true)).toEqual(["noTemplates", "noPrices"]);
    expect(names.filter((name) => stepSaid(STEPS[name]).alarm === true)).toEqual(["unsaved", "noTemplates", "noPrices"]);
  });

  it("stands where the person looks next", () => {
    const where = (place: string): Name[] => names.filter((name) => stepSaid(STEPS[name]).where === place);
    expect(where("question")).toEqual(["saved", "asked"]);
    expect(where("list")).toEqual(["choose"]);
    expect(where("composer")).toEqual(["none", "yours", "typed"]);
  });

  it("counts the templates in words, and says when others fit less closely", () => {
    expect(chooseWords(2, 2)).toBe("Two templates fit this event. Choose one.");
    expect(chooseWords(3, 5)).toBe("Three templates fit this event best. Choose one.");
    expect(chooseWords(11, 11)).toBe("11 templates fit this event. Choose one.");
  });
});

describe("the prices that the list changes for the day", () => {
  const said = (priced: readonly string[], notes: readonly string[] = []): string => stepSaid({ at: "saved", name: "Any wedding", version: 1, ask: true, priced, notes }).words;
  it("are named beside the question to send, two at most, and counted where there are more", () => {
    expect(said([])).toBe("Started from Any wedding and saved as version 1. Nothing has gone to the client.");
    expect(said(["Hire, Saturdays: 20% more, so £2,880.", "Bar, June: 10% more, so £110."]))
      .toBe("Started from Any wedding and saved as version 1. Hire, Saturdays: 20% more, so £2,880. Bar, June: 10% more, so £110. Nothing has gone to the client.");
    expect(said(["A.", "B.", "C."])).toBe("Started from Any wedding and saved as version 1. The price list changes 3 of its prices for that day or month. Nothing has gone to the client.");
  });

  it("leave whole what else is to be known before it goes, however many there are", () => {
    expect(said(["A.", "B.", "C."], ["The enquiry is from Angus.", "300 guests is too many."]))
      .toBe("Started from Any wedding and saved as version 1. The price list changes 3 of its prices for that day or month. The enquiry is from Angus. 300 guests is too many. Nothing has gone to the client.");
  });
});

describe("a first version that did not save by itself", () => {
  it("is told apart from one of which nobody can say whether it did", () => {
    const words = (unsure: boolean): string => stepSaid({ at: "unsaved", name: "Any wedding", unsure }).words;
    expect(words(false)).toBe("Started from Any wedding, but version 1 did not save. Nothing has gone to the client.");
    expect(words(true)).toBe("Started from Any wedding, but we could not confirm whether version 1 saved. Nothing has gone to the client.");
  });
});
