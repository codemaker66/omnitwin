import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { jsonDepth } from "../action-log-batch.js";
import {
  PLAN_DOCUMENT_FRAME,
  PLAN_DOCUMENT_LIMITS,
  PLAN_DOCUMENT_SCHEMA,
  PlanDocumentV1Schema,
  PlanPieceSchema,
  PlanStackMemberSchema,
  planDocumentDigest,
  type PlanDocumentV1,
} from "../plan-document.js";
import { planSaveId, planSaveIdStands } from "../plan-save-id.js";
import {
  DocumentInvalidDetailsSchema,
  IdentityTakenDetailsSchema,
  PLAN_FIELD_HELD_KEYS,
  PLAN_SAVE_LIMITS,
  PlanNewAnswerSchema,
  PlanNewOpenAnswerSchema,
  PlanNewRequestSchema,
  PlanSaveAnswerSchema,
  PlanSaveRequestSchema,
  PlanSentDocumentV1Schema,
  PlanStateAnswerSchema,
  RateLimitedDetailsSchema,
  RevisionConflictDetailsSchema,
  WordsRemovedDetailsSchema,
  planSaveIssues,
  type DocumentInvalidDetails,
  type PlanNewAnswer,
  type PlanNewRequest,
  type PlanSaveAnswer,
  type PlanSaveRequest,
  type PlanSentDocumentV1,
  type PlanStateAnswer,
  type RevisionConflictDetails,
  type WordsRemovedDetails,
} from "../plan-save.js";
import { DOCUMENT_FIXTURE_NAMES, PLAN_FIXTURE_NAMES, REPORTED_FIXTURE_NAMES, documentFixture, reportedFixture } from "./plan-fixtures/read.js";

// ---------------------------------------------------------------------------
// The save request, its answers and its refusals.
//
// A device sends a whole document and nothing it was told to keep to itself.
// What the request's schema refuses is answered with where and by which rule,
// and never with what was sent there.
// ---------------------------------------------------------------------------

const PLAN = "5e4f0a2c-7b1d-4c3e-9f20-6a8b1c2d3e4f";
const TABLE = "a1ef4d89-7786-5878-bee1-87b3fac28200";
const CHAIR = "ea8b110e-b4a6-5185-8ee3-932d77508721";
const id = (n: number): string => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

type Path = readonly (string | number)[];
type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

const standing = (n: number, assetDefinitionId = CHAIR) => ({
  id: id(n), assetDefinitionId, positionX: 1.5, positionY: 0, positionZ: -2.25, rotationX: 0, rotationY: 1.5708, rotationZ: 0, scale: 1,
});

/** A document with a piece of every kind of place in it: a table with its set, a stack, a note, and groups that move as one. */
const DOCUMENT: PlanSentDocumentV1 = {
  schema: PLAN_DOCUMENT_SCHEMA, frame: PLAN_DOCUMENT_FRAME,
  room: {
    pieces: [
      { ...standing(1, TABLE), groupId: "grp-1", clothed: true, clothStyle: "white", tableSetting: "service-5", centerpiece: "Grand Flora", label: "Top Table", notes: "By the window" },
      { ...standing(2), groupId: "grp-1", chairStyle: "Victoria", sortOrder: 1 },
      { ...standing(3), stacked: [{ ...standing(4), groupId: null, notes: "The top one wobbles" }, standing(5)] },
    ],
    tableSets: [{ groupId: "grp-1", ids: [id(1), id(2)] }],
  },
  rigidGroups: { current: [[id(1), id(2)]], prior: [[id(8), id(9)]] },
  counts: { plannedGuests: 10 },
  brief: null,
};

/** A save of a document as a device composes one, against the second revision of a plan. */
function saveOf(document: PlanSentDocumentV1, more: Partial<PlanSaveRequest> = {}): PlanSaveRequest {
  return {
    expectedRevision: 2, baseDigest: "b".repeat(64), previousSaveIds: [], withheld: [], removals: 0,
    digest: planDocumentDigest(document), document, client: { bridge: "bridge 1.0.0", studio: "studio 2026.12" },
    ...more,
  };
}
const SAVE = saveOf(DOCUMENT);

const copyOf = (value: unknown): Json => JSON.parse(JSON.stringify(value)) as Json;

function holderOf(root: Json, path: Path): { [key: string]: Json } | Json[] {
  let at: Json = root;
  for (const step of path) {
    if (typeof at !== "object" || at === null) throw new Error(`Nothing stands at ${path.join(".")}`);
    at = (Array.isArray(at) ? at[Number(step)] : at[String(step)]) as Json;
  }
  if (typeof at !== "object" || at === null) throw new Error(`Nothing to hold a key at ${path.join(".")}`);
  return at;
}

/** A copy with one value put at a path, whatever stood there. */
function withAt(base: unknown, path: Path, value: Json): Json {
  const root = copyOf(base);
  const holder = holderOf(root, path.slice(0, -1));
  const last = path.at(-1) as string | number;
  if (Array.isArray(holder)) holder[Number(last)] = value;
  else holder[String(last)] = value;
  return root;
}

/** A copy without the key at a path. */
function withoutAt(base: unknown, path: Path): Json {
  const root = copyOf(base);
  const holder = holderOf(root, path.slice(0, -1));
  if (Array.isArray(holder)) throw new Error("A key is taken from an object");
  const less = Object.fromEntries(Object.entries(holder).filter(([key]) => key !== path.at(-1)));
  return path.length === 1 ? less : withAt(root, path.slice(0, -1), less);
}

