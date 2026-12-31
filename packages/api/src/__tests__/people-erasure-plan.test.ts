import { randomUUID } from "node:crypto";
import { StoredPlanDocumentV1Schema, type StoredPlanDocumentV1, type StoredPlanPiece } from "@omnitwin/types/plan-document";
import { planStoredContentDigest } from "@omnitwin/types/plan-held";
import { projectPlanDocument, projectionDifferences } from "@omnitwin/types/plan-projection";
import { describe, expect, it } from "vitest";
import { loggedChangeWithoutNames, pieceDetailsWithoutNames, planDocumentWithoutNames, planRevisionWithoutHalfTyped, planRevisionWithoutNames, sheetPayloadWithoutNames } from "../services/people-erasure-plan.js";
import { deepWithoutNames, namesToErase } from "../services/people-erasure-text.js";
import { recordedObjectActions, table } from "./helpers/planner-object-actions.js";

// ---------------------------------------------------------------------------
// An erased person's names out of a plan's own texts (T-993): what is written
// back to a piece's row and to the plan's stored document, and that the two
// still say the same. No database: erasure-plan-document-postgres.test.ts
// proves the writes.
// ---------------------------------------------------------------------------

/** A name shorter than the word that takes its place, so a text can come out longer than it went in. */
const SHORT = namesToErase(["Jo Li"]);

/** No text in which a name was left half typed. */
const NO_HALF: ReadonlyMap<string, string> = new Map();

/** A text of exactly that many characters which starts with the name. */
const filled = (length: number): string => `Jo Li ${"x".repeat(length - 6)}`;
/** The same text once the name is out: one character longer. */
const reworded = (length: number): string => `Erased ${"x".repeat(length - 6)}`;

const LECTERN = "7a3f9d2e-1c4b-4e8a-9f60-2b5c8d7e6f10";
const place = { assetDefinitionId: LECTERN, positionX: 1, positionY: 0, positionZ: 2, rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1 };
const piece = (more: Partial<StoredPlanPiece> = {}): StoredPlanPiece => ({ id: randomUUID(), ...place, ...more });

/** A stored document of these pieces, read by its own schema, so no case stands on one the server could not keep. */
const documentOf = (...pieces: readonly StoredPlanPiece[]): StoredPlanDocumentV1 => StoredPlanDocumentV1Schema.parse({
  schema: "plan-document.v1", frame: "real_m_v1", room: { pieces, tableSets: null }, rigidGroups: null, counts: { plannedGuests: 40 }, brief: null,
});

/** The details of the rows a document is written as, in its own order. */
const rowsOf = (stored: StoredPlanDocumentV1): readonly unknown[] => projectPlanDocument(stored).map((row) => row.metadata);

