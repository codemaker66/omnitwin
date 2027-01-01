import { describe, expect, it } from "vitest";
import { tickStandsFor, type ManifestRowV2 } from "@omnitwin/types";
import {
  generateManifestV2,
  type AccessoryMap,
  type ManifestObjectV2,
} from "../services/manifest-generator-v2.js";
import { summarizeSheet, type CheckMark } from "../lib/hallkeeper-summary.js";

// ---------------------------------------------------------------------------
// What becomes of a setup sheet's tick when the layout changes under it
// (T-1042), from the layout's own pieces: the real manifest makes the rows,
// before and after, and the Day Board's count reads the ticks given before.
//
// A row is known by its phase, its place, its name and its order of work. So a
// change of number keeps the row and its tick, and the number it was ticked at
// opens it again; a change of name makes another row, and the tick stays with
// the one that is gone. Either way nothing nobody has set is counted as set.
// ---------------------------------------------------------------------------

const ROOM = { widthM: 21, lengthM: 10.5 };
const CONFIG = "00000000-0000-4000-8000-000000000701";
const NO_RULES: AccessoryMap = new Map();

function piece(id: string, assetName: string, assetCategory: string, groupId: string | null = null, positionX = 0): ManifestObjectV2 {
  return { id, assetName, assetCategory, groupId, positionX, positionY: 0, positionZ: 0, rotationY: 0, chairCount: 0 };
}

/** A table with chairs of its own, beside the others in the middle of the room. */
function table(id: string, chairs: number, positionX = 0): ManifestObjectV2[] {
  return [
    piece(id, "Round table", "table", `group-${id}`, positionX),
    ...Array.from({ length: chairs }, (_, index) => piece(`${id}-chair-${String(index)}`, "Banquet chair", "chair", `group-${id}`, positionX)),
  ];
}

function rowsOf(pieces: readonly ManifestObjectV2[], rules: AccessoryMap = NO_RULES): readonly ManifestRowV2[] {
  return generateManifestV2(pieces, ROOM, rules).phases.flatMap((phase) => phase.zones.flatMap((zone) => zone.rows));
}

/** Somebody ticks every row of the sheet as it reads now. */
function tickAll(pieces: readonly ManifestObjectV2[], rules: AccessoryMap = NO_RULES): readonly CheckMark[] {
  return rowsOf(pieces, rules).map((row) => ({ rowKey: row.key, quantity: row.qty }));
}

/** The rows as the sheet shows them after a change: which are open, and the number an open one was set at. */
function after(marks: readonly CheckMark[], pieces: readonly ManifestObjectV2[], rules: AccessoryMap = NO_RULES): Record<string, string> {
  const given = new Map(marks.map((mark) => [mark.rowKey, mark.quantity]));
  return Object.fromEntries(rowsOf(pieces, rules).map((row): [string, string] => {
    const at = given.get(row.key);
    if (at === undefined) return [`${row.name} x ${String(row.qty)}`, "open"];
    return [`${row.name} x ${String(row.qty)}`, tickStandsFor(at, row.qty) ? "set" : `open, ${String(at)} were set`];
  }));
}

function counted(marks: readonly CheckMark[], pieces: readonly ManifestObjectV2[], rules: AccessoryMap = NO_RULES): readonly [number, number] {
  const { phases } = generateManifestV2(pieces, ROOM, rules);
  const summary = summarizeSheet(CONFIG, { phases, timing: null, instructions: null }, marks);
  return [summary.checked, summary.total];
}

describe("a tick when the layout changes under it", () => {
  it("opens a row whose number went up or down, and says the number it was set at", () => {
    const two = [piece("a", "Lectern", "other"), piece("b", "Lectern", "other")];
    const marks = tickAll(two);
    expect(counted(marks, two)).toEqual([1, 1]);

    const three = [...two, piece("c", "Lectern", "other")];
    expect(after(marks, three)).toEqual({ "Lectern x 3": "open, 2 were set" });
    expect(counted(marks, three)).toEqual([0, 1]);

    const one = two.slice(0, 1);
    expect(after(marks, one)).toEqual({ "Lectern x 1": "open, 2 were set" });
    expect(counted(marks, one)).toEqual([0, 1]);
  });

  // Two tables of 8 and three of 10: take two chairs from each of the three and
  // the sheet has one row of five where it had two.
  it("opens the row two rows have become, at the number its own row was ticked at", () => {
    const before = [...table("a", 8), ...table("b", 8), ...table("c", 10), ...table("d", 10), ...table("e", 10)];
    const marks = tickAll(before);
    expect(counted(marks, before)).toEqual([2, 2]);

    const allOfEight = [...table("a", 8), ...table("b", 8), ...table("c", 8), ...table("d", 8), ...table("e", 8)];
    expect(after(marks, allOfEight)).toEqual({ "Round table with 8 chairs x 5": "open, 2 were set" });
    expect(counted(marks, allOfEight)).toEqual([0, 1]);
  });

  // A table's name says its chairs, so one table given two chairs more is
  // another row: open, with nothing to say of a number, since nobody set it.
  it("lists a table whose chairs changed as a row of its own, open, and opens the row it left", () => {
    const before = [...table("a", 8), ...table("b", 8), ...table("c", 8)];
    const marks = tickAll(before);
    const oneOfTen = [...table("a", 8), ...table("b", 8), ...table("c", 10)];
    expect(after(marks, oneOfTen)).toEqual({
      "Round table with 8 chairs x 2": "open, 3 were set",
      "Round table with 10 chairs x 1": "open",
    });
    expect(counted(marks, oneOfTen)).toEqual([0, 2]);

    // All three: the row that was ticked is gone, and its tick is counted on no other.
    const allOfTen = [...table("a", 10), ...table("b", 10), ...table("c", 10)];
    expect(after(marks, allOfTen)).toEqual({ "Round table with 10 chairs x 3": "open" });
    expect(counted(marks, allOfTen)).toEqual([0, 1]);
  });

  // What a piece brings with it is the venue's rule, read when the sheet is
  // read: a rule changed from one candle to three opens the candles, and the
  // table they stand on stays set.
  it("opens what a table brings when the venue's rule for it changes its number, and leaves the table set", () => {
    const candles = (quantityPerParent: number, name = "Candle"): AccessoryMap => new Map([
      ["Round table", [{ name, category: "decor", quantityPerParent, phase: "final" as const, afterDepth: 0 }]],
    ]);
    const tables = [...table("a", 0), ...table("b", 0)];
    const marks = tickAll(tables, candles(1));
    expect(after(marks, tables, candles(3))).toEqual({ "Round table x 2": "set", "Candle x 6": "open, 2 were set" });
    expect(counted(marks, tables, candles(3))).toEqual([1, 2]);

    // A rule given another name lists another row: open, and the old one's tick is counted on no other.
    expect(after(marks, tables, candles(1, "Lantern"))).toEqual({ "Round table x 2": "set", "Lantern x 2": "open" });
    expect(counted(marks, tables, candles(1, "Lantern"))).toEqual([1, 2]);
  });

  it("leaves a tick alone when the pieces move within their place and none is added", () => {
    const before = [piece("a", "Lectern", "other", null, 0), piece("b", "Lectern", "other", null, 0.5)];
    const marks = tickAll(before);
    const moved = [piece("a", "Lectern", "other", null, 0.4), piece("b", "Lectern", "other", null, 0.1)];
    expect(after(marks, moved)).toEqual({ "Lectern x 2": "set" });
  });
});