/** Every object in a value, by its path. */
function objectsIn(value: Json, path: Path = []): Path[] {
  if (typeof value !== "object" || value === null) return [];
  if (Array.isArray(value)) return value.flatMap((item, index) => objectsIn(item, [...path, index]));
  return [path, ...Object.entries(value).flatMap(([key, item]) => objectsIn(item, [...path, key]))];
}

/** What the request's schema says of a body, as the answer names it. The parse keeps what was sent on every issue, as a careless caller might, so that a value has every chance to show. */
function refusalOf(body: unknown): ReturnType<typeof planSaveIssues> {
  const read = PlanSaveRequestSchema.safeParse(body, { reportInput: true });
  if (read.success) throw new Error("The body was accepted");
  return planSaveIssues(read.error);
}

const accepted = (body: unknown): boolean => PlanSaveRequestSchema.safeParse(body).success;

/** The places of the request where a key can be put: the body, each object of the document, and who sent it. */
const PLACES: readonly Path[] = objectsIn(copyOf(SAVE));

/** Every plan written down for both sides to read, as a reader who is shown notes is given it. */
const GIVEN: readonly { readonly name: string; readonly document: PlanDocumentV1 }[] = [
  ...[...PLAN_FIXTURE_NAMES, ...REPORTED_FIXTURE_NAMES].map((name) => ({ name, document: reportedFixture(name).document })),
  ...DOCUMENT_FIXTURE_NAMES.map((name) => ({ name, document: documentFixture(name).document })),
];

/** Where a document carries the mark of a held note: on which pieces and stack members, in its order. */
function marksOf(document: PlanDocumentV1): { readonly id: string; readonly path: Path }[] {
  return document.room.pieces.flatMap((piece, index) => [
    { piece, path: ["document", "room", "pieces", index] },
    ...(piece.stacked ?? []).map((member, level) => ({ piece: member, path: ["document", "room", "pieces", index, "stacked", level] })),
  ]).filter((one) => "noteHeld" in one.piece).map((one) => ({ id: one.piece.id, path: [...one.path, "noteHeld"] }));
}

/** The document with every mark taken off, and nothing else moved. */
function unmarked(document: PlanDocumentV1): Json {
  const bare = (piece: object): object => Object.fromEntries(Object.entries(piece).filter(([key]) => key !== "noteHeld"));
  const pieces = document.room.pieces.map((piece) => (piece.stacked === undefined ? bare(piece) : { ...bare(piece), stacked: piece.stacked.map(bare) }));
  return copyOf({ ...document, room: { ...document.room, pieces } });
}

const byPath = (a: Path, b: Path): number => (a.join(".") < b.join(".") ? -1 : a.join(".") > b.join(".") ? 1 : 0);