describe("a change in the planner's history without an erased person's names", () => {
  const NAMES = namesToErase(["Isla Placed"]);

  it("takes the name out of every kind of change the planner records, in what it did and in what undoes it, and out of nothing else", () => {
    const named = recordedObjectActions("Isla Placed sits here");
    const nobody = recordedObjectActions("Erased sits here");
    expect(Object.keys(named).length).toBeGreaterThan(4);
    for (const kind of Object.keys(named) as (keyof typeof named)[]) {
      expect(JSON.stringify(named[kind]), kind).toContain("Isla Placed");
      expect(loggedChangeWithoutNames(named[kind].payload, NAMES, NO_HALF), kind).toEqual(nobody[kind].payload);
      expect(loggedChangeWithoutNames(named[kind].inverse, NAMES, NO_HALF), kind).toEqual(nobody[kind].inverse);
    }
  });

  it("holds a label, a note and a group's id to what the piece's own row holds", () => {
    const piece = table("local-1", { label: filled(80), notes: filled(500), groupId: "Jo Li:table" });
    const change = { label: "Place 6ft Round Table", added: [{ object: piece, index: 0 }], removed: [{ object: piece, index: 1 }],
      updated: [{ id: "local-2", before: { label: filled(80) }, after: { label: "Jo Li" } }, { id: "local-3", before: {}, after: { label: filled(80) } }] };
    const row = pieceDetailsWithoutNames({ displayLabel: filled(80), notes: filled(500), groupId: "Jo Li:table" }, SHORT);
    expect(row.displayLabel).toBe(reworded(80).slice(0, 80));
    expect(loggedChangeWithoutNames(change, SHORT, NO_HALF)).toEqual({
      label: "Place 6ft Round Table", removed: [{ object: { ...piece, label: row.displayLabel, notes: row.notes, groupId: row.groupId }, index: 1 }],
      added: [{ object: { ...piece, label: row.displayLabel, notes: row.notes, groupId: row.groupId }, index: 0 }],
      updated: [{ id: "local-2", before: { label: row.displayLabel }, after: { label: "Erased" } }, { id: "local-3", before: {}, after: { label: row.displayLabel } }],
    });
  });

  it("gives back the very same value where it names nobody, and reads one of any shape", () => {
    const { deleted } = recordedObjectActions("by the door");
    expect(loggedChangeWithoutNames(deleted.payload, NAMES, NO_HALF)).toBe(deleted.payload);
    for (const nothing of [null, 7, true, "by the door", [], {}, { added: null }, { added: ["by the door", null, { object: null }] }]) {
      expect(loggedChangeWithoutNames(nothing, NAMES, NO_HALF)).toBe(nothing);
    }
    expect(loggedChangeWithoutNames("for Isla Placed", NAMES, NO_HALF)).toBe("for Erased");
    expect(loggedChangeWithoutNames({ added: ["Isla Placed", { object: "Isla Placed" }], seen: { by: ["Isla Placed"] } }, NAMES, NO_HALF))
      .toEqual({ added: ["Erased", { object: "Erased" }], seen: { by: ["Erased"] } });
  });

  it("rewords a text in which the name was left half typed, whole and wherever it stands, and no other text that begins like it", () => {
    const half = new Map([["Beside Isla Pla", "Beside Erased"]]);
    const change = { label: "Edit note", added: [{ object: table("local-1", { notes: "Beside Isla Pla" }), index: 0 }], removed: [],
      updated: [{ id: "a", before: { notes: "Beside Isla Pla" }, after: { notes: "Beside Isla Placed, by Isla Plant" } }, { id: "b", before: {}, after: { notes: "Beside Isla Plant" } }] };
    expect(loggedChangeWithoutNames(change, NAMES, half)).toEqual({ label: "Edit note", added: [{ object: table("local-1", { notes: "Beside Erased" }), index: 0 }], removed: [],
      updated: [{ id: "a", before: { notes: "Beside Erased" }, after: { notes: "Beside Erased, by Isla Plant" } }, { id: "b", before: {}, after: { notes: "Beside Isla Plant" } }] });
  });
});

