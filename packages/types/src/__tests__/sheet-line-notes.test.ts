import { describe, expect, it } from "vitest";
import {
  HallkeeperSheetV2Schema,
  planNotesSince,
  sheetSetupSteps,
  type HallkeeperSheetV2,
  type ManifestRowV2,
  type SetupItem,
  type SheetLineChanges,
} from "../index.js";

// ---------------------------------------------------------------------------
// Whose note it is. A note can be an allergy, and two pieces can have the same
// words: each line of the paper prints its own, whoever else's say the same,
// and a number leads to the plan only from a line whose piece wears it there.
// ---------------------------------------------------------------------------

const NUTS = "Nut allergy";
const EVENT = "33333333-3333-4333-8333-333333333333";
type Place = "Centre" | "North wall";
interface Piece { readonly id: number; readonly name: string; readonly note?: string }
interface Line { readonly name: string; readonly zone?: Place; readonly notes?: string; readonly qty?: number; readonly pieces?: readonly number[]; readonly linen?: true }
type Told = SheetLineChanges["lines"][number];

const idOf = (id: number): string => `00000000-0000-4000-8000-${String(id).padStart(12, "0")}`;
const keyOf = ({ name, zone = "Centre", linen }: Line): string => `${linen === true ? "dress" : "furniture"}|${zone}|${name}|0`;
/** A line whose note the venue has changed: what it said when it was approved, or nothing for a reader who is not told. */
const renoted = (line: Line, approvedNote?: string, more: Partial<Told> = {}): Told =>
  ({ rowKey: keyOf(line), onPlan: line.qty ?? 1, noteChanged: true, last: 1, ...(approvedNote === undefined ? {} : { approvedNote }), ...more });

function hall(lines: readonly Line[], pieces: readonly Piece[], told: readonly Told[] = []): HallkeeperSheetV2 {
  const rowOf = (line: Line): ManifestRowV2 => ({
    key: keyOf(line), name: line.name, category: line.linen === true ? "decor" : "table", qty: line.qty ?? 1, afterDepth: 0, isAccessory: line.linen === true, notes: line.notes ?? "",
    positions: (line.pieces ?? []).map((id) => ({ objectId: idOf(id), x: id, z: 0, rotationY: 0 })),
  });
  const zones = (linen: boolean) => (["Centre", "North wall"] as const)
    .map((zone) => ({ zone, rows: lines.filter((line) => (line.linen === true) === linen && (line.zone ?? "Centre") === zone).map(rowOf) }))
    .filter((zone) => zone.rows.length > 0);
  return HallkeeperSheetV2Schema.parse({
    config: { id: "6d1f8a52-3c1b-4f6e-9b1a-0a4c2b7e9d10", name: "Dinner", guestCount: 40, layoutStyle: "dinner-rounds" },
    venue: { name: "Test venue", address: "Test address", logoUrl: null, timezone: "Europe/London" },
    space: { name: "Grand Hall", widthM: 21, lengthM: 10.5, heightM: 7 },
    timing: null, instructions: null, diagramUrl: null, approval: null, webViewUrl: "https://venviewer.test/hallkeeper/x", generatedAt: "2027-06-14T09:30:00.000Z",
    floorPlan: { coordinateSpace: "real_m_v1", outline: [{ x: 0, z: 0 }, { x: 21, z: 0 }, { x: 21, z: 10.5 }, { x: 0, z: 10.5 }], objects: pieces.map(({ id, name, note }) => ({
      objectId: idOf(id), assetDefinitionId: "22222222-2222-4222-8222-222222222222", name, category: name.includes("chair") ? "chair" : "table",
      x: id, z: 0, rotationY: 0, scale: 1, widthM: 1, depthM: 1, collisionType: "box", ...(note === undefined ? {} : { note }),
    })) },
    phases: [{ phase: "furniture", zones: zones(false) }, { phase: "dress", zones: zones(true) }].filter((phase) => phase.zones.length > 0),
    totals: { entries: [], totalRows: lines.length, totalItems: lines.length },
    ...(told.length === 0 ? {} : { lineChanges: { version: 3, eventId: EVENT, mayChange: false, made: [], otherPlans: [], lines: [...told] } }),
  });
}
const itemsOf = (sheet: HallkeeperSheetV2, chairsLine = true): readonly SetupItem[] => sheetSetupSteps(sheet, { chairsLine }).flatMap((step) => step.items);
const notesOf = (sheet: HallkeeperSheetV2, chairsLine = true): readonly (readonly [string, readonly string[]])[] => itemsOf(sheet, chairsLine).map((item) => [item.name, item.notes]);
const itemOf = (sheet: HallkeeperSheetV2, name: string): SetupItem => {
  const item = itemsOf(sheet).find((found) => found.name === name);
  if (item === undefined) throw new Error(`no line of ${name}`);
  return item;
};

