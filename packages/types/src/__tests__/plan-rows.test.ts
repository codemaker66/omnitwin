import { describe, expect, it } from "vitest";
import {
  PlanDocumentV1Schema,
  StoredPlanDocumentV1Schema,
  planContentDigest,
  planDocumentDigest,
  withNotesWithheld,
  type PlanPiece,
  type StoredPlanPiece,
} from "../plan-document.js";
import { documentFromRows, planTableNumber, type PlanRow } from "../plan-rows.js";
import { TABLE_SETTING_TOKENS } from "../plan-table-service.js";
import { PLAN_FIXTURE_NAMES, planFixture } from "./plan-fixtures/read.js";

// ---------------------------------------------------------------------------
// documentFromRows answers for every row the database can hold, loses nothing
// of one, and puts nothing in a document that the document cannot hold.
// ---------------------------------------------------------------------------

const TABLE = "a1ef4d89-7786-5878-bee1-87b3fac28200";

function row(more: Partial<PlanRow> = {}): PlanRow {
  return {
    id: "00000000-0000-4000-8000-000000000001", assetDefinitionId: TABLE,
    positionX: "1.500", positionY: "0.000", positionZ: "-2.250",
    rotationX: "0.00000", rotationY: "1.57080", rotationZ: "0.00000",
    scale: "1.000", sortOrder: 0, metadata: null, ...more,
  };
}

function only<T>(list: readonly T[]): T {
  if (list.length !== 1) throw new Error(`Expected one, found ${String(list.length)}`);
  return list[0] as T;
}

function read(more: Partial<PlanRow>): { piece: PlanPiece; stored: StoredPlanPiece; unfit: readonly unknown[] } {
  const { document, stored, unfit } = documentFromRows([row(more)]);
  return { piece: only(document.room.pieces), stored: only(stored.room.pieces), unfit };
}

