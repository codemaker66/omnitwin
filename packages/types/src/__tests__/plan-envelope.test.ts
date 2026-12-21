import { describe, expect, it } from "vitest";
import { planDocumentDigest } from "../plan-document.js";
import { PlanEnvelopeV1Schema, PlanLoadResponseSchema, readPlanLoadResponse, type PlanEnvelopeV1 } from "../plan-envelope.js";
import { STUDIO_FURNISHED_ROOMS, studioFurnishes } from "../plan-rooms.js";
import { planFixture } from "./plan-fixtures/read.js";

const { document, plan, room } = planFixture("dinner");

const ENVELOPE: PlanEnvelopeV1 = {
  envelope: "plan-envelope.v1",
  plan: {
    id: "00000000-0000-4000-8000-000000000001", code: "a7k3q9", name: plan.name, class: "preview", format: 1,
    revision: 3, removals: 0, guestCount: plan.guestCount, savedAt: "2026-12-19T10:00:00.000Z",
  },
  venue: { id: "00000000-0000-4000-8000-000000000002", slug: room.venueSlug, name: "Trades Hall Glasgow" },
  space: {
    id: "00000000-0000-4000-8000-000000000003", slug: room.spaceSlug, name: "Grand Hall", widthM: 21.14, lengthM: 10.59, heightM: 6.7,
    floorPlanOutline: [{ x: -10.57, y: -5.295 }, { x: 10.57, y: -5.295 }, { x: 10.57, y: 5.295 }, { x: -10.57, y: 5.295 }],
  },
  access: { as: "maker", mode: "view", viewReason: "saving-not-open", withheld: [], can: { claim: false, send: null, withdraw: false } },
  review: { status: "draft", note: null, sentVersion: null, approvedVersion: null },
  basis: "live",
  limits: { pieces: 1000, bodyBytes: 1_048_576, schemas: ["plan-document.v1"] },
  document,
  digest: planDocumentDigest(document),
  guests: null,
  serverNow: "2026-12-19T10:00:01.000Z",
};

describe("the answer to opening a plan", () => {
  it("is accepted as it travels, whole, and unchanged by being read", () => {
    const sent = JSON.parse(JSON.stringify({ data: ENVELOPE })) as unknown;
    expect(readPlanLoadResponse(sent)).toEqual({ kind: "whole", envelope: ENVELOPE });
  });

  // A bridge of this version that is given a later document opens the plan to look at, says the planner needs
  // reloading, and never saves: for that it needs the rest of the answer (the contract's 1.10, item 7).
  it.each<[string, { readonly schema: string } & Readonly<Record<string, unknown>>]>([
    ["a brief, before this version can hold one", { ...document, brief: { title: "An invented event" } }],
    ["a later name", { ...document, schema: "plan-document.v2" }],
    ["a piece of a later shape", { ...document, room: { ...document.room, pieces: [{ ...document.room.pieces[0], seats: 10 }] } }],
  ])("is read but for its document, which is named, when the document holds %s", (_what, later) => {
    const sent = JSON.parse(JSON.stringify({ data: { ...ENVELOPE, document: later } })) as unknown;
    expect(PlanLoadResponseSchema.safeParse(sent).success).toBe(true);
    const { document: _whole, ...envelope } = ENVELOPE;
    expect(readPlanLoadResponse(sent)).toEqual({ kind: "document-unreadable", envelope, schema: later.schema });
  });

  it("reads the document as it was sent: a key that a copy of it would leave out is still one nobody named", () => {
    const text = JSON.stringify({ data: ENVELOPE });
    expect(text.split('"document":{').length).toBe(2);
    const sent = JSON.parse(text.replace('"document":{', '"document":{"__proto__":{"seats":10},')) as unknown;
    const { document: _whole, ...envelope } = ENVELOPE;
    expect(readPlanLoadResponse(sent)).toEqual({ kind: "document-unreadable", envelope, schema: document.schema });
  });

  it.each<[string, unknown]>([
    ["of a later name", { ...ENVELOPE, envelope: "plan-envelope.v2" }],
    ["with a key nobody named", { ...ENVELOPE, owner: "someone" }],
    ["with a document that has no name", { ...ENVELOPE, document: { ...document, schema: undefined } }],
    ["with no document", { ...ENVELOPE, document: undefined }],
  ])("is refused whole as an envelope %s", (_what, wrong) => {
    expect(() => readPlanLoadResponse(JSON.parse(JSON.stringify({ data: wrong })))).toThrow();
  });

  it.each<[string, unknown]>([
    ["a key nobody named", { ...ENVELOPE, owner: "someone" }],
    ["a key nobody named on the plan", { ...ENVELOPE, plan: { ...ENVELOPE.plan, userId: "someone" } }],
    ["guests, before they are kept with a plan", { ...ENVELOPE, guests: { revision: 1 } }],
    ["a reader nobody named", { ...ENVELOPE, access: { ...ENVELOPE.access, as: "guest" } }],
    ["a reason nobody named", { ...ENVELOPE, access: { ...ENVELOPE.access, viewReason: "because" } }],
    ["a digest that is none", { ...ENVELOPE, digest: "abc" }],
    ["a document that is none", { ...ENVELOPE, document: { ...document, schema: "plan-document.v2" } }],
  ])("is refused with %s", (_what, wrong) => {
    expect(PlanEnvelopeV1Schema.safeParse(wrong).success).toBe(false);
  });
});

describe("the rooms the Studio planner furnishes", () => {
  it("is one room at one venue, by both slugs", () => {
    expect(STUDIO_FURNISHED_ROOMS).toEqual([{ venueSlug: "trades-hall-glasgow", spaceSlug: "grand-hall" }]);
    expect(studioFurnishes("trades-hall-glasgow", "grand-hall")).toBe(true);
    expect(studioFurnishes("another-venue", "grand-hall")).toBe(false);
    expect(studioFurnishes("trades-hall-glasgow", "saloon")).toBe(false);
  });
});
