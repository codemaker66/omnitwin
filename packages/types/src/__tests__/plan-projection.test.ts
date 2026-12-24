import { describe, expect, it } from "vitest";
import { z } from "zod";
import { CANONICAL_ASSETS } from "../asset-catalogue.js";
import { PlacedObjectSchema } from "../configuration.js";
import { PlacedObjectMetadataSchema } from "../hallkeeper-instructions.js";
import {
  PLAN_DOCUMENT_FRAME,
  PLAN_DOCUMENT_SCHEMA,
  StoredPlanDocumentV1Schema,
  planPieceCount,
  type PlanDocumentV1,
  type StoredPlanDocumentV1,
  type StoredPlanPiece,
} from "../plan-document.js";
import {
  DINING_TABLE_ASSET_IDS,
  layoutMoved,
  olderTableNumbers,
  projectPlanDocument,
  projectionDifferences,
  rowAsStored,
  tableLabel,
  tableNumbering,
  type ProjectedPlanRow,
} from "../plan-projection.js";
import { documentFromRows, planOpaqueGroupId, planTableNumber, type PlanRow } from "../plan-rows.js";
import { TABLE_SERVICE_PARTS, TABLE_SETTING_TOKENS } from "../plan-table-service.js";
import {
  DOCUMENT_FIXTURE_NAMES,
  PLAN_FIXTURE_NAMES,
  REPORTED_FIXTURE_NAMES,
  documentFixture,
  reportedFixture,
} from "./plan-fixtures/read.js";

// ---------------------------------------------------------------------------
// The projection: the rows a stored plan document is written as. Every rule of
// the contract (1.3, 1.4, 1.9) is asked of it here, with what the older
// planner and the row's own columns can hold.
// ---------------------------------------------------------------------------

function asset(slug: string): string {
  const found = CANONICAL_ASSETS.find((one) => one.slug === slug);
  if (found === undefined) throw new Error(`No ${slug} in the catalogue`);
  return found.id;
}

const TABLE = asset("round-table-6ft");
const TRESTLE = asset("trestle-6ft");
const CAFE = asset("round-cafe-table-white");
const POSEUR = asset("poseur-table");
const CHAIR = asset("banquet-chair");
const PLATFORM = asset("platform");
const LECTERN = asset("lectern");
const PLAN = "5e4f0a2c-7b1d-4c3e-9f20-6a8b1c2d3e4f";

const id = (n: number): string => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

type Member = NonNullable<StoredPlanPiece["stacked"]>[number];

function piece(n: number, more: Partial<StoredPlanPiece> = {}): StoredPlanPiece {
  return { id: id(n), assetDefinitionId: CHAIR, positionX: 0, positionY: 0, positionZ: 0, rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1, ...more };
}

function member(n: number, more: Partial<Member> = {}): Member {
  return { id: id(n), assetDefinitionId: CHAIR, positionX: 0, positionY: 0, positionZ: 0, rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1, ...more };
}

function stored(pieces: readonly StoredPlanPiece[]): StoredPlanDocumentV1 {
  return {
    schema: PLAN_DOCUMENT_SCHEMA, frame: PLAN_DOCUMENT_FRAME,
    room: { pieces: [...pieces], tableSets: null },
    rigidGroups: null, counts: { plannedGuests: null }, brief: null,
  };
}

function only<T>(list: readonly T[]): T {
  if (list.length !== 1) throw new Error(`Expected one, found ${String(list.length)}`);
  return list[0] as T;
}

/** The one row a lone piece is written as. */
const rowOf = (more: Partial<StoredPlanPiece>): ProjectedPlanRow => only(projectPlanDocument(stored([piece(1, more)])));
const details = (row: ProjectedPlanRow): Readonly<Record<string, unknown>> => row.metadata ?? {};

/** A projected row as the database answers it once written: each number as the text its column keeps. */
function answered(row: ProjectedPlanRow, more: Readonly<Record<string, unknown>> = {}): PlanRow {
  const kept = rowAsStored(row);
  return {
    id: kept.id, assetDefinitionId: kept.assetDefinitionId,
    positionX: kept.positionX.toFixed(3), positionY: kept.positionY.toFixed(3), positionZ: kept.positionZ.toFixed(3),
    rotationX: kept.rotationX.toFixed(5), rotationY: kept.rotationY.toFixed(5), rotationZ: kept.rotationZ.toFixed(5),
    scale: kept.scale.toFixed(3), sortOrder: kept.sortOrder, metadata: kept.metadata, ...more,
  };
}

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

const LABELS: readonly (string | undefined)[] = [
  undefined, undefined, undefined, "Table 1", "Table 2", "Table 3", "table 4", "TABLE 5", "tAbLe 2", " Table 3 ", "Table 03",
  "Table 7", "Table 12", "Top Table", "Table A", "Table", "Table 0", "Table 2 (family)", "Gifts", "Table 1",
];

