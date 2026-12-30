import { describe, expect, it } from "vitest";
import {
  DecideGangwaysSchema,
  GANGWAYS_NOT_MEASURED,
  GANGWAY_BEFORE_APPROVAL,
  GANGWAY_NOTE_MAX,
  GANGWAY_NOTE_NEEDED,
  GANGWAY_NOT_DECIDED,
  GANGWAY_PLACES_MAX,
  NO_TIGHT_GANGWAY,
  gangwayBetweenWords,
  gangwayCarriedWords,
  gangwayCountsWords,
  gangwayDecidedWords,
  gangwayGuidanceWords,
  gangwayKeyOf,
  gangwayMarksWords,
  gangwayNoteNeeded,
  gangwayNotesLeftOutWords,
  gangwayNotesToSend,
  gangwayOlderMarksWords,
  gangwayPlaceMark,
  gangwayPlacesWords,
  gangwayWhereWords,
  gangwayWidthWords,
  gangwaysHold,
  gangwaysHoldWords,
  gangwaysOf,
  gangwaysEarlierWords,
  gangwaysUnderWords,
  hasGangwayMarks,
  sheetGangways,
  type GangwayPlace,
  type GangwayPlaceDecision,
} from "../gangway-decisions.js";
import { SCOTTISH_GANGWAY_GUIDANCE, gangwayDecisionHolds, gangwaysAsMeasured, withGangwayDecisions, type GangwayReviewItem } from "../gangway-review.js";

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
/** What stands either side of a place, as the planner writes it down with the place. */
const between = <Place extends { readonly sides: readonly string[] }>(one: Place, ...sides: string[]): Place => ({ ...one, sides });
/** The message with room for every note. */
const message = (...places: GangwayPlace[]): string => gangwayNotesToSend(places, 2000).words;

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
  it("have the same marks whatever order the list comes in, and with a millimetre's difference, which nobody reads, along the wall", () => {
    const along = (n: number, x: number, widthM: number): GangwayPlace => ({ ...place(`gangway:zMin:g-${String(n)}+wall:zMin`, "the window wall", widthM), location: { kind: "segment", from: { x, z: 0 }, to: { x, z: widthM } } });
    const places = [along(1, 6, 0.661), along(2, 2, 0.664), along(3, 4, 0.669), along(4, 9, 0.62)];
    const marksOf = (list: readonly GangwayPlace[]): Record<string, string> => Object.fromEntries(gangwaysOf(list).flatMap((group) => group.places.map((one) => [one.id, gangwayPlaceMark(group, one)])));
    const said = marksOf(places);
    expect(places.map(({ id }) => said[id])).toEqual(["1d", "1b", "1c", "1a"]);
    for (const other of [[...places].reverse(), [...places].sort((a, b) => a.id.localeCompare(b.id)), [...places].sort((a, b) => b.widthM - a.widthM)]) expect(marksOf(other)).toEqual(said);
    expect(gangwaysOf(places)[0]?.narrowestM).toBe(0.62);
  });
  it("are named by their marks, three in a row and more as one run", () => {
    const [group] = gangwaysOf(Array.from({ length: 7 }, (_, n) => place(`gangway:zMin:g-${String(n)}+wall:zMin`, "the window wall", 0.6 + n / 100)));
    if (group === undefined) throw new Error("no group");
    const some = (...at: number[]): string => gangwayMarksWords(group, group.places.filter((_, index) => at.includes(index)));
    expect([some(0), some(0, 1), some(0, 2, 3, 4), some(0, 1, 3, 5, 6), some(0, 1, 2, 4, 5, 6), some(0, 1, 2, 3, 4, 5, 6)]).toEqual(["1a", "1a, 1b", "1a, 1c to 1e", "1a, 1b, 1d, 1f, 1g", "1a to 1c, 1e to 1g", "1a to 1g"]);
  });
  it("leave a place whose id follows no rule by itself", () => {
    expect([W1, "gangway:spine:a+b", "gangway:north:a", "something"].map(gangwayKeyOf)).toEqual(["zMin", "spine", "gangway:north:a", "something"]);
  });
});

