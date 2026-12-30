import { describe, expect, it } from "vitest";
import { HallkeeperSheetV2Schema, PAPER_MARK_UNREADABLE, changedLineWords, isSheetLineSource, sheetSetupSteps, type HallkeeperSheetV2, type ManifestRowV2 } from "@omnitwin/types";
import {
  FOR_THE_VENUE,
  changesOnOtherPlan,
  changesTold,
  differingLines,
  givenToThisNote,
  layChangesOver,
  lineOf,
  lineStateOf,
  linesOnCopy,
  noteChangeOf,
  noteChangeSince,
  noteFromOf,
  printedLinesMark,
  type LineChangeRecord,
  type OtherPlanRecord,
} from "../lib/sheet-line-changes.js";
import { lineSourceId } from "../services/change-sheet-line.js";

// ---------------------------------------------------------------------------
// The lines of an approved sheet that the venue changed, laid over it: what a
// page and its paper are served, what a printed copy's mark says, and which
// checks still stand. Pure; how the changes are written and read is held on
// PostgreSQL in sheet-line-changes-postgres.test.ts.
// ---------------------------------------------------------------------------

const EVENT = "33333333-3333-4333-8333-333333333333";
const OTHER_EVENT = "44444444-4444-4444-8444-444444444444";
const [AILSA, GRAHAM] = ["55555555-5555-4555-8555-555555555555", "66666666-6666-4666-8666-666666666666"];
const [TABLE, TOP, LINEN] = ["furniture|Centre|Round table|0", "furniture|North wall|Top table|0", "dress|Centre|Tablecloth|0"];
const at = (clock: string): Date => new Date(`2027-06-14T${clock}:00.000Z`);

const row = (key: string, qty: number, notes = "", isAccessory = false): ManifestRowV2 =>
  ({ key, name: key.split("|")[2] ?? key, category: isAccessory ? "decor" : "table", qty, afterDepth: 0, isAccessory, notes, positions: [] });

/** Twelve tables near the stage, a top table, and linen that repeats the notes of both. */
const approved: HallkeeperSheetV2 = HallkeeperSheetV2Schema.parse({
  config: { id: "6d1f8a52-3c1b-4f6e-9b1a-0a4c2b7e9d10", name: "Wedding", guestCount: 120, layoutStyle: "dinner-rounds" },
  venue: { name: "Test venue", address: "Test address", timezone: "Europe/London" },
  space: { name: "Grand Hall", widthM: 21, lengthM: 10.5, heightM: 7 },
  timing: null, instructions: null, diagramUrl: null, floorPlan: null, approval: null,
  webViewUrl: "https://venviewer.test/hallkeeper/x", generatedAt: at("06:00").toISOString(),
  phases: [
    { phase: "furniture", zones: [{ zone: "Centre", rows: [row(TABLE, 12, "Near the stage")] }, { zone: "North wall", rows: [row(TOP, 1, "Facing the room")] }] },
    { phase: "dress", zones: [{ zone: "Centre", rows: [row(LINEN, 13, "Near the stage · Facing the room", true)] }] },
  ],
  totals: { entries: [{ name: "Round table", category: "table", qty: 12 }], totalRows: 3, totalItems: 26 },
});

let press = 0;
const change = (number: number, partial: Partial<LineChangeRecord> = {}): LineChangeRecord => ({
  number, rowKey: TABLE, wasQuantity: 12, nowQuantity: 13, noteChanged: false, note: null, noteFrom: 0, why: null,
  by: "Ailsa", byId: AILSA, at: at("08:40"), pressKey: `77777777-7777-4777-8777-${String(++press).padStart(12, "0")}`, ...partial,
});
const FIRST = change(1);
const BACK = change(2, { wasQuantity: 13, nowQuantity: 12, at: at("08:55"), by: "Graham", byId: GRAHAM });
const NOTED = change(1, { nowQuantity: 12, noteChanged: true, note: "Away from the stage", noteFrom: 1 });

const laid = (made: readonly LineChangeRecord[], reader: Parameters<typeof layChangesOver>[1]["reader"] = FOR_THE_VENUE): HallkeeperSheetV2 =>
  layChangesOver(approved, { version: 3, eventId: EVENT, made, changedForAnEvent: false, reader });
