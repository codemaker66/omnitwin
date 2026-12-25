import { describe, expect, it } from "vitest";
import { CANONICAL_ASSETS } from "../asset-catalogue.js";
import { HallkeeperSheetV2Schema } from "../hallkeeper-v2.js";
import { PlanDocumentV1Schema, StoredPlanDocumentV1Schema, type PlanDocumentV1, type StoredPlanDocumentV1 } from "../plan-document.js";
import { planStoredContentDigest, storedFromSent, travelFromStored } from "../plan-held.js";
import { PlanSentDocumentV1Schema } from "../plan-save.js";
import { FROZEN_PLAN_KEY, PlanSnapshotV1Schema, readFrozenPlan, type PlanSnapshotV1 } from "../plan-snapshot.js";
import { DOCUMENT_FIXTURE_NAMES, PLAN_FIXTURE_NAMES, documentFixture, planFixture } from "./plan-fixtures/read.js";

// ---------------------------------------------------------------------------
// The plan frozen with a version that went to the venue.
//
// What is frozen is a stored document as it travels to a reader who is given no
// note. These cases hold the schema to exactly that, for every plan written
// down for both sides to read, and to what a reader of an old version can do
// without: the live plan, the live room and the live catalogue.
// ---------------------------------------------------------------------------

const PLAN = "5e4f0a2c-7b1d-4c3e-9f20-6a8b1c2d3e4f";
const PERSON = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const VENUE = "11111111-2222-4333-8444-555555555555";
const ROOM = "66666666-7777-4888-8999-aaaaaaaaaaaa";

/** Every plan written down for both sides to read, as the server keeps it: with no note, and with a key of another service on its first piece. */
const KEPT: readonly { readonly name: string; readonly stored: StoredPlanDocumentV1 }[] = [
  ...PLAN_FIXTURE_NAMES.filter((name) => name !== "odd-values").map((name) => ({ name, document: planFixture(name).document })),
  ...DOCUMENT_FIXTURE_NAMES.map((name) => ({ name, document: documentFixture(name).document })),
].map(({ name, document }) => {
  const first = document.room.pieces[0]?.id;
  return { name, stored: storedFromSent(PlanSentDocumentV1Schema.parse(document), (id) => (id === first ? { host: "Morag" } : undefined)) };
});

/** A document as a version keeps it. */
const frozenOf = (stored: StoredPlanDocumentV1): PlanDocumentV1 => travelFromStored(stored, () => undefined);

function catalogueOf(document: PlanDocumentV1): PlanSnapshotV1["catalogue"] {
  return Object.fromEntries(document.room.pieces.map(({ assetDefinitionId }) => {
    const known = CANONICAL_ASSETS.find((asset) => asset.id === assetDefinitionId);
    return [assetDefinitionId, {
      slug: known?.slug ?? null, name: known?.name ?? "Of the venue's own", category: known?.category ?? "other", widthM: known?.widthM ?? 1, depthM: known?.depthM ?? 1,
      heightM: known?.heightM ?? 1, seatCount: known?.seatCount ?? null, tableShape: known?.tableShape ?? null,
    }];
  }));
}

function snapshotOf(stored: StoredPlanDocumentV1, more: Partial<PlanSnapshotV1> = {}): PlanSnapshotV1 {
  const document = frozenOf(stored);
  return {
    schema: "plan-snapshot.v1", configurationId: PLAN, version: 2, revision: 4, contentDigest: planStoredContentDigest(stored),
    cause: "review-submit", frozenAt: "2026-12-24T09:30:00.000Z", frozenBy: { userId: PERSON, role: "client" },
    venue: { id: VENUE, slug: "trades-hall-glasgow", name: "Trades Hall" },
    space: { id: ROOM, slug: "grand-hall", name: "Grand Hall", widthM: 21, lengthM: 10.5, heightM: 7, floorPlanOutline: [{ x: 0, y: 0 }, { x: 21, y: 0 }, { x: 21, y: 10.5 }] },
    catalogue: catalogueOf(document), document, facts: null, ...more,
  };
}