describe("the words", () => {
  it("say of a layout that came without a list only that, and nothing of whether somebody measured it", () => {
    expect([GANGWAYS_NOT_MEASURED, NO_TIGHT_GANGWAY]).toEqual(["No measurement of its gangways came with this layout.", "No gangway under 1.1 m."]);
  });
  it("say which version before it had tight places, how many, how narrow, and how they stood", () => {
    const refused = place("gangway:zMin:a+wall:zMin", "the window wall", 0.62, decided({ decision: "denied" }));
    expect(gangwaysEarlierWords({ version: 2, places: [refused, place("gangway:zMin:b+wall:zMin", "the window wall", 0.7, decided()), place("gangway:zMin:c+wall:zMin", "the window wall", 0.7)] }))
      .toBe("Version 2 had 3 places under 1.1 m (the narrowest 0.62 m): 1 accepted, 1 refused, 1 to decide.");
    expect(gangwaysEarlierWords({ version: 11, places: [refused] })).toBe("Version 11 had 1 place under 1.1 m (0.62 m): 1 refused.");
  });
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
  it("name what a place stands between, as the planner wrote it down, and nothing where it wrote nothing", () => {
    expect(gangwayBetweenWords([between(place(D1, "the door wall", 0.9), "the door wall", "Table 11's chairs")])).toBe("between the door wall and Table 11's chairs");
    expect(gangwayBetweenWords([between(place("gangway:spine:a+b", "the middle", 0.9), "Table 1's chairs", "the lectern")])).toBe("between Table 1's chairs and the lectern");
    expect(gangwayBetweenWords([place(D1, "the door wall", 0.9)])).toBe("");
    expect(gangwayBetweenWords([between(place(D1, "the door wall", 0.9), "the door wall")])).toBe("");
  });
  it("name every table of several, the narrowest place's first", () => {
    const wall = (widthM: number, side: string): GangwayPlace => between(place(`gangway:xMax:${side}+wall:xMax`, "the door wall", widthM), "the door wall", side);
    expect(gangwayBetweenWords([wall(0.9, "Table 2's chairs"), wall(0.6, "Table 7's chairs")])).toBe("between the door wall and the chairs of Table 7 and Table 2");
    expect(gangwayBetweenWords([wall(0.9, "Table 2's chairs"), wall(0.6, "the lectern")])).toBe("between the door wall and the lectern and Table 2's chairs");
    const five = [wall(0.9, "Table 2's chairs"), wall(0.6, "Table 7's chairs"), wall(0.7, "Table 5's chairs"), wall(0.8, "Table 4's chairs"), wall(1, "Table 9's chairs")];
    expect(gangwayBetweenWords(five)).toBe("between the door wall and the chairs of Table 7, Table 5, Table 4, Table 2 and Table 9");
    // Tables without a number are all "the round": said once.
    expect(gangwayBetweenWords([wall(0.6, "the round's chairs"), wall(0.7, "the round's chairs"), wall(0.8, "the round's chairs"), wall(0.9, "the round's chairs")])).toBe("between the door wall and the round's chairs");
  });
  it("name both sides of each place in the middle, where nothing is common to them", () => {
    const pair = (widthM: number, one: string, other: string): GangwayPlace => between(place(`gangway:spine:${one}+${other}`, "the middle", widthM), one, other);
    expect(gangwayBetweenWords([pair(0.9, "Table 3's chairs", "Table 4's chairs"), pair(0.8, "Table 1's chairs", "Table 2's chairs")]))
      .toBe("between Table 1's chairs and Table 2's chairs, and between Table 3's chairs and Table 4's chairs");
    expect(gangwayBetweenWords([pair(0.9, "Table 3", "Table 4"), pair(0.8, "Table 1", "Table 2"), pair(1, "Table 5", "Table 6"), pair(1.05, "Table 7", "Table 8")]))
      .toBe("between Table 1 and Table 2, between Table 3 and Table 4, between Table 5 and Table 6, and between Table 7 and Table 8");
  });
  it("leave out two sides that have the same words, which tell nobody where that is, and say so beside others that do", () => {
    const pair = (n: number, one: string, other: string): GangwayPlace => between(place(`gangway:spine:${String(n)}+x`, "the middle", 0.6 + n / 100), one, other);
    const rounds = [1, 2].map((n) => pair(n, "the round's chairs", "the round's chairs"));
    expect(gangwayBetweenWords(rounds)).toBe("");
    expect(gangwayBetweenWords([...rounds, pair(3, "Table 3's chairs", "Table 4's chairs")])).toBe("between Table 3's chairs and Table 4's chairs, and between others without a number");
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
    expect(message(
      place(W1, "the window wall", 0.66, refused), place(W2, "the window wall", 0.7, refused), place(D1, "the door wall", 0.9, change), place("x", "the middle", 1, decided({ note: "Fine" })), place("y", "the end wall", 1),
    )).toBe("1a, 1b, the window wall (the narrowest 0.66 m): Too tight for the trolley\n2, the door wall (0.90 m): Take one chair off the end");
    expect(message(place(W1, "the window wall", 0.66, decided()))).toBe("");
    // Said of one place of a wall, it has that place's own width.
    expect(message(place(W1, "the window wall", 0.66, decided()), place(W2, "the window wall", 0.72, change))).toBe("1b, the window wall (0.72 m): Take one chair off the end");
  });
  it("begins each line of that message with the plan's marks, and names every table that a note is about", () => {
    expect(message(
      between(place(W1, "the wall", 0.66, refused), "the wall", "Table 4's chairs"),
      between(place(D1, "the wall", 0.9, change), "the wall", "Table 11's chairs"),
    )).toBe("1, between the wall and Table 4's chairs (0.66 m): Too tight for the trolley\n2, between the wall and Table 11's chairs (0.90 m): Take one chair off the end");
    const five = [1, 2, 3, 4, 5].map((n) => between(place(`gangway:zMin:g-${String(n)}+wall:zMin`, "the wall", 0.6 + n / 100, refused), "the wall", `Table ${String(n)}'s chairs`));
    expect(message(...five)).toBe("1a to 1e, between the wall and the chairs of Table 1, Table 2, Table 3, Table 4 and Table 5 (the narrowest 0.61 m): Too tight for the trolley");
  });
  it("says of a place between two tables without a number which one it is by its mark, and of the middle that it is there", () => {
    const pair = (n: number, one: string, other: string, decision: GangwayPlaceDecision | null): GangwayPlace => between(place(`gangway:spine:${String(n)}+x`, "the middle", 0.6 + n / 100, decision), one, other);
    expect(message(pair(1, "the round's chairs", "the round's chairs", decided()), pair(2, "the round's chairs", "the round's chairs", refused), pair(3, "Table 3's chairs", "Table 4's chairs", change)))
      .toBe("1b, the middle (0.62 m): Too tight for the trolley\n1c, the middle, between Table 3's chairs and Table 4's chairs (0.63 m): Take one chair off the end");
  });
  it("holds whole notes in that message, and says which found no room in it", () => {
    const long = (letter: string): GangwayPlaceDecision => decided({ decision: "denied", note: letter.repeat(GANGWAY_NOTE_MAX) });
    const places = [1, 2, 3, 4].map((n) => between(place(`gangway:zMin:g-${String(n)}+wall:zMin`, "the window wall", 0.6 + n / 100, long("abcd"[n - 1] ?? "")), "the window wall", `Table ${String(n)}'s chairs`));
    const last = between(place(D1, "the door wall", 0.9, change), "the door wall", "Table 11's chairs");
    const { words, lines, leftOut } = gangwayNotesToSend([...places, last], 2000);
    expect(lines.map(({ line }) => line).join("\n")).toBe(words);
    expect(words.length).toBeLessThanOrEqual(2000);
    expect(words.split("\n").map((line) => line.slice(-3))).toEqual(["aaa", "bbb", "ccc", "end"]);
    expect(leftOut).toEqual(["1d, between the window wall and Table 4's chairs"]);
    expect(gangwayNotesLeftOutWords(leftOut)).toBe("1 note does not fit in this message and is left out: 1d, between the window wall and Table 4's chairs.");
    expect(gangwayNotesLeftOutWords(["the window wall", "the door wall"])).toBe("2 notes do not fit in this message and are left out: the window wall; the door wall.");
    expect(gangwayNotesLeftOutWords([])).toBeNull();
    expect(gangwayNotesToSend([last], 2000).leftOut).toEqual([]);
  });
  it("tells every line that stands, also one that found no room: nobody is told that it stands no longer", () => {
    const places = [1, 2, 3].map((n) => place(`gangway:zMin:g-${String(n)}+wall:zMin`, "the window wall", 0.6 + n / 100, decided({ decision: "denied", note: "abc".charAt(n - 1).repeat(40) })));
    const all = gangwayNotesToSend(places, 2000), some = gangwayNotesToSend(places, 100);
    expect([all.lines.length, some.lines.length]).toEqual([3, 1]);
    expect(all.standing).toEqual(all.lines.map(({ line }) => line));
    expect(some.standing).toEqual(all.standing);
  });
  it("calls a place in that message as it is called wherever the message is spoken of", () => {
    const middle = place("gangway:spine:a+b", "the middle", 0.62), other = place("gangway:spine:c+d", "the middle", 0.7, decided({ decision: "denied", note: "Too tight" }));
    const wall = between(place(D1, "the door wall", 0.9), "the door wall", "Table 11's chairs");
    const [first, second] = gangwaysOf([middle, other, wall]);
    if (first === undefined || second === undefined) throw new Error("two gangways");
    expect(gangwayWhereWords(first, [middle])).toBe("1a, the middle");
    expect(gangwayWhereWords(first, first.places)).toBe("1a, 1b, the middle");
    expect(gangwayWhereWords(second, second.places)).toBe("2, between the door wall and Table 11's chairs");
    expect(gangwayNotesToSend([middle, other, wall], 2000).lines.map(({ where }) => where)).toEqual([gangwayWhereWords(first, [other])]);
  });
});

