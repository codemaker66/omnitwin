import { describe, expect, it } from "vitest";
import {
  DecideGangwaysSchema,
  GANGWAY_BEFORE_APPROVAL,
  GANGWAY_NOTE_MAX,
  GANGWAY_NOTE_NEEDED,
  GANGWAY_NOT_DECIDED,
  GANGWAY_PLACES_MAX,
  gangwayCarriedWords,
  gangwayCountsWords,
  gangwayDecidedWords,
  gangwayGuidanceWords,
  gangwayKeyOf,
  gangwayNoteNeeded,
  gangwayNotesToSend,
  gangwayPlaceMark,
  gangwayPlacesWords,
  gangwayWidthWords,
  gangwaysHold,
  gangwaysHoldWords,
  gangwaysOf,
  gangwaysUnderWords,
  sheetGangways,
  type GangwayPlace,
  type GangwayPlaceDecision,
} from "../gangway-decisions.js";
import { SCOTTISH_GANGWAY_GUIDANCE, gangwayDecisionHolds, gangwaysAsMeasured, type GangwayReviewItem } from "../gangway-review.js";

const ID = "00000000-0000-4000-8000-000000000001";
const AT = "2026-06-14T08:40:00.000Z";
const LONDON = "Europe/London";

const decided = (overrides: Partial<GangwayPlaceDecision> = {}): GangwayPlaceDecision => ({
  id: ID, decision: "approved", note: null, by: "Elaine Grant", mine: false, at: AT, version: 2, widthM: 0.7, ...overrides,
});
const place = (id: string, gangway: string, widthM: number, decision: GangwayPlaceDecision | null = null): GangwayPlace => ({
  id, gangway, widthM, guidance: SCOTTISH_GANGWAY_GUIDANCE, sides: [], decision, location: { kind: "segment", from: { x: 0, z: 0 }, to: { x: 0, z: widthM } },
});
const item = (id: string, gangway: string, widthM: number, overrides: Partial<GangwayReviewItem> = {}): GangwayReviewItem => ({
  id, gangway, widthM, guidance: SCOTTISH_GANGWAY_GUIDANCE, sides: [], pieceIds: [], status: "open", location: { kind: "segment", from: { x: 0, z: 0 }, to: { x: 0, z: widthM } }, ...overrides,
});
const W1 = "gangway:zMin:g-1+wall:zMin", W2 = "gangway:zMin:g-2+wall:zMin", D1 = "gangway:xMax:g-3+wall:xMax";

describe("a press", () => {
  const press = { snapshotId: ID, decision: "approved", places: [{ id: W1, seen: null }] };
  it("is taken with the version, the decision and what the page showed on each place", () => {
    expect(DecideGangwaysSchema.safeParse(press).success).toBe(true);
    expect(DecideGangwaysSchema.safeParse({ ...press, decision: "denied", note: "Too tight for the trolley", places: [{ id: W1, seen: ID }] }).success).toBe(true);
  });
  it.each(["denied", "adjustment-requested"] as const)("needs a note to be %s", (decision) => {
    expect(gangwayNoteNeeded(decision)).toBe(true);
    for (const note of [undefined, "", "  \n"]) {
      expect(DecideGangwaysSchema.safeParse({ ...press, decision, note }).error?.issues[0]?.message).toBe(GANGWAY_NOTE_NEEDED);
    }
  });
  it("names each place once, one at least, and has a longest note and a most of places", () => {
    expect(DecideGangwaysSchema.safeParse({ ...press, places: [{ id: W1, seen: null }, { id: W1, seen: ID }] }).success).toBe(false);
    expect(DecideGangwaysSchema.safeParse({ ...press, places: [] }).success).toBe(false);
    expect(DecideGangwaysSchema.safeParse({ ...press, note: "x".repeat(GANGWAY_NOTE_MAX + 1) }).success).toBe(false);
    const many = (n: number): unknown => ({ ...press, places: Array.from({ length: n }, (_, index) => ({ id: `p${String(index)}`, seen: null })) });
    expect(DecideGangwaysSchema.safeParse(many(GANGWAY_PLACES_MAX)).success).toBe(true);
    expect(DecideGangwaysSchema.safeParse(many(GANGWAY_PLACES_MAX + 1)).success).toBe(false);
  });
  it("says nothing beside: who decided is the person signed in, never what is sent", () => {
    expect(DecideGangwaysSchema.safeParse({ ...press, by: "Somebody" }).success).toBe(false);
    expect(DecideGangwaysSchema.safeParse({ ...press, places: [{ id: W1, seen: null, widthM: 2 }] }).success).toBe(false);
  });
});