/** As the database gives a payload back. */
const stored = (value: unknown): unknown => JSON.parse(JSON.stringify(value));
const refused = (plan: unknown): string[] => (PlanSnapshotV1Schema.safeParse(plan).error?.issues ?? []).map((issue) => `${issue.path.join(".")}: ${issue.message}`);

const dinner = KEPT.find(({ name }) => name === "dinner");
if (dinner === undefined) throw new Error("There is no dinner among the plans written down");
const DINNER = snapshotOf(dinner.stored);

describe("the plan frozen with a version", () => {
  it("is what a stored document says to a reader who is given no note, for every plan written down", () => {
    expect(KEPT.map(({ name }) => name)).toEqual(["dinner", "theatre", "empty", "held-member", "held-base"]);
    // The plans have what a version leaves out: notes on some, and another service's word on every one with a piece.
    expect(DOCUMENT_FIXTURE_NAMES.every((name) => documentFixture(name).heldForLink.length > 0)).toBe(true);
    expect(KEPT.filter(({ stored: kept }) => JSON.stringify(kept).includes("Morag")).map(({ name }) => name)).toEqual(["dinner", "theatre", "held-member", "held-base"]);
    for (const { name, stored: kept } of KEPT) {
      const plan = snapshotOf(kept);
      expect(refused(plan), name).toEqual([]);
      expect(PlanSnapshotV1Schema.parse(stored(plan)), name).toEqual(plan);
      expect(JSON.stringify(plan), name).not.toMatch(/"notes"|"noteHeld"|"carried"|Morag/u);
      // It is a document to both sides: one a device can be given, and one the server could keep, with the digest the plan is stored under.
      expect(PlanDocumentV1Schema.parse(plan.document), name).toEqual(plan.document);
      expect(planStoredContentDigest(StoredPlanDocumentV1Schema.parse(plan.document)), name).toBe(plan.contentDigest);
    }
  });

  it("holds no note, no mark of one, and nothing the server alone keeps, on a piece or in a stack", () => {
    const [piece, ...rest] = DINNER.document.room.pieces;
    if (piece === undefined) throw new Error("The dinner has no piece");
    const member = { ...piece, id: "00000000-0000-4000-8000-0000000000ff", groupId: null, stacked: undefined };
    const withPiece = (first: object): unknown => stored({ ...DINNER, document: { ...DINNER.document, room: { ...DINNER.document.room, pieces: [first, ...rest] } } });
    expect(refused(withPiece({ ...piece, stacked: [member] }))).toEqual([]);
    for (const kept of [{ notes: "By the window" }, { notes: "" }, { noteHeld: true }, { carried: { host: "Morag" } }, { guestName: "Morag" }]) {
      expect(refused(withPiece({ ...piece, ...kept })), `a piece with ${JSON.stringify(kept)}`).toHaveLength(1);
      expect(refused(withPiece({ ...piece, stacked: [{ ...member, ...kept }] })), `a member with ${JSON.stringify(kept)}`).toHaveLength(1);
    }
  });

  it("is refused with a part missing, with a key nobody named, and with a value of another form", () => {
    for (const key of Object.keys(DINNER)) {
      expect(refused(Object.fromEntries(Object.entries(DINNER).filter(([own]) => own !== key))), key).not.toEqual([]);
    }
    const [asset] = Object.entries(DINNER.catalogue);
    if (asset === undefined) throw new Error("The dinner has no catalogue");
    const places: readonly object[] = [
      { thumbnail: "x" }, { frozenBy: { ...DINNER.frozenBy, name: "Morag" } }, { venue: { ...DINNER.venue, address: "x" } }, { space: { ...DINNER.space, capacity: 100 } },
      { catalogue: { ...DINNER.catalogue, [asset[0]]: { ...asset[1], meshUrl: "x" } } }, { document: { ...DINNER.document, guests: [] } },
    ];
    for (const more of places) expect(refused({ ...DINNER, ...more }), JSON.stringify(Object.keys(more))).toHaveLength(1);
    const values: readonly object[] = [
      { schema: "plan-snapshot.v2" }, { version: 0 }, { revision: 0 }, { revision: 1.5 }, { contentDigest: "Z".repeat(64) }, { cause: "autosave" }, { frozenAt: "today" },
      { configurationId: PLAN.toUpperCase() }, { frozenBy: { userId: "somebody", role: "client" } }, { facts: {} }, { document: null },
      { catalogue: { ...DINNER.catalogue, "round-table": asset[1] } }, { catalogue: { ...DINNER.catalogue, [asset[0]]: { ...asset[1], tableShape: "oval" } } },
    ];
    for (const change of values) expect(refused({ ...DINNER, ...change }), JSON.stringify(change).slice(0, 80)).not.toEqual([]);
    // An enquiry's version, one sent by an account since gone, and a thing the canonical catalogue does not have.
    for (const change of [{ cause: "enquiry" }, { frozenBy: { userId: null, role: "client" } }, { catalogue: { ...DINNER.catalogue, [asset[0]]: { ...asset[1], slug: null, seatCount: null, tableShape: null } } }]) {
      expect(refused({ ...DINNER, ...change }), JSON.stringify(change).slice(0, 80)).toEqual([]);
    }
  });

  it("needs no live catalogue: a kind of piece it does not describe is refused, by its id", () => {
    const kinds = Object.keys(DINNER.catalogue);
    expect(kinds.length).toBeGreaterThan(1);
    for (const kind of kinds) {
      const catalogue = Object.fromEntries(Object.entries(DINNER.catalogue).filter(([id]) => id !== kind));
      expect(refused({ ...DINNER, catalogue })).toEqual([`catalogue.${kind}: A kind of piece in the plan is not in its catalogue`]);
    }
  });
});