const rowIn = (sheet: HallkeeperSheetV2, key: string): ManifestRowV2 | undefined => lineOf(sheet, key)?.row;

describe("a change laid over the approved sheet", () => {
  it("puts the number that holds in its own row, and leaves every other part as it was approved", () => {
    const before = structuredClone(approved);
    const sheet = laid([FIRST]);
    expect(rowIn(sheet, TABLE)).toEqual({ ...rowIn(approved, TABLE), qty: 13 });
    expect(rowIn(sheet, TOP)).toEqual(rowIn(approved, TOP));
    expect(rowIn(sheet, LINEN)).toEqual(rowIn(approved, LINEN));
    const { lineChanges, phases: _phases, ...rest } = sheet;
    const { phases: _approvedPhases, ...approvedRest } = approved;
    expect(rest).toEqual(approvedRest);
    expect(lineChanges).toMatchObject({ version: 3, eventId: EVENT, mayChange: false, lines: [{ rowKey: TABLE, onPlan: 12, noteChanged: false, last: 1 }] });
    // What was given is not what is changed: the approved sheet is the same object as before, and the same words.
    expect(approved).toEqual(before);
  });

  it("says a sheet without any change once, with who may change it", () => {
    const sheet = laid([], { kind: "venue", userId: AILSA, mayChange: true });
    expect(sheet.lineChanges).toEqual({ version: 3, eventId: EVENT, mayChange: true, lines: [], made: [], otherPlans: [] });
    expect(sheet.phases).toBe(approved.phases);
  });

  it("follows each change in its order, back to what was approved", () => {
    expect(lineStateOf(approved, row(TABLE, 12, "Near the stage"), [FIRST, BACK])).toEqual({ quantity: 12, note: "Near the stage", noteChanged: false, noteFrom: 0, noteBy: 0, last: 2 });
    const sheet = laid([FIRST, BACK]);
    expect(rowIn(sheet, TABLE)).toEqual(rowIn(approved, TABLE));
    expect(sheet.lineChanges?.lines).toEqual([{ rowKey: TABLE, onPlan: 12, noteChanged: false, last: 2 }]);
  });

  it("names the press only to whoever made it: a page looks for its own after a lost answer", () => {
    const mine = changesTold(approved, [FIRST, BACK], AILSA);
    expect(mine.map((told) => ({ mine: told.mine, press: told.press, by: told.by }))).toEqual([
      { mine: true, press: FIRST.pressKey, by: "Ailsa" }, { mine: false, press: undefined, by: "Graham" },
    ]);
    expect(changesTold(approved, [FIRST], null)[0]).not.toHaveProperty("press");
  });

  it("changes the note, says what it said, and says the same on the linen that repeats it", () => {
    const sheet = laid([NOTED]);
    expect(rowIn(sheet, TABLE)?.notes).toBe("Away from the stage");
    // The top table's words are still the linen's.
    expect(rowIn(sheet, LINEN)?.notes).toBe("Away from the stage · Facing the room");
    expect(sheet.lineChanges?.lines).toEqual([
      { rowKey: TABLE, onPlan: 12, noteChanged: true, approvedNote: "Near the stage", last: 1 },
      { rowKey: LINEN, onPlan: 13, noteChanged: true, approvedNote: "Near the stage · Facing the room", last: 1, noteBy: 1 },
    ]);
    expect(sheet.lineChanges?.made[0]?.note).toEqual({ was: "Near the stage", now: "Away from the stage" });
  });

  it("knows a note that came back, and one whose words are gone", () => {
    expect(noteFromOf(approved, [NOTED], TABLE, "Near the stage", 2)).toBe(0);
    expect(noteFromOf(approved, [NOTED, change(2, { noteChanged: true, note: "By the door", noteFrom: 2 })], TABLE, "Away from the stage", 3)).toBe(1);
    expect(noteFromOf(approved, [NOTED], TABLE, "By the door", 2)).toBe(2);
    const gone = laid([{ ...NOTED, note: null }]);
    expect(rowIn(gone, TABLE)?.notes).toBe("");
    expect(gone.lineChanges?.made[0]?.note).toEqual({ was: "Near the stage", now: null });
  });

  it("tells a reader from outside the venue what holds, and no name, time, reason or earlier number", () => {
    const sheet = laid([change(1, { why: "For the band" }), change(2, { wasQuantity: 13, nowQuantity: 14 })], { kind: "outside" });
    expect(rowIn(sheet, TABLE)?.qty).toBe(14);
    expect(sheet.lineChanges).toEqual({ version: 3, eventId: null, mayChange: false, made: [], otherPlans: [], lines: [{ rowKey: TABLE, onPlan: 12, noteChanged: false }] });
    expect(JSON.stringify(sheet)).not.toMatch(/Ailsa|For the band|08:40|wasQuantity/u);
    // A line changed back is their own plan again, and nothing is said.
    expect(laid([FIRST, BACK], { kind: "outside" })).not.toHaveProperty("lineChanges");
  });

  it("served for no event, says that a line was changed for one, and what its reader does next: no number, no line, nobody", () => {
    const forNobody = { version: 3, eventId: null, made: [], changedForAnEvent: true };
    const owner = layChangesOver(approved, { ...forNobody, reader: { kind: "outside" } });
    expect(owner.lineChanges).toEqual({ version: 3, eventId: null, mayChange: false, made: [], otherPlans: [], lines: [], changedForEvent: "ask_the_venue" });
    expect(owner.phases).toEqual(approved.phases);
    expect(layChangesOver(approved, { ...forNobody, reader: FOR_THE_VENUE }).lineChanges).toMatchObject({ lines: [], made: [], changedForEvent: "open_its_event" });
    // Nothing was changed: an owner is told nothing, and the venue's own people read a sheet like any other.
    expect(layChangesOver(approved, { ...forNobody, changedForAnEvent: false, reader: { kind: "outside" } })).not.toHaveProperty("lineChanges");
    expect(laid([]).lineChanges).not.toHaveProperty("changedForEvent");
  });

  it("carries what another plan has where there is any, also on a sheet that is not approved", () => {
    const otherPlans = [{ snapshotId: "5b8f2c1e-3d4a-4f6b-9c7d-1e2f3a4b5c6d", name: "Gala, first plan", made: [...changesTold(approved, [FIRST], null)] }];
    const nothing = { eventId: EVENT, made: [], changedForAnEvent: false, reader: FOR_THE_VENUE };
    const next = layChangesOver(approved, { ...nothing, version: 4, otherPlans });
    expect(rowIn(next, TABLE)?.qty).toBe(12);
    expect(next.lineChanges).toMatchObject({ version: 4, made: [], lines: [], otherPlans });
    expect(layChangesOver(approved, { ...nothing, version: null, otherPlans }).lineChanges).toMatchObject({ version: null, otherPlans });
    expect(layChangesOver(approved, { ...nothing, version: null })).not.toHaveProperty("lineChanges");
  });

  it("names of another plan's changes those that nobody has looked at, that still differ, and that this one was approved after", () => {
    const on = (change: LineChangeRecord, lookedAt: Date | null = null) => ({ ...change, lookedAt });
    const read = (made: readonly OtherPlanRecord[], approvedAt: Date | null): readonly number[] => changesOnOtherPlan(approved, made, approvedAt, null).map((told) => told.number);
    const TOP_ONE = change(3, { rowKey: TOP, wasQuantity: 1, nowQuantity: 2, at: at("09:10") });
    expect(read([on(FIRST), on(TOP_ONE)], at("09:30"))).toEqual([1, 3]);
    expect(read([on(FIRST), on(TOP_ONE)], null)).toEqual([1, 3]);
    // Approved between the two: the second is of a plan that is in use beside this one.
    expect(read([on(FIRST), on(TOP_ONE)], at("09:00"))).toEqual([1]);
    expect(read([on(FIRST), on(TOP_ONE)], at("08:00"))).toEqual([]);
    expect(read([on(FIRST, at("09:20")), on(TOP_ONE)], null)).toEqual([3]);
    // Changed back there, so nothing is missing here.
    expect(read([on(FIRST), on(BACK), on(TOP_ONE)], null)).toEqual([3]);
  });

  it("leaves out a change of a line that the sheet does not have", () => {
    const sheet = laid([change(1, { rowKey: "furniture|Nowhere|Lectern|0" })]);
    expect(sheet.phases).toEqual(approved.phases);
    expect(sheet.lineChanges?.lines).toEqual([]);
  });
});