describe("the marks in a message", () => {
  const denied = (note: string): GangwayPlaceDecision => decided({ decision: "denied", note });
  const spots = (count: number, gangway: string, id: (n: number) => string, notes: (n: number) => GangwayPlaceDecision | null): GangwayPlace[] =>
    Array.from({ length: count }, (_, n) => place(id(n), gangway, 0.6 + n / 100, notes(n)));
  it("are found in every line that we write", () => {
    const written = [
      message(...spots(1, "the middle", () => "gangway:spine:a+b", () => denied("Too tight"))),
      message(...spots(5, "the window wall", (n) => `gangway:zMin:g-${String(n)}+wall:zMin`, (n) => denied(n === 1 ? "Another" : "Too tight"))),
      message(...spots(2, "the middle", (n) => `gangway:spine:${String(n)}+x`, () => denied("Too tight")).map((one) => ({ ...one, widthM: 0.62 }))),
      message(...spots(30, "the window wall", (n) => `gangway:zMin:g-${String(n)}+wall:zMin`, (n) => (n === 28 ? denied("Too tight") : null))),
      message(between(place(D1, "the door wall", 0.9, denied("Too tight")), "the door wall", "Table 11 (the family's)'s chairs")),
      message(place(W1, "the window wall", 0.66), place(D1, "the door wall", 0.9, denied("Too tight"))),
    ];
    expect(written.map((words) => words.split(" (")[0])).toEqual(["1, the middle", "1a, 1c to 1e, the window wall", "1a, 1b, the middle", "1ac, the window wall", "1, between the door wall and Table 11", "2, the door wall"]);
    for (const words of written) for (const line of words.split("\n")) {
      expect(hasGangwayMarks(line), line).toBe(true);
      expect(hasGangwayMarks(`Hello Fiona,\n${line} And then some.\nWith best wishes`), line).toBe(true);
      // Without its note, once that has been removed.
      expect(hasGangwayMarks(line.slice(0, line.indexOf("): ") + 1)), line).toBe(true);
    }
  });
  it.each([
    "2 chairs away", "2 chairs away from the wall (0.90 m)", "2, 3 and 5 are too close to the wall", "1.5 m is too tight, 0.90 m would do", "3 tables, please, and 1b wider", "10a Glassford Street, by the door (the side one): ring twice",
    "Move them:  1b, the middle (0.62 m): Too tight", "- 1b, the middle (0.62 m): Too tight", "12, on the balcony (2 m): the band", "", "\n\n",
  ])("are not found in a sentence that only looks like one: %s", (words) => {
    expect(hasGangwayMarks(words)).toBe(false);
  });
  it("are looked for in no time in the longest message, whatever is in it", () => {
    const from = performance.now();
    for (const words of ["1, ".repeat(700), `${"1a to ".repeat(330)}(`, `1, ${" (0.62".repeat(280)}`, "1\n".repeat(1_000)]) expect(hasGangwayMarks(words.slice(0, 2000))).toBe(false);
    expect(performance.now() - from).toBeLessThan(500);
  });
  it("are said to be an older version's once a later send has followed the answer, by its number or, where nobody knows it, as the one before", () => {
    const note = "1b, the middle (0.62 m): Too tight";
    const history = [
      { toStatus: "submitted", note, version: 1 }, { toStatus: "changes_requested", note, version: 1 }, { toStatus: "submitted", note: null, version: 2 },
      { toStatus: "rejected", note, version: null }, { toStatus: "submitted", note: null }, { toStatus: "changes_requested", note }, { toStatus: "withdrawn", note: null },
      { toStatus: "submitted", note: null, version: 4 }, { toStatus: "changes_requested", note: "2 chairs away", version: 4 }, { toStatus: "submitted", note: null, version: 5 }, { toStatus: "changes_requested", note, version: 5 },
    ] as const;
    const before = "Its marks are those of the version sent before.";
    // The planner's own words, an answer without a mark, and the newest answer say nothing.
    expect(history.map((_, index) => gangwayOlderMarksWords(history, index))).toEqual([null, "Its marks are those of version 1.", null, before, null, before, null, null, null, null, null]);
    expect(gangwayOlderMarksWords(history, 99)).toBeNull();
  });
});

