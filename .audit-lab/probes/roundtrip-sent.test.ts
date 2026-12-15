import { mkdirSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { editorToBatch, type EditorObject } from "../../stores/editor-store.js";

// Pieces as the planner holds them, at the edges of the database's rounding,
// with every dressing and note, and the batch a save sends for them. Written
// for the next step, which stores them through the API in PostgreSQL.

const COUNT = 300;
const ASSETS = [
  "a1ef4d89-7786-5878-bee1-87b3fac28200",
  "c0d0b2df-23de-5265-81f3-2c06af79697d",
  "7b423ca2-9714-5cb2-919c-e938a5c39933",
  "19d030aa-bc18-5665-8561-1e26e0679fe3",
  "4dfcae64-b6e3-54f8-817f-af041edab935",
  // A piece held under its catalogue name, as an older layout may: the save sends the catalogue's id.
  "banquet-chair",
];
const WORDS = [
  "Top table", "  Table 7  ", "Nut allergy, seat by the door", "Line one\nline two", "Quote \" and back\\slash",
  "Café crème", "Łódź", "Gold \u{1fa91} chairs", "日本語", "tab\there", "x".repeat(299),
];

function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const random = seeded(20_261_215);
const pick = <T,>(choices: readonly T[]): T => choices[Math.floor(random() * choices.length)] as T;

/** A value near a point where the column rounds, `places` decimals, between low and high. */
function edge(low: number, high: number, places: number): number {
  const unit = 10 ** -places;
  const steps = Math.floor(low / unit) + Math.floor(random() * ((high - low) / unit));
  const offsets = [0, unit / 2, -unit / 2, unit / 2 - 1e-12, -unit / 2 + 1e-12, unit * 0.4999999, -unit * 0.4999999, 1e-9, -1e-9, (random() - 0.5) * unit];
  return steps * unit + pick(offsets);
}

function trimmedWithin(words: string, length: number): string {
  return words.trim().slice(0, length).trim();
}

function piece(index: number): EditorObject {
  const clothed = random() < 0.5;
  const chairStyle = random() < 0.4 ? trimmedWithin(pick(WORDS), 40) : null;
  const centerpiece = random() < 0.4 ? trimmedWithin(pick(WORDS), 80) : null;
  const label = random() < 0.5 ? pick(WORDS).slice(0, 60) : "";
  return {
    id: `local-${String(index + 1)}`,
    assetDefinitionId: pick(ASSETS),
    positionX: edge(5, 55, 3),
    positionY: edge(0, 3, 3),
    positionZ: edge(5, 55, 3),
    rotationX: edge(-6.28, 6.28, 5),
    rotationY: edge(-6.28, 6.28, 5),
    rotationZ: edge(-6.28, 6.28, 5),
    scale: edge(0.5, 3, 3),
    sortOrder: index,
    clothed,
    clothStyle: clothed ? pick([null, "white", "black"] as const) : null,
    tableSetting: random() < 0.5 ? "dinner" : null,
    chairStyle: chairStyle === "" ? null : chairStyle,
    centerpiece: centerpiece === "" ? null : centerpiece,
    groupId: random() < 0.5 ? `group-${String(Math.floor(random() * 20))}` : null,
    notes: random() < 0.5 ? pick(WORDS) : "",
    ...(label.trim() === "" ? {} : { label }),
  };
}

describe("what a save sends", () => {
  it("writes the pieces and the batch for the store", () => {
    const out = process.env["LAB_OUT"];
    expect(out).toBeDefined();
    const pieces = Array.from({ length: COUNT }, (_, index) => piece(index));
    const batch = pieces.map(editorToBatch);
    expect(batch.every((entry) => entry.id === undefined)).toBe(true);
    mkdirSync(`${out ?? "."}/notes`, { recursive: true });
    writeFileSync(`${out ?? "."}/notes/roundtrip-sent.json`, JSON.stringify({ pieces, batch }));
  });
});