// Twelve tables and a long one in the middle of the room, one kind of cloth on
// both, and a top table by the wall with cloths of its own. The allergy stands
// on every one of these lines.
const ALLERGY = "Nut allergy: use the plain cloths";
const IVORY = "Ivory cloths";
const [LONG, TOP_LINEN] = ["furniture|Centre|Long table|0", "dress|North wall|Tablecloth|0"];
const dressed = (tables: string, linen: string, long = ""): HallkeeperSheetV2 => ({
  ...approved,
  phases: [
    { phase: "furniture", zones: [{ zone: "Centre", rows: [row(TABLE, 12, tables), row(LONG, 1, long)] }, { zone: "North wall", rows: [row(TOP, 1, tables)] }] },
    { phase: "dress", zones: [{ zone: "Centre", rows: [row(LINEN, 13, linen, true)] }, { zone: "North wall", rows: [row(TOP_LINEN, 1, tables, true)] }] },
  ],
});
const over = (sheet: HallkeeperSheetV2, made: readonly LineChangeRecord[]): HallkeeperSheetV2 =>
  layChangesOver(sheet, { version: 3, eventId: EVENT, made, changedForAnEvent: false, reader: FOR_THE_VENUE });
const noted = (number: number, note: string | null, more: Partial<LineChangeRecord> = {}): LineChangeRecord =>
  change(number, { nowQuantity: 12, noteChanged: true, note, noteFrom: number, at: at(`08:${String(40 + number)}`), ...more });