describe("the save request", () => {
  it("a save of a whole document is read as it was sent", () => {
    expect(PlanSaveRequestSchema.parse(SAVE)).toEqual(SAVE);
    expect(PlanSaveRequestSchema.parse(copyOf(SAVE))).toEqual(SAVE);
    // Every object of it is a place a key could be slipped into, and there are the ones this file expects.
    expect(PLACES.map((place) => place.join("."))).toEqual([
      "", "document", "document.room", "document.room.pieces.0", "document.room.pieces.1", "document.room.pieces.2",
      "document.room.pieces.2.stacked.0", "document.room.pieces.2.stacked.1", "document.room.tableSets.0",
      "document.rigidGroups", "document.counts", "client",
    ]);
    // Each plan written down for both sides to read is a save this schema takes, once it carries no mark.
    expect(GIVEN).toHaveLength(8);
    for (const { name, document } of GIVEN) {
      const save = saveOf(PlanSentDocumentV1Schema.parse(unmarked(document)));
      expect(PlanSaveRequestSchema.safeParse(save).error?.issues, name).toBeUndefined();
      const named = { planId: PLAN, expectedRevision: save.expectedRevision, digest: save.digest, withheld: save.withheld };
      expect(planSaveIdStands(planSaveId(named), named, false), name).toBe(true);
    }
    // Nothing of the request is optional, and each part is held to its own form.
    for (const key of Object.keys(SAVE)) expect(accepted(withoutAt(SAVE, [key])), key).toBe(false);
    for (const key of ["bridge", "studio"]) expect(accepted(withoutAt(SAVE, ["client", key])), key).toBe(false);
    const refused: readonly (readonly [Path, Json])[] = [
      [["expectedRevision"], 0], [["expectedRevision"], 1.5], [["expectedRevision"], "2"], [["expectedRevision"], 2 ** 53],
      [["baseDigest"], "B".repeat(64)], [["baseDigest"], "b".repeat(63)], [["digest"], "g".repeat(64)], [["digest"], `${"b".repeat(64)}\n`],
      [["withheld"], ["guests"]], [["withheld"], ["notes", "brief", "notes"]], [["withheld"], "notes"],
      [["removals"], -1], [["removals"], 0.5], [["removals"], null],
      [["client", "bridge"], ""], [["client", "bridge"], "b".repeat(41)], [["client", "studio"], ""], [["client", "studio"], "s".repeat(81)],
      [["document"], null], [["document"], []], [["document", "schema"], "plan-document.v2"],
    ];
    for (const [path, value] of refused) expect(accepted(withAt(SAVE, path, value)), `${path.join(".")} ${JSON.stringify(value)}`).toBe(false);
    const taken: readonly (readonly [Path, Json])[] = [
      [["expectedRevision"], 1], [["withheld"], ["notes"]], [["withheld"], ["brief", "notes"]], [["removals"], 7],
      [["client", "bridge"], "b".repeat(40)], [["client", "studio"], "s".repeat(80)],
    ];
    for (const [path, value] of taken) expect(accepted(withAt(SAVE, path, value)), `${path.join(".")} ${JSON.stringify(value)}`).toBe(true);
  });

  it("a sent document is the travelling document without the held mark, and nothing else differs", () => {
    // Read from the two schemas themselves: the same fields, less the mark, on a piece and on a stack member.
    const sentPiece = PlanSentDocumentV1Schema.shape.room.shape.pieces.element;
    const sentMember = sentPiece.shape.stacked.unwrap().element;
    const less = (keys: readonly string[]): string[] => keys.filter((key) => key !== "noteHeld").sort();
    expect(Object.keys(sentPiece.shape).sort()).toEqual(less(Object.keys(PlanPieceSchema.shape)));
    expect(Object.keys(sentMember.shape).sort()).toEqual(less(Object.keys(PlanStackMemberSchema.shape)));
    expect(Object.keys(PlanPieceSchema.shape)).toContain("noteHeld");
    expect(Object.keys(PlanSentDocumentV1Schema.shape).sort()).toEqual(Object.keys(PlanDocumentV1Schema.shape).sort());
    expect(Object.keys(PlanSentDocumentV1Schema.shape.room.shape).sort()).toEqual(Object.keys(PlanDocumentV1Schema.shape.room.shape).sort());
    // Each field is the travelling document's own schema, not one written again beside it.
    for (const [key, field] of Object.entries(sentPiece.shape)) {
      if (key !== "stacked") expect(field, key).toBe(PlanPieceSchema.shape[key as keyof typeof PlanPieceSchema.shape]);
    }
    for (const [key, field] of Object.entries(sentMember.shape)) expect(field, key).toBe(PlanStackMemberSchema.shape[key as keyof typeof PlanStackMemberSchema.shape]);

    // The same cross checks, each fault named once and at the same place.
    const said = (schema: z.ZodType, document: unknown): string[] =>
      (schema.safeParse(document).error?.issues ?? []).map((issue) => `${issue.path.join(".")}: ${issue.message}`);
    const faulty: readonly Json[] = [
      withAt(DOCUMENT, ["room", "pieces", 1, "id"], id(1)),
      withAt(DOCUMENT, ["room", "pieces", 2, "stacked", 1, "id"], id(3)),
      withAt(DOCUMENT, ["room", "pieces", 2, "stacked", 0, "assetDefinitionId"], TABLE),
      withAt(DOCUMENT, ["room", "pieces", 2, "stacked"], []),
      withAt(DOCUMENT, ["room", "pieces", 2, "stacked"], Array.from({ length: PLAN_DOCUMENT_LIMITS.stackMembers + 1 }, (_, index) => standing(20 + index))),
      withAt(DOCUMENT, ["room", "pieces", 2, "stacked", 0, "groupId"], "grp-1"),
      withAt(DOCUMENT, ["room", "pieces", 0, "label"], "x".repeat(81)),
      withAt(DOCUMENT, ["room", "pieces", 0, "label"], "a\u0000b"),
      withAt(DOCUMENT, ["rigidGroups", "prior"], [[id(1), id(2)]]),
      withAt(DOCUMENT, ["counts", "plannedGuests"], 0),
    ];
    for (const document of faulty) {
      const travelling = said(PlanDocumentV1Schema, document);
      expect(travelling.length, JSON.stringify(travelling)).toBeGreaterThan(0);
      expect(said(PlanSentDocumentV1Schema, document)).toEqual(travelling);
    }
    expect(said(PlanSentDocumentV1Schema, faulty[0])).toEqual(["room.pieces.1.id: Two pieces have this id"]);
    expect(said(PlanSentDocumentV1Schema, faulty[2])).toEqual(["room.pieces.2.stacked.0.assetDefinitionId: A stack is of one kind of piece"]);
    // The cross checks are made of a document whose every field is in order, so with a field out of order that fault is told, once, and they wait.
    const twoFaults = withAt(withAt(DOCUMENT, ["room", "pieces", 1, "id"], id(1)), ["room", "pieces", 0, "label"], "x".repeat(81));
    expect(said(PlanSentDocumentV1Schema, twoFaults)).toHaveLength(1);
    expect(said(PlanSentDocumentV1Schema, twoFaults)[0]).toMatch(/^room\.pieces\.0\.label: /u);
    expect(PlanSentDocumentV1Schema.safeParse(withAt(twoFaults, ["room", "pieces", 0, "label"], "Top Table")).success).toBe(false);
    expect(PlanSentDocumentV1Schema.safeParse(withAt(DOCUMENT, ["room", "pieces", 2, "stacked"], Array.from({ length: PLAN_DOCUMENT_LIMITS.stackMembers }, (_, index) => standing(20 + index)))).success).toBe(true);
    // And what it takes, the travelling document takes, as the same value.
    expect(PlanDocumentV1Schema.parse(PlanSentDocumentV1Schema.parse(DOCUMENT))).toEqual(DOCUMENT);
  });

  it("a save that holds a held mark is refused as a held field, with its path", () => {
    const piece: Path = ["document", "room", "pieces", 0];
    const member: Path = ["document", "room", "pieces", 2, "stacked", 1];
    for (const place of [piece, member]) {
      // Whatever the mark is set to: it is the server's word to a device, never a device's to the server.
      for (const mark of [true, false, null, "yes"] as const) {
        expect(refusalOf(withAt(SAVE, [...place, "noteHeld"], mark)), place.join(".")).toEqual({
          code: "FIELD_HELD",
          details: { issues: [{ path: [...place, "noteHeld"], rule: "field_held" }] },
        });
      }
    }
    // A document as its reader was given it, marks and all, is not one to send back, and the marks are all that is wrong
    // with it: as a reader by link is given a plan with notes, and as every reader is given a note no document can hold.
    const marked = [
      ...GIVEN.filter(({ document }) => marksOf(document).length > 0),
      ...DOCUMENT_FIXTURE_NAMES.map((name) => ({ name: `${name} by link`, document: documentFixture(name).asLink })),
    ];
    expect(marked.map(({ name, document }) => [name, marksOf(document).length])).toEqual([
      ["odd-values", 3], ["numbers-replaced", 1], ["held-member by link", 1], ["held-base by link", 2],
    ]);
    for (const name of DOCUMENT_FIXTURE_NAMES) expect(marksOf(documentFixture(name).asLink).map((mark) => mark.id)).toEqual(documentFixture(name).heldForLink);
    for (const { name, document } of marked) {
      expect(PlanDocumentV1Schema.safeParse(document).success, name).toBe(true);
      const refusal = refusalOf({ ...SAVE, document });
      expect(refusal.code, name).toBe("FIELD_HELD");
      expect(refusal.details.issues.map((issue) => issue.rule), name).toEqual(marksOf(document).map(() => "field_held"));
      expect(refusal.details.issues.map((issue) => issue.path).sort(byPath), name).toEqual(marksOf(document).map((mark) => mark.path).sort(byPath));
      expect(accepted({ ...SAVE, document: unmarked(document) }), name).toBe(true);
    }

    // Every key a device keeps to itself, wherever in the request it is put.
    expect(PLAN_FIELD_HELD_KEYS).toEqual(["noteHeld", "carried", "guestName", "guestNeeds", "guestAllergens", "guestParty", "cards", "waiting", "guests", "guestCards"]);
    for (const key of PLAN_FIELD_HELD_KEYS) {
      for (const place of PLACES) {
        expect(refusalOf(withAt(SAVE, [...place, key], { any: "thing" })), `${key} at ${place.join(".")}`).toEqual({
          code: "FIELD_HELD",
          details: { issues: [{ path: [...place, key], rule: "field_held" }] },
        });
      }
    }
    // Beside other faults the answer is still that a field is held, and it says so first.
    const both = withAt(withAt(withAt(SAVE, ["document", "room", "pieces", 0, "colour"], "red"), ["document", "room", "pieces", 1, "positionX"], "far"), [...member, "carried"], { seat: 1 });
    expect(refusalOf(both)).toEqual({
      code: "FIELD_HELD",
      details: { issues: [
        { path: [...member, "carried"], rule: "field_held" },
        { path: ["document", "room", "pieces", 0, "colour"], rule: "unknown_key" },
        { path: ["document", "room", "pieces", 1, "positionX"], rule: "invalid_type" },
      ] },
    });
  });

  it("a key nobody named is refused with its path and without its value", () => {
    const SECRET = "Morag Erasable, allergic to nuts";
    const values: readonly Json[] = [SECRET, { deep: [SECRET] }, [SECRET], 41_976, null];
    for (const place of PLACES) {
      for (const value of values) {
        const refusal = refusalOf(withAt(SAVE, [...place, "seatingNote"], value));
        expect(refusal, place.join(".")).toEqual({
          code: "PLAN_DOCUMENT_INVALID",
          details: { issues: [{ path: [...place, "seatingNote"], rule: "unknown_key" }] },
        });
        expect(JSON.stringify(refusal)).not.toContain("Morag");
        expect(JSON.stringify(refusal)).not.toContain("41976");
      }
    }

    // A value in a named field that the schema refuses is no more told than one under a key nobody named.
    const wrong: readonly (readonly [Path, Json, string])[] = [
      [["document", "room", "pieces", 0, "label"], `${SECRET} `.repeat(4), "too_big"],
      [["document", "room", "pieces", 0, "notes"], `${SECRET}\u0000`, "custom"],
      [["document", "room", "pieces", 1, "id"], SECRET, "invalid_format"],
      [["document", "room", "pieces", 1, "positionX"], SECRET, "invalid_type"],
      [["document", "room", "pieces", 1, "clothStyle"], SECRET, "invalid_value"],
      [["document", "room", "pieces", 2, "stacked", 0, "groupId"], SECRET, "invalid_type"],
      [["document", "room", "tableSets", 0, "groupId"], SECRET, "invalid_format"],
      [["document", "schema"], SECRET, "invalid_value"],
      [["client", "bridge"], `${SECRET} `.repeat(2), "too_big"],
      [["baseDigest"], SECRET, "invalid_format"],
      [["previousSaveIds"], [SECRET], "custom"],
    ];
    const RULES = ["field_held", "unknown_key", "invalid_type", "too_big", "too_small", "invalid_format", "not_multiple_of", "invalid_union", "invalid_key", "invalid_element", "invalid_value", "custom"];
    let all: Json = copyOf(SAVE);
    for (const [path, value, rule] of wrong) {
      const refusal = refusalOf(withAt(SAVE, path, value));
      expect(refusal.code, path.join(".")).toBe("PLAN_DOCUMENT_INVALID");
      const told = refusal.details.issues.find((issue) => issue.path.join(".").startsWith(path.join(".")));
      expect(told, path.join(".")).toEqual({ path: told?.path, rule });
      expect(JSON.stringify(refusal), path.join(".")).not.toContain("Morag");
      all = withAt(all, path, value);
    }
    const everything = refusalOf(withAt(all, ["document", "seatingNote"], SECRET));
    expect(everything.details.issues.length).toBeGreaterThanOrEqual(wrong.length + 1);
    for (const issue of everything.details.issues) {
      // Where and by which rule, and nothing else of the issue: no message, no value, no list of what was expected.
      expect(Object.keys(issue).sort()).toEqual(["path", "rule"]);
      expect(RULES).toContain(issue.rule);
      for (const step of issue.path) expect(["string", "number"]).toContain(typeof step);
    }
    expect(JSON.stringify(everything)).not.toContain("Morag");
    expect(JSON.stringify(everything)).not.toContain("allergic");
    // The device reads every one of them by the schema of these details.
    expect(DocumentInvalidDetailsSchema.parse(everything.details)).toEqual(everything.details);

    // A place in a list is told by its number; a key of any length by its first eighty characters.
    const long = `k${"e".repeat(400)}y`;
    expect(refusalOf(withAt(SAVE, ["document", "room", "pieces", 2, "stacked", 1, long], 1)).details.issues)
      .toEqual([{ path: ["document", "room", "pieces", 2, "stacked", 1, long.slice(0, 80)], rule: "unknown_key" }]);

    // At most fifty are told, and a held field among more than fifty faults is still the answer, told first.
    const crowd = Array.from({ length: 60 }, (_, index) => ({ ...standing(100 + index), colour: SECRET }));
    const crowded = refusalOf({ ...SAVE, document: { ...DOCUMENT, room: { pieces: crowd, tableSets: null } } });
    expect(crowded.code).toBe("PLAN_DOCUMENT_INVALID");
    expect(crowded.details.issues).toHaveLength(50);
    expect(DocumentInvalidDetailsSchema.parse(crowded.details)).toEqual(crowded.details);
    expect(crowded.details.issues[49]).toEqual({ path: ["document", "room", "pieces", 49, "colour"], rule: "unknown_key" });
    const last = [...crowd.slice(0, 59), { ...standing(159), colour: SECRET, guestName: SECRET }];
    const heldLast = refusalOf({ ...SAVE, document: { ...DOCUMENT, room: { pieces: last, tableSets: null } } });
    expect(heldLast.code).toBe("FIELD_HELD");
    expect(heldLast.details.issues).toHaveLength(50);
    expect(heldLast.details.issues[0]).toEqual({ path: ["document", "room", "pieces", 59, "guestName"], rule: "field_held" });
    expect(JSON.stringify(heldLast)).not.toContain("Morag");
  });

  it("what is no brief is refused by the places that are wrong, and none of its words is said again", () => {
    expect(accepted(withAt(SAVE, ["document", "brief"], null))).toBe(true);
    const briefs: readonly Json[] = [
      { title: "Morag and Isla's wedding", activities: [{ key: "a1", use: "Ceilidh", from: "19:00" }] },
      {}, [], "A dinner for forty", 0, false,
    ];
    for (const brief of briefs) {
      const refusal = refusalOf(withAt(SAVE, ["document", "brief"], brief));
      expect(refusal.code, JSON.stringify(brief)).toBe("PLAN_DOCUMENT_INVALID");
      expect(refusal.details.issues.length).toBeGreaterThan(0);
      for (const issue of refusal.details.issues) expect(issue.path.slice(0, 2)).toEqual(["document", "brief"]);
      expect(JSON.stringify(refusal)).not.toMatch(/Morag|Ceilidh|forty/u);
    }
    // Nor is a document with no word on its brief: a whole document says null.
    expect(refusalOf(withoutAt(SAVE, ["document", "brief"]))).toEqual({
      code: "PLAN_DOCUMENT_INVALID",
      details: { issues: [{ path: ["document", "brief"], rule: "invalid_type" }] },
    });
    expect(PlanSentDocumentV1Schema.safeParse(withAt(DOCUMENT, ["brief"], { title: "A title" })).success).toBe(false);
  });

  it("the deepest valid save nests exactly as deep as the limit says", () => {
    expect(PLAN_SAVE_LIMITS.depth).toBe(8);
    // By example: this save has a stack, and a stack member's own values are the deepest thing a save holds.
    expect(accepted(SAVE)).toBe(true);
    expect(jsonDepth(SAVE)).toBe(PLAN_SAVE_LIMITS.depth);
    expect(jsonDepth(copyOf(SAVE))).toBe(PLAN_SAVE_LIMITS.depth);
    // A save with no stack is shallower, so the limit is not met by every save.
    const flat = saveOf({ ...DOCUMENT, room: { pieces: DOCUMENT.room.pieces.slice(0, 2), tableSets: DOCUMENT.room.tableSets } });
    expect(accepted(flat)).toBe(true);
    expect(jsonDepth(flat)).toBe(PLAN_SAVE_LIMITS.depth - 1);
    for (const name of DOCUMENT_FIXTURE_NAMES) expect(jsonDepth(saveOf(PlanSentDocumentV1Schema.parse(documentFixture(name).document))), name).toBe(PLAN_SAVE_LIMITS.depth);

    // By the schema itself: no body it takes nests deeper. Each object and each list is one level, and a single value one more.
    interface Definition { readonly type: string; readonly shape?: Readonly<Record<string, z.ZodType>>; readonly element?: z.ZodType; readonly innerType?: z.ZodType }
    const single: z.ZodType[] = [];
    const deepest = (schema: z.ZodType): number => {
      const definition = schema.def as Definition;
      switch (definition.type) {
        case "object": return 1 + Math.max(0, ...Object.values(definition.shape ?? {}).map(deepest));
        case "array": return 1 + deepest(definition.element as z.ZodType);
        case "optional":
        case "nullable": return deepest(definition.innerType as z.ZodType);
        case "string":
        case "number":
        case "boolean":
        case "literal":
        case "enum":
        case "null":
        case "custom":
          single.push(schema);
          return 1;
        default: throw new Error(`A kind of schema this case has not been taught to read: ${definition.type}`);
      }
    };
    expect(deepest(PlanSaveRequestSchema)).toBe(PLAN_SAVE_LIMITS.depth);
    // What was counted as a single value takes no object and no list, so nothing nests inside one.
    expect(single.length).toBeGreaterThan(50);
    for (const value of single) {
      for (const nested of [{}, [], { any: "thing" }, ["thing"], [[]]]) expect(value.safeParse(nested).success).toBe(false);
    }
    // One level more, anywhere a value stands at the limit, is no save.
    for (const key of ["label", "notes", "tableSetting", "clothed", "positionX"]) {
      const deeper = withAt(SAVE, ["document", "room", "pieces", 2, "stacked", 0, key], ["x"]);
      expect(jsonDepth(deeper)).toBe(PLAN_SAVE_LIMITS.depth + 1);
      expect(accepted(deeper), key).toBe(false);
    }
  });

  it("more than twenty earlier ids are refused", () => {
    expect(PLAN_SAVE_LIMITS.previousSaveIds).toBe(20);
    const workedOut = (revision: number): string => planSaveId({ planId: PLAN, expectedRevision: revision, digest: "d".repeat(64), withheld: [] });
    const random = (n: number): string => `1b9d6bcd-bbfd-4b2d-9b5d-${n.toString(16).padStart(12, "0")}`;
    const ids = Array.from({ length: 21 }, (_, index) => (index % 2 === 0 ? workedOut(index + 1) : random(index)));
    expect(new Set(ids).size).toBe(21);
    for (const count of [0, 1, 19, 20]) expect(accepted(saveOf(DOCUMENT, { previousSaveIds: ids.slice(0, count) })), String(count)).toBe(true);
    expect(refusalOf(saveOf(DOCUMENT, { previousSaveIds: ids }))).toEqual({
      code: "PLAN_DOCUMENT_INVALID",
      details: { issues: [{ path: ["previousSaveIds"], rule: "too_big" }] },
    });
    expect(accepted(saveOf(DOCUMENT, { previousSaveIds: Array.from({ length: 400 }, () => ids[0] as string) }))).toBe(false);
    // Each is a save id: worked out or random, in small letters.
    const notIds: readonly Json[] = [(ids[0] as string).toUpperCase(), "6ba7b810-9dad-11d1-80b4-00c04fd430c8", "", "save-1", ` ${ids[1] as string}`, 7, null, [ids[0] as string]];
    for (const notId of notIds) {
      const refusal = refusalOf(withAt(saveOf(DOCUMENT, { previousSaveIds: ids.slice(0, 3) }), ["previousSaveIds", 1], notId));
      expect(refusal.code).toBe("PLAN_DOCUMENT_INVALID");
      expect(refusal.details.issues.map((issue) => issue.path), JSON.stringify(notId)).toEqual([["previousSaveIds", 1]]);
    }
  });
});