describe("a piece's details without an erased person's names", () => {
  it("keeps each text within its length when it fitted before", () => {
    const details = { notes: filled(500), displayLabel: filled(80), chairStyle: filled(40), centerpiece: filled(80) };
    const kept = pieceDetailsWithoutNames(details, SHORT);
    expect(kept).toEqual({
      notes: reworded(500).slice(0, 500), displayLabel: reworded(80).slice(0, 80),
      chairStyle: reworded(40).slice(0, 40), centerpiece: reworded(80).slice(0, 80),
    });
    // With room to spare nothing is lost.
    expect(pieceDetailsWithoutNames({ notes: "Jo Li sits by the door" }, SHORT)).toEqual({ notes: "Erased sits by the door" });
  });

  it("counts a character outside the first plane once, and never keeps half of one", () => {
    const label = `Jo Li ${"🎂".repeat(74)}`;
    expect(pieceDetailsWithoutNames({ displayLabel: label }, SHORT)).toEqual({ displayLabel: `Erased ${"🎂".repeat(73)}` });
  });

  it("rewords a text that was over its length already, and does not cut it", () => {
    const details = { notes: filled(501), displayLabel: filled(81), chairStyle: filled(60), centerpiece: filled(200) };
    expect(pieceDetailsWithoutNames(details, SHORT)).toEqual({
      notes: reworded(501), displayLabel: reworded(81), chairStyle: reworded(60), centerpiece: reworded(200),
    });
  });

  it("takes the name out of every other text at any depth, whatever its length, and leaves everything else as it was", () => {
    const seats = { seating: { host: { name: "Jo Li" }, others: ["Isla Brown", filled(900)] }, places: 8, "Jo Li": "a key is left as it is" };
    expect(pieceDetailsWithoutNames(seats, SHORT))
      .toEqual({ seating: { host: { name: "Erased" }, others: ["Isla Brown", reworded(900)] }, places: 8, "Jo Li": "a key is left as it is" });
    const nobody = { displayLabel: "Table for Isla Brown", notes: "x".repeat(900) };
    expect(pieceDetailsWithoutNames(nobody, SHORT)).toBe(nobody);
    // Details that are no record, as no planner writes them, are reworded all the same.
    expect(pieceDetailsWithoutNames("Jo Li", SHORT)).toBe("Erased");
    expect(pieceDetailsWithoutNames(["Jo Li"], SHORT)).toEqual(["Erased"]);
    expect(pieceDetailsWithoutNames(null, SHORT)).toBeNull();
  });
});

describe("a plan's stored document without an erased person's names", () => {
  it("rewords every text of a piece and of what is stacked on it, and makes the digest again", () => {
    const chair = { id: randomUUID(), ...place };
    const table = piece({ label: filled(80), chairStyle: filled(40), centerpiece: filled(80), groupId: "top-table",
      carried: { seating: { host: "Jo Li" }, notedBy: filled(900) }, stacked: [{ ...chair, label: "Jo Li's own chair", carried: { who: ["Jo Li"] } }] });
    const stored = documentOf(table, piece({ label: "Gifts" }));
    const without = planDocumentWithoutNames(stored, SHORT);
    const [, gifts] = stored.room.pieces;
    if (gifts === undefined) throw new Error("the case has two pieces");
    const expected = documentOf({ ...table, label: reworded(80).slice(0, 80), chairStyle: reworded(40).slice(0, 40), centerpiece: reworded(80).slice(0, 80),
      carried: { seating: { host: "Erased" }, notedBy: reworded(900) }, stacked: [{ ...chair, label: "Erased's own chair", carried: { who: ["Erased"] } }] }, gifts);
    expect(without).toEqual({ document: expected, contentDigest: planStoredContentDigest(expected) });
    expect(without?.contentDigest).not.toBe(planStoredContentDigest(stored));
  });

  it("says nothing of a document that names them nowhere", () => {
    expect(planDocumentWithoutNames(documentOf(piece({ label: "Table for Isla Brown", carried: { who: "Isla Brown" } })), SHORT)).toBeNull();
    expect(planDocumentWithoutNames(documentOf(piece({ label: "Jo Li" })), [])).toBeNull();
  });

  it("rewords one that cannot be read as this version's document, at every depth, and makes no digest for it", () => {
    // A later version's, or one damaged by hand: nobody can say here what it means or how it is digested.
    const later = { schema: "plan-document.v2", room: { pieces: [{ id: "one", label: "Table for Jo Li", said: [{ by: "Jo Li" }, 4, null] }] } };
    expect(planDocumentWithoutNames(later, SHORT)).toEqual({
      document: { schema: "plan-document.v2", room: { pieces: [{ id: "one", label: "Table for Erased", said: [{ by: "Erased" }, 4, null] }] } }, contentDigest: null,
    });
    // One word over a length: the schema takes no such label, and its words go all the same.
    const table = piece();
    const damaged = { ...documentOf(), room: { pieces: [{ ...table, label: filled(81) }], tableSets: null } };
    expect(planDocumentWithoutNames(damaged, SHORT)).toEqual({
      document: { ...documentOf(), room: { pieces: [{ ...table, label: reworded(81) }], tableSets: null } }, contentDigest: null,
    });
    for (const nobody of [{ schema: "plan-document.v2", pieces: ["Isla Brown"] }, null, "", 4]) expect(planDocumentWithoutNames(nobody, SHORT)).toBeNull();
    expect(planDocumentWithoutNames("Jo Li", SHORT)).toEqual({ document: "Erased", contentDigest: null });
  });
});