const linen = (number: number, more: Partial<LineChangeRecord> = {}): LineChangeRecord =>
  change(number, { rowKey: LINEN, wasQuantity: 13, nowQuantity: 14, at: at(`08:${String(40 + number)}`), ...more });

describe("the cloths' line repeats the tables' note that stands", () => {
  const sheet = dressed(IVORY, IVORY);

  it("also once the number of cloths was changed after it: the old cloths do not come back under an allergy", () => {
    const laidOver = over(sheet, [noted(1, ALLERGY), linen(2)]);
    expect(rowIn(laidOver, LINEN)).toMatchObject({ qty: 14, notes: ALLERGY });
    expect(rowIn(laidOver, TABLE)?.notes).toBe(ALLERGY);
    // The paper reads the note once, at the tables, and never the old one.
    const printed = sheetSetupSteps(laidOver).flatMap((step) => step.items.flatMap((item) => item.notes));
    expect(printed.filter((note) => note === ALLERGY)).toHaveLength(1);
    // Another part of the room has tables and cloths of its own.
    expect(rowIn(laidOver, TOP_LINEN)?.notes).toBe(IVORY);
  });

  it("also where the number was changed first", () => {
    expect(rowIn(over(sheet, [linen(1), noted(2, ALLERGY)]), LINEN)).toMatchObject({ qty: 14, notes: ALLERGY });
  });

  it("whole, where the tables' note was only added to: the allergy stays on the cloths", () => {
    const more = `${ALLERGY}. Keep clear of the window.`;
    expect(rowIn(over(dressed(ALLERGY, ALLERGY), [noted(1, more)]), LINEN)?.notes).toBe(more);
    expect(rowIn(over(dressed(ALLERGY, ALLERGY), [noted(1, `${ALLERGY} · Keep clear`)]), LINEN)?.notes).toBe(`${ALLERGY} · Keep clear`);
  });

  it("beside the old words, where another line there still has them, and beside other tables' words", () => {
    expect(rowIn(over(dressed(IVORY, IVORY, IVORY), [noted(1, ALLERGY)]), LINEN)?.notes).toBe(`${IVORY} · ${ALLERGY}`);
    expect(rowIn(over(dressed(IVORY, `${IVORY} · By the door`, "By the door"), [noted(1, ALLERGY)]), LINEN)?.notes).toBe(`${ALLERGY} · By the door`);
    // Both of the tables' notes are others now.
    expect(rowIn(over(dressed(IVORY, IVORY, IVORY), [noted(1, ALLERGY), noted(2, "Blue cloths", { rowKey: LONG })]), LINEN)?.notes).toBe(`${ALLERGY} · Blue cloths`);
  });

  it("and says nothing where the tables' note was taken off", () => {
    expect(rowIn(over(sheet, [noted(1, "")]), LINEN)?.notes).toBe("");
  });

  it("but guesses nothing for tables that had no note and are given one", () => {
    const laidOver = over(dressed("", "", "By the door"), [noted(1, ALLERGY)]);
    expect(rowIn(laidOver, LINEN)?.notes).toBe("");
    expect(laidOver.lineChanges?.lines.map((line) => line.rowKey)).toEqual([TABLE]);
  });

  it("until the cloths are given a note of their own, the approved one typed back among them", () => {
    const back = linen(2, { nowQuantity: 13, noteChanged: true, note: ALLERGY });
    const plain = dressed(ALLERGY, ALLERGY);
    const made = [noted(1, "No allergy after all"), { ...back, noteFrom: noteFromOf(plain, [noted(1, "No allergy after all")], LINEN, ALLERGY, 2) }];
    const laidOver = over(plain, made);
    expect(rowIn(laidOver, LINEN)?.notes).toBe(ALLERGY);
    expect(rowIn(laidOver, TABLE)?.notes).toBe("No allergy after all");
    expect(laidOver.lineChanges?.lines[1]).toEqual({ rowKey: LINEN, onPlan: 13, noteChanged: false, last: 2 });
    expect(laidOver.lineChanges?.made[1]?.note).toEqual({ was: "No allergy after all", now: ALLERGY });
    // The tables' next note is the tables' alone.
    expect(rowIn(over(plain, [...made, noted(3, "Blue cloths")]), LINEN)?.notes).toBe(ALLERGY);
    // A copy printed in between said on the cloths what the tables say: it is not the one that is right now.
    const copy = { configId: plain.config.id, snapshotId: "5b8f2c1e-3d4a-4f6b-9c7d-1e2f3a4b5c6d", eventId: EVENT };
    expect(linesOnCopy(printedLinesMark(copy, made.slice(0, 1)), copy, [{ eventId: EVENT, made, served: true }])).toBe("changed");
  });

  it("again, once a note that was given them by mistake is put back: the tables' next one is theirs too", () => {
    const own = linen(1, { nowQuantity: 13, noteChanged: true, note: "Blue cloths", noteFrom: 1 });
    const back = linen(2, { nowQuantity: 13, noteChanged: true, note: IVORY, noteFrom: noteFromOf(sheet, [own], LINEN, IVORY, 2) });
    const laidOver = over(sheet, [own, back, noted(3, ALLERGY)]);
    expect(rowIn(laidOver, LINEN)?.notes).toBe(ALLERGY);
    expect(laidOver.lineChanges?.lines.find((line) => line.rowKey === LINEN)).toEqual({ rowKey: LINEN, onPlan: 13, noteChanged: true, approvedNote: IVORY, last: 3, noteBy: 3 });
  });

  it("again, once they are put back to a note that the tables were given since", () => {
    const first = noted(1, ALLERGY);
    const own = linen(2, { nowQuantity: 13, noteChanged: true, note: "Moved to the window", noteFrom: 2 });
    // A space more or less is not another note.
    const from = noteFromOf(sheet, [first, own], LINEN, ALLERGY.replace(": ", ":  "), 3);
    expect(from).toBe(1);
    const back = linen(3, { nowQuantity: 13, noteChanged: true, note: ALLERGY, noteFrom: from });
    const there = over(sheet, [first, own, back]);
    expect(rowIn(there, LINEN)?.notes).toBe(ALLERGY);
    // Whoever reads it is told of the last change of what the line says, and of whose note it repeats.
    expect(there.lineChanges?.lines.find((line) => line.rowKey === LINEN)).toMatchObject({ noteChanged: true, noteBy: 1, last: 3 });
    expect(changedLineWords({ rowKeys: [LINEN], quantity: 13, onPlan: 13 }, there.lineChanges, "UTC", null).join(" ")).toBe("Note changed by Ailsa, 14 Jun 08:43.");
    expect(rowIn(over(sheet, [first, own, back, noted(4, "No allergy after all")]), LINEN)?.notes).toBe("No allergy after all");
    // The words themselves can be gone from the record: it is known all the same whose they were.
    expect(rowIn(over(sheet, [{ ...first, note: null }, { ...own, note: null }, { ...back, note: null }, noted(4, "No allergy after all")]), LINEN)?.notes).toBe("No allergy after all");
    // The copy printed before the mistake is the one that is right again.
    const copy = { configId: sheet.config.id, snapshotId: "5b8f2c1e-3d4a-4f6b-9c7d-1e2f3a4b5c6d", eventId: EVENT };
    const served = [{ eventId: EVENT, made: [first, own, back], served: true }];
    expect(linesOnCopy(printedLinesMark(copy, [first]), copy, served)).toBe("as_printed");
    expect(linesOnCopy(printedLinesMark(copy, [first, own]), copy, served)).toBe("changed");
  });

  it("and keep a note of their own while the tables' is changed beside it, whatever it says", () => {
    const own = linen(1, { nowQuantity: 13, noteChanged: true, note: "Blue cloths", noteFrom: 1 });
    const laidOver = over(sheet, [own, noted(2, ALLERGY)]);
    expect(rowIn(laidOver, LINEN)?.notes).toBe("Blue cloths");
    expect(laidOver.lineChanges?.lines.find((line) => line.rowKey === LINEN)).toEqual({ rowKey: LINEN, onPlan: 13, noteChanged: true, approvedNote: IVORY, last: 1 });
    // Put back then, it is the tables' note of now that they repeat.
    const from = noteFromOf(sheet, [own, noted(2, ALLERGY)], LINEN, ALLERGY, 3);
    expect(from).toBe(2);
    const back = linen(3, { nowQuantity: 13, noteChanged: true, note: ALLERGY, noteFrom: from });
    expect(rowIn(over(sheet, [own, noted(2, ALLERGY), back]), LINEN)?.notes).toBe(ALLERGY);
    expect(rowIn(over(sheet, [own, noted(2, ALLERGY), back, noted(4, "Cleared")]), LINEN)?.notes).toBe("Cleared");
  });

  it("and is the same copy again where a note of its own was only changed and changed back", () => {
    const own = linen(1, { nowQuantity: 13, noteChanged: true, note: "Blue cloths", noteFrom: 1 });
    expect(noteFromOf(sheet, [own], LINEN, IVORY, 2)).toBe(0);
    // Written again after the tables' note had been another: its own words by then, whatever they say.
    expect(noteFromOf(sheet, [own, noted(2, ALLERGY)], LINEN, IVORY, 3)).toBe(3);
  });

  it("says of the cloths that their note was changed, by whom and when, as of the tables", () => {
    const { lineChanges } = over(sheet, [noted(1, ALLERGY), linen(2)]);
    const words = (key: string, quantity: number, onPlan: number): string => changedLineWords({ rowKeys: [key], quantity, onPlan }, lineChanges, "UTC", null).join(" ");
    expect(words(TABLE, 12, 12)).toBe("Note changed by Ailsa, 14 Jun 08:41.");
    expect(words(LINEN, 14, 13)).toBe("Was 13. Changed by Ailsa, 14 Jun 08:42. The plan shows 13. Note changed by Ailsa, 14 Jun 08:41.");
    const back = over(sheet, [noted(1, ALLERGY), noted(2, IVORY, { noteFrom: 0 })]).lineChanges;
    expect(changedLineWords({ rowKeys: [LINEN], quantity: 13, onPlan: 13 }, back, "UTC", null).join(" ")).toBe("Note changed back by Ailsa, 14 Jun 08:42.");
    // One of the tables' words, whose own are gone from record.
    const gone = over(sheet, [noted(1, null)]);
    expect(rowIn(gone, LINEN)?.notes).toBe("");
    expect(changedLineWords({ rowKeys: [LINEN], quantity: 13, onPlan: 13 }, gone.lineChanges, "UTC", null).join(" ")).toContain("Its words are no longer kept.");
  });
});

