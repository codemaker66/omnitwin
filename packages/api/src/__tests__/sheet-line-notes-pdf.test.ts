import { describe, expect, it } from "vitest";
import { HallkeeperSheetV2Schema, PLAN_NOTE_CHANGED, PLAN_NOTE_SOME_CHANGED, type HallkeeperSheetV2, type ManifestRowV2, type SheetLineChanges } from "@omnitwin/types";
import { generateSheetPdfV2 } from "../services/hallkeeper-pdf-v2.js";
import { bodyText, setupForm } from "./helpers/sheet-paper-reading.js";

// ---------------------------------------------------------------------------
// The notes of a changed sheet on paper, read back from the PDF: each line has
// its own, whoever else's say the same, and what the plan's numbers lead to is
// still true. Which line prints which is held in the shared types
// (sheet-line-notes.test.ts); here it is the paper that is read.
// ---------------------------------------------------------------------------

const NUTS = "Nut allergy: Mrs Test";
interface Piece { readonly id: number; readonly name: string; readonly note?: string }
interface Line { readonly name: string; readonly zone?: "North wall"; readonly notes: string; readonly pieces: readonly number[] }

const idOf = (id: number): string => `00000000-0000-4000-8000-${String(id).padStart(12, "0")}`;
const keyOf = (line: Line): string => `furniture|${line.zone ?? "Centre"}|${line.name}|0`;

/** `was`: the lines whose note the venue has changed, with what each said when it was approved. */
function hall(lines: readonly Line[], pieces: readonly Piece[], was: ReadonlyMap<Line, string>, lengthM = 10.5): HallkeeperSheetV2 {
  const rows = (zone: string): ManifestRowV2[] => lines.filter((line) => (line.zone ?? "Centre") === zone).map((line) => ({
    key: keyOf(line), name: line.name, category: "table", qty: line.pieces.length, afterDepth: 0, isAccessory: false, notes: line.notes,
    positions: line.pieces.map((id) => ({ objectId: idOf(id), x: id, z: 0, rotationY: 0 })),
  }));
  const lineChanges: SheetLineChanges = {
    version: 3, eventId: "33333333-3333-4333-8333-333333333333", mayChange: false, otherPlans: [],
    lines: [...was].map(([line, approvedNote], index) => ({ rowKey: keyOf(line), onPlan: line.pieces.length, noteChanged: true, approvedNote, last: index + 1 })),
    made: [...was].map(([line, approvedNote], index) => ({
      number: index + 1, rowKey: keyOf(line), name: line.name, zone: line.zone ?? "Centre", wasQuantity: line.pieces.length, nowQuantity: line.pieces.length,
      note: { was: approvedNote, now: line.notes }, why: null, by: "Ailsa", mine: false, at: "2027-06-14T08:40:00.000Z",
    })),
  };
  const zones = ["Centre", "North wall"].map((zone) => ({ zone, rows: rows(zone) })).filter((zone) => zone.rows.length > 0);
  return HallkeeperSheetV2Schema.parse({
    config: { id: "6d1f8a52-3c1b-4f6e-9b1a-0a4c2b7e9d10", name: "Dinner", guestCount: 40, layoutStyle: "dinner-rounds" },
    venue: { name: "Test venue", address: "Test address", logoUrl: null, timezone: "Europe/London" },
    space: { name: "Grand Hall", widthM: 21, lengthM, heightM: 7 },
    timing: null, instructions: null, diagramUrl: null, approval: null, webViewUrl: "https://venviewer.test/hallkeeper/x", generatedAt: "2027-06-14T09:30:00.000Z",
    floorPlan: { coordinateSpace: "real_m_v1", outline: [{ x: 0, z: 0 }, { x: 21, z: 0 }, { x: 21, z: lengthM }, { x: 0, z: lengthM }], objects: pieces.map(({ id, name, note }) => ({
      objectId: idOf(id), assetDefinitionId: "22222222-2222-4222-8222-222222222222", name, category: name.includes("Chair") ? "chair" : "table",
      x: id * 2, z: 2, rotationY: 0, scale: 1, widthM: 1, depthM: 1, collisionType: "box", ...(note === undefined ? {} : { note }),
    })) },
    phases: [{ phase: "furniture", zones }],
    totals: { entries: [], totalRows: lines.length, totalItems: lines.length },
    ...(was.size === 0 ? {} : { lineChanges }),
  });
}
/** The setup as it prints, from its heading to what follows it. */
const setupOf = (pdf: Buffer): string => { const text = bodyText(pdf); return text.slice(text.indexOf("SETUP, IN ORDER")); };
const times = (text: string, words: string): number => text.split(words).length - 1;

