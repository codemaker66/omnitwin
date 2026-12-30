import { describe, expect, it } from "vitest";
import { HallkeeperSheetV2Schema, PAPER_MARK_UNREADABLE, type HallkeeperSheetV2, type ManifestRowV2 } from "@omnitwin/types";
import {
  FOR_THE_VENUE,
  anyLineDiffers,
  changesTold,
  givenToThisNote,
  layChangesOver,
  lineOf,
  lineStateOf,
  linesOnCopy,
  noteChangeSince,
  noteFromOf,
  printedLinesMark,
  type LineChangeRecord,
} from "../lib/sheet-line-changes.js";
import { isLineSource, lineSourceId } from "../services/change-sheet-line.js";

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
  layChangesOver(approved, { version: 3, eventId: EVENT, made, earlier: null, reader });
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
    expect(sheet.lineChanges).toEqual({ version: 3, eventId: EVENT, mayChange: true, lines: [], made: [], earlier: null });
    expect(sheet.phases).toBe(approved.phases);
  });

  it("follows each change in its order, back to what was approved", () => {
    expect(lineStateOf(row(TABLE, 12, "Near the stage"), [FIRST, BACK])).toEqual({ quantity: 12, note: "Near the stage", noteFrom: 0, last: 2 });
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

  it("changes the note, says what it said, and takes the old words from the linen that repeated them", () => {
    const sheet = laid([NOTED]);
    expect(rowIn(sheet, TABLE)?.notes).toBe("Away from the stage");
    // The top table's words are still the linen's.
    expect(rowIn(sheet, LINEN)?.notes).toBe("Facing the room");
    expect(sheet.lineChanges?.lines).toEqual([{ rowKey: TABLE, onPlan: 12, noteChanged: true, approvedNote: "Near the stage", last: 1 }]);
    expect(sheet.lineChanges?.made[0]?.note).toEqual({ was: "Near the stage", now: "Away from the stage" });
  });

  it("knows a note that came back, and one whose words are gone", () => {
    expect(noteFromOf("Near the stage", [NOTED], TABLE, "Near the stage", 2)).toBe(0);
    expect(noteFromOf("Near the stage", [NOTED, change(2, { noteChanged: true, note: "By the door", noteFrom: 2 })], TABLE, "Away from the stage", 3)).toBe(1);
    expect(noteFromOf("Near the stage", [NOTED], TABLE, "By the door", 2)).toBe(2);
    const gone = laid([{ ...NOTED, note: null }]);
    expect(rowIn(gone, TABLE)?.notes).toBe("");
    expect(gone.lineChanges?.made[0]?.note).toEqual({ was: "Near the stage", now: null });
  });

  it("tells a reader from outside the venue what holds, and no name, time, reason or earlier number", () => {
    const sheet = laid([change(1, { why: "For the band" }), change(2, { wasQuantity: 13, nowQuantity: 14 })], { kind: "outside" });
    expect(rowIn(sheet, TABLE)?.qty).toBe(14);
    expect(sheet.lineChanges).toEqual({ version: 3, eventId: null, mayChange: false, made: [], earlier: null, lines: [{ rowKey: TABLE, onPlan: 12, noteChanged: false }] });
    expect(JSON.stringify(sheet)).not.toMatch(/Ailsa|For the band|08:40|wasQuantity/u);
    // A line changed back is their own plan again, and nothing is said.
    expect(laid([FIRST, BACK], { kind: "outside" })).not.toHaveProperty("lineChanges");
  });

  it("says what a version before had and this one does not, also where this one is not approved", () => {
    const earlier = { version: 3, sheet: approved, made: [FIRST] };
    const next = layChangesOver(approved, { version: 4, eventId: EVENT, made: [], earlier, reader: FOR_THE_VENUE });
    expect(rowIn(next, TABLE)?.qty).toBe(12);
    expect(next.lineChanges).toMatchObject({ version: 4, made: [], earlier: { version: 3, made: [{ rowKey: TABLE, name: "Round table", nowQuantity: 13 }] } });
    expect(layChangesOver(approved, { version: null, eventId: EVENT, made: [], earlier, reader: FOR_THE_VENUE }).lineChanges).toMatchObject({ version: null, earlier: { version: 3 } });
    expect(layChangesOver(approved, { version: null, eventId: EVENT, made: [], earlier: null, reader: FOR_THE_VENUE })).not.toHaveProperty("lineChanges");
  });

  it("leaves out a change of a line that the sheet does not have", () => {
    const sheet = laid([change(1, { rowKey: "furniture|Nowhere|Lectern|0" })]);
    expect(sheet.phases).toEqual(approved.phases);
    expect(sheet.lineChanges?.lines).toEqual([]);
  });
});

describe("a check and the note it was given to", () => {
  it("stands for a note that did not change, and for one that is back", () => {
    expect(givenToThisNote([], TABLE, at("08:00"))).toBe(true);
    expect(givenToThisNote([FIRST], TABLE, at("08:00"))).toBe(true);
    expect(givenToThisNote([NOTED], TABLE, at("08:00"))).toBe(false);
    expect(givenToThisNote([NOTED], TABLE, at("08:41"))).toBe(true);
    expect(givenToThisNote([NOTED], TOP, at("08:00"))).toBe(true);
    const back = change(2, { wasQuantity: 12, nowQuantity: 12, noteChanged: true, note: "Near the stage", noteFrom: 0, at: at("08:55") });
    expect(givenToThisNote([NOTED, back], TABLE, at("08:00"))).toBe(true);
    expect(givenToThisNote([NOTED, back], TABLE, at("08:45"))).toBe(false);
  });

  it("knows which change a page that read fewer has not seen", () => {
    expect(noteChangeSince([NOTED], TABLE, 0)).toBe(NOTED);
    expect(noteChangeSince([NOTED], TABLE, 1)).toBeNull();
    expect(noteChangeSince([FIRST], TABLE, 0)).toBeNull();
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
    expect(anyLineDiffers([FIRST, BACK])).toBe(false);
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

  it("answers a copy from before there were marks as far as anybody can know it", () => {
    expect(linesOnCopy(undefined, COPY, [served([])])).toBe("as_printed");
    expect(linesOnCopy(undefined, COPY, [served([FIRST])])).toBe("changed");
    expect(linesOnCopy(undefined, COPY, [served([FIRST, BACK])])).toBe("as_printed");
    expect(linesOnCopy(undefined, COPY, [served([FIRST]), served([], OTHER_EVENT)])).toBe("may_have_changed");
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
    expect(isLineSource(source)).toBe(true);
    expect(isLineSource(EVENT)).toBe(false);
  });
});