describe("places by gangway", () => {
  it("are one way along a wall each, the narrowest first, numbered", () => {
    const groups = gangwaysOf([place(D1, "the door wall", 0.9), place(W2, "the window wall", 0.72), place(W1, "the window wall", 0.66)]);
    expect(groups.map(({ number, key, name, narrowestM, places }) => [number, key, name, narrowestM, places.map(({ id }) => id)])).toEqual([
      [1, "zMin", "the window wall", 0.66, [W1, W2]],
      [2, "xMax", "the door wall", 0.9, [D1]],
    ]);
  });
  it("tell two walls of the same name apart by their number", () => {
    expect(gangwaysOf([place(W1, "the wall", 0.66), place(D1, "the wall", 0.9)]).map(({ name }) => name)).toEqual(["the wall (1)", "the wall (2)"]);
  });
  it("give each place a mark of its own, also past the alphabet, and a lone one its gangway's number", () => {
    const [windows, doors] = gangwaysOf([place(W1, "the window wall", 0.66), place(W2, "the window wall", 0.72), place(D1, "the door wall", 0.9)]);
    if (windows === undefined || doors === undefined) throw new Error("no group");
    expect([...windows.places.map((one) => gangwayPlaceMark(windows, one)), gangwayPlaceMark(doors, doors.places[0])]).toEqual(["1a", "1b", "2"]);
    const [many] = gangwaysOf(Array.from({ length: 60 }, (_, n) => place(`gangway:zMin:g-${String(n)}+wall:zMin`, "the window wall", 0.6 + n / 1000)));
    if (many === undefined) throw new Error("no group");
    const marks = many.places.map((one) => gangwayPlaceMark(many, one));
    expect([marks[25], marks[26], marks[27], marks[52]]).toEqual(["1z", "1aa", "1ab", "1ba"]);
    expect(new Set(marks).size).toBe(60);
  });
  it("leave a place whose id follows no rule by itself", () => {
    expect([W1, "gangway:spine:a+b", "gangway:north:a", "something"].map(gangwayKeyOf)).toEqual(["zMin", "spine", "gangway:north:a", "something"]);
  });
});

describe("the words", () => {
  it("never say a place wider than it was measured", () => {
    expect([0.66, 0.669, 1.096, 1.0999, 0.7, 0].map(gangwayWidthWords)).toEqual(["0.66 m", "0.66 m", "1.09 m", "1.09 m", "0.70 m", "0.00 m"]);
    expect(gangwayGuidanceWords(1.1)).toBe("1.1 m");
  });
  it("count the places and name the narrowest", () => {
    const [one] = gangwaysOf([place(W1, "the window wall", 0.66)]), [two] = gangwaysOf([place(W1, "the window wall", 0.66), place(W2, "the window wall", 0.9)]);
    if (one === undefined || two === undefined) throw new Error("no group");
    expect(gangwayPlacesWords(one)).toBe("1 place under 1.1 m: 0.66 m");
    expect(gangwayPlacesWords(two)).toBe("2 places under 1.1 m, the narrowest 0.66 m");
  });
  it("say who decided and when, the venue where nobody is named, and never \"you\" on paper", () => {
    expect(gangwayDecidedWords(decided(), LONDON, "2026-06-14T10:00:00.000Z")).toBe("Accepted by Elaine Grant, 09:40.");
    expect(gangwayDecidedWords(decided({ mine: true, decision: "denied" }), LONDON, "2026-06-14T10:00:00.000Z")).toBe("Refused by you, 09:40.");
    expect(gangwayDecidedWords(decided({ mine: true }), LONDON, null)).toMatch(/^Accepted by Elaine Grant, .*14 Jun.* 09:40\.$/u);
    expect(gangwayDecidedWords(decided({ by: null, decision: "adjustment-requested" }), LONDON, null)).toMatch(/^Change asked for by the venue, /u);
  });
  it("say of a decision from an earlier version which one, and how wide it was there", () => {
    expect(gangwayCarriedWords(decided({ version: 1, widthM: 0.689 }), 2)).toBe("Decided on version 1, where it was 0.68 m.");
    expect(gangwayCarriedWords(decided(), 2)).toBeNull();
  });
});