describe("the answers and the refusals' details", () => {
  /** A value is read as it was written, and the same value with a key more or a key less anywhere in it is not read at all. */
  function strictBothWays<T>(schema: z.ZodType<T>, written: T, mayBeMissing: readonly string[] = []): void {
    expect(schema.parse(written)).toEqual(written);
    expect(schema.parse(copyOf(written))).toEqual(written);
    expect(JSON.stringify(schema.parse(copyOf(written)))).toBe(JSON.stringify(written));
    const places = objectsIn(copyOf(written));
    expect(places.length).toBeGreaterThan(0);
    for (const place of places) {
      expect(schema.safeParse(withAt(written, [...place, "more"], 1)).success, `a key more at ${place.join(".")}`).toBe(false);
      for (const key of Object.keys(holderOf(copyOf(written), place))) {
        const at = [...place, key].join(".");
        expect(schema.safeParse(withoutAt(written, [...place, key])).success, `no ${at}`).toBe(mayBeMissing.includes(at));
      }
    }
    for (const other of [null, [], "text", 1, { data: null }, { data: [] }]) expect(schema.safeParse(other).success).toBe(false);
  }

  function refuses(schema: z.ZodType, written: unknown, wrong: readonly (readonly [Path, Json])[]): void {
    for (const [path, value] of wrong) {
      expect(schema.safeParse(withAt(written, path, value)).success, `${path.join(".")} ${JSON.stringify(value)}`).toBe(false);
    }
  }

  const SAVED_AT = "2026-12-22T09:30:00.000Z";
  const DIGEST = "0123456789abcdef".repeat(4);
  const notDigests: readonly Json[] = [DIGEST.toUpperCase(), DIGEST.slice(1), `${DIGEST}0`, "", null, 7];
  const notMoments: readonly Json[] = ["2026-12-22", "22 December 2026", "2026-12-22T09:30:00", "", null, 1_797_000_000];
  const notRevisions: readonly Json[] = [0, -1, 1.5, "1", null, 2 ** 53];
  const notCounts: readonly Json[] = [-1, 0.5, "0", null];
  const each = (path: Path, values: readonly Json[]): (readonly [Path, Json])[] => values.map((value) => [path, value] as const);

  it("each answer, and each refusal's details, parses strictly, both ways", () => {
    const saved: PlanSaveAnswer = { data: { revision: 3, currentRevision: 3, digest: DIGEST, savedAt: SAVED_AT, replayed: false } };
    strictBothWays(PlanSaveAnswerSchema, saved);
    // A replay can find the plan further on than the save it answers for.
    strictBothWays(PlanSaveAnswerSchema, { data: { ...saved.data, currentRevision: 9, replayed: true } });
    refuses(PlanSaveAnswerSchema, saved, [
      ...each(["data", "revision"], notRevisions), ...each(["data", "currentRevision"], notRevisions),
      ...each(["data", "digest"], notDigests), ...each(["data", "savedAt"], notMoments), ...each(["data", "replayed"], ["true", 1, null]),
    ]);

    const state: PlanStateAnswer = { data: {
      revision: 3, removals: 1, notesRemovedAt: 1, reviewStatus: "draft", answeredAt: null, sentAt: null, savedSinceSent: null,
      access: { mode: "edit", viewReason: null, withheld: [] },
      savedAt: SAVED_AT, removedAfterHours: null, canClaim: null, guests: null, guestCards: null, serverNow: "2026-12-22T09:31:04.512Z",
    } };
    // An API that does not know how long a plan stays, whether it can be put in an account, or of its guests, says nothing of it.
    const strictState = (written: PlanStateAnswer): void => { strictBothWays(PlanStateAnswerSchema, written, ["data.removedAfterHours", "data.canClaim", "data.guestCards"]); };
    strictState(state);
    strictState({ data: { ...state.data, removedAfterHours: 72, canClaim: true } });
    strictState({ data: { ...state.data, canClaim: false } });
    strictState({ data: { ...state.data, guestCards: { revision: 4, removals: 1 } } });
    const { removedAfterHours: _hours, canClaim: _claim, guestCards: _guests, ...older } = state.data;
    expect(PlanStateAnswerSchema.parse({ data: older })).toEqual(state);
    strictState({ data: { ...state.data, removals: 0, notesRemovedAt: 0, reviewStatus: "approved", sentAt: SAVED_AT, savedSinceSent: true, access: { mode: "view", viewReason: "approved", withheld: ["notes", "brief"] } } });
    strictState({ data: { ...state.data, reviewStatus: "changes_requested", answeredAt: SAVED_AT } });
    refuses(PlanStateAnswerSchema, state, [
      ...each(["data", "revision"], notRevisions), ...each(["data", "removals"], notCounts), ...each(["data", "notesRemovedAt"], notCounts),
      ...each(["data", "reviewStatus"], ["open", "", null]), ...each(["data", "access", "mode"], ["admin", "", null]),
      ...each(["data", "access", "viewReason"], ["because", ""]), ...each(["data", "access", "withheld"], [["guests"], "notes", null]),
      ...each(["data", "savedAt"], notMoments), ...each(["data", "serverNow"], notMoments), ...each(["data", "removedAfterHours"], [0, -1, 1.5, "72"]), ...each(["data", "canClaim"], ["no", "", 0, 1]),
      ...each(["data", "answeredAt"], notMoments.filter((value) => value !== null)),
      ...each(["data", "sentAt"], notMoments.filter((value) => value !== null)), ...each(["data", "savedSinceSent"], ["no", "", 0, 1]),
      // A page from before guests were kept holds this field to null, so nothing else is ever sent in it.
      ...each(["data", "guests"], [{ revision: 1, removals: 0 }, {}, [], 0]),
      // And no name can stand where their mark does.
      ...each(["data", "guestCards"], [{}, [], 0, { revision: 1 }, { revision: -1, removals: 0 }, { revision: 1, removals: 0, cards: [] }]),
    ]);

    const made: PlanNewRequest = { id: PLAN, venueSlug: "trades-hall-glasgow", spaceSlug: "grand-hall" };
    strictBothWays(PlanNewRequestSchema, made);
    strictBothWays(PlanNewRequestSchema, { ...made, eventId: PLAN }, ["eventId"]);
    refuses(PlanNewRequestSchema, made, [
      ...each(["eventId"], ["abc123", "", null, 7]),
      ...each(["id"], [PLAN.toUpperCase(), "abc123", "", null]),
      ...each(["venueSlug"], ["Trades Hall", "trades_hall", "-trades", "", null]), ...each(["spaceSlug"], ["Grand Hall", "grand--hall", "", null]),
    ]);

    const fresh: PlanNewAnswer = { data: { id: PLAN, code: null, revision: 1, removals: 0, digest: DIGEST, savedAt: SAVED_AT } };
    strictBothWays(PlanNewAnswerSchema, fresh);
    strictBothWays(PlanNewAnswerSchema, { data: { ...fresh.data, code: "k7m2xq", removals: 2 } });
    refuses(PlanNewAnswerSchema, fresh, [
      ...each(["data", "id"], [PLAN.toUpperCase(), "", null]), ...each(["data", "code"], ["K7M2XQ", "k7m2x", "k7m2xq1", "", 7]),
      // A plan is made at its first revision and no other.
      ...each(["data", "revision"], [2, 0, "1", null]), ...each(["data", "removals"], notCounts),
      ...each(["data", "digest"], notDigests), ...each(["data", "savedAt"], notMoments),
    ]);

    strictBothWays(PlanNewOpenAnswerSchema, { data: { open: true } });
    strictBothWays(PlanNewOpenAnswerSchema, { data: { open: false } });
    refuses(PlanNewOpenAnswerSchema, { data: { open: true } }, each(["data", "open"], ["true", 1, null]));

    const saveId = planSaveId({ planId: PLAN, expectedRevision: 2, digest: DIGEST, withheld: [] });
    const clash: RevisionConflictDetails = {
      expectedRevision: 2, currentRevision: 4, changedAt: SAVED_AT,
      changedBy: { userId: "user-1", name: "A Planner" },
      previousSaveLanded: { state: "landed", saveId, revision: 3 },
    };
    strictBothWays(RevisionConflictDetailsSchema, clash);
    // To a caller who may not be told who or when, and of a save the server cannot speak for.
    strictBothWays(RevisionConflictDetailsSchema, { ...clash, changedAt: null, changedBy: null, previousSaveLanded: { state: "cannot-say" } });
    strictBothWays(RevisionConflictDetailsSchema, { ...clash, changedBy: { userId: null, name: null, you: true }, previousSaveLanded: { state: "none" } }, ["changedBy.you"]);
    refuses(RevisionConflictDetailsSchema, clash, [
      ...each(["expectedRevision"], notRevisions), ...each(["currentRevision"], notRevisions),
      ...each(["changedAt"], notMoments.filter((value) => value !== null)), ...each(["changedBy"], ["A Planner", [], {}]),
      ...each(["changedBy"], [{ userId: "user-1", name: null, you: "yes" }]),
      ...each(["changedBy", "userId"], [7, {}]), ...each(["changedBy", "name"], [7, []]),
      ...each(["previousSaveLanded"], [null, "none", {}, { state: "maybe" }, { state: "landed" }, { state: "landed", saveId }, { state: "landed", revision: 3 },
        { state: "none", saveId, revision: 3 }, { state: "cannot-say", revision: 3 }]),
      ...each(["previousSaveLanded", "saveId"], [saveId.toUpperCase(), "save-1", "", null]), ...each(["previousSaveLanded", "revision"], notRevisions),
    ]);

    const removed: WordsRemovedDetails = { removals: 2, notesRemovedAt: 1 };
    strictBothWays(WordsRemovedDetailsSchema, removed);
    strictBothWays(WordsRemovedDetailsSchema, { removals: 0, notesRemovedAt: 0 });
    refuses(WordsRemovedDetailsSchema, removed, [...each(["removals"], notCounts), ...each(["notesRemovedAt"], notCounts)]);

    strictBothWays(IdentityTakenDetailsSchema, { identities: [id(1)] });
    strictBothWays(IdentityTakenDetailsSchema, { identities: [id(1), id(2)] });
    refuses(IdentityTakenDetailsSchema, { identities: [id(1)] }, each(["identities"], [[], [PLAN.toUpperCase()], ["table-1"], [null], id(1), null]));

    const invalid: DocumentInvalidDetails = { issues: [{ path: ["document", "room", "pieces", 0, "label"], rule: "too_big" }, { path: [], rule: "custom" }] };
    strictBothWays(DocumentInvalidDetailsSchema, invalid);
    const fifty = Array.from({ length: 50 }, (_, n) => ({ path: ["document", "room", "pieces", n], rule: "unknown_key" }));
    strictBothWays(DocumentInvalidDetailsSchema, { issues: fifty });
    refuses(DocumentInvalidDetailsSchema, invalid, [
      ...each(["issues"], [[], [...fifty, ...fifty.slice(0, 1)], "too_big", null]),
      ...each(["issues", 0, "path"], ["document.room", [null], [1.5], [-1], ["k".repeat(81)], null]),
      // A rule is a word of the house's, never what stood there.
      ...each(["issues", 0, "rule"], ["", "A name, and an allergy", "Name", 7, null]),
    ]);

    strictBothWays(RateLimitedDetailsSchema, { retryAfterSeconds: 60 });
    refuses(RateLimitedDetailsSchema, { retryAfterSeconds: 60 }, each(["retryAfterSeconds"], [0, -1, 1.5, "60", null]));
  });

  it("a travelling document that carries a note may be sent, and its digest is the one the request names", () => {
    const sent: PlanDocumentV1 = PlanDocumentV1Schema.parse(DOCUMENT);
    expect(SAVE.digest).toBe(planDocumentDigest(sent));
    expect(SAVE.digest).toMatch(/^[0-9a-f]{64}$/u);
    expect(PlanSaveRequestSchema.parse(SAVE).document.room.pieces[0]?.notes).toBe("By the window");
  });
});