describe("a check and the note it was given to", () => {
  const held = (made: readonly LineChangeRecord[], sheet: HallkeeperSheetV2 | null = approved) => ({ sheet, made });

  it("stands for a note that did not change, and for one that is back", () => {
    expect(givenToThisNote(held([]), TABLE, at("08:00"))).toBe(true);
    expect(givenToThisNote(held([FIRST]), TABLE, at("08:00"))).toBe(true);
    expect(givenToThisNote(held([NOTED]), TABLE, at("08:00"))).toBe(false);
    expect(givenToThisNote(held([NOTED]), TABLE, at("08:41"))).toBe(true);
    expect(givenToThisNote(held([NOTED]), TOP, at("08:00"))).toBe(true);
    const back = change(2, { wasQuantity: 12, nowQuantity: 12, noteChanged: true, note: "Near the stage", noteFrom: 0, at: at("08:55") });
    expect(givenToThisNote(held([NOTED, back]), TABLE, at("08:00"))).toBe(true);
    expect(givenToThisNote(held([NOTED, back]), TABLE, at("08:45"))).toBe(false);
  });

  it("of cloths, given before their tables' note was changed, does not stand for the note they have now", () => {
    const sheet = dressed(IVORY, IVORY);
    expect(givenToThisNote(held([noted(1, ALLERGY)], sheet), LINEN, at("08:00"))).toBe(false);
    expect(givenToThisNote(held([noted(1, ALLERGY)], sheet), LINEN, at("08:50"))).toBe(true);
    expect(givenToThisNote(held([noted(1, ALLERGY)], sheet), TOP_LINEN, at("08:00"))).toBe(true);
    expect(givenToThisNote(held([noted(1, ALLERGY), noted(2, IVORY, { noteFrom: 0 })], sheet), LINEN, at("08:00"))).toBe(true);
    // Words that stand twice in the approved note are the same words: a change that is not theirs takes no check away.
    expect(givenToThisNote(held([noted(1, "By the window", { rowKey: LONG })], dressed(IVORY, `${IVORY} · ${IVORY}`)), LINEN, at("08:00"))).toBe(true);
    // Their own number, or a change that leaves their words as they were, asks for no new look at the note.
    expect(givenToThisNote(held([linen(1)], sheet), LINEN, at("08:00"))).toBe(true);
    expect(givenToThisNote(held([noted(1, ALLERGY, { rowKey: LONG })], sheet), LINEN, at("08:00"))).toBe(true);
  });

  it("knows which change a page that read fewer has not seen", () => {
    expect(noteChangeSince(held([NOTED]), TABLE, 0)).toBe(NOTED);
    expect(noteChangeSince(held([NOTED]), TABLE, 1)).toBeNull();
    expect(noteChangeSince(held([FIRST]), TABLE, 0)).toBeNull();
    const made = [noted(1, ALLERGY), linen(2)];
    expect(noteChangeSince(held(made, dressed(IVORY, IVORY)), LINEN, 0)).toBe(made[0]);
    expect(noteChangeSince(held(made, dressed(IVORY, IVORY)), LINEN, 1)).toBeNull();
    expect(noteChangeOf(held(made, dressed(IVORY, IVORY)), LINEN)).toBe(made[0]);
  });

  it("is held against the line's own changes where the sheet cannot be read", () => {
    expect(givenToThisNote(held([NOTED], null), TABLE, at("08:00"))).toBe(false);
    expect(givenToThisNote(held([FIRST], null), TABLE, at("08:00"))).toBe(true);
  });
});