describe("a line's own note", () => {
  it("is printed at the line, also where another line has the same words", () => {
    const both = hall([{ name: "Round table", notes: NUTS, pieces: [1] }, { name: "Trestle", notes: NUTS, pieces: [2] }], [{ id: 1, name: "Round table", note: NUTS }, { id: 2, name: "Trestle", note: NUTS }]);
    expect(notesOf(both)).toEqual([["Round table", [NUTS]], ["Trestle", [NUTS]]]);
    expect(itemsOf(both).map((item) => item.notesOnPlan)).toEqual([[NUTS], [NUTS]]);
  });

  it("is printed once in a line that has it twice", () => {
    const line = { name: "Round table", notes: `${NUTS} · By the door · ${NUTS}` };
    expect(notesOf(hall([line], []))).toEqual([["Round table", [NUTS, "By the door"]]]);
    expect(notesOf(hall([{ ...line, notes: NUTS }, { ...line, zone: "North wall", notes: NUTS }], []))).toEqual([["Round table", [NUTS]]]);
  });

  it("is printed at the chairs' line beside the same words at their table", () => {
    const seated = hall([{ name: "Round table with 1 chair", notes: NUTS, pieces: [1] }], [{ id: 1, name: "Round table", note: NUTS }, { id: 2, name: "Gold chair", note: NUTS }]);
    expect(notesOf(seated)).toEqual([["Round table", [NUTS]], ["Gold chair", [NUTS]]]);
    // Where the chairs stand on their table's line there is no other line to say it.
    expect(notesOf(seated, false)).toEqual([["Round table", [NUTS]]]);
  });
});

describe("a line of what goes on others", () => {
  it("leaves out what a line of the same part of the room says for it, and nothing that only another part says", () => {
    const table = { name: "Round table", notes: NUTS };
    const cloth = { name: "Tablecloth", notes: NUTS, linen: true } as const;
    expect(notesOf(hall([table, cloth], []))).toEqual([["Round table", [NUTS]], ["Tablecloth", []]]);
    expect(notesOf(hall([table, { ...cloth, zone: "North wall" }], []))).toEqual([["Round table", [NUTS]], ["Tablecloth", [NUTS]]]);
  });

  it("says a chair's note once, at the first of them, and leaves it to the chairs' own line where there is one", () => {
    const sheet = hall([
      { name: "Round table with 1 chair", pieces: [1] },
      { name: "Chair sash", notes: NUTS, linen: true }, { name: "Seat pad", notes: NUTS, linen: true }, { name: "Seat pad", zone: "North wall", notes: "By the door", linen: true },
    ], [{ id: 1, name: "Round table" }, { id: 2, name: "Gold chair", note: NUTS }]);
    expect(notesOf(sheet, false)).toEqual([["Round table", []], ["Chair sash", [NUTS]], ["Seat pad", ["By the door"]]]);
    expect(notesOf(sheet)).toEqual([["Round table", []], ["Gold chair", [NUTS]], ["Chair sash", []], ["Seat pad", ["By the door"]]]);
  });

  it("prints the note that the venue gave the line itself, and still leaves out one that it repeats", () => {
    const [table, cloth] = [{ name: "Trestle", notes: NUTS }, { name: "Tablecloth", notes: NUTS, linen: true }] as const;
    expect(itemOf(hall([table, cloth], [], [renoted(cloth, "Ivory")]), "Tablecloth").notes).toEqual([NUTS]);
    expect(itemOf(hall([table, cloth], [], [renoted(table, "Ivory"), renoted(cloth, "Ivory", { noteBy: 1 })]), "Tablecloth").notes).toEqual([]);
    // The table's change did not reach a chair's words that the cloths' line repeats as well: they are printed.
    const both = { ...cloth, notes: `${NUTS} · Seat 3: wheelchair` };
    expect(itemOf(hall([table, both], [], [renoted(table, "Ivory"), renoted(both, "Ivory · Seat 3: wheelchair", { noteBy: 1 })]), "Tablecloth").notes).toEqual(["Seat 3: wheelchair"]);
  });
});