describe("a setup sheet's gangways", () => {
  const accepted = { status: "approved", reviewer: "Elaine Grant", decidedAt: AT } as const;
  const of = (n: number, widthM: number, overrides: Partial<GangwayReviewItem> = {}): GangwayReviewItem =>
    item(`gangway:zMin:g-${String(n)}+wall:zMin`, "the window wall", widthM, { sides: ["the window wall", `Table ${String(n)}'s chairs`], ...overrides });
  it("are a line of its own for each place with a note, and one for the others with the same answer, each with its marks and its tables", () => {
    const lines = sheetGangways({ items: [
      of(1, 0.66, { ...accepted, decisionNote: "Trolley out" }), of(2, 0.7, { ...accepted, decisionNote: "Trolley out" }), of(3, 0.8, accepted), of(4, 0.75, accepted),
    ] }, LONDON, true);
    expect(lines.map(({ marks, title, width, note }) => [marks, title, width, note])).toEqual([
      ["1a", "The window wall", "0.66 m, between the window wall and Table 1's chairs", "Trolley out"],
      ["1b", "The window wall", "0.70 m, between the window wall and Table 2's chairs", "Trolley out"],
      ["1c, 1d", "The window wall", "2 places, the narrowest 0.75 m, between the window wall and the chairs of Table 4 and Table 3", null],
    ]);
    expect(new Set(lines.map(({ key }) => key)).size).toBe(3);
    expect(lines[0]?.standing).toMatch(/^Accepted by Elaine Grant, /u);
  });
  it("say of five places without a word between them, as wide as each other, which one has the note", () => {
    const middle = (n: number, overrides: Partial<GangwayReviewItem> = {}): GangwayReviewItem => item(`gangway:spine:${String(n)}+x`, "the middle", 0.62, { ...accepted, sides: ["the round's chairs", "the round's chairs"], location: { kind: "segment", from: { x: n, z: 0 }, to: { x: n, z: 0.62 } }, ...overrides });
    const lines = sheetGangways({ items: [middle(4), middle(2, { decisionNote: "An usher stands here from 22:00" }), middle(5), middle(1), middle(3)] }, LONDON, true);
    expect(lines.map(({ marks, title, width, note }) => [marks, title, width, note])).toEqual([
      ["1a, 1c to 1e", "The middle", "4 places, 0.62 m each", null],
      ["1b", "The middle", "0.62 m", "An usher stands here from 22:00"],
    ]);
  });
  it("tell two walls of the same name apart by their marks and their tables", () => {
    const wall = (id: string, widthM: number, table: string): GangwayReviewItem => item(id, "the wall", widthM, { ...accepted, sides: ["the wall", table] });
    expect(sheetGangways({ items: [wall(W1, 0.66, "Table 4's chairs"), wall(D1, 0.9, "Table 11's chairs")] }, LONDON, true).map(({ marks, title, width }) => `${marks} ${title}: ${width}`)).toEqual([
      "1 The wall: 0.66 m, between the wall and Table 4's chairs", "2 The wall: 0.90 m, between the wall and Table 11's chairs",
    ]);
  });
  it("say at which width and on which version somebody decided, where the place was as wide as is written here", () => {
    const standing = (widthM: number, rest: Partial<GangwayReviewItem>): string | undefined => sheetGangways({ items: [of(1, widthM, { ...accepted, ...rest })] }, LONDON, true)[0]?.standing;
    expect(standing(0.86, { decidedWidthM: 0.9, decidedOnVersion: 1 })).toMatch(/^Accepted at 0\.90 m by Elaine Grant, .*14 Jun.* 09:40, on version 1\.$/u);
    expect(standing(0.86, { decidedWidthM: 0.9 })).toMatch(/^Accepted at 0\.90 m by Elaine Grant, .*14 Jun.* 09:40\.$/u);
    // As it is written, in centimetres: a width that reads the same is the one they saw.
    for (const same of [0.86, 0.8674]) expect(standing(0.86, { decidedWidthM: same, decidedOnVersion: 1 })).toMatch(/^Accepted by Elaine Grant, .*14 Jun.* 09:40\.$/u);
  });
  it("say of one that nobody decided whether the layout is approved already", () => {
    const review = { items: [item(W1, "the window wall", 0.66)] };
    expect(sheetGangways(review, LONDON, true)[0]?.standing).toBe(GANGWAY_NOT_DECIDED);
    expect(sheetGangways(review, LONDON, false)[0]?.standing).toBe(GANGWAY_BEFORE_APPROVAL);
    expect(gangwaysUnderWords(review, "The plan")).toBe(`The plan shows each by its mark. Under the 1.1 m of the guidance: ${SCOTTISH_GANGWAY_GUIDANCE.source}.`);
    // A sheet that has no plan is not said to show anything on it.
    expect(gangwaysUnderWords(review, null)).toBe(`Under the 1.1 m of the guidance: ${SCOTTISH_GANGWAY_GUIDANCE.source}.`);
  });
  it("are none where no list came", () => {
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
  it("keep the width and the version that the decision was made on", () => {
    const decidedOn = { ...at(3, 0.9), status: "approved", reviewer: "Elaine Grant", decidedAt: AT, decidedOnVersion: 1 } as const;
    expect(withGangwayDecisions([at(3, 0.86)], [decidedOn])[0]).toMatchObject({ widthM: 0.86, status: "approved", decidedWidthM: 0.9, decidedOnVersion: 1 });
    // Worked out again from a list that carries it already.
    expect(withGangwayDecisions([at(3, 0.84)], withGangwayDecisions([at(3, 0.86)], [decidedOn]))[0]).toMatchObject({ widthM: 0.84, status: "approved", decidedWidthM: 0.9 });
  });
  it("take nothing from a state that was sent with the measuring", () => {
    const [bare] = gangwaysAsMeasured({ items: [item(W1, "the window wall", 0.66, { status: "approved", reviewer: "Whoever sent it", decisionNote: "x", decidedAt: AT, decidedWidthM: 2, decidedOnVersion: 9 })] }).items;
    expect(bare).toEqual(item(W1, "the window wall", 0.66));
  });
});