describe("a plan's saved revision without an erased person's names", () => {
  /** What the erasure has made of the payload before: every text reworded, none cut. */
  const deep = (payload: unknown): unknown => JSON.parse(JSON.stringify(payload).replaceAll("Jo Li", "Erased"));

  it("keeps the stored document it holds one that can be read, and the rest as the erasure reworded it", () => {
    const table = piece({ label: filled(80), chairStyle: filled(40) });
    const payload = { document: documentOf(table), objects: [{ id: table.id, metadata: { notes: filled(500) } }] };
    const kept = planRevisionWithoutNames(payload, deep(payload), SHORT);
    expect(kept).toEqual({
      document: documentOf({ ...table, label: reworded(80).slice(0, 80), chairStyle: reworded(40).slice(0, 40) }),
      objects: [{ id: table.id, metadata: { notes: reworded(500) } }],
    });
  });

  it("loses a half typed name on its pieces, on their rows and in the document, and nowhere else", () => {
    const [chair, other] = [piece({ label: "Beside Jo L" }), piece({ label: "Jo Lister" })];
    const payload = { document: documentOf(chair, other), objects: [{ id: chair.id, metadata: { notes: "Beside Jo L" } }, { id: other.id, metadata: { notes: "Jo Lister" } }],
      instructions: { dayOfContact: { name: "Beside Jo L" } } };
    const half = new Map([["Beside Jo L", "Beside Erased".slice(0, 11)]]);
    const kept = planRevisionWithoutHalfTyped(payload, half);
    expect(kept).toEqual({ document: documentOf({ ...chair, label: "Beside Eras" }, other),
      objects: [{ id: chair.id, metadata: { notes: "Beside Eras" } }, { id: other.id, metadata: { notes: "Jo Lister" } }], instructions: { dayOfContact: { name: "Beside Jo L" } } });
    expect(planRevisionWithoutHalfTyped(payload, NO_HALF)).toBe(payload);
    expect(planRevisionWithoutHalfTyped({ objects: [] }, half)).toEqual({ objects: [] });
  });

  it("leaves what it holds beside a readable document, or without one, to the rewording it already had", () => {
    for (const payload of [
      { objects: [{ id: "one", metadata: { displayLabel: "Jo Li" } }] },
      { document: { schema: "plan-document.v2", said: ["Jo Li"] }, objects: [] },
      { document: documentOf(piece({ label: "Gifts" })), objects: [{ id: "one", metadata: { notes: "Jo Li" } }] },
      ["Jo Li"],
    ]) {
      const already = deep(payload);
      expect(planRevisionWithoutNames(payload, already, SHORT)).toEqual(already);
    }
    const nobody = { document: documentOf(piece({ label: "Gifts" })) };
    expect(planRevisionWithoutNames(nobody, nobody, SHORT)).toBe(nobody);
  });
});