/** A stored document of every kind of piece and value the schema holds. */
function generated(next: () => number, labelled = false): StoredPlanDocumentV1 {
  const pick = <T>(from: readonly T[]): T => from[Math.floor(next() * from.length)] as T;
  const sometimes = (chance: number): boolean => next() < chance;
  let serial = 0;
  const fresh = (): string => { serial += 1; return id(serial); };
  const number = (plain: readonly number[], spread: number): number => (sometimes(0.5) ? pick(plain) : (next() * 2 - 1) * spread);
  const standing = (assetDefinitionId: string) => ({
    id: fresh(), assetDefinitionId,
    positionX: number([0, -99_999.999, 99_999.999, 1.0005, -1.0005, 12.3456789], 60),
    positionY: number([0, 0, 0.4, 0.8], 2),
    positionZ: number([0, 99_999.999, -0.0004, 7.5], 60),
    rotationX: sometimes(0.9) ? 0 : number([999.999999, -999.999999, 0.5], 3),
    rotationY: number([0, Math.PI, -Math.PI / 2, 998.99999, -998.999999, 999, -999, 1000.5, 999_999.9, -999_999.9], 999_999),
    rotationZ: sometimes(0.9) ? 0 : number([999.999999, -0.25], 3),
    scale: sometimes(0.5) ? pick([1, 0, 0.0004, 0.001, 99.999, 99.9996, 100]) : next() * 3,
    ...(sometimes(0.3) ? { sortOrder: Math.floor(next() * 50) } : {}),
    ...(sometimes(0.5) ? { clothed: pick([true, false, null]) } : {}),
    ...(sometimes(0.4) ? { clothStyle: pick(["white", "black", null] as const) } : {}),
    ...(sometimes(0.6) ? { tableSetting: pick([null, ...TABLE_SETTING_TOKENS]) } : {}),
    ...(sometimes(0.4) ? { chairStyle: pick(["Victoria", "", null, "c".repeat(40)]) } : {}),
    ...(sometimes(0.4) ? { centerpiece: pick(["Grand Flora", "", null, "f".repeat(80)]) } : {}),
  });
  const labelOf = (): { label?: string } => {
    const label = sometimes(labelled ? 0.9 : 0.4) ? pick(LABELS) : undefined;
    return label === undefined ? {} : { label };
  };
  const carriedOf = (): { carried?: Readonly<Record<string, unknown>> } => {
    if (!sometimes(0.3)) return {};
    return { carried: {
      seatAssignments: [{ seat: 1, guest: "a guest's row id" }],
      ...(sometimes(0.5) ? { otherService: { deep: { text: "words", list: [1, null, true] } } } : {}),
      // A stored label no document can hold, which reads as a table's number all the same.
      ...(sometimes(labelled ? 0.5 : 0.1) ? { displayLabel: `Table ${"0".repeat(90)}${String(1 + Math.floor(next() * 4))}` } : {}),
    } };
  };
  const pieces: StoredPlanPiece[] = [];
  const count = Math.floor(next() * 30);
  for (let index = 0; index < count; index += 1) {
    const assetDefinitionId = pick([TABLE, TABLE, TRESTLE, CAFE, POSEUR, CHAIR, CHAIR, PLATFORM, LECTERN]);
    const opaque = planOpaqueGroupId(PLAN, `top table ${String(Math.floor(next() * 3))}`);
    const group = pick([undefined, undefined, null, "9f1c2a44-6d0b-4a8e-b0c7-2e5d7f3a1b6c", "grp-7", opaque, opaque]);
    const withText = group === opaque && sometimes(0.7);
    const base = standing(assetDefinitionId);
    const stack = (assetDefinitionId === CHAIR || assetDefinitionId === PLATFORM) && sometimes(0.3)
      ? Array.from({ length: 1 + Math.floor(next() * 15) }, () => ({ ...standing(assetDefinitionId), ...labelOf(), ...carriedOf(), ...(sometimes(0.3) ? { groupId: null } : {}) }))
      : undefined;
    const carried = { ...carriedOf().carried, ...(withText ? { groupId: "top table" } : {}) };
    pieces.push({
      ...base, ...labelOf(),
      ...(group === undefined ? {} : { groupId: group }),
      ...(stack === undefined ? {} : { stacked: stack }),
      ...(Object.keys(carried).length === 0 ? {} : { carried }),
    });
  }
  return StoredPlanDocumentV1Schema.parse(stored(pieces));
}

/** Every piece and stack member, in the order the rows are written in. */
function walk(document: StoredPlanDocumentV1): { readonly id: string; readonly baseId: string | null; readonly level: number }[] {
  return document.room.pieces.flatMap((one) => [
    { id: one.id, baseId: null, level: 0 },
    ...(one.stacked ?? []).map((above, index) => ({ id: above.id, baseId: one.id, level: index + 1 })),
  ]);
}

/** The older planner's read of a row, as packages/web/src/api/configurations.ts has it. A test of this package cannot import that file, so its schema is copied here. */
const OlderPlannerRowSchema = z.object({
  id: z.string(), configurationId: z.string(), assetDefinitionId: z.string(),
  positionX: z.string(), positionY: z.string(), positionZ: z.string(),
  rotationX: z.string(), rotationY: z.string(), rotationZ: z.string(),
  scale: z.string(), sortOrder: z.number(),
  metadata: z.object({
    clothed: z.boolean().optional(),
    clothStyle: z.enum(["black", "white"]).nullable().optional(),
    tableSetting: z.enum(["dinner"]).nullable().optional(),
    chairStyle: z.string().nullable().optional(),
    centerpiece: z.string().nullable().optional(),
    groupId: z.string().nullable().optional(),
    displayLabel: z.string().optional(),
    notes: z.string().optional(),
    noteHeld: z.boolean().optional().catch(undefined),
  }).nullable(),
});