describe("where one line of the paper is several of the sheet", () => {
  const near = { name: "Round table", notes: "Cleared: no allergy here", pieces: [1] } as const;
  const far = { name: "Round table", zone: "North wall", notes: NUTS, pieces: [2] } as const;
  const plan = [{ id: 1, name: "Round table", note: NUTS }, { id: 2, name: "Round table", note: NUTS }];

  it("says which part of the room each note is for, once the venue has changed one", () => {
    const item = itemOf(hall([near, far], plan, [renoted(near, NUTS)]), "Round table");
    expect(item.notes).toEqual(["Cleared: no allergy here", NUTS]);
    expect([...item.notePlaces]).toEqual([["Cleared: no allergy here", "Centre"], [NUTS, "North wall"]]);
    // As it was approved, and with only a number changed, the paper reads as it always has.
    expect([...itemOf(hall([{ ...near, notes: NUTS }, far], plan), "Round table").notePlaces]).toEqual([]);
    expect([...itemOf(hall([{ ...near, notes: NUTS }, far], plan, [renoted(near, NUTS, { noteChanged: false })]), "Round table").notePlaces]).toEqual([]);
    // One line of the sheet needs no telling apart.
    expect([...itemOf(hall([near], plan, [renoted(near, NUTS)]), "Round table").notePlaces]).toEqual([]);
  });

  it("names every part that has the words, and the line itself where two stand in one part", () => {
    const [ten, eight] = [{ name: "Round table with 10 chairs", notes: "By the door" }, { name: "Round table with 8 chairs", notes: NUTS }] as const;
    const item = itemOf(hall([ten, eight, { ...ten, zone: "North wall", notes: NUTS }], [], [renoted(ten, NUTS)]), "Round table");
    expect([...item.notePlaces]).toEqual([["By the door", "Centre, Round table with 10 chairs"], [NUTS, "Centre, Round table with 8 chairs · North wall"]]);
  });
});

describe("a note's number on the plan", () => {
  const plan = [{ id: 1, name: "Round table", note: NUTS }, { id: 2, name: "Trestle" }];
  const [round, trestle] = [{ name: "Round table", notes: NUTS, pieces: [1] }, { name: "Trestle", notes: NUTS, pieces: [2] }] as const;

  it("is not worn by a note given since, whose words another piece has there", () => {
    const sheet = hall([round, trestle], plan, [renoted(trestle, "")]);
    expect(itemOf(sheet, "Trestle")).toMatchObject({ notes: [NUTS], notesOnPlan: [] });
    expect(itemOf(sheet, "Round table")).toMatchObject({ notes: [NUTS], notesOnPlan: [NUTS] });
    // Nor for a reader who is not told what the line said.
    expect(itemOf(hall([round, trestle], plan, [renoted(trestle)]), "Trestle").notesOnPlan).toEqual([]);
  });

  it("is not worn by the same words that the cloths were given since, once the table's own are others", () => {
    const [cleared, cloth] = [{ ...round, notes: "Cleared" }, { name: "Tablecloth", linen: true, notes: NUTS }] as const;
    const sheet = hall([cleared, cloth], plan, [renoted(cleared, NUTS), renoted(cloth, NUTS)]);
    expect(itemOf(sheet, "Tablecloth")).toMatchObject({ notes: [NUTS], notesOnPlan: [] });
  });

  it("stays with the words that the line had when it was approved", () => {
    const more = { ...round, notes: `${NUTS} · Keep clear` };
    expect(itemOf(hall([more], plan, [renoted(more, NUTS)]), "Round table")).toMatchObject({ notes: [NUTS, "Keep clear"], notesOnPlan: [NUTS] });
    // A line that has no piece of its own on the plan goes by what it said then.
    const cloth = { name: "Tablecloth", zone: "North wall", linen: true, notes: `${NUTS} · Keep clear` } as const;
    expect(itemOf(hall([round, cloth], plan, [renoted(cloth, NUTS)]), "Tablecloth").notesOnPlan).toEqual([NUTS]);
    expect(itemOf(hall([round, cloth], plan, [renoted(cloth, "")]), "Tablecloth").notesOnPlan).toEqual([]);
  });

  it("is said to be changed where no piece has the note any more, and to be so of some where one still has", () => {
    const cleared = { ...round, notes: "Cleared" };
    expect([...planNotesSince(hall([cleared], plan, [renoted(cleared, NUTS)]))]).toEqual([[NUTS, "changed"]]);
    // A chair at that table has the same words, and no line of its own where the setup is short.
    expect([...planNotesSince(hall([cleared], [...plan, { id: 3, name: "Gold chair", note: NUTS }], [renoted(cleared, NUTS)]))]).toEqual([[NUTS, "some"]]);
    // Another table has them.
    expect([...planNotesSince(hall([cleared, trestle], [{ id: 1, name: "Round table", note: NUTS }, { id: 2, name: "Trestle", note: NUTS }], [renoted(cleared, NUTS)]))]).toEqual([[NUTS, "some"]]);
    // The line still says it, beside what was added.
    const more = { ...round, notes: `${NUTS} · Keep clear` };
    expect([...planNotesSince(hall([more], plan, [renoted(more, NUTS)]))]).toEqual([]);
    expect([...planNotesSince(hall([round], plan))]).toEqual([]);
  });

  it("is not taken from a table by its cloths' own note, although their line names the table's place", () => {
    const cloth = { name: "Tablecloth", linen: true, notes: "Ivory", pieces: [1] } as const;
    expect([...planNotesSince(hall([round, cloth], plan, [renoted(cloth, NUTS)]))]).toEqual([]);
  });
});