describe("the frozen plan inside a version's payload", () => {
  it("is found beside the sheet, and the sheet's own schema does not know it", () => {
    expect(readFrozenPlan(stored({ config: { name: "TEST ONLY plan" }, phases: [], [FROZEN_PLAN_KEY]: DINNER }))).toEqual(DINNER);
    // Not known and not refused: dropped, so that no answer made from a sheet carries the plan.
    expect(FROZEN_PLAN_KEY).toBe("plan");
    expect(Object.keys(HallkeeperSheetV2Schema.shape)).not.toContain(FROZEN_PLAN_KEY);
    expect(HallkeeperSheetV2Schema.safeParse({ [FROZEN_PLAN_KEY]: DINNER }).error?.issues.map(({ code }) => code)).not.toContain("unrecognized_keys");
  });

  it("is null for a version that has none and for one that cannot be read, and never thrown", () => {
    for (const payload of [undefined, null, "", 7, [], {}, { phases: [] }, Object.create({ plan: DINNER }) as unknown]) expect(readFrozenPlan(payload)).toBeNull();
    for (const plan of [null, {}, [], "plan", { ...DINNER, schema: "plan-snapshot.v2" }, { ...DINNER, facts: {} }]) expect(readFrozenPlan({ [FROZEN_PLAN_KEY]: plan })).toBeNull();
  });

  it("can still be read after words were taken out of it: the digest names the version and is not held to the words", () => {
    const [piece, ...rest] = DINNER.document.room.pieces;
    if (piece === undefined) throw new Error("The dinner has no piece");
    const reworded = { ...DINNER, document: { ...DINNER.document, room: { ...DINNER.document.room, pieces: [{ ...piece, label: "[removed]" }, ...rest] } } };
    const read = readFrozenPlan({ [FROZEN_PLAN_KEY]: reworded });
    expect(read).toEqual(reworded);
    expect(read?.contentDigest).toBe(DINNER.contentDigest);
    expect(planStoredContentDigest(StoredPlanDocumentV1Schema.parse(read?.document))).not.toBe(DINNER.contentDigest);
  });
});
