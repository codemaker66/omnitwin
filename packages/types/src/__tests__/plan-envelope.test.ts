import { describe, expect, it } from "vitest";
import { planDocumentDigest } from "../plan-document.js";
import { PlanEnvelopeV1Schema, PlanLoadResponseSchema, type PlanEnvelopeV1 } from "../plan-envelope.js";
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
  it("is accepted as it travels, and unchanged by being read", () => {
    const sent = JSON.parse(JSON.stringify({ data: ENVELOPE })) as unknown;
    expect(PlanLoadResponseSchema.parse(sent)).toEqual({ data: ENVELOPE });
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
