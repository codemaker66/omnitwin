import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  PLAN_DOCUMENT_FRAME,
  PLAN_DOCUMENT_SCHEMA,
  PlanDocumentV1Schema,
  PlanPieceSchema,
  PlanStackMemberSchema,
  StoredPlanDocumentV1Schema,
  StoredPlanPieceSchema,
  planContentDigest,
  planDocumentDigest,
  withNotesWithheld,
  type PlanDocumentV1,
  type PlanPiece,
  type StoredPlanDocumentV1,
  type StoredPlanPiece,
} from "../plan-document.js";
import { noteForReader, planHeldIds, planHoldsOpaqueGroup, planStoredContentDigest, storedFromSent, travelFromStored } from "../plan-held.js";
import { projectPlanDocument } from "../plan-projection.js";
import { documentFromRows, planOpaqueGroupId, type PlanRow } from "../plan-rows.js";
import { PlanSentDocumentV1Schema, type PlanSentDocumentV1 } from "../plan-save.js";
import {
  DOCUMENT_FIXTURE_NAMES,
  PLAN_FIXTURE_NAMES,
  REPORTED_FIXTURE_NAMES,
  documentFixture,
  reportedFixture,
} from "./plan-fixtures/read.js";

// ---------------------------------------------------------------------------
// A note stays on its piece's own row. These cases hold together the three
// places that read one: the load's marks, the save's protection, and the
// document as it travels and as it is kept.
// ---------------------------------------------------------------------------

const PLAN = "5e4f0a2c-7b1d-4c3e-9f20-6a8b1c2d3e4f";
const TABLE = "a1ef4d89-7786-5878-bee1-87b3fac28200";
const CHAIR = "ea8b110e-b4a6-5185-8ee3-932d77508721";
const ROW_FIXTURES = [...PLAN_FIXTURE_NAMES, ...REPORTED_FIXTURE_NAMES] as const;

const id = (n: number): string => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