// The plan frozen in an event sheet: a version that went to the venue holds the document as it was sent, in a part of
// its payload the sheet's own schema does not know. Nothing writes one yet: these are written here as the record of it
// says (docs/engineering/studio-bridge.md, section 6.3).
describe("an event sheet's payload without an erased person's names", () => {
  /** What the erasure does with a sheet: every text reworded, at any depth. */
  const rewordSheet = <T>(sheet: T): T => deepWithoutNames(sheet, SHORT);
  const SHEET = { config: { name: "Dinner for Jo Li" }, floorPlan: { objects: [{ label: "Jo Li" }] } };
  const SHEET_AFTER = { config: { name: "Dinner for Erased" }, floorPlan: { objects: [{ label: "Erased" }] } };
  const DIGEST = "d".repeat(64);
  const frozen = (document: unknown, more: Record<string, unknown> = {}): Record<string, unknown> => ({
    schema: "plan-snapshot.v1", configurationId: "4f6d1c1e-52a8-4d5f-8e0a-0d9b6f1c2a37", version: 2, revision: 9, contentDigest: DIGEST, cause: "review-submit",
    frozenAt: "2026-12-24T09:30:00.000Z", frozenBy: { userId: null, role: "planner" }, venue: { id: "venue", slug: "hall", name: "The Hall" },
    space: { id: "room", slug: "room", name: "The Room", widthM: 8, lengthM: 12, heightM: 4, floorPlanOutline: [{ x: 0, y: 0 }] },
    catalogue: { [LECTERN]: { slug: "lectern", name: "Lectern" } }, document, facts: null, ...more });
  const planOf = (payload: unknown): Record<string, unknown> => {
    const plan = (payload as { plan?: Record<string, unknown> }).plan;
    if (plan === undefined) throw new Error("the payload holds no frozen plan");
    return plan;
  };

  it("a frozen document whose label comes out too long is cut to its field and can be read", () => {
    const table = piece({ label: filled(80), chairStyle: filled(40), carried: { host: "Jo Li" } });
    const without = sheetPayloadWithoutNames({ ...SHEET, plan: frozen(documentOf(table)) }, rewordSheet, SHORT);
    const expected = documentOf({ ...table, label: reworded(80).slice(0, 80), chairStyle: reworded(40).slice(0, 40), carried: { host: "Erased" } });
    expect(StoredPlanDocumentV1Schema.parse(planOf(without)["document"])).toEqual(expected);
    expect(without).toEqual({ ...SHEET_AFTER, plan: frozen(expected) });
  });

  it("the digest that names the version stays", () => {
    const stored = documentOf(piece({ label: "Table for Jo Li" }));
    const digest = planStoredContentDigest(stored);
    const plan = planOf(sheetPayloadWithoutNames({ ...SHEET, plan: frozen(stored, { contentDigest: digest }) }, rewordSheet, SHORT));
    expect(plan["contentDigest"]).toBe(digest);
    // It is the version's name and no longer its words' digest.
    expect(planStoredContentDigest(StoredPlanDocumentV1Schema.parse(plan["document"]))).not.toBe(digest);
  });

  it("a room called by the erased person's surname keeps its name", () => {
    // By their whole name, which is what an erasure looks for: the venue, its room and its furniture are the venue's words.
    const own = { venue: { id: "venue", slug: "hall", name: "Jo Li House" }, space: { id: "room", slug: "room", name: "The Jo Li Room" }, catalogue: { [LECTERN]: { slug: null, name: "The Jo Li lectern" } } };
    const plan = planOf(sheetPayloadWithoutNames({ ...SHEET, plan: frozen(documentOf(piece({ label: "Jo Li" })), own) }, rewordSheet, SHORT));
    expect(plan).toMatchObject(own);
    expect(plan["document"]).toMatchObject({ room: { pieces: [{ label: "Erased" }] } });
  });

  it("a payload with no frozen plan is reworded as before", () => {
    expect(sheetPayloadWithoutNames(SHEET, rewordSheet, SHORT)).toEqual(SHEET_AFTER);
    expect(sheetPayloadWithoutNames(["Jo Li"], rewordSheet, SHORT)).toEqual(["Erased"]);
    expect(sheetPayloadWithoutNames(null, rewordSheet, SHORT)).toBeNull();
  });

  it("nothing named, the same payload", () => {
    const nobody = { config: { name: "Dinner" }, plan: frozen(documentOf(piece({ label: "Table for Isla Brown" }))) };
    expect(sheetPayloadWithoutNames(nobody, rewordSheet, SHORT)).toBe(nobody);
    const sheet = { config: { name: "Dinner" } };
    expect(sheetPayloadWithoutNames(sheet, rewordSheet, SHORT)).toBe(sheet);
  });

  it("rewords a payload that names them in one of its two parts, and keeps the other as it was", () => {
    const quiet = frozen(documentOf(piece({ label: "Gifts" })));
    const inTheSheet = sheetPayloadWithoutNames({ ...SHEET, plan: quiet }, rewordSheet, SHORT);
    expect(inTheSheet).toEqual({ ...SHEET_AFTER, plan: quiet });
    expect(planOf(inTheSheet)).toBe(quiet);
    const table = piece({ label: "Table for Jo Li" });
    expect(sheetPayloadWithoutNames({ config: { name: "Dinner" }, plan: frozen(documentOf(table)) }, rewordSheet, SHORT))
      .toEqual({ config: { name: "Dinner" }, plan: frozen(documentOf({ ...table, label: "Table for Erased" })) });
  });

  it("a frozen plan that cannot be read names them nowhere either, and stops no erasure", () => {
    // A later version's document, one damaged by hand, a part this version does not know, and a frozen plan that is no record.
    const later = { schema: "plan-document.v2", room: { pieces: [{ said: [{ by: "Jo Li" }, 4, null] }] } };
    const table = piece();
    const damaged = { ...documentOf(), room: { pieces: [{ ...table, label: filled(81) }], tableSets: null } };
    const plans: readonly (readonly [unknown, unknown])[] = [
      [frozen(later), frozen({ schema: "plan-document.v2", room: { pieces: [{ said: [{ by: "Erased" }, 4, null] }] } })],
      [frozen(damaged), frozen({ ...documentOf(), room: { pieces: [{ ...table, label: reworded(81) }], tableSets: null } })],
      [frozen(null, { facts: { tables: [{ label: "Jo Li" }] } }), frozen(null, { facts: { tables: [{ label: "Erased" }] } })],
      ["Jo Li", "Erased"],
      [["Jo Li", null], ["Erased", null]],
    ];
    for (const [plan, after] of plans) expect(sheetPayloadWithoutNames({ config: { name: "Dinner" }, plan }, rewordSheet, SHORT)).toEqual({ config: { name: "Dinner" }, plan: after });
    const empty = { plan: null };
    expect(sheetPayloadWithoutNames(empty, rewordSheet, SHORT)).toBe(empty);
  });
});