describe("the document a plan's rows give", () => {
  it.each(PLAN_FIXTURE_NAMES)("is the one written down for the %s fixture", (name) => {
    const fixture = planFixture(name);
    const { document, stored, unfit } = documentFromRows(fixture.rows);
    expect(document).toEqual(fixture.document);
    expect(unfit).toEqual(fixture.unfit);
    const carried = stored.room.pieces.flatMap((piece) => (piece.carried === undefined ? [] : [{ pieceId: piece.id, carried: piece.carried }]));
    expect(carried).toEqual(fixture.carried);
  });

  it("has numbers where the database answers text, and a zero where it would be negative", () => {
    const { piece } = read({ positionX: "-0.000", positionZ: 3.125, rotationY: "-40.12345", scale: "0.000" });
    expect(piece).toMatchObject({ positionX: 0, positionZ: 3.125, rotationY: -40.12345, scale: 0 });
    expect(Object.is(piece.positionX, 0)).toBe(true);
  });

  it("says nothing of a detail the row does not have", () => {
    expect(Object.keys(read({ metadata: null }).piece)).toEqual([
      "id", "assetDefinitionId", "positionX", "positionY", "positionZ", "rotationX", "rotationY", "rotationZ", "scale", "sortOrder",
    ]);
  });

  it("orders the pieces by their sort order, then by id, whatever order the rows come in", () => {
    const at = (n: number, sortOrder: number): PlanRow => row({ id: `00000000-0000-4000-8000-00000000000${String(n)}`, sortOrder });
    const rows = [at(1, 2), at(9, 0), at(3, 1), at(2, 1), at(4, 0)];
    const ids = (from: readonly PlanRow[]): string[] => documentFromRows(from).document.room.pieces.map((piece) => piece.id.slice(-1));
    expect(ids(rows)).toEqual(["4", "9", "2", "3", "1"]);
    expect(ids([...rows].reverse())).toEqual(["4", "9", "2", "3", "1"]);
  });

  // Today's 3D planner stores every piece it places at sort order 0, and writes "Table N" on each dining table, the
  // lowest number free. The Studio planner numbers dining tables by their order and reads no label.
  it("puts tied pieces labelled with a table's number in that number's order, before the rest, so each keeps its number", () => {
    const numbers = [7, 2, 11, 5, 1, 9, 12, 3, 8, 4, 10, 6];
    const written = (n: number): string => (n === 3 ? "table 3" : n === 10 ? "TABLE 10" : n === 6 ? " Table 6 " : `Table ${String(n)}`);
    const tables = numbers.map((n, at) => row({ id: `00000000-0000-4000-8000-1${String(at).padStart(11, "0")}`, metadata: { displayLabel: written(n) } }));
    const rest = [
      row({ id: "00000000-0000-4000-8000-000000000001", metadata: { clothed: false } }),
      row({ id: "00000000-0000-4000-8000-000000000002", metadata: { displayLabel: "Table 4 \u00b7 Round" } }),
      row({ id: "00000000-0000-4000-8000-200000000000", metadata: { displayLabel: "Head table" } }),
    ];
    const later = row({ id: "00000000-0000-4000-8000-000000000000", sortOrder: 1, metadata: { displayLabel: "Table 99" } });
    const order = documentFromRows([later, ...rest, ...tables]).document.room.pieces.map((piece) => piece.label ?? piece.id);
    expect(order).toEqual([
      ...[...numbers].sort((one, other) => one - other).map(written), "00000000-0000-4000-8000-000000000001", "Table 4 \u00b7 Round", "Head table", "Table 99",
    ]);
    expect(documentFromRows([...tables].reverse()).document.room.pieces.map((piece) => planTableNumber(piece.label))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });

  it("keeps the sort order before a table's number, and puts tables that wear one number in id order", () => {
    const at = (n: number, sortOrder: number, displayLabel: string): PlanRow =>
      row({ id: `00000000-0000-4000-8000-00000000000${String(n)}`, sortOrder, metadata: { displayLabel } });
    // "Table 07" wears 7, as "Table 7" does, and the two go by id, not by how the label is written, whichever has the
    // lower id; "Table 1" at a later sort order comes after every table before it.
    const ids = (from: readonly PlanRow[]): string[] => documentFromRows(from).document.room.pieces.map((piece) => piece.id.slice(-1));
    for (const [lower, higher] of [["Table 07", "Table 7"], ["Table 7", "Table 07"]] as const) {
      const rows = [at(9, 0, higher), at(1, 1, "Table 1"), at(5, 0, lower), at(3, 0, "Table 2")];
      expect(ids(rows), lower).toEqual(["3", "5", "9", "1"]);
      expect(ids([...rows].reverse()), lower).toEqual(["3", "5", "9", "1"]);
    }
  });

  it.each<[unknown, number | null]>([
    ["Table 7", 7], ["table 7", 7], [" TABLE 12 ", 12], ["Table 07", 7], ["Table 0", null], ["Table", null], ["Table 4 \u00b7 Round", null],
    ["Tables 4", null], ["Table  4", null], ["Table -1", null], ["Table 1.5", null], ["Table 9007199254740991", 9_007_199_254_740_991],
    ["Table 9007199254740992", null], ["Table 99999999999999999999", null], [7, null], [null, null], [undefined, null],
  ])("reads %j as the number %j", (label, number) => {
    expect(planTableNumber(label)).toBe(number);
  });

  it("leaves the plan's own counts, table sets, rigid groups and brief empty: rows have none", () => {
    const { document } = documentFromRows([]);
    expect(document).toEqual(planFixture("empty").document);
  });

  it("keeps a note it cannot hold on its row alone, marks only that piece, and reports it without its words", () => {
    for (const notes of ["n".repeat(501), { text: "words" }, ["words"], 7, true, false, 0]) {
      const { document, stored, unfit } = documentFromRows([
        row({ metadata: { notes, clothed: true } }),
        row({ id: "00000000-0000-4000-8000-000000000002", sortOrder: 1, metadata: { notes: "By the door" } }),
      ]);
      const [held, other] = document.room.pieces;
      expect(held, JSON.stringify(notes)).toMatchObject({ clothed: true, noteHeld: true });
      expect(held).not.toHaveProperty("notes");
      expect(other).toMatchObject({ notes: "By the door" });
      expect(other).not.toHaveProperty("noteHeld");
      expect(unfit).toEqual([{ pieceId: "00000000-0000-4000-8000-000000000001", field: "notes" }]);
      expect(stored.room.pieces.every((piece) => !("notes" in piece) && piece.carried === undefined)).toBe(true);
    }
  });

  it("takes no row's word that a note is held, or that a piece is stacked: those are a read's and a stored document's own", () => {
    for (const word of [{ noteHeld: true }, { serviceToken: "service-5" }, { stackBaseId: TABLE }, { stackLevel: 1 }]) {
      const { piece, stored, unfit } = read({ metadata: { ...word, centerpiece: null } });
      expect(piece, JSON.stringify(word)).toEqual(read({ metadata: { centerpiece: null } }).piece);
      expect(stored.carried, JSON.stringify(word)).toBeUndefined();
      expect(unfit).toEqual([]);
    }
  });

  it("carries a key named __proto__ as a key, and is not changed by it", () => {
    const metadata: unknown = JSON.parse("{\"__proto__\": {\"clothed\": true}, \"constructor\": 1, \"toString\": 2}");
    const { piece, stored } = read({ metadata });
    expect(piece).not.toHaveProperty("clothed");
    expect(Object.keys(stored.carried ?? {}).sort()).toEqual(["__proto__", "constructor", "toString"]);
    expect(Object.getPrototypeOf(stored.carried)).toBe(Object.prototype);
  });

  it("opens a plan with more pieces than a save may hold, whole", () => {
    const rows = Array.from({ length: 1200 }, (_, n) => row({ id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, sortOrder: n }));
    const { document } = documentFromRows(rows);
    expect(document.room.pieces).toHaveLength(1200);
    expect(PlanDocumentV1Schema.safeParse(document).success).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// The same, over generated rows
//
// Each detail is drawn from values that fit, values that nearly fit and values
// that cannot, so most rows hold several of each. Every value that is text
// starts with a word of its own ("w12 ..."), so the test can look for that
// word anywhere, whatever the function did with it.
// ---------------------------------------------------------------------------

/** Deterministic, so a failure names a plan that can be read again. */
function randomFrom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const TYPED = {
  groupId: "groupId", clothed: "clothed", clothStyle: "clothStyle", tableSetting: "tableSetting",
  chairStyle: "chairStyle", centerpiece: "centerpiece", displayLabel: "label",
} as const;
type TypedKey = keyof typeof TYPED;
const TYPED_KEYS = Object.keys(TYPED) as TypedKey[];

/** What each field may hold, written here from the contract and not read from the schema. */
const FITS: Record<TypedKey, (value: unknown) => boolean> = {
  groupId: (value) => value === null || (typeof value === "string" && value.length >= 1 && value.length <= 120 && !/[\s@]/u.test(value) && storable(value)),
  clothed: (value) => value === null || value === true || value === false,
  clothStyle: (value) => value === null || value === "white" || value === "black",
  tableSetting: (value) => value === null || (TABLE_SETTING_TOKENS as readonly unknown[]).includes(value),
  chairStyle: (value) => value === null || (typeof value === "string" && value.length <= 40 && storable(value)),
  centerpiece: (value) => value === null || (typeof value === "string" && value.length <= 80 && storable(value)),
  displayLabel: (value) => typeof value === "string" && value.length >= 1 && value.length <= 80 && storable(value),
};
/** Nobody's word about a piece, so never carried: what a public read marks, and what a stored document's rows are written with. */
const IGNORED = ["noteHeld", "serviceToken", "stackBaseId", "stackLevel"];
const noteFits = (value: unknown): boolean => typeof value === "string" && value.length <= 500 && storable(value);
function storable(text: string): boolean {
  return !text.includes("\u0000") && Buffer.from(text, "utf8").toString("utf8") === text;
}

interface Generated { readonly rows: readonly PlanRow[]; readonly words: ReadonlyMap<string, { key: string; row: string; value: unknown }> }

function generate(seed: number): Generated {
  const next = randomFrom(seed);
  const upTo = (n: number): number => Math.floor(next() * n);
  const one = <T>(list: readonly T[]): T => list[upTo(list.length)] as T;
  const words = new Map<string, { key: string; row: string; value: unknown }>();

  const rows = Array.from({ length: upTo(24) }, (_, n): PlanRow => {
    const id = `${upTo(0xffff_ffff).toString(16).padStart(8, "0")}-0000-4000-8000-${String(n).padStart(12, "0")}`;
    const text = (length: number): string => `w${String(words.size)}-${"x".repeat(1000)}`.slice(0, length);
    const anything = (key: string): unknown => {
      const size = one([0, 1, 12, 39, 40, 41, 79, 80, 81, 119, 120, 121, 499, 500, 501, 900]);
      const value = one<() => unknown>([
        () => text(size), () => text(size), () => `${text(12)} with a space`, () => `${text(12)}@hall`, () => `${text(12)}\u{1F33F}`,
        () => `${text(12)}\u0000`, () => `${text(12)}\ud83c`, () => ({ inside: text(20) }), () => [text(20)],
        () => null, () => true, () => false, () => upTo(70), () => one(TABLE_SETTING_TOKENS), () => "service-64", () => "Dinner", () => "white", () => "black", () => "red",
      ])();
      const word = /w\d+-/u.exec(JSON.stringify(value))?.[0];
      if (word !== undefined) words.set(word, { key, row: id, value });
      return value;
    };
    const details = (): unknown => {
      const shape = next();
      if (shape < 0.05) return null;
      if (shape < 0.08) return anything("metadata");
      const keys = [...TYPED_KEYS, "notes", "noteHeld", "eventArchitectCandidateId", "label", "stacked", "carried", "serviceToken", "stackBaseId", "stackLevel", "metadata", "id"];
      return Object.fromEntries(keys.filter(() => next() < 0.45).map((key) => [key, anything(key)]));
    };
    const place = (): string => one([() => (next() * 40 - 20).toFixed(3), () => "99999.999", () => "-99999.999", () => "0.000", () => "NaN"])();
    const angle = (): string => one([() => (next() * 40 - 20).toFixed(5), () => "999.99999", () => "-999.99999", () => "NaN"])();
    return {
      id, assetDefinitionId: TABLE,
      positionX: place(), positionY: place(), positionZ: place(), rotationX: angle(), rotationY: angle(), rotationZ: angle(),
      scale: one(["1.000", "0.000", "99.999", "0.001", "-0.500", "-99.999", "NaN"]),
      sortOrder: one([0, 0, 1, 2, 500, 2_147_483_647, -1, -2_147_483_648]),
      metadata: details(),
    };
  });
  return { rows, words };
}

const PLANS = 500;

// The first case reads every value of 500 plans and takes about four seconds on a desktop, close to the five a case
// is given by default, which a busy machine can pass. The work is fixed, so the time it is given says so.
describe("over generated rows", { timeout: 30_000 }, () => {
  it("always gives a document the schema accepts, one piece for each row, and loses nothing", () => {
    let typedSeen = 0;
    let carriedSeen = 0;
    for (let seed = 1; seed <= PLANS; seed += 1) {
      const { rows } = generate(seed);
      const before = JSON.stringify(rows);
      const { document, stored, unfit } = documentFromRows(rows);
      const plan = `plan ${String(seed)}`;

      expect(JSON.stringify(rows), plan).toBe(before);
      expect(PlanDocumentV1Schema.safeParse(document).error?.issues ?? [], plan).toEqual([]);
      expect(StoredPlanDocumentV1Schema.safeParse(stored).error?.issues ?? [], plan).toEqual([]);
      expect(document.room.pieces.map((piece) => piece.id).sort(), plan).toEqual(rows.map((one) => one.id).sort());
      expect(stored.room.pieces.map((piece) => piece.id), plan).toEqual(document.room.pieces.map((piece) => piece.id));

      for (const one of rows) {
        const where = `${plan}, piece ${one.id}`;
        const piece = document.room.pieces.find((each) => each.id === one.id) as Record<string, unknown>;
        const kept = stored.room.pieces.find((each) => each.id === one.id) as Record<string, unknown>;
        const reported = unfit.filter((each) => each.pieceId === one.id);

        // Every column is the number it was, or is reported with the value it had.
        for (const [column, plain] of [["positionX", 0], ["positionY", 0], ["positionZ", 0], ["rotationX", 0], ["rotationY", 0], ["rotationZ", 0], ["scale", 1]] as const) {
          const value = Number(one[column]);
          const holds = !Number.isNaN(value) && (column !== "scale" || value >= 0);
          expect(piece[column], `${where}, ${column}`).toBe(holds ? value + 0 : plain);
          expect(reported.filter((each) => each.field === column), `${where}, ${column}`).toEqual(holds ? [] : [{ pieceId: one.id, field: column, value: one[column] }]);
        }

        const isRecord = typeof one.metadata === "object" && one.metadata !== null && !Array.isArray(one.metadata);
        const details = (isRecord ? one.metadata : {}) as Record<string, unknown>;
        const carried = (kept["carried"] ?? {}) as Record<string, unknown>;
        if (!isRecord && one.metadata !== null) {
          expect(carried, where).toEqual({ metadata: one.metadata });
          continue;
        }
        for (const [key, value] of Object.entries(details)) {
          if (key === "notes") continue;
          if (IGNORED.includes(key)) {
            expect(Object.hasOwn(carried, key) || reported.some((each) => each.field === key), `${where}, ${key}`).toBe(false);
            continue;
          }
          const field = Object.hasOwn(TYPED, key) ? TYPED[key as TypedKey] : null;
          if (field !== null && FITS[key as TypedKey](value)) {
            typedSeen += 1;
            expect(piece[field], `${where}, ${key}`).toStrictEqual(value);
            expect(kept[field], `${where}, ${key}`).toStrictEqual(value);
            expect(Object.hasOwn(carried, key), `${where}, ${key}`).toBe(false);
          } else {
            carriedSeen += 1;
            expect(carried[key], `${where}, ${key}`).toStrictEqual(value);
            expect(reported.some((each) => each.field === key), `${where}, ${key}`).toBe(field !== null);
            if (field !== null) expect(Object.hasOwn(piece, field), `${where}, ${key}`).toBe(false);
          }
        }
        // And nothing is said of a detail the row does not have.
        for (const key of TYPED_KEYS) if (!Object.hasOwn(details, key)) expect(Object.hasOwn(piece, TYPED[key]), `${where}, ${key}`).toBe(false);
        expect(Object.keys(carried).every((key) => Object.hasOwn(details, key)), where).toBe(true);

        const note = details["notes"];
        const hasNote = note !== undefined && note !== null;
        expect(piece["notes"], where).toStrictEqual(hasNote && noteFits(note) ? note : undefined);
        expect(piece["noteHeld"], where).toBe(hasNote && !noteFits(note) ? true : undefined);
      }
    }
    expect(typedSeen).toBeGreaterThan(1000);
    expect(carriedSeen).toBeGreaterThan(1000);
  });

  it("never lets a value the document cannot hold travel, nor any note into what the server keeps", () => {
    let held = 0;
    for (let seed = 1; seed <= PLANS; seed += 1) {
      const { rows, words } = generate(seed);
      const { document, stored, unfit } = documentFromRows(rows);
      const asMaker = JSON.stringify(document);
      const withheld = withNotesWithheld(document);
      const asHolder = JSON.stringify(withheld);
      for (const [word, { key, value }] of words) {
        const where = `plan ${String(seed)}, ${word} under ${key}`;
        const fits = key === "notes" ? noteFits(value) : Object.hasOwn(TYPED, key) && FITS[key as TypedKey](value);
        expect(asMaker.includes(word), where).toBe(fits);
        expect(asHolder.includes(word), where).toBe(fits && key !== "notes");
        if (key === "notes" || IGNORED.includes(key)) {
          held += 1;
          expect(JSON.stringify(stored).includes(word), where).toBe(false);
          expect(JSON.stringify(unfit).includes(word), where).toBe(false);
        }
      }
      for (const [n, piece] of document.room.pieces.entries()) {
        const shown = withheld.room.pieces[n];
        expect(shown?.notes).toBeUndefined();
        expect(shown?.noteHeld ?? false).toBe(piece.noteHeld === true || (piece.notes ?? "") !== "");
      }
    }
    expect(held).toBeGreaterThan(500);
  });

  it("gives one document, and one digest, for one set of rows in any order", () => {
    let repeated = 0;
    for (let seed = 1; seed <= 100; seed += 1) {
      const generated = generate(seed).rows;
      // And the same plan with half its pieces wearing a table's number, written one of three ways, often one that
      // another piece of the same sort order wears too.
      const label = randomFrom(seed + 1_000_000);
      const worn: string[] = [];
      const numbered = generated.map((one): PlanRow => {
        if (label() < 0.5) return one;
        const details = typeof one.metadata === "object" && one.metadata !== null && !Array.isArray(one.metadata) ? one.metadata : {};
        const number = 1 + Math.floor(label() * 3);
        worn.push(`${String(one.sortOrder)} ${String(number)}`);
        const written = `${["Table", "table", " TABLE"][Math.floor(label() * 3)] ?? "Table"} ${String(number)}`;
        return { ...one, metadata: { ...details, displayLabel: written } };
      });
      if (new Set(worn).size < worn.length) repeated += 1;
      for (const rows of [generated, numbered]) {
        const next = randomFrom(seed);
        const shuffled = rows.map((one) => ({ one, at: next() })).sort((left, right) => left.at - right.at).map(({ one }) => one);
        const { document } = documentFromRows(rows);
        expect(documentFromRows(shuffled).document).toEqual(document);
        expect(planDocumentDigest(documentFromRows(shuffled).document)).toBe(planDocumentDigest(document));
        expect(planContentDigest(withNotesWithheld(document))).toBe(planContentDigest(document));
        // What a device parses has the digest the server said.
        expect(planDocumentDigest(JSON.parse(JSON.stringify(document)))).toBe(planDocumentDigest(document));
      }
    }
    expect(repeated).toBeGreaterThan(30);
  });
});