function only<T>(list: readonly T[]): T {
  if (list.length !== 1) throw new Error(`Expected one, found ${String(list.length)}`);
  return list[0] as T;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** What a row holds as its note, whatever it is: the row's own `notes`. */
const noteOfRow = (row: Pick<PlanRow, "metadata">): unknown =>
  (isRecord(row.metadata) && Object.hasOwn(row.metadata, "notes") ? row.metadata["notes"] : undefined);

interface Noted { readonly id: string; readonly notes?: string | undefined; readonly noteHeld?: true | undefined }
/** Every piece and stack member of a document, in its order. */
const everyPiece = (document: PlanDocumentV1): Noted[] => document.room.pieces.flatMap((piece) => [piece, ...(piece.stacked ?? [])]);
/** The ids a document marks as holding a note its reader is not given. */
const marked = (document: PlanDocumentV1): string[] => everyPiece(document).filter((piece) => piece.noteHeld === true).map((piece) => piece.id);

/** A travelling document as the server would keep it, with every note taken off by hand. */
function kept(document: PlanDocumentV1): StoredPlanDocumentV1 {
  const bare = <T extends Noted>(piece: T): Omit<T, "notes" | "noteHeld"> => {
    const { notes: _note, noteHeld: _mark, ...rest } = piece;
    return rest;
  };
  const pieces = document.room.pieces.map((piece) => {
    const { stacked, ...base } = bare(piece);
    return stacked === undefined ? base : { ...base, stacked: stacked.map(bare) };
  });
  return StoredPlanDocumentV1Schema.parse({ ...document, room: { ...document.room, pieces } });
}

/** The rows of a document plan: its projection, with each piece's note added as the writer adds it. */
function writtenRows(document: PlanDocumentV1): PlanRow[] {
  const notes = new Map(everyPiece(document).map((piece) => [piece.id, piece.notes]));
  return projectPlanDocument(kept(document)).map((row) => {
    const note = notes.get(row.id);
    return note === undefined ? row : { ...row, metadata: { ...row.metadata, notes: note } };
  });
}

function row(n: number, metadata: unknown): PlanRow {
  return {
    id: id(n), assetDefinitionId: TABLE, positionX: "1.500", positionY: "0.000", positionZ: "-2.250",
    rotationX: "0.00000", rotationY: "0.00000", rotationZ: "0.00000", scale: "1.000", sortOrder: n, metadata,
  };
}

function piece(n: number, more: Partial<PlanPiece> = {}): PlanPiece {
  return { id: id(n), assetDefinitionId: CHAIR, positionX: 0, positionY: 0, positionZ: 0, rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1, ...more };
}

type Member = NonNullable<PlanPiece["stacked"]>[number];
function member(n: number, more: Partial<Member> = {}): Member {
  return { id: id(n), assetDefinitionId: CHAIR, positionX: 0, positionY: 0, positionZ: 0, rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1, ...more };
}

function travelling(pieces: readonly PlanPiece[]): PlanDocumentV1 {
  return {
    schema: PLAN_DOCUMENT_SCHEMA, frame: PLAN_DOCUMENT_FRAME, room: { pieces: [...pieces], tableSets: null },
    rigidGroups: null, counts: { plannedGuests: null }, brief: null,
  };
}

/** Notes no document can hold: not text, too long, or text the database refuses. A note's length is counted as the schema counts it, a character outside the first plane once. */
const UNREADABLE: readonly unknown[] = [42, 0, true, false, { text: "a note" }, ["a note"], "n".repeat(501), "😀".repeat(501), "a\u0000b", "half \ud83d"];
const READABLE: readonly string[] = ["a note", " ", "n".repeat(500), "😀".repeat(500), "Line one\nline two", "Ünïcödé"];

/** Canonical JSON, written here apart from the house's: keys in order, nothing between. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (isRecord(value)) return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}
const sha256 = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");

describe("the pieces whose note a reader is not given", () => {
  it("the held pieces are exactly those a link reader's load marks, in every fixture", () => {
    const counts: Record<string, readonly [number, number]> = {};
    for (const name of ROW_FIXTURES) {
      const fixture = reportedFixture(name);
      const { document } = documentFromRows(fixture.rows, fixture.plan.id);
      // By link: every piece that holds a note. Shown notes: only a note no document can hold.
      expect([...planHeldIds(fixture.rows, false)].sort(), name).toEqual(marked(withNotesWithheld(document)).sort());
      expect([...planHeldIds(fixture.rows, true)].sort(), name).toEqual(marked(document).sort());
      expect(marked(fixture.document), name).toEqual(marked(document));
      // In the order of the rows as given.
      const order = fixture.rows.map((one) => one.id);
      expect(planHeldIds(fixture.rows, false)).toEqual(order.filter((one) => planHeldIds(fixture.rows, false).includes(one)));
      counts[name] = [planHeldIds(fixture.rows, false).length, planHeldIds(fixture.rows, true).length];
    }
    // The dinner holds two notes and the talk one, as their descriptions say; a plan with nothing in it holds none.
    expect(counts["dinner"]).toEqual([2, 0]);
    expect(counts["theatre"]).toEqual([1, 0]);
    expect(counts["empty"]).toEqual([0, 0]);
    expect(counts["numbers-replaced"]?.[1]).toBe(1);

    for (const name of DOCUMENT_FIXTURE_NAMES) {
      const fixture = documentFixture(name);
      const rows = writtenRows(fixture.document);
      expect(planHeldIds(rows, false), name).toEqual(fixture.heldForLink);
      expect(planHeldIds(rows, false), name).toEqual(marked(fixture.asLink));
      expect(planHeldIds(rows, true), name).toEqual([]);
    }
  });

  it("a note that is not text is held for every reader", () => {
    for (const note of UNREADABLE) {
      expect(noteForReader(note), JSON.stringify(note)).toEqual({ noteHeld: true });
      for (const shown of [true, false]) expect(planHeldIds([row(1, { notes: note })], shown), JSON.stringify(note)).toEqual([id(1)]);
    }
    // One such piece marks no other.
    const rows = [row(1, { notes: "a note" }), row(2, { notes: 42 }), row(3, null), row(4, { notes: ["x"], clothed: true })];
    expect(planHeldIds(rows, true)).toEqual([id(2), id(4)]);
    expect(planHeldIds(rows, false)).toEqual([id(1), id(2), id(4)]);
    // An id is one id however its letters are written, as the document writes it.
    expect(planHeldIds([{ ...row(10, { notes: 42 }), id: id(10).toUpperCase() }], true)).toEqual([id(10)]);
  });

  it("an empty note holds nothing", () => {
    expect(noteForReader("")).toEqual({ notes: "" });
    for (const metadata of [{ notes: "" }, { notes: null }, { notes: undefined }, {}, null, undefined, "loose words", ["notes"], 7, { other: { notes: "not this piece's" } }]) {
      for (const shown of [true, false]) expect(planHeldIds([row(1, metadata)], shown), JSON.stringify(metadata)).toEqual([]);
    }
    // A reader by link is given no mark for it either, so the two agree.
    const document = travelling([piece(1, { notes: "" }), piece(2, { notes: "a note" })]);
    expect(marked(withNotesWithheld(document))).toEqual([id(2)]);
    expect(planHeldIds(writtenRows(document), false)).toEqual([id(2)]);
  });

  it("a stored note reads the same here and from rows, over 500 generated rows", () => {
    const inherited: unknown = Object.create({ notes: "not the row's own" });
    const notes: readonly unknown[] = [...UNREADABLE, ...READABLE, "", null, undefined];
    let held = 0;
    let given = 0;
    for (let index = 0; index < 500; index += 1) {
      const note = notes[index % notes.length];
      const kinds: readonly unknown[] = [
        { notes: note }, { notes: note, clothed: true, displayLabel: "Table 1" }, { clothed: true }, null, undefined, {},
        ["notes", note], "loose words", inherited, { noteHeld: true }, { noteHeld: true, notes: note },
      ];
      const stored = row(index + 1, kinds[Math.floor(index / notes.length) % kinds.length]);
      const { document } = documentFromRows([stored], PLAN);
      const read = only(document.room.pieces);
      const fromRows = read.notes !== undefined ? { notes: read.notes } : read.noteHeld === true ? { noteHeld: true } : {};
      expect(noteForReader(noteOfRow(stored)), JSON.stringify(stored.metadata)).toEqual(fromRows);
      expect(planHeldIds([stored], true), JSON.stringify(stored.metadata)).toEqual(marked(document));
      expect(planHeldIds([stored], false), JSON.stringify(stored.metadata)).toEqual(marked(withNotesWithheld(document)));
      if (read.noteHeld === true) held += 1;
      if (read.notes !== undefined) given += 1;
    }
    expect(held).toBeGreaterThan(50);
    expect(given).toBeGreaterThan(50);
  });
});

describe("a document as it travels and as it is kept", () => {
  it("a stored document travels with each row's note on its piece", () => {
    for (const name of DOCUMENT_FIXTURE_NAMES) {
      const fixture = documentFixture(name);
      const rows = new Map(writtenRows(fixture.document).map((one) => [one.id, one]));
      const asked: string[] = [];
      const travelled = travelFromStored(kept(fixture.document), (pieceId) => {
        asked.push(pieceId);
        return noteOfRow(rows.get(pieceId) as PlanRow);
      });
      expect(travelled, name).toEqual(fixture.document);
      expect(withNotesWithheld(travelled), name).toEqual(fixture.asLink);
      expect(PlanDocumentV1Schema.safeParse(travelled).success).toBe(true);
      // Each piece and member is asked for once, in the document's order.
      expect(asked).toEqual(everyPiece(fixture.document).map((one) => one.id));
    }
    for (const name of ROW_FIXTURES) {
      // For a row plan the two ways to a travelling document agree, piece for piece.
      const fixture = reportedFixture(name);
      const read = documentFromRows(fixture.rows, fixture.plan.id);
      const rows = new Map(fixture.rows.map((one) => [one.id.toLowerCase(), one]));
      const travelled = travelFromStored(read.stored, (pieceId) => noteOfRow(rows.get(pieceId) as PlanRow));
      expect(travelled, name).toEqual(read.document);
      expect(planDocumentDigest(travelled), name).toBe(planDocumentDigest(read.document));
      expect(JSON.stringify(travelled)).not.toContain('"carried"');
    }

    // A note no document can hold travels as the mark, on a piece and on a member, and what the server kept stays behind.
    const stored: StoredPlanDocumentV1 = {
      ...travelling([]),
      room: { tableSets: null, pieces: [
        { ...piece(1), carried: { seatAssignments: [{ seat: 1 }], groupId: "top table" }, stacked: [{ ...member(2), carried: { other: "kept" } }, member(3)] },
        piece(4, { label: "Lectern" }),
      ] },
    };
    const notes: Record<string, unknown> = { [id(1)]: 42, [id(2)]: "a member's note", [id(3)]: "n".repeat(501), [id(4)]: "" };
    expect(travelFromStored(stored, (pieceId) => notes[pieceId])).toEqual(travelling([
      piece(1, { noteHeld: true, stacked: [member(2, { notes: "a member's note" }), member(3, { noteHeld: true })] }),
      piece(4, { label: "Lectern", notes: "" }),
    ]));
    expect(travelFromStored(stored, () => undefined)).toEqual(travelling([piece(1, { stacked: [member(2), member(3)] }), piece(4, { label: "Lectern" })]));
  });

  it("what a device sent is stored without a note, with the plan's own carried keys by id, and none the device named", () => {
    const every = {
      sortOrder: 3, clothed: null, clothStyle: "white", tableSetting: "service-9", chairStyle: "Victoria", centerpiece: null, label: "Top Table",
    } as const;
    const sent = {
      ...travelling([
        piece(1, { ...every, assetDefinitionId: TABLE, groupId: "grp-1", notes: "a note", positionX: 1.5, rotationY: 1001.5, scale: 0 }),
        piece(2, { notes: "", stacked: [{ ...member(3, every), groupId: null, notes: "a member's note" }, member(4)] }),
        piece(5, { groupId: null }),
      ]),
      counts: { plannedGuests: 120 },
    } satisfies PlanSentDocumentV1;
    // A device that names carried keys, a held mark and a key of its own is not believed, wherever it writes them.
    const named = JSON.parse(JSON.stringify(sent)) as PlanSentDocumentV1;
    Object.assign(named, { guests: [{ name: "Someone Named" }] });
    Object.assign(named.room.pieces[0] as object, { carried: { seatAssignments: "the device's own" }, noteHeld: true, guestName: "Someone Named" });
    Object.assign(named.room.pieces[1]?.stacked?.[0] as object, { carried: { stackLevel: 9 }, noteHeld: true });

    const asked: string[] = [];
    const carriedOf = (pieceId: string): Readonly<Record<string, unknown>> | undefined => {
      asked.push(pieceId);
      if (pieceId === id(1)) return { seatAssignments: [{ seat: 1 }], groupId: "top table" };
      if (pieceId === id(3)) return { notes: "a carried note", noteHeld: true, serviceToken: "service-1", stackBaseId: id(9), stackLevel: 4, kept: 1 };
      if (pieceId === id(4)) return {};
      if (pieceId === id(5)) return { notes: "only what is never carried" };
      return undefined;
    };
    const expected: StoredPlanDocumentV1 = {
      ...travelling([]),
      room: { tableSets: null, pieces: [
        { ...piece(1, { ...every, assetDefinitionId: TABLE, groupId: "grp-1", positionX: 1.5, rotationY: 1001.5, scale: 0 }), carried: { seatAssignments: [{ seat: 1 }], groupId: "top table" } },
        { ...piece(2), stacked: [{ ...member(3, every), groupId: null, carried: { kept: 1 } }, member(4)] },
        piece(5, { groupId: null }),
      ] },
      counts: { plannedGuests: 120 },
    };
    for (const document of [sent, named]) {
      asked.length = 0;
      const stored = storedFromSent(document, carriedOf);
      expect(stored).toEqual(expected);
      expect(asked).toEqual([1, 2, 3, 4, 5].map(id));
      expect(StoredPlanDocumentV1Schema.safeParse(stored).error?.issues).toBeUndefined();
      const text = JSON.stringify(stored);
      for (const never of ['"notes"', '"noteHeld"', "the device's own", "Someone Named", '"guests"', '"guestName"', '"stackLevel"']) expect(text).not.toContain(never);
      // Absent, null and a value stay three things.
      expect(Object.hasOwn(stored.room.pieces[0] as object, "clothed")).toBe(true);
      expect(Object.hasOwn(stored.room.pieces[1] as object, "clothed")).toBe(false);
      expect(Object.hasOwn(stored.room.pieces[1] as object, "carried")).toBe(false);
    }
    // What the server answers for a piece's carried keys is a record or nothing: anything else is nothing.
    const noRecord: unknown = ["not", "a", "record"];
    const odd = storedFromSent(sent, () => noRecord as Readonly<Record<string, unknown>>);
    expect(JSON.stringify(odd)).not.toContain('"carried"');

    // The list of what is kept of a piece is the schema's own: a field added to a piece is kept, or this case says so.
    const whole = storedFromSent(travelling([{ ...piece(1, { ...every, clothed: true, centerpiece: "Grand Flora", groupId: "grp-1", stacked: [{ ...member(2, { ...every, clothed: false, centerpiece: "" }), groupId: null }] }) }]), () => ({ kept: 1 }));
    const [base] = whole.room.pieces;
    expect(Object.keys(base as StoredPlanPiece).sort()).toEqual(Object.keys(StoredPlanPieceSchema.shape).sort());
    const memberKeys = Object.keys(PlanStackMemberSchema.shape).filter((key) => key !== "notes" && key !== "noteHeld");
    expect(Object.keys(base?.stacked?.[0] as object).sort()).toEqual([...memberKeys, "carried"].sort());
    expect(Object.keys(PlanPieceSchema.shape).filter((key) => !Object.hasOwn(StoredPlanPieceSchema.shape, key)).sort()).toEqual(["noteHeld", "notes"]);
    expect(Object.keys(StoredPlanPieceSchema.shape).filter((key) => !Object.hasOwn(PlanPieceSchema.shape, key))).toEqual(["carried"]);

    for (const name of DOCUMENT_FIXTURE_NAMES) {
      const fixture = documentFixture(name);
      expect(storedFromSent(fixture.document, () => undefined), name).toEqual(kept(fixture.document));
    }
  });

  it("the stored content digest is the travelling one less every note: a note, a held mark and a carried key each leave it as it was", () => {
    for (const name of DOCUMENT_FIXTURE_NAMES) {
      const fixture = documentFixture(name);
      const stored = kept(fixture.document);
      const digest = planStoredContentDigest(stored);
      expect(digest, name).toBe(planContentDigest(fixture.document));
      expect(digest, name).toBe(planContentDigest(fixture.asLink));
      // Written out apart from the house's functions: SHA-256 of the canonical JSON of the document without a note.
      expect(digest, name).toBe(sha256(canonical(stored)));
      expect(digest).not.toBe(planDocumentDigest(fixture.document));
      expect(planStoredContentDigest(storedFromSent(fixture.document, () => undefined)), name).toBe(digest);
    }
    for (const name of ROW_FIXTURES) {
      const fixture = reportedFixture(name);
      const read = documentFromRows(fixture.rows, fixture.plan.id);
      expect(planStoredContentDigest(read.stored), name).toBe(planContentDigest(read.document));
    }

    const base = travelling([piece(1, { label: "Top Table", stacked: [member(2), member(3)] }), piece(4)]);
    const digest = planStoredContentDigest(kept(base));
    const noted = travelling([piece(1, { label: "Top Table", notes: "a note", stacked: [member(2, { notes: "another" }), member(3, { noteHeld: true })] }), piece(4, { noteHeld: true })]);
    expect(planContentDigest(noted)).toBe(digest);
    expect(planStoredContentDigest(kept(noted))).toBe(digest);
    const carrying = (carried: Readonly<Record<string, unknown>>): StoredPlanDocumentV1 => {
      const stored = kept(base);
      const [first, ...rest] = stored.room.pieces;
      const stacked = (first?.stacked ?? []).map((member) => ({ ...member, carried }));
      return { ...stored, room: { ...stored.room, pieces: [{ ...(first as StoredPlanPiece), carried, stacked }, ...rest] } };
    };
    expect(planStoredContentDigest(carrying({ seatAssignments: [{ seat: 1 }] }))).toBe(digest);
    expect(planStoredContentDigest(carrying({ seatAssignments: [{ seat: 2 }], other: "words" }))).toBe(digest);
    // What stands in the room is in it: a move, a label and a stack each give another.
    const others = [
      travelling([piece(1, { label: "Top Table", positionX: 0.001, stacked: [member(2), member(3)] }), piece(4)]),
      travelling([piece(1, { label: "Top table", stacked: [member(2), member(3)] }), piece(4)]),
      travelling([piece(1, { label: "Top Table", stacked: [member(3), member(2)] }), piece(4)]),
      travelling([piece(1, { label: "Top Table", stacked: [member(2), member(3)] })]),
    ].map((document) => planStoredContentDigest(kept(document)));
    expect(new Set([digest, ...others]).size).toBe(5);
  });

  it("rigid groups, current and prior, are kept as sent and travel as stored", () => {
    // Pieces that move as one. `prior` holds the other layout's groups, whose pieces need not be in the room.
    const rigidGroups = { current: [[id(1), id(2)], [id(4), id(5), id(6)]], prior: [[id(7), id(8)], [id(2), id(9)].map((one) => one.replace("8000", "9000"))] };
    const pieces = [1, 2, 4, 5, 6].map((n) => piece(n, { notes: n === 2 ? "a note" : undefined }));
    const sent = PlanSentDocumentV1Schema.parse({ ...travelling(pieces.map(({ notes, ...rest }) => (notes === undefined ? rest : { ...rest, notes }))), rigidGroups });
    expect(sent.rigidGroups).toEqual(rigidGroups);

    const stored = storedFromSent(sent, () => undefined);
    expect(stored.rigidGroups).toEqual(rigidGroups);
    expect(StoredPlanDocumentV1Schema.safeParse(stored).error?.issues).toBeUndefined();
    const travelled = travelFromStored(stored, (pieceId) => (pieceId === id(2) ? "a note" : undefined));
    expect(travelled.rigidGroups).toEqual(rigidGroups);
    expect(travelled).toEqual(sent);
    expect(planDocumentDigest(travelled)).toBe(planDocumentDigest(sent));
    // Each list in the order it was sent, and each group in its own.
    expect(JSON.stringify(stored.rigidGroups)).toBe(JSON.stringify(rigidGroups));
    expect(JSON.stringify(travelled.rigidGroups)).toBe(JSON.stringify(rigidGroups));

    // They are in what the stored document is known by: a group changed, gone or moved between the lists gives another digest.
    const digest = planStoredContentDigest(stored);
    expect(digest).toBe(planContentDigest(sent));
    const others = [
      null,
      { current: rigidGroups.current, prior: [] },
      { current: [], prior: rigidGroups.prior },
      { current: rigidGroups.prior, prior: rigidGroups.current },
      { current: [[id(1), id(2)], [id(4), id(5)]], prior: rigidGroups.prior },
      { current: rigidGroups.current, prior: [[id(7), id(8)]] },
      { current: [[id(2), id(1)], [id(4), id(5), id(6)]], prior: rigidGroups.prior },
    ].map((groups) => planStoredContentDigest(storedFromSent({ ...sent, rigidGroups: groups }, () => undefined)));
    expect(new Set([digest, ...others]).size).toBe(8);
    // No rigid groups is null both ways, and is not an empty pair of lists.
    const none = storedFromSent({ ...sent, rigidGroups: null }, () => undefined);
    expect(none.rigidGroups).toBeNull();
    expect(travelFromStored(none, () => undefined).rigidGroups).toBeNull();
    expect(travelFromStored({ ...none, rigidGroups: { current: [], prior: [] } }, () => undefined).rigidGroups).toEqual({ current: [], prior: [] });
  });

  it("a group under an opaque id is kept in no stored document", () => {
    // A row plan whose groups are text no document can hold travels with each under an opaque id (contract 1.8). The
    // words can be found from such an id, so no copy the server keeps may store one yet (contract section 10).
    const fixture = reportedFixture("group-id-odd");
    const loaded = PlanSentDocumentV1Schema.parse(documentFromRows(fixture.rows, fixture.plan.id).document);
    const opaque = planOpaqueGroupId(fixture.plan.id, "top table");
    expect(opaque).toBe("g-1e8f2b477e35e52892a53267e1bf5c2f");
    expect(loaded.room.pieces.filter((one) => one.groupId === opaque)).toHaveLength(5);
    expect(planHoldsOpaqueGroup(loaded)).toBe(true);
    expect(() => storedFromSent(loaded, () => undefined)).toThrow(RangeError);

    // Wherever a document can name a group: on a piece and in a table set. A stack member is in no group, so it names none.
    const sent = (pieces: readonly PlanPiece[], tableSets: PlanSentDocumentV1["room"]["tableSets"] = null): PlanSentDocumentV1 =>
      PlanSentDocumentV1Schema.parse({ ...travelling(pieces), room: { pieces: [...pieces], tableSets } });
    const places: readonly PlanSentDocumentV1[] = [
      sent([piece(1, { groupId: opaque }), piece(2)]),
      sent([piece(1), piece(2, { groupId: opaque, stacked: [member(3), member(4)] })]),
      sent([piece(1), piece(2)], [{ groupId: "grp-1", ids: [id(1)] }, { groupId: opaque, ids: [id(2)] }]),
    ];
    expect(PlanSentDocumentV1Schema.safeParse({ ...travelling([]), room: { pieces: [{ ...piece(2), stacked: [{ ...member(3), groupId: opaque }] }], tableSets: null } }).success).toBe(false);
    for (const document of places) {
      expect(planHoldsOpaqueGroup(document)).toBe(true);
      expect(() => storedFromSent(document, () => undefined)).toThrow(RangeError);
      // What is refused is the id's form and nothing else: the same document under an id both planners make is kept.
      const ordinary = PlanSentDocumentV1Schema.parse(JSON.parse(JSON.stringify(document).replaceAll(opaque, "9f1c2a44-6d0b-4a8e-b0c7-2e5d7f3a1b6c")));
      expect(planHoldsOpaqueGroup(ordinary)).toBe(false);
      expect(JSON.stringify(storedFromSent(ordinary, () => undefined))).toContain("9f1c2a44-6d0b-4a8e-b0c7-2e5d7f3a1b6c");
    }

    // An id is of the opaque form only as planOpaqueGroupId writes one: g-, then 32 hex digits in small letters.
    const near = [`g-${"a".repeat(31)}`, `g-${"a".repeat(33)}`, `g-${"A".repeat(32)}`, `G-${"a".repeat(32)}`, `g-${"g".repeat(32)}`, `x${opaque}`, "grp-1", "set-7f3a9c2e-4b1d-4e8a-a6c5-0d2f9b7e1c34"];
    for (const groupId of near) {
      const document = sent([piece(1, { groupId }), piece(2, { stacked: [member(3)] })], [{ groupId, ids: [id(1)] }]);
      expect(planHoldsOpaqueGroup(document), groupId).toBe(false);
      expect(storedFromSent(document, () => undefined).room.pieces[0]?.groupId, groupId).toBe(groupId);
    }
    // No group, a null group and no table sets hold none. Neither does any plan written down whose groups a document can hold.
    expect(planHoldsOpaqueGroup(sent([piece(1), piece(2, { groupId: null })]))).toBe(false);
    for (const name of ["dinner", "theatre", "empty"] as const) {
      const row = reportedFixture(name);
      expect(planHoldsOpaqueGroup(documentFromRows(row.rows, row.plan.id).document), name).toBe(false);
    }
    for (const name of DOCUMENT_FIXTURE_NAMES) expect(planHoldsOpaqueGroup(documentFixture(name).document), name).toBe(false);
    // What the server kept in memory of a row plan it read is asked the same way, before anything is stored from it.
    expect(planHoldsOpaqueGroup(documentFromRows(fixture.rows, fixture.plan.id).stored)).toBe(true);
  });
});