describe("a group an erased person's name stands in", () => {
  it("is reworded on the row and in the document alike when the document keeps it as another service's word", () => {
    // A group written with a space is no id a document can hold, so it stays with what the server keeps for the piece.
    const stored = documentOf(piece({ carried: { groupId: "Family of Jo Li" } }), piece({ carried: { groupId: "Family of Jo Li" } }));
    const without = planDocumentWithoutNames(stored, SHORT);
    if (without === null) throw new Error("the document names them");
    const rows = rowsOf(stored).map((details) => pieceDetailsWithoutNames(details, SHORT));
    expect(rows).toEqual([{ groupId: "Family of Erased" }, { groupId: "Family of Erased" }]);
    expect(rowsOf(StoredPlanDocumentV1Schema.parse(without.document))).toEqual(rows);
  });

  // A group's id in the document itself holds no space and no "@", and an erasure looks only for full names and
  // addresses (namesToErase), so none it looks for today can stand in one. One word is given here by hand.
  const table = piece({ groupId: "Erasable-top-table" });
  const oneWord = documentOf(table);
  const row = rowsOf(oneWord).map((details) => pieceDetailsWithoutNames(details, ["Erasable"]));
  it("is reworded on the row when it is the document's own id", () => {
    expect(row).toEqual([{ groupId: "Erased-top-table" }]);
  });
  it("is reworded in the document too when it is the document's own id", () => {
    const without = StoredPlanDocumentV1Schema.parse(planDocumentWithoutNames(oneWord, ["Erasable"])?.document ?? oneWord);
    expect(rowsOf(without)).toEqual(row);
  });
});