describe("the notes of a changed sheet, on paper", () => {
  const [round, trestle] = [{ name: "Round table", notes: NUTS, pieces: [1] }, { name: "Trestle", notes: NUTS, pieces: [2] }] as const;

  it("prints an allergy given on the day at its own table, where another table has the same words, and without the other's number", async () => {
    const setup = setupOf(await generateSheetPdfV2(hall([round, trestle], [{ id: 1, name: "Round table", note: NUTS }, { id: 2, name: "Trestle" }], new Map([[trestle, ""]]))));
    const at = setup.indexOf("1 Trestle");
    expect(at).toBeGreaterThan(0);
    const [rounds, trestles] = [setup.slice(0, at), setup.slice(at)];
    expect(rounds).toContain(`1 ${NUTS}`);
    expect(trestles).toContain(NUTS);
    expect(trestles).not.toContain(`1 ${NUTS}`);
  });

  it("prints what a changed line's tables are dressed with between its change and its notes", async () => {
    const approved = hall([round], [{ id: 1, name: "Round table", note: NUTS }], new Map());
    const three = HallkeeperSheetV2Schema.parse({
      ...approved,
      phases: approved.phases.map((phase) => ({ ...phase, zones: phase.zones.map((zone) => ({ ...zone, rows: zone.rows.map((row) => ({ ...row, qty: 3, dressing: [{ part: "linen", words: "White linen", tables: 1 }] })) })) })),
      lineChanges: {
        version: 3, eventId: "33333333-3333-4333-8333-333333333333", mayChange: false, otherPlans: [], lines: [{ rowKey: keyOf(round), onPlan: 1, noteChanged: false, last: 1 }],
        made: [{ number: 1, rowKey: keyOf(round), name: "Round table", zone: "Centre", wasQuantity: 1, nowQuantity: 3, why: null, by: "Ailsa", mine: false, at: "2027-06-14T08:40:00.000Z" }],
      },
    });
    const setup = setupOf(await generateSheetPdfV2(three));
    const places = ["Was 1. Changed by Ailsa", "White linen (1 of 3 tables)", NUTS].map((words) => setup.indexOf(words));
    expect(Math.min(...places)).toBeGreaterThan(0);
    expect([...places].sort((a, b) => a - b)).toEqual(places);
  });

  it("says which part of the room each note is for, where one printed line is two of the sheet's", async () => {
    const cleared = { ...round, notes: "Cleared: nobody here has one" };
    const far = { ...round, zone: "North wall", pieces: [2] } as const;
    const setup = setupOf(await generateSheetPdfV2(hall([cleared, far], [{ id: 1, name: "Round table", note: NUTS }, { id: 2, name: "Round table", note: NUTS }], new Map([[cleared, NUTS]]))));
    expect(setup).toContain("Centre: Cleared: nobody here has one");
    expect(setup).toContain(`1 North wall: ${NUTS}`);
    // Both tables wear the number on the plan, and it does not hold for one of them any more.
    expect(setup).toContain(`1 ${NUTS}. ${PLAN_NOTE_SOME_CHANGED}`);
  });

  it("keeps a guest's allergy on a sheet short enough for one page, whose table had the same words until its note was changed", async () => {
    const table = { ...round, name: "Round table with 1 chair", notes: "Keep clear of the door" };
    const plan = [{ id: 1, name: "Round table", note: NUTS }, { id: 2, name: "Gold Chair", note: NUTS }];
    const pdf = await generateSheetPdfV2(hall([table], plan, new Map([[table, NUTS]]), 6));
    expect(setupForm(pdf)).toBe("under-brief");
    const setup = setupOf(pdf);
    expect(setup).toContain("Keep clear of the door");
    expect(setup).toContain(`1 ${NUTS}. ${PLAN_NOTE_SOME_CHANGED}`);
    expect(setup).not.toContain(PLAN_NOTE_CHANGED);
  });

  it.each([["as it was approved", ""], ["when that note was given on the day", NUTS]])("keeps a guest's allergy on a sheet short enough for one page, where another table has the same words, %s", async (_when, given) => {
    const [seats, other] = [{ name: "Round table with 1 chair", notes: "", pieces: [1] }, { ...trestle, pieces: [3] }];
    const plan = [{ id: 1, name: "Round table" }, { id: 2, name: "Gold Chair", note: NUTS }, { id: 3, name: "Trestle", ...(given === "" ? { note: NUTS } : {}) }];
    const pdf = await generateSheetPdfV2(hall([seats, other], plan, given === "" ? new Map() : new Map([[other, ""]]), 6));
    expect(setupForm(pdf)).toBe("under-brief");
    const setup = setupOf(pdf), at = setup.indexOf("NOTES ON THE PLAN");
    expect(at).toBeGreaterThan(setup.indexOf("1 Trestle"));
    expect(setup.slice(at)).toContain(`1 ${NUTS}`);
    expect(times(setup.slice(0, at), NUTS)).toBe(1);
    // Which table the chair stands at, an approved sheet does not hold: its table's own line claims nothing.
    expect(setup.slice(setup.indexOf("1 Round table"), setup.indexOf("1 Trestle"))).not.toContain(NUTS);
  });

  it("does not repeat a note that nobody has any more: its number says that it was changed", async () => {
    const cleared = { ...round, notes: "Cleared" };
    const text = bodyText(await generateSheetPdfV2(hall([cleared, { ...trestle, notes: "" }], [{ id: 1, name: "Round table", note: NUTS }, { id: 2, name: "Trestle" }], new Map([[cleared, NUTS]]))));
    expect(text).toContain(`1 ${PLAN_NOTE_CHANGED}`);
    expect(times(text, NUTS)).toBe(0);
  });

  it("prints each note of an unchanged sheet under its number and lists none a second time", async () => {
    const setup = setupOf(await generateSheetPdfV2(hall([round, { ...trestle, notes: "By the door" }], [{ id: 1, name: "Round table", note: NUTS }, { id: 2, name: "Trestle", note: "By the door" }], new Map())));
    expect([times(setup, `1 ${NUTS}`), times(setup, NUTS), times(setup, "2 By the door"), times(setup, "By the door")]).toEqual([1, 1, 1, 1]);
    expect(setup).not.toContain("Notes on the plan");
  });
});