describe("what holds an approval up", () => {
  const refused = decided({ decision: "denied", note: "Too tight for the trolley" }), change = decided({ decision: "adjustment-requested", note: "Take one chair off the end" });
  it("is nothing once every place is accepted, and where there is none", () => {
    expect(gangwaysHold([place(W1, "the window wall", 0.66, decided()), place(D1, "the door wall", 0.9, decided())])).toBeNull();
    expect(gangwaysHold([])).toBeNull();
  });
  it("is one place that waits, is refused or is to be changed, said by its gangway", () => {
    const words = (...places: GangwayPlace[]): string | null => { const hold = gangwaysHold(places); return hold === null ? null : gangwaysHoldWords(hold); };
    expect(words(place(W1, "the window wall", 0.66, decided()), place(W2, "the window wall", 0.7))).toBe("1 gangway still needs a decision.");
    expect(words(place(W1, "the window wall", 0.66), place(D1, "the door wall", 0.9))).toBe("2 gangways still need a decision.");
    expect(words(place(W1, "the window wall", 0.66, refused), place(D1, "the door wall", 0.9, change))).toBe("Refused: the window wall. A change is asked for: the door wall.");
  });
  it("counts the places by how they stand", () => {
    expect(gangwayCountsWords([place(W1, "w", 1, decided()), place(W2, "w", 1, refused), place(D1, "d", 1), place("x", "d", 1, change)])).toBe("1 accepted, 1 refused, 1 to be changed, 1 to decide");
  });
  it("is written into the message that sends the layout back: each note once for its gangway, and no note of an accepted one", () => {
    expect(gangwayNotesToSend([
      place(W1, "the window wall", 0.66, refused), place(W2, "the window wall", 0.7, refused), place(D1, "the door wall", 0.9, change), place("x", "the middle", 1, decided({ note: "Fine" })), place("y", "the end wall", 1),
    ])).toBe("The window wall (0.66 m): Too tight for the trolley\nThe door wall (0.90 m): Take one chair off the end");
    expect(gangwayNotesToSend([place(W1, "the window wall", 0.66, decided())])).toBe("");
    // Said of one place of a wall, it has that place's own width.
    expect(gangwayNotesToSend([place(W1, "the window wall", 0.66, decided()), place(W2, "the window wall", 0.72, change)])).toBe("The window wall (0.72 m): Take one chair off the end");
  });
});

describe("a setup sheet's gangways", () => {
  const accepted = { status: "approved", reviewer: "Elaine Grant", decidedAt: AT } as const;
  it("are one line for each answer on a wall", () => {
    const lines = sheetGangways({ items: [
      item(W1, "the window wall", 0.66, { ...accepted, decisionNote: "Trolley out" }), item(W2, "the window wall", 0.7, { ...accepted, decisionNote: "Trolley out" }), item("gangway:zMin:g-9+wall:zMin", "the window wall", 0.8, accepted),
    ] }, LONDON, true);
    expect(lines.map(({ title, width, note }) => [title, width, note])).toEqual([
      ["The window wall", "2 places, the narrowest 0.66 m", "Trolley out"],
      ["The window wall", "0.80 m", null],
    ]);
    expect(new Set(lines.map(({ key }) => key)).size).toBe(2);
    expect(lines[0]?.standing).toMatch(/^Accepted by Elaine Grant, /u);
  });
  it("say of one that nobody decided whether the layout is approved already", () => {
    const review = { items: [item(W1, "the window wall", 0.66)] };
    expect(sheetGangways(review, LONDON, true)[0]?.standing).toBe(GANGWAY_NOT_DECIDED);
    expect(sheetGangways(review, LONDON, false)[0]?.standing).toBe(GANGWAY_BEFORE_APPROVAL);
    expect(gangwaysUnderWords(review)).toBe(`Under the 1.1 m of the guidance: ${SCOTTISH_GANGWAY_GUIDANCE.source}.`);
  });
  it("are none where nobody measured", () => {
    expect(sheetGangways(null, LONDON, true)).toEqual([]);
    expect(sheetGangways(undefined, LONDON, true)).toEqual([]);
  });
});

describe("a measured place and a decision made on an earlier version", () => {
  const at = (x: number, widthM: number): GangwayReviewItem => item(W1, "the window wall", widthM, { location: { kind: "segment", from: { x, z: 0 }, to: { x, z: widthM } } });
  it("go together while the place has hardly moved and is as wide as it was", () => {
    expect(gangwayDecisionHolds(at(3, 0.7), at(3, 0.7))).toBe(true);
    expect(gangwayDecisionHolds(at(3.9, 0.74), at(3, 0.7))).toBe(true);
  });
  it("part when it is wider, narrower or somewhere else", () => {
    expect(gangwayDecisionHolds(at(3, 0.76), at(3, 0.7))).toBe(false);
    expect(gangwayDecisionHolds(at(3, 0.64), at(3, 0.7))).toBe(false);
    expect(gangwayDecisionHolds(at(4.2, 0.7), at(3, 0.7))).toBe(false);
  });
  it("take nothing from a state that was sent with the measuring", () => {
    const [bare] = gangwaysAsMeasured({ items: [item(W1, "the window wall", 0.66, { status: "approved", reviewer: "Whoever sent it", decisionNote: "x", decidedAt: AT })] }).items;
    expect(bare).toEqual(item(W1, "the window wall", 0.66));
  });
});
