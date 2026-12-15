import { appendFileSync, mkdirSync } from "node:fs";
import { expect, it } from "vitest";
import type { EditorObject } from "../../stores/editor-store.js";
import { findPlacedPieces, type UnheardSave } from "../unheard-save.js";

// Five hundred chairs, the most a save may hold: how long the look takes after one failed save, and after a long
// run of them on a dead link, the chairs placed first and then one of them moved before each save.
const CHAIR = "4dfcae64-b6e3-54f8-817f-af041edab935";
const chair = (id: string, index: number): EditorObject => ({
  id, assetDefinitionId: CHAIR, positionX: (index % 25) * 0.5, positionY: 0, positionZ: Math.floor(index / 25) * 0.5,
  rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1, sortOrder: index, clothed: false, clothStyle: null,
  tableSetting: null, chairStyle: null, centerpiece: null, groupId: null, notes: "",
});
const isLocal = (id: string): boolean => id.startsWith("local-");

it("looks for five hundred chairs without a pause a person notices, after one failed save and after two hundred", () => {
  const stored = Array.from({ length: 500 }, (_, index) => chair(`row-${String(index)}`, index));
  const placed = Array.from({ length: 500 }, (_, index) => chair(`local-${String(index)}`, index));
  const save = (sent: readonly EditorObject[]): UnheardSave => ({ session: 1, configId: "layout", revision: 1, sent });
  const run = Array.from({ length: 200 }, (_, turn) => save(placed.map((piece, index) => (index === turn ? { ...piece, positionZ: piece.positionZ + 0.1 } : piece))));
  const took = (name: string, saves: readonly UnheardSave[]): number => {
    const from = performance.now();
    const found = findPlacedPieces(saves, { revision: 1, base: [] }, { revision: 3, objects: stored }, isLocal);
    const ms = performance.now() - from;
    expect(found.size).toBe(500);
    const out = process.env["LAB_OUT"];
    if (out !== undefined) {
      mkdirSync(`${out}/notes`, { recursive: true });
      appendFileSync(`${out}/notes/cost-of-the-look.jsonl`, `${JSON.stringify({ name, ms: Math.round(ms) })}\n`);
    }
    return ms;
  };
  const one = took("one failed save", [save(placed)]);
  const many = took("two hundred failed saves", run);
  expect({ one: one < 250, many: many < 1_000 }).toEqual({ one: true, many: true });
});