describe("the mark of the lines on a printed copy", () => {
  const COPY = { configId: approved.config.id, snapshotId: "5b8f2c1e-3d4a-4f6b-9c7d-1e2f3a4b5c6d" };
  const markFor = (eventId: string, made: readonly LineChangeRecord[]): string => printedLinesMark({ ...COPY, eventId }, made);
  const served = (made: readonly LineChangeRecord[], eventId = EVENT) => ({ eventId, made, served: true });

  it("is derived for good: a copy printed today is still answered", () => {
    // Worked out outside this code. If either changes, every copy printed so far is answered wrongly.
    expect(markFor(EVENT, [])).toBe("1c437b791d5d6b53");
    expect(markFor(EVENT, [FIRST])).toBe("7cb22cfc4f663efa");
  });

  it("is of how the lines stand, not of how they came to: changed back, it is the first copy's again", () => {
    expect(markFor(EVENT, [FIRST, BACK])).toBe(markFor(EVENT, []));
    expect(markFor(EVENT, [FIRST])).not.toBe(markFor(EVENT, []));
    expect(differingLines([FIRST, BACK]).size).toBe(0);
    expect([...differingLines([FIRST])]).toEqual([TABLE]);
    // A note that is another one is another mark, whether its words are kept or not.
    expect(markFor(EVENT, [NOTED])).toBe(markFor(EVENT, [{ ...NOTED, note: null }]));
    expect(markFor(EVENT, [NOTED])).not.toBe(markFor(EVENT, []));
  });

  it("answers a copy by where its mark stood", () => {
    const now = [served([FIRST])];
    expect(linesOnCopy(markFor(EVENT, [FIRST]), COPY, now)).toBe("as_printed");
    expect(linesOnCopy(markFor(EVENT, []), COPY, now)).toBe("changed");
    // Printed with the change on it, and changed back since: that copy is the old one.
    expect(linesOnCopy(markFor(EVENT, [FIRST]), COPY, [served([FIRST, BACK])])).toBe("changed");
    expect(linesOnCopy(markFor(EVENT, []), COPY, [served([FIRST, BACK])])).toBe("as_printed");
    expect(linesOnCopy("0000000000000000", COPY, now)).toBeNull();
  });

  it("answers for the event the copy was printed for, and never for the other one on the same layout", () => {
    const both = [served([FIRST]), served([], OTHER_EVENT)];
    expect(linesOnCopy(markFor(EVENT, []), COPY, both)).toBe("changed");
    expect(linesOnCopy(markFor(OTHER_EVENT, []), COPY, both)).toBe("as_printed");
  });

  it("answers a copy that stands for no event by the event that has a changed line, and never as one that a new print would mend", () => {
    expect(linesOnCopy(undefined, COPY, [served([])])).toBe("as_printed");
    expect(linesOnCopy(undefined, COPY, [served([FIRST])])).toBe("changed_for_its_event");
    expect(linesOnCopy(undefined, COPY, [served([FIRST, BACK])])).toBe("as_printed");
    expect(linesOnCopy(undefined, COPY, [served([FIRST]), served([], OTHER_EVENT)])).toBe("changed_for_one_of_its_events");
    // Only an event that the layout no longer serves was changed.
    expect(linesOnCopy(undefined, COPY, [{ ...served([FIRST]), served: false }, served([], OTHER_EVENT)])).toBe("as_printed");
  });

  it("does not call a copy right whose mark cannot be read, once any line was changed", () => {
    expect(linesOnCopy(PAPER_MARK_UNREADABLE, COPY, [served([])])).toBe("as_printed");
    expect(linesOnCopy(PAPER_MARK_UNREADABLE, COPY, [served([FIRST, BACK])])).toBe("may_have_changed");
  });
});

describe("how an entry in the event's list is known as a line's", () => {
  it("names the line by nothing that can be read, the same for each of its changes", () => {
    const source = lineSourceId(approved.config.id, TABLE);
    expect(source).toMatch(/^sheet-line:[0-9a-f]{40}$/u);
    expect(lineSourceId(approved.config.id.toUpperCase(), TABLE)).toBe(source);
    expect(lineSourceId(approved.config.id, TOP)).not.toBe(source);
    expect(isSheetLineSource(source)).toBe(true);
    expect(isSheetLineSource(EVENT)).toBe(false);
  });
});