// ---------------------------------------------------------------------------
// The document and its rows are reworded by two calls of the shared rule. What
// ties them is what the nightly check asks of a plan and what the next save
// does to it: the reworded document, written as rows, is the reworded rows.
// Asked here of many made-up plans, some of which keep with what the server
// alone keeps (`carried`) a text that would fit its field: a plan is never made
// so, but an erasure that makes such a text shorter leaves one.
// ---------------------------------------------------------------------------
describe("the reworded document and the reworded rows of one plan", () => {
  it("cut a text the server alone keeps alike, when one erasure left it short enough for its field and the next makes it longer", () => {
    // 88 characters, which no label can hold; 80 once the first name is out; 81 once the second is.
    const both = `Morag Erasable and Jo Li ${"x".repeat(63)}`;
    let stored = documentOf(piece({ carried: { displayLabel: both } }));
    let rows = rowsOf(stored);
    expect(rows).toEqual([{ displayLabel: both }]);
    for (const [name, left] of [["Morag Erasable", `Erased and Jo Li ${"x".repeat(63)}`], ["Jo Li", `Erased and Erased ${"x".repeat(62)}`]] as const) {
      const names = namesToErase([name]);
      rows = rows.map((details) => pieceDetailsWithoutNames(details, names));
      stored = StoredPlanDocumentV1Schema.parse(planDocumentWithoutNames(stored, names)?.document);
      expect(rows).toEqual([{ displayLabel: left }]);
      expect(rowsOf(stored)).toEqual(rows);
    }
  });

  /** Numbers that come out the same on every run. */
  function generator(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
      state = (state + 0x6d2b79f5) >>> 0;
      let mixed = Math.imul(state ^ (state >>> 15), state | 1);
      mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
      return ((mixed ^ (mixed >>> 14)) >>> 0) / 0x100000000;
    };
  }

  const NAMES = namesToErase(["Jo Li", "Ana Bo", "Morag Erasable", "jo.li@example.test"]);
  /** Words a text is made of: each name as written, in other letters, inside a longer word and on its own; plain words; the erasure's own word; a cake. */
  const WORDS = ["Jo Li", "Jo  Li", "Ana Bo", "Morag Erasable", "JO.LI@example.test", "Jo Liam", "jo li", "Morag", "Li", "Erased", "table", "for", "8", "🎂", "x"];
  const DINING_TABLE = "a1ef4d89-7786-5878-bee1-87b3fac28200";
  const LENGTHS = { label: 80, chairStyle: 40, centerpiece: 80 } as const;
  /** A text's characters as its length counts them: a cake is one. */
  const charactersOf = (text: string): readonly string[] => Array.from(text);

  interface Made { readonly stored: StoredPlanDocumentV1; readonly notes: ReadonlyMap<string, string> }

  function made(next: () => number): Made {
    const pick = <T>(from: readonly [T, ...T[]]): T => from[Math.floor(next() * from.length)] ?? from[0];
    const sometimes = (chance: number): boolean => next() < chance;
    const word = (): string => WORDS[Math.floor(next() * WORDS.length)] ?? "x";
    /** Words, and then as many letters more as make it exactly that many characters. */
    const text = (length: number): string => {
      const characters: string[] = [];
      for (let words = Math.floor(next() * 12); words >= 0; words -= 1) characters.push(...charactersOf(word()), " ");
      return [...characters, ...charactersOf("y".repeat(length))].slice(0, length).join("").replace(/^ /u, "y");
    };
    /** At its field's length, one short of it, or anywhere under it. */
    const fitting = (length: number): string => text(pick([length, length - 1, 1 + Math.floor(next() * length)]));
    const over = (length: number): string => text(length + 1 + Math.floor(next() * 20));
    /** What a piece says, and what the server keeps for it under the row's own key: a text its field cannot hold, or one an erasure has left short enough. */
    const said = () => {
      const listed: Record<string, string> = {};
      const carried: Record<string, unknown> = {};
      for (const [field, key] of [["label", "displayLabel"], ["chairStyle", "chairStyle"], ["centerpiece", "centerpiece"]] as const) {
        if (sometimes(0.6)) listed[field] = fitting(LENGTHS[field]);
        else if (sometimes(0.5)) carried[key] = sometimes(0.6) ? over(LENGTHS[field]) : fitting(LENGTHS[field]);
      }
      if (sometimes(0.3)) carried["seating"] = { host: word(), guests: [word(), { name: over(80), seat: 3 }], [word()]: null };
      if (sometimes(0.2)) carried["groupId"] = `Family of ${word()}`;
      return { ...listed, ...(Object.keys(carried).length === 0 ? {} : { carried }) };
    };
    const notes = new Map<string, string>();
    const noted = (id: string): string => {
      if (sometimes(0.4)) notes.set(id, sometimes(0.8) ? fitting(500) : over(500));
      return id;
    };
    const pieces = Array.from({ length: 1 + Math.floor(next() * 5) }, (): StoredPlanPiece => {
      const what = { ...place, assetDefinitionId: pick([LECTERN, DINING_TABLE]) };
      const stacked = Array.from({ length: Math.floor(next() * 3) }, () => ({ id: noted(randomUUID()), ...what, ...said() }));
      return { id: noted(randomUUID()), ...what, ...said(), ...(stacked.length === 0 ? {} : { stacked }) };
    });
    return { stored: documentOf(...pieces), notes };
  }

  it("say the same of every piece, and the document is still one that can be read", () => {
    const next = generator(993);
    let changed = 0;
    let cut = 0;
    let uncut = 0;
    for (let plan = 0; plan < 400; plan += 1) {
      const { stored, notes } = made(next);
      /** The rows as the document's writer leaves them: the projection, with each note on its own row. */
      const rows = projectPlanDocument(stored).map((row) => {
        const note = notes.get(row.id);
        return note === undefined ? row : { ...row, metadata: { ...row.metadata, notes: note } };
      });
      const without = planDocumentWithoutNames(stored, NAMES);
      const document = StoredPlanDocumentV1Schema.parse(without?.document ?? stored);
      const after = rows.map((row) => ({ ...row, metadata: pieceDetailsWithoutNames(row.metadata, NAMES) }));

      // As the nightly check compares them: it reads a row's note as nobody's word but the row's.
      expect(projectionDifferences(after, document), `plan ${String(plan)}`).toEqual([]);
      if (without !== null) {
        changed += 1;
        expect(without.contentDigest).toBe(planStoredContentDigest(document));
      }
      for (const [index, row] of after.entries()) {
        const [was, is] = [rows[index]?.metadata, row.metadata];
        for (const [key, length] of [["notes", 500], ["displayLabel", 80], ["chairStyle", 40], ["centerpiece", 80]] as const) {
          const [before, now] = [was?.[key], is?.[key]];
          if (typeof before !== "string" || typeof now !== "string" || before === now) continue;
          if (charactersOf(before).length > length) uncut += 1;
          else {
            expect(charactersOf(now).length, `${key} of plan ${String(plan)}`).toBeLessThanOrEqual(length);
            if (charactersOf(now).length === length) cut += 1;
          }
        }
      }
    }
    // The plans made above did meet each of the three: a reworded document, a text brought back to its length, and one over it that was not cut.
    expect(changed).toBeGreaterThan(200);
    expect(cut).toBeGreaterThan(50);
    expect(uncut).toBeGreaterThan(50);
  });
});