describe("the rows a stored document is written as", () => {
  it("one row for each piece and member, depth first, the running position as its order", () => {
    const document = stored([
      piece(1, { assetDefinitionId: TABLE, sortOrder: 40 }),
      piece(2, { stacked: [member(3), member(4, { sortOrder: 0 })] }),
      piece(5, { sortOrder: 0 }),
      piece(6, { assetDefinitionId: PLATFORM, stacked: [member(7, { assetDefinitionId: PLATFORM })] }),
    ]);
    const rows = projectPlanDocument(document);
    expect(rows.map((row) => row.id)).toEqual([1, 2, 3, 4, 5, 6, 7].map(id));
    expect(rows.map((row) => row.sortOrder)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(rows.map((row) => row.assetDefinitionId)).toEqual([TABLE, CHAIR, CHAIR, CHAIR, CHAIR, PLATFORM, PLATFORM]);
    expect(projectPlanDocument(stored([]))).toEqual([]);

    const next = generator(11);
    for (let round = 0; round < 60; round += 1) {
      const any = generated(next);
      const written = projectPlanDocument(any);
      expect(written.map((row) => row.id)).toEqual(walk(any).map((one) => one.id));
      expect(written.map((row) => row.sortOrder)).toEqual(written.map((_, index) => index));
      expect(written).toHaveLength(planPieceCount(any));
    }
    for (const name of [...PLAN_FIXTURE_NAMES, ...REPORTED_FIXTURE_NAMES]) {
      const fixture = reportedFixture(name);
      const kept = documentFromRows(fixture.rows, fixture.plan.id).stored;
      expect(projectPlanDocument(kept).map((row) => row.id), name).toEqual(kept.room.pieces.map((one) => one.id));
    }
  });

  it("a member stands at its base's place and angle, with its base's id and its level from 1", () => {
    const base = piece(1, {
      positionX: 3.25, positionY: 0.4, positionZ: -2.5, rotationX: 0.01, rotationY: 1.25, rotationZ: -0.02, scale: 1.1, chairStyle: "Victoria",
      stacked: [
        member(2, { positionX: 9, positionY: 9, positionZ: 9, rotationX: 0.5, rotationY: 2, rotationZ: 0.5, scale: 1.2, chairStyle: "Chiavari" }),
        member(3, { positionX: -4, rotationY: 1001 }),
      ],
    });
    const [below, first, second, beside] = projectPlanDocument(stored([base, piece(4, { positionX: 8 })]));
    for (const above of [first, second]) {
      expect(above).toMatchObject({ positionX: 3.25, positionY: 0.4, positionZ: -2.5, rotationX: 0.01, rotationY: 1.25, rotationZ: -0.02 });
    }
    expect(first?.metadata).toEqual({ chairStyle: "Chiavari", stackBaseId: id(1), stackLevel: 1 });
    expect(second?.metadata).toEqual({ stackBaseId: id(1), stackLevel: 2 });
    expect(first?.scale).toBe(1.2);
    expect(second?.scale).toBe(1);
    // Neither word is on a piece that stands on the floor.
    expect(below?.metadata).toEqual({ chairStyle: "Victoria" });
    expect(beside?.metadata).toBeNull();

    // A base whose turn loses whole turns takes its members with it.
    const [turned, onTop] = projectPlanDocument(stored([piece(1, { rotationY: 1000, stacked: [member(2, { rotationY: 3 })] })]));
    expect(onTop?.rotationY).toBe(turned?.rotationY);
    expect(turned?.rotationY).toBeCloseTo(1000 - 159 * 2 * Math.PI, 9);

    const next = generator(12);
    for (let round = 0; round < 60; round += 1) {
      const any = generated(next);
      const rows = new Map(projectPlanDocument(any).map((row) => [row.id, row]));
      for (const one of walk(any)) {
        const row = rows.get(one.id);
        const under = one.baseId === null ? undefined : rows.get(one.baseId);
        expect(details(row as ProjectedPlanRow)["stackBaseId"]).toBe(one.baseId ?? undefined);
        expect(details(row as ProjectedPlanRow)["stackLevel"]).toBe(one.baseId === null ? undefined : one.level);
        if (under !== undefined) {
          for (const field of ["positionX", "positionY", "positionZ", "rotationX", "rotationY", "rotationZ"] as const) expect(row?.[field]).toBe(under[field]);
        }
      }
    }
  });

  it("a setting is written as dinner for dinner and for a service with plates, with the exact token beside it for a service", () => {
    expect(TABLE_SERVICE_PARTS.plates).toBe(1);
    expect(TABLE_SETTING_TOKENS).toHaveLength(65);
    let withPlates = 0;
    for (const token of TABLE_SETTING_TOKENS) {
      const row = rowOf({ assetDefinitionId: TABLE, label: "Top Table", tableSetting: token });
      if (token === "dinner") {
        expect(row.metadata).toEqual({ displayLabel: "Top Table", tableSetting: "dinner" });
        continue;
      }
      // A service with plates has an odd number: plates are worth 1.
      const plates = Number(token.slice("service-".length)) % 2 === 1;
      if (plates) withPlates += 1;
      expect(row.metadata, token).toEqual({ displayLabel: "Top Table", tableSetting: plates ? "dinner" : null, serviceToken: token });
    }
    expect(withPlates).toBe(32);
    expect(rowOf({ tableSetting: null }).metadata).toEqual({ tableSetting: null });
    expect(rowOf({}).metadata).toBeNull();
    // A member's service is written the same way.
    const [, above] = projectPlanDocument(stored([piece(1, { stacked: [member(2, { tableSetting: "service-5" })] })]));
    expect(above?.metadata).toEqual({ tableSetting: "dinner", serviceToken: "service-5", stackBaseId: id(1), stackLevel: 1 });
  });

  it("a turn keeps its value under 999 and loses whole turns above it", () => {
    for (const turn of [0, 1.5, -1.5, Math.PI * 40, 998.99999, -998.999999, 998.9999999]) expect(rowOf({ rotationY: turn }).rotationY).toBe(turn);
    const turnAround = 2 * Math.PI;
    for (const turn of [999, -999, 999.0000001, 1000, -1000, 1234.5678, -123_456.789, 999_999.9, -999_999.9, 314_159.26535]) {
      const kept = rowOf({ rotationY: turn }).rotationY;
      expect(Math.abs(kept), String(turn)).toBeLessThan(turnAround);
      expect(Math.sign(kept), String(turn)).toBe(Math.sign(turn));
      const turns = (turn - kept) / turnAround;
      expect(Math.abs(turns - Math.round(turns)), String(turn)).toBeLessThan(1e-9);
      expect(Math.abs(turns)).toBeGreaterThanOrEqual(1);
      // The column holds three digits before the point.
      expect(answered(rowOf({ rotationY: turn })).rotationY).toMatch(/^-?\d{1,3}\.\d{5}$/u);
    }
    expect(rowOf({ rotationY: 1000 }).rotationY).toBeCloseTo(0.9735361584457891, 9);
  });

  it("a tilt is held to what its column keeps", () => {
    // The schema admits a tilt just under 1000, which the column would round to a number it cannot hold.
    expect(rowOf({ rotationX: 999.999999, rotationZ: -999.999999 })).toMatchObject({ rotationX: 999.99999, rotationZ: -999.99999 });
    expect(rowOf({ rotationX: 999.99999, rotationZ: -0.5 })).toMatchObject({ rotationX: 999.99999, rotationZ: -0.5 });
    expect(answered(rowOf({ rotationX: 999.9999999 })).rotationX).toBe("999.99999");
  });

  it("a scale is held to 0.001 and 99.999", () => {
    const kept = (scale: number): number => rowOf({ scale }).scale;
    expect([0, 0.0004, 0.001, 0.0011, 1, 2.5, 99.999, 99.9996, 100].map(kept)).toEqual([0.001, 0.001, 0.001, 0.0011, 1, 2.5, 99.999, 99.999, 99.999]);
    const [below, above] = projectPlanDocument(stored([piece(1, { scale: 100, stacked: [member(2, { scale: 0 })] })]));
    expect([below?.scale, above?.scale]).toEqual([99.999, 0.001]);
    expect(answered(rowOf({ scale: 100 })).scale).toBe("99.999");
    expect(answered(rowOf({ scale: 0 })).scale).toBe("0.001");
  });

  it("a null cloth is left out", () => {
    expect(rowOf({ clothed: null }).metadata).toBeNull();
    expect(rowOf({ clothed: true }).metadata).toEqual({ clothed: true });
    expect(rowOf({ clothed: false }).metadata).toEqual({ clothed: false });
    expect(rowOf({ clothed: null, clothStyle: null }).metadata).toEqual({ clothStyle: null });
    // Said by the document, a null takes out what the server kept under that name.
    expect(rowOf({ clothed: null, carried: { clothed: "yes", other: 1 } }).metadata).toEqual({ other: 1 });
    expect(rowOf({ carried: { clothed: "yes" } }).metadata).toEqual({ clothed: "yes" });
    const [, above] = projectPlanDocument(stored([piece(1, { stacked: [member(2, { clothed: null })] })]));
    expect(Object.keys(details(above as ProjectedPlanRow))).toEqual(["stackBaseId", "stackLevel"]);
  });

  it("carried keys lie under the typed keys, and a note is in no row", () => {
    const carried = {
      seatAssignments: [{ seat: 1 }], chairStyle: "a carried style", centerpiece: 7, clothStyle: "tartan", tableSetting: "lunch",
      groupId: 12, displayLabel: 5, clothed: "yes",
    };
    const all = rowOf({
      assetDefinitionId: LECTERN, carried, chairStyle: "Victoria", centerpiece: null, clothStyle: "white", tableSetting: "service-2",
      groupId: "grp-7", label: "Lectern", clothed: true,
    });
    expect(all.metadata).toEqual({
      seatAssignments: [{ seat: 1 }], chairStyle: "Victoria", centerpiece: null, clothStyle: "white", tableSetting: null,
      serviceToken: "service-2", groupId: "grp-7", displayLabel: "Lectern", clothed: true,
    });
    // What the document does not say stays as the server kept it.
    expect(rowOf({ assetDefinitionId: LECTERN, carried }).metadata).toEqual(carried);
    expect(rowOf({ carried: { groupId: 12 }, groupId: null }).metadata).toEqual({ groupId: null });

    // No note, and none of the words a row is written with, comes out of what was carried or out of a piece.
    const never = { notes: "a carried note", noteHeld: true, serviceToken: "service-63", stackBaseId: id(9), stackLevel: 4, kept: 1 };
    expect(rowOf({ carried: never }).metadata).toEqual({ kept: 1 });
    const [, above] = projectPlanDocument(stored([piece(1, { stacked: [member(2, { carried: never })] })]));
    expect(above?.metadata).toEqual({ kept: 1, stackBaseId: id(1), stackLevel: 1 });

    for (const name of DOCUMENT_FIXTURE_NAMES) {
      // A document as it travels, notes and marks on its pieces, given where a stored one is asked for.
      const travelling: PlanDocumentV1 = documentFixture(name).document;
      const marked: PlanDocumentV1 = documentFixture(name).asLink;
      expect(JSON.stringify(travelling)).toContain('"notes"');
      expect(JSON.stringify(marked)).toContain('"noteHeld"');
      for (const row of [...projectPlanDocument(travelling), ...projectPlanDocument(marked)]) {
        expect(Object.keys(details(row))).not.toContain("notes");
        expect(Object.keys(details(row))).not.toContain("noteHeld");
      }
    }
    const next = generator(13);
    for (let round = 0; round < 40; round += 1) {
      for (const row of projectPlanDocument(generated(next))) expect(Object.keys(details(row))).not.toContain("notes");
    }
  });

  it("a stack member's row names no group, whatever the server kept for the piece, and names it again off the stack", () => {
    const carried = { groupId: "top table", other: 1 };
    const [, above] = projectPlanDocument(stored([piece(1, { groupId: "grp-7", stacked: [member(2, { carried })] })]));
    expect(above?.metadata).toEqual({ other: 1, stackBaseId: id(1), stackLevel: 1 });
    const [, taken] = projectPlanDocument(stored([piece(1), piece(2, { carried })]));
    expect(taken?.metadata).toEqual({ groupId: "top table", other: 1 });
  });

  it("a group that travelled under an opaque id is written as its stored text, and never as the id", () => {
    const opaque = planOpaqueGroupId(PLAN, "top table");
    expect(opaque).toMatch(/^g-[0-9a-f]{32}$/u);
    expect(rowOf({ groupId: opaque, carried: { groupId: "top table" } }).metadata).toEqual({ groupId: "top table" });
    // With no stored text behind it, nothing is written: the contract lets no row hold such an id yet (section 10).
    expect(rowOf({ groupId: opaque }).metadata).toBeNull();
    expect(rowOf({ groupId: opaque, carried: { other: 1 } }).metadata).toEqual({ other: 1 });
    // Taken out of its group, a piece keeps none, whatever text its row had.
    expect(rowOf({ groupId: null, carried: { groupId: "top table" } }).metadata).toEqual({ groupId: null });
    // An id of the form both planners make is written as it is.
    expect(rowOf({ groupId: "9f1c2a44-6d0b-4a8e-b0c7-2e5d7f3a1b6c", carried: { groupId: "top table" } }).metadata).toEqual({ groupId: "9f1c2a44-6d0b-4a8e-b0c7-2e5d7f3a1b6c" });

    const next = generator(14);
    for (let round = 0; round < 60; round += 1) {
      for (const row of projectPlanDocument(generated(next))) expect(String(details(row)["groupId"])).not.toMatch(/^g-[0-9a-f]{32}$/u);
    }
    const fixture = reportedFixture("group-id-odd");
    const kept = documentFromRows(fixture.rows, fixture.plan.id).stored;
    const before = new Map(fixture.rows.map((row) => [row.id, (row.metadata as { groupId?: unknown } | null)?.groupId]));
    for (const row of projectPlanDocument(kept)) expect(details(row)["groupId"], row.id).toBe(before.get(row.id));
  });
});

describe("what a table is called", () => {
  /** The number each row carries, if its label is only the word Table and a number. */
  const numbers = (rows: readonly ProjectedPlanRow[]): number[] =>
    rows.map((row) => planTableNumber(details(row)["displayLabel"])).filter((number): number is number => number !== null);

  it("the dining tables are the catalogue's tables that seat a dinner, by Studio's rule", () => {
    // Studio's rule (plan-link.js): a table that is not a poseur table, the cake table or the ceremony table.
    const byRule = CANONICAL_ASSETS
      .filter((one) => one.category === "table" && !one.slug.startsWith("poseur-") && one.slug !== "cake-cutting-table" && one.slug !== "ceremony-table")
      .map((one) => one.id);
    expect([...DINING_TABLE_ASSET_IDS].sort()).toEqual([...byRule].sort());
    expect(DINING_TABLE_ASSET_IDS.size).toBe(12);
    for (const one of [TABLE, TRESTLE, CAFE]) expect(DINING_TABLE_ASSET_IDS.has(one)).toBe(true);
    for (const one of [POSEUR, CHAIR, PLATFORM, LECTERN, asset("cake-cutting-table"), asset("ceremony-table")]) expect(DINING_TABLE_ASSET_IDS.has(one)).toBe(false);
  });

  it("a dining table wears its number in Studio, and words of its own as they are", () => {
    const pieces = [
      piece(1, { assetDefinitionId: TABLE }),
      piece(2, { assetDefinitionId: CHAIR, label: "Usher" }),
      piece(3, { assetDefinitionId: TRESTLE, label: "Top Table" }),
      piece(4, { assetDefinitionId: CAFE, label: "Table 9" }),
      piece(5, { assetDefinitionId: POSEUR }),
      piece(6, { assetDefinitionId: LECTERN, label: "Table 12" }),
      piece(7, { assetDefinitionId: LECTERN, label: "Table 3" }),
      piece(8, { assetDefinitionId: POSEUR, label: "table 12" }),
    ];
    expect([...tableLabel(pieces)]).toEqual([
      [id(1), { number: 1, written: "Table 1", own: false }],
      [id(2), { number: null, written: "Usher", own: true }],
      [id(3), { number: 2, written: "Top Table", own: true }],
      [id(4), { number: 3, written: "Table 3", own: false }],
      [id(5), { number: null, written: null, own: false }],
      [id(6), { number: null, written: "Table 12", own: false }],
      // A dining table has 3, and an earlier piece has 12.
      [id(7), { number: null, written: null, own: false }],
      [id(8), { number: null, written: null, own: false }],
    ]);
    expect(projectPlanDocument(stored(pieces)).map((row) => details(row)["displayLabel"])).toEqual([
      "Table 1", "Usher", "Top Table", "Table 3", undefined, "Table 12", undefined, undefined,
    ]);
    // The document keeps every label as it was given: only the row is written by the rule.
    expect(pieces[3]?.label).toBe("Table 9");
  });

  it("over generated labels no two rows carry one table number", () => {
    const next = generator(15);
    let carriedNumbers = 0;
    for (let round = 0; round < 400; round += 1) {
      const document = generated(next, true);
      const rows = projectPlanDocument(document);
      const carried = numbers(rows);
      carriedNumbers += carried.length;
      expect(new Set(carried).size, JSON.stringify(document.room.pieces.map((one) => [DINING_TABLE_ASSET_IDS.has(one.assetDefinitionId), one.label]))).toBe(carried.length);

      // Each dining table, in the order of the pieces, has the next number, and wears it unless it has words of its own.
      const labels = tableLabel(document.room.pieces);
      expect([...labels.keys()]).toEqual(document.room.pieces.map((one) => one.id));
      let number = 0;
      for (const one of document.room.pieces) {
        const row = rows.find((candidate) => candidate.id === one.id);
        const label = labels.get(one.id);
        // What the server kept as a label reads as a number here, so it never shows through.
        expect(details(row as ProjectedPlanRow)["displayLabel"] ?? null).toBe(label?.written ?? null);
        if (!DINING_TABLE_ASSET_IDS.has(one.assetDefinitionId)) {
          expect(label?.number).toBeNull();
          continue;
        }
        number += 1;
        const own = one.label !== undefined && planTableNumber(one.label) === null;
        expect(label).toEqual({ number, written: own ? one.label : `Table ${String(number)}`, own });
      }
      // A stack member never carries a number.
      for (const row of rows) if (details(row)["stackBaseId"] !== undefined) expect(planTableNumber(details(row)["displayLabel"])).toBeNull();
    }
    expect(carriedNumbers).toBeGreaterThan(1000);
  });

  it("a table number is read in any case", () => {
    for (const label of ["Table 9", "table 9", "TABLE 9", "tAbLe 9", " table 9 "]) {
      // On a dining table it is a number, not a person's words: the table wears Studio's.
      expect(tableLabel([piece(1, { assetDefinitionId: TABLE, label })]).get(id(1)), label).toEqual({ number: 1, written: "Table 1", own: false });
      expect(rowOf({ assetDefinitionId: TABLE, label }).metadata, label).toEqual({ displayLabel: "Table 1" });
    }
    for (const label of ["table 2", "TABLE 2", "Table 2"]) {
      // On any other piece it is not written when a dining table has that number, or an earlier piece.
      const pieces = [piece(1, { assetDefinitionId: LECTERN, label }), piece(2, { assetDefinitionId: TABLE }), piece(3, { assetDefinitionId: TRESTLE })];
      expect(tableLabel(pieces).get(id(1)), label).toEqual({ number: null, written: null, own: false });
      const twice = [piece(1, { assetDefinitionId: LECTERN, label: "Table 5" }), piece(2, { assetDefinitionId: LECTERN, label: label.replace("2", "5") })];
      expect(projectPlanDocument(stored(twice)).map((row) => details(row)["displayLabel"]), label).toEqual(["Table 5", undefined]);
    }
    // A member's label is written when it is words, and not when it is a number.
    const [, words, number] = projectPlanDocument(stored([piece(1, { stacked: [member(2, { label: "Spare" }), member(3, { label: "TABLE 44" })] })]));
    expect([details(words as ProjectedPlanRow)["displayLabel"], details(number as ProjectedPlanRow)["displayLabel"]]).toEqual(["Spare", undefined]);
  });

  it("the numbers an older plan's tables wear agree with Studio's, differ, or there are none", () => {
    const travelling = (pieces: readonly StoredPlanPiece[]): PlanDocumentV1 => stored(pieces);
    const none = travelling([piece(1, { assetDefinitionId: TABLE }), piece(2, { assetDefinitionId: TABLE, label: "Top Table" }), piece(3, { assetDefinitionId: LECTERN, label: "Table 1" })]);
    expect(olderTableNumbers(none)).toEqual([]);
    expect(tableNumbering(none)).toBe("none");
    expect(tableNumbering(travelling([]))).toBe("none");

    const agrees = travelling([piece(1, { assetDefinitionId: TABLE, label: "Table 1" }), piece(2), piece(3, { assetDefinitionId: TRESTLE, label: "table 2" }), piece(4, { assetDefinitionId: CAFE })]);
    expect(olderTableNumbers(agrees)).toEqual([{ id: id(1), number: 1 }, { id: id(3), number: 2 }]);
    expect(tableNumbering(agrees)).toBe("agrees");

    // Table 1 was deleted: the table that remains wears 2, and Studio would call it 1.
    const remains = travelling([piece(1, { assetDefinitionId: TABLE, label: "Table 2" })]);
    expect(olderTableNumbers(remains)).toEqual([{ id: id(1), number: 2 }]);
    expect(tableNumbering(remains)).toBe("differs");
    const swapped = travelling([piece(1, { assetDefinitionId: TABLE, label: "Table 2" }), piece(2, { assetDefinitionId: TABLE, label: "Table 1" })]);
    expect(tableNumbering(swapped)).toBe("differs");
    const twice = travelling([piece(1, { assetDefinitionId: TABLE, label: "Table 1" }), piece(2, { assetDefinitionId: TABLE, label: "Table 1" })]);
    expect(tableNumbering(twice)).toBe("differs");
    // A table placed while the numbers were off wore none, and takes the place Studio gives it.
    const unlabelledFirst = travelling([piece(1, { assetDefinitionId: TABLE }), piece(2, { assetDefinitionId: TABLE, label: "Table 2" })]);
    expect(tableNumbering(unlabelledFirst)).toBe("agrees");
    const unlabelledFirstWorn = travelling([piece(1, { assetDefinitionId: TABLE }), piece(2, { assetDefinitionId: TABLE, label: "Table 1" })]);
    expect(tableNumbering(unlabelledFirstWorn)).toBe("differs");

    // The dinner plan's first table has a name of its own, and the three after it wear 2, 3 and 4.
    const dinner = reportedFixture("dinner").document;
    expect(olderTableNumbers(dinner).map((one) => one.number)).toEqual([2, 3, 4]);
    expect(tableNumbering(dinner)).toBe("agrees");
    for (const name of ["theatre", "empty", "odd-values", "group-id-odd", "numbers-replaced"] as const) {
      expect(tableNumbering(reportedFixture(name).document), name).toBe("none");
    }
  });
});

describe("a row as its columns keep it", () => {
  const kept = (field: "positionX" | "rotationY" | "scale", value: number): number => rowAsStored({ ...rowOf({}), [field]: value })[field];

  it("rounds a place to three figures, a turn to five and a scale to three, a half away from zero, as the column rounds the text it is sent", () => {
    // The column is sent the number as text and rounds that: 1.0005 goes up, though the nearest number a device can hold is a hair under it.
    expect([1.0005, -1.0005, 1.0004999, 0.0005, 0.00049, 99_999.999, 0.1 + 0.2, 1.005, 2.675, 1e-7, 5e-324, 123.4565].map((value) => kept("positionX", value)))
      .toEqual([1.001, -1.001, 1, 0.001, 0, 99_999.999, 0.3, 1.005, 2.675, 0, 0, 123.457]);
    expect([1.234565, -1.234565, 1.2345649, Math.PI, 1e-6, 5e-6, -5e-6, 4.9e-6, 998.999995].map((value) => kept("rotationY", value)))
      .toEqual([1.23457, -1.23457, 1.23456, 3.14159, 0, 0.00001, -0.00001, 0, 999]);
    expect([0.0015, 0.0014, 1, 99.999].map((value) => kept("scale", value))).toEqual([0.002, 0.001, 1, 99.999]);
    // No zero is negative once stored.
    for (const value of [-0, -0.0004, -1e-9]) expect(Object.is(kept("positionX", value), 0), String(value)).toBe(true);
    expect(Object.is(kept("rotationY", -0.000004), 0)).toBe(true);
  });

  it("rounds as whole-number arithmetic does, over every last figure", () => {
    const next = generator(16);
    for (let round = 0; round < 4000; round += 1) {
      // A place written to four figures, and a turn to six: the last figure is a 5 one time in ten.
      const place = Math.floor((next() * 2 - 1) * 999_999_999);
      const expectedPlace = Number(`${place < 0 ? "-" : ""}${String(Math.floor((Math.abs(place) + 5) / 10))}e-3`) + 0;
      expect(kept("positionX", place / 1e4), String(place)).toBe(expectedPlace);
      const turn = Math.floor((next() * 2 - 1) * 999_000_000);
      const expectedTurn = Number(`${turn < 0 ? "-" : ""}${String(Math.floor((Math.abs(turn) + 5) / 10))}e-5`) + 0;
      expect(kept("rotationY", turn / 1e6), String(turn)).toBe(expectedTurn);
    }
  });

  it("leaves everything else of a row as it is", () => {
    const row: ProjectedPlanRow = {
      id: id(1), assetDefinitionId: TABLE, positionX: 1.23456, positionY: 0.4004, positionZ: -7.00049, rotationX: 0.000004, rotationY: 2.000005, rotationZ: -0.1,
      scale: 1.0006, sortOrder: 3, metadata: { displayLabel: "Table 1", other: { deep: 1.23456789 } },
    };
    expect(rowAsStored(row)).toEqual({
      id: id(1), assetDefinitionId: TABLE, positionX: 1.235, positionY: 0.4, positionZ: -7, rotationX: 0, rotationY: 2.00001, rotationZ: -0.1,
      scale: 1.001, sortOrder: 3, metadata: { displayLabel: "Table 1", other: { deep: 1.23456789 } },
    });
    expect(rowAsStored(rowAsStored(row))).toEqual(rowAsStored(row));
  });

  it("the older planner's read schema accepts every projected row", () => {
    const next = generator(17);
    let rows = 0;
    for (let round = 0; round < 150; round += 1) {
      for (const row of projectPlanDocument(generated(next))) {
        const sent = { ...answered(row), configurationId: PLAN };
        rows += 1;
        expect(OlderPlannerRowSchema.safeParse(sent).error?.issues, JSON.stringify(sent.metadata)).toBeUndefined();
        // The API's own read of a row and of its details, for the sheet.
        expect(PlacedObjectSchema.safeParse(sent).error?.issues).toBeUndefined();
        if (sent.metadata !== null) expect(PlacedObjectMetadataSchema.safeParse(sent.metadata).error?.issues, JSON.stringify(sent.metadata)).toBeUndefined();
        // Each number fits its column: numeric(8,3), numeric(8,5) and numeric(5,3).
        for (const field of ["positionX", "positionY", "positionZ"] as const) expect(sent[field], field).toMatch(/^-?\d{1,5}\.\d{3}$/u);
        for (const field of ["rotationX", "rotationY", "rotationZ"] as const) expect(sent[field], field).toMatch(/^-?\d{1,3}\.\d{5}$/u);
        expect(sent.scale).toMatch(/^\d{1,2}\.\d{3}$/u);
        expect(Number(sent.scale)).toBeGreaterThan(0);
      }
    }
    expect(rows).toBeGreaterThan(1500);
  });

  it("the rows of a projected document give its pieces back in order", () => {
    const next = generator(18);
    for (let round = 0; round < 100; round += 1) {
      const document = generated(next);
      const read = documentFromRows(projectPlanDocument(document).map((row) => answered(row)), PLAN);
      expect(read.document.room.pieces.map((one) => one.id)).toEqual(walk(document).map((one) => one.id));
      // Nothing the projection wrote is a number the read had to replace.
      expect(read.decisions.filter((one) => one.kind === "number-replaced")).toEqual([]);
    }
    for (const name of DOCUMENT_FIXTURE_NAMES) {
      const document = documentFixture(name).document;
      const read = documentFromRows(projectPlanDocument(document).map((row) => answered(row)), PLAN);
      expect(read.document.room.pieces.map((one) => one.id), name).toEqual(walk(document).map((one) => one.id));
    }

    // A plan with no stack, whose numbers are on the columns' own grid and whose tables wear their own numbers, comes back whole.
    const group = "9f1c2a44-6d0b-4a8e-b0c7-2e5d7f3a1b6c";
    const whole = stored([
      piece(1, { assetDefinitionId: TABLE, positionX: 1.5, positionZ: -2.25, rotationY: 1.5708, label: "Table 1", groupId: group, clothed: true, clothStyle: "white", tableSetting: "dinner", centerpiece: "Grand Flora", carried: { seatAssignments: [{ seat: 1 }] } }),
      piece(2, { positionX: 1.5, positionZ: -1.2, groupId: group, chairStyle: "Victoria" }),
      piece(3, { assetDefinitionId: TRESTLE, positionX: -4, scale: 1.25, label: "Table 2", clothed: false, clothStyle: null, tableSetting: null, chairStyle: null, centerpiece: null, groupId: null }),
      piece(4, { assetDefinitionId: LECTERN, label: "Lectern", positionY: 0.4 }),
    ]);
    const back = documentFromRows(projectPlanDocument(whole).map((row) => answered(row)), PLAN);
    expect(back.stored).toEqual(stored(whole.room.pieces.map((one, index) => ({ ...one, sortOrder: index }))));
    expect(back.decisions).toEqual([]);
    expect(back.unfit).toEqual([]);
  });
});

describe("the verifier's comparison", () => {
  const document = stored([
    piece(1, { assetDefinitionId: TABLE, positionX: 1.23456789, positionZ: -2.0005, rotationY: 1000.123456789, scale: 1.00049, label: "Top Table", carried: { seatAssignments: [{ seat: 1 }] } }),
    piece(2, { positionX: 0.1 + 0.2, rotationY: -0.000004, stacked: [member(3, { chairStyle: "Chiavari" }), member(4)] }),
    piece(5, { assetDefinitionId: TRESTLE, tableSetting: "service-3", clothed: null }),
  ]);
  /** The rows as the database would answer them, each with a token of its own, a plan, and a note the writer added. */
  const rows = (): PlanRow[] => projectPlanDocument(document).map((row, index) => answered(row, {
    coordinateWriteToken: `1b4e28ba-2fa1-4d3b-a3f5-${index.toString(16).padStart(12, "0")}`,
    configurationId: PLAN,
    metadata: index % 2 === 0 ? { ...row.metadata, notes: "a note its writer added" } : row.metadata,
  }));
  const change = (at: number, more: Readonly<Record<string, unknown>>): PlanRow[] => rows().map((row, index) => (index === at ? { ...row, ...more } : row));

  it("the verifier's comparison ignores the column's rounding, the write token and the notes, and names a planted difference by piece and field", () => {
    expect(rows().map((row) => row.positionX)).toContain("1.235");
    expect(projectionDifferences(rows(), document)).toEqual([]);
    expect(projectionDifferences([...rows()].reverse(), document)).toEqual([]);
    // A row with no details and a row with none but a note are both as projected.
    expect(projectionDifferences(change(3, { metadata: { stackBaseId: id(2), stackLevel: 2, notes: "x" } }), document)).toEqual([]);
    expect(projectionDifferences([], stored([]))).toEqual([]);

    expect(projectionDifferences(change(0, { positionX: "1.236" }), document)).toEqual([{ id: id(1), field: "positionX" }]);
    expect(projectionDifferences(change(1, { rotationY: "0.00001" }), document)).toEqual([{ id: id(2), field: "rotationY" }]);
    expect(projectionDifferences(change(4, { scale: "1.001", sortOrder: 9 }), document)).toEqual([{ id: id(5), field: "scale" }, { id: id(5), field: "sortOrder" }]);
    expect(projectionDifferences(change(4, { assetDefinitionId: TABLE }), document)).toEqual([{ id: id(5), field: "assetDefinitionId" }]);
    expect(projectionDifferences(change(0, { positionZ: "not a number" }), document)).toEqual([{ id: id(1), field: "positionZ" }]);
    expect(projectionDifferences(change(0, { positionY: "" }), document)).toEqual([{ id: id(1), field: "positionY" }]);

    // A changed label, a member that lost its base, a service cut short, a cloth that came back as null.
    expect(projectionDifferences(change(0, { metadata: { displayLabel: "Someone's own words", seatAssignments: [{ seat: 1 }] } }), document)).toEqual([{ id: id(1), field: "metadata.displayLabel" }]);
    expect(projectionDifferences(change(2, { metadata: { chairStyle: "Chiavari", stackBaseId: id(1), stackLevel: 1 } }), document)).toEqual([{ id: id(3), field: "metadata.stackBaseId" }]);
    expect(projectionDifferences(change(4, { metadata: { displayLabel: "Table 2", tableSetting: "dinner" } }), document)).toEqual([{ id: id(5), field: "metadata.serviceToken" }]);
    expect(projectionDifferences(change(4, { metadata: { displayLabel: "Table 2", tableSetting: "dinner", serviceToken: "service-3", clothed: null } }), document)).toEqual([{ id: id(5), field: "metadata.clothed" }]);
    // Another service's key is not named, and neither is its value.
    const other = projectionDifferences(change(0, { metadata: { displayLabel: "Top Table", seatAssignments: [{ seat: 2 }], "a guest's name": "Someone Named" } }), document);
    expect(other).toEqual([{ id: id(1), field: "metadata.other" }]);
    expect(projectionDifferences(change(0, { metadata: ["not", "a", "record"] }), document)).toEqual([{ id: id(1), field: "metadata" }]);
    expect(projectionDifferences(change(3, { metadata: null }), document)).toEqual([{ id: id(4), field: "metadata.stackBaseId" }, { id: id(4), field: "metadata.stackLevel" }]);

    // A missing member and a row too many.
    expect(projectionDifferences(rows().filter((row) => row.id !== id(4)), document)).toEqual([{ id: id(4), field: "row-missing" }]);
    const extra: PlanRow = { ...(rows()[0] as PlanRow), id: id(99) };
    expect(projectionDifferences([...rows(), extra], document)).toEqual([{ id: id(99), field: "row-extra" }]);
    // An id is one id however its letters are written.
    expect(projectionDifferences(change(0, { id: id(1).toUpperCase(), assetDefinitionId: TABLE.toUpperCase() }), document)).toEqual([]);

    // Never a value.
    const said = JSON.stringify([
      ...projectionDifferences(change(0, { positionX: "77.777", metadata: { displayLabel: "Someone's own words", notes: "a private note" } }), document),
      ...other,
    ]);
    for (const value of ["77.777", "Someone", "private", "a guest", "Top Table"]) expect(said).not.toContain(value);
  });

  it("finds the dinner and the theatre plans' own rows to be what their documents project", () => {
    // Rows the older planner wrote, numbers and all: the projection of the document they give is those rows again.
    for (const name of ["dinner", "theatre", "empty"] as const) {
      const fixture = reportedFixture(name);
      expect(fixture.rows.length, name).toBe(name === "empty" ? 0 : fixture.document.room.pieces.length);
      expect(projectionDifferences(fixture.rows, documentFromRows(fixture.rows, fixture.plan.id).stored), name).toEqual([]);
    }
  });

  it("finds no difference in any generated document written as it projects", () => {
    const next = generator(19);
    for (let round = 0; round < 80; round += 1) {
      const any = generated(next);
      const written = projectPlanDocument(any).map((row) => answered(row, { coordinateWriteToken: "1b4e28ba-2fa1-4d3b-a3f5-000000000000" }));
      expect(projectionDifferences(written, any)).toEqual([]);
      // What a database answers for details is their JSON: a key's order and a number's spelling are not differences.
      const reread = written.map((row) => ({ ...row, metadata: JSON.parse(JSON.stringify(row.metadata)) as unknown }));
      expect(projectionDifferences(reread, any)).toEqual([]);
    }
  });
});

describe("whether a save moved the layout", () => {
  const before = stored([
    piece(1, { assetDefinitionId: TABLE, positionX: 2, positionZ: 3, rotationY: 0.5, groupId: "grp-1" }),
    piece(2, { positionX: 2, positionZ: 4, groupId: "grp-1", stacked: [member(3)] }),
  ]);
  const after = (change: (pieces: StoredPlanPiece[]) => StoredPlanPiece[]): boolean =>
    layoutMoved(projectPlanDocument(before), projectPlanDocument(stored(change(before.room.pieces.map((one) => ({ ...one }))))));
  const first = (pieces: StoredPlanPiece[], more: Partial<StoredPlanPiece>): StoredPlanPiece[] => [{ ...(pieces[0] as StoredPlanPiece), ...more }, ...pieces.slice(1)];

  it("a moved table is a move, a new chair at a table is an addition, a new cloth is neither", () => {
    expect(after((pieces) => pieces)).toBe(false);
    expect(after((pieces) => first(pieces, { positionX: 2.5 }))).toBe(true);
    expect(after((pieces) => first(pieces, { positionZ: 3.001 }))).toBe(true);
    expect(after((pieces) => first(pieces, { positionY: 0.4 }))).toBe(true);
    expect(after((pieces) => first(pieces, { rotationY: 0.6 }))).toBe(true);
    // What a piece covers of the floor changes with its size, its tilt and its kind too, though it stays where it is.
    expect(after((pieces) => first(pieces, { scale: 1.5 }))).toBe(true);
    expect(after((pieces) => first(pieces, { rotationX: 0.2 }))).toBe(true);
    expect(after((pieces) => first(pieces, { rotationZ: 0.2 }))).toBe(true);
    expect(after((pieces) => first(pieces, { assetDefinitionId: asset("trestle-6ft") }))).toBe(true);
    expect(after((pieces) => [...pieces, piece(9, { positionX: 2, positionZ: 2, groupId: "grp-1" })])).toBe(true);
    expect(after((pieces) => pieces.slice(0, 1))).toBe(true);
    // Another piece in its place is one removed and one added.
    expect(after((pieces) => [pieces[0] as StoredPlanPiece, { ...(pieces[1] as StoredPlanPiece), id: id(8) }])).toBe(true);

    expect(after((pieces) => first(pieces, { clothed: true, clothStyle: "white", tableSetting: "service-7", centerpiece: "Grand Flora", label: "Top Table" }))).toBe(false);
    // A stack grows, shrinks or goes: its base stands where it stood.
    expect(after((pieces) => [pieces[0] as StoredPlanPiece, { ...(pieces[1] as StoredPlanPiece), stacked: [member(3), member(4), member(5)] }])).toBe(false);
    expect(after((pieces) => [pieces[0] as StoredPlanPiece, piece(2, { positionX: 2, positionZ: 4, groupId: "grp-1" })])).toBe(false);
    // Less than the column keeps is no move, and neither is another order of the same pieces.
    expect(after((pieces) => first(pieces, { positionX: 2.0004, rotationY: 0.500004, scale: 1.0004 }))).toBe(false);
    expect(after((pieces) => [...pieces].reverse())).toBe(false);
    expect(layoutMoved([], [])).toBe(false);
    expect(layoutMoved([], projectPlanDocument(before))).toBe(true);
  });
});
