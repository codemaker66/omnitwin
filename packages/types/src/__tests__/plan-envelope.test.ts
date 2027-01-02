import { describe, expect, it } from "vitest";
import { planDocumentDigest } from "../plan-document.js";
import {
  PLAN_LOAD_REFUSAL_CODES,
  PlanEnvelopeV1Schema,
  PlanLoadRefusalCodeSchema,
  PlanLoadResponseSchema,
  readPlanLoadResponse,
  type PlanEnvelopeV1,
} from "../plan-envelope.js";
import { PLAN_GUEST_NOTICE_VERSION, PLAN_GUEST_NO_NEEDS, type PlanGuestsLoad } from "../plan-guests.js";
import { STUDIO_FURNISHED_ROOMS, studioFurnishes } from "../plan-rooms.js";
import { planFixture } from "./plan-fixtures/read.js";

const { document, plan, room } = planFixture("dinner");

const ENVELOPE: PlanEnvelopeV1 = {
  envelope: "plan-envelope.v1",
  plan: {
    id: "00000000-0000-4000-8000-000000000001", code: "a7k3q9", name: plan.name, class: "preview", format: 1,
    revision: 3, removals: 0, guestCount: plan.guestCount, savedAt: "2026-12-19T10:00:00.000Z", removedAfterHours: 72,
  },
  venue: { id: "00000000-0000-4000-8000-000000000002", slug: room.venueSlug, name: "Trades Hall Glasgow" },
  space: {
    id: "00000000-0000-4000-8000-000000000003", slug: room.spaceSlug, name: "Grand Hall", widthM: 21.14, lengthM: 10.59, heightM: 6.7,
    floorPlanOutline: [{ x: -10.57, y: -5.295 }, { x: 10.57, y: -5.295 }, { x: 10.57, y: 5.295 }, { x: -10.57, y: 5.295 }],
  },
  access: { as: "maker", mode: "view", viewReason: "saving-not-open", withheld: [], can: { claim: false, send: null, withdraw: false, share: true, changeUnderReview: false } },
  review: { status: "draft", note: null, answeredAt: null, sentAt: null, savedSinceSent: null, sentVersion: null, approvedVersion: null },
  enquiry: null,
  basis: "live",
  limits: { pieces: 1000, bodyBytes: 1_048_576, schemas: ["plan-document.v1"] },
  document,
  digest: planDocumentDigest(document),
  decisions: [],
  guests: null,
  guestCards: null,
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

  it("carries the report of each piece whose stored value is not carried as stored, and a plan's table sets as they are", () => {
    const [first, second] = document.room.pieces;
    const decisions = [
      { id: first?.id ?? "", kind: "group-opaque", field: "groupId" }, { id: first?.id ?? "", kind: "number-replaced", field: "rotationY" },
      { id: second?.id ?? "", kind: "kept-on-server", field: "details" }, { id: second?.id ?? "", kind: "note-unreadable", field: "notes" },
    ] as const;
    for (const tableSets of [null, []]) {
      const sent: PlanEnvelopeV1 = { ...ENVELOPE, decisions: [...decisions], document: { ...document, room: { ...document.room, tableSets } } };
      const read = readPlanLoadResponse(JSON.parse(JSON.stringify({ data: sent })));
      expect(read).toEqual({ kind: "whole", envelope: sent });
      if (read.kind === "whole") expect(read.envelope.document.room.tableSets).toStrictEqual(tableSets);
    }
  });

  it("says when the plan went and whether it was saved since, or neither, and is refused without a word on either", () => {
    const { review } = ENVELOPE;
    for (const more of [{ sentAt: "2026-12-19T09:30:00.123Z", savedSinceSent: false }, { sentAt: "2026-12-19T09:30:00.000Z", savedSinceSent: true }, { sentAt: "2026-12-19T09:30:00.000Z" }]) {
      const sent: PlanEnvelopeV1 = { ...ENVELOPE, review: { ...review, status: "submitted", ...more } };
      expect(readPlanLoadResponse(JSON.parse(JSON.stringify({ data: sent })))).toEqual({ kind: "whole", envelope: sent });
    }
    // An answer from before the two, one that says them otherwise, and a time that is none.
    const wrong = [{ sentAt: undefined }, { savedSinceSent: undefined }, { sentAt: "19 December 2026" }, { sentAt: "" }, { sentAt: 1_797_000_000 }, { savedSinceSent: "no" }, { savedSinceSent: 0 }];
    for (const one of wrong) {
      const data = { ...ENVELOPE, review: { ...review, ...one } };
      expect(PlanEnvelopeV1Schema.safeParse(data).success, JSON.stringify(one)).toBe(false);
      expect(() => readPlanLoadResponse(JSON.parse(JSON.stringify({ data }))), JSON.stringify(one)).toThrow();
    }
  });

  it("says when the venue answered, or null, and is refused without a word on it", () => {
    const { review } = ENVELOPE;
    for (const status of ["changes_requested", "rejected"] as const) {
      const sent: PlanEnvelopeV1 = { ...ENVELOPE, review: { ...review, status, note: "TEST ONLY nearer the door", answeredAt: "2026-12-19T09:30:00.123Z" } };
      expect(readPlanLoadResponse(JSON.parse(JSON.stringify({ data: sent })))).toEqual({ kind: "whole", envelope: sent });
    }
    for (const answeredAt of [undefined, "", "19 December 2026", 1_797_000_000, false]) {
      expect(PlanEnvelopeV1Schema.safeParse({ ...ENVELOPE, review: { ...review, answeredAt } }).success, String(answeredAt)).toBe(false);
    }
  });

  it("reads the document as it was sent: a key that a copy of it would leave out is still one nobody named", () => {
    const text = JSON.stringify({ data: ENVELOPE });
    expect(text.split('"document":{').length).toBe(2);
    const sent = JSON.parse(text.replace('"document":{', '"document":{"__proto__":{"seats":10},')) as unknown;
    const { document: _whole, ...envelope } = ENVELOPE;
    expect(readPlanLoadResponse(sent)).toEqual({ kind: "document-unreadable", envelope, schema: document.schema });
  });

  it("from an API that does not know links that show a plan offers none, and the platform may not leave the word out", () => {
    const { share: _share, ...can } = ENVELOPE.access.can;
    const older = { ...ENVELOPE, access: { ...ENVELOPE.access, can } };
    expect(PlanEnvelopeV1Schema.safeParse(older).success).toBe(false);
    expect(readPlanLoadResponse(JSON.parse(JSON.stringify({ data: older })))).toEqual({ kind: "whole", envelope: { ...ENVELOPE, access: { ...ENVELOPE.access, can: { ...can, share: false } } } });
  });

  it("says how long after its last save a plan is removed, and from an API that does not know it, nothing of that", () => {
    const { removedAfterHours: _hours, ...plan } = ENVELOPE.plan;
    const older = { ...ENVELOPE, plan };
    expect(PlanEnvelopeV1Schema.safeParse(older).success).toBe(false);
    expect(readPlanLoadResponse(JSON.parse(JSON.stringify({ data: older })))).toEqual({ kind: "whole", envelope: { ...ENVELOPE, plan: { ...plan, removedAfterHours: null } } });
    expect(PlanEnvelopeV1Schema.safeParse({ ...ENVELOPE, plan: { ...plan, removedAfterHours: null } }).success).toBe(true);
    for (const wrong of [0, -72, 71.5, "72", false]) expect(PlanEnvelopeV1Schema.safeParse({ ...ENVELOPE, plan: { ...plan, removedAfterHours: wrong } }).success, String(wrong)).toBe(false);
  });

  it("says what went to the venue with an enquiry, and from an API that does not know of it, that none did", () => {
    const enquiry = { sentAt: "2026-12-28T17:00:00.000Z", version: 2, savedSince: true, keyDigest: "c".repeat(64) };
    expect(readPlanLoadResponse(JSON.parse(JSON.stringify({ data: { ...ENVELOPE, enquiry } })))).toEqual({ kind: "whole", envelope: { ...ENVELOPE, enquiry } });
    for (const wrong of [{ ...enquiry, version: 0 }, { ...enquiry, savedSince: null }, { ...enquiry, sentAt: "today" }, { version: 2, savedSince: true }, { ...enquiry, keyDigest: null }, { ...enquiry, keyDigest: "C".repeat(64) }]) {
      expect(PlanEnvelopeV1Schema.safeParse({ ...ENVELOPE, enquiry: wrong }).success, JSON.stringify(wrong)).toBe(false);
    }
    const { enquiry: _enquiry, ...older } = ENVELOPE;
    expect(PlanEnvelopeV1Schema.safeParse(older).success).toBe(false);
    expect(readPlanLoadResponse(JSON.parse(JSON.stringify({ data: older })))).toEqual({ kind: "whole", envelope: ENVELOPE });
  });

  it("carries the plan's guests in a field of their own, and a page from before they were kept goes on reading the rest", () => {
    const guestCards: PlanGuestsLoad = { as: "names", revision: 2, removals: 0, event: { day: "2027-06-12", inDiary: false }, removeOn: "2027-07-12", hasCome: false, noticeVersion: PLAN_GUEST_NOTICE_VERSION, saves: [ENVELOPE.space.id], waiting: [], cards: [
      { tableId: ENVELOPE.plan.id, seatId: ENVELOPE.venue.id, guestName: "Isla Reid", guestNeeds: PLAN_GUEST_NO_NEEDS },
    ] };
    const sent: PlanEnvelopeV1 = { ...ENVELOPE, guestCards };
    expect(readPlanLoadResponse(JSON.parse(JSON.stringify({ data: sent })))).toEqual({ kind: "whole", envelope: sent });
    // Such a page knows one field for guests, and holds it to null: any other value there would make the whole answer unreadable to it.
    for (const wrong of [guestCards, { revision: 1, removals: 0 }]) expect(PlanEnvelopeV1Schema.safeParse({ ...ENVELOPE, guests: wrong }).success).toBe(false);
    const { guestCards: _guests, ...older } = ENVELOPE;
    expect(PlanEnvelopeV1Schema.safeParse(older).success).toBe(false);
    expect(readPlanLoadResponse(JSON.parse(JSON.stringify({ data: older })))).toEqual({ kind: "whole", envelope: ENVELOPE });
  });

  it("opens the plan all the same when its guests are of a shape this version cannot read, and says so", () => {
    const later = { as: "names", revision: 2, removals: 0, event: null, removeOn: null, hasCome: false, noticeVersion: null, saves: [], waiting: [], cards: [
      { tableId: ENVELOPE.plan.id, seatId: ENVELOPE.venue.id, guestName: "Isla Reid", guestNeeds: { ...PLAN_GUEST_NO_NEEDS, diet: "pescatarian" } },
    ] };
    for (const wrong of [later, { as: "a later form" }, [], "none"]) {
      expect(readPlanLoadResponse(JSON.parse(JSON.stringify({ data: { ...ENVELOPE, guestCards: wrong } })))).toEqual({ kind: "whole", envelope: ENVELOPE, guestsUnreadable: true });
    }
    const { document: _whole, ...head } = ENVELOPE;
    expect(readPlanLoadResponse(JSON.parse(JSON.stringify({ data: { ...ENVELOPE, guestCards: later, document: { ...document, schema: "plan-document.v2" } } }))))
      .toEqual({ kind: "document-unreadable", envelope: head, schema: "plan-document.v2", guestsUnreadable: true });
  });

  it("from a later release is read without what that has added, wherever it stands; but a document with more in it is not", () => {
    const more = { addedLater: { seats: 10 } };
    const [{ plan: about, venue, space, access, review, limits }, decision] = [ENVELOPE, { id: ENVELOPE.plan.id, kind: "group-opaque", field: "groupId" } as const];
    const envelope: PlanEnvelopeV1 = { ...ENVELOPE, decisions: [decision] };
    const grown = {
      ...envelope, ...more, plan: { ...about, ...more }, venue: { ...venue, ...more }, space: { ...space, ...more }, review: { ...review, ...more }, limits: { ...limits, ...more },
      access: { ...access, ...more, can: { ...access.can, ...more } }, decisions: [{ ...decision, ...more }],
    };
    const read = (data: unknown): ReturnType<typeof readPlanLoadResponse> => readPlanLoadResponse(JSON.parse(JSON.stringify({ data, ...more })));
    expect(PlanEnvelopeV1Schema.safeParse(grown).success).toBe(false);
    expect(read(grown)).toEqual({ kind: "whole", envelope });
    const { document: _whole, ...head } = envelope;
    expect(read({ ...grown, document: { ...document, ...more } })).toEqual({ kind: "document-unreadable", envelope: head, schema: document.schema });
    // What a copy would leave out of the document is seen in an answer that has grown as well.
    const text = JSON.stringify({ data: grown, ...more }).replace('"document":{', '"document":{"__proto__":{"seats":10},');
    expect(readPlanLoadResponse(JSON.parse(text)).kind).toBe("document-unreadable");
  });

  it.each<[string, unknown]>([
    ["of a later name", { ...ENVELOPE, envelope: "plan-envelope.v2" }],
    ["with a part withheld that this version does not know", { ...ENVELOPE, access: { ...ENVELOPE.access, withheld: ["requests"] } }],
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
    ["no report of what is not carried as stored", { ...ENVELOPE, decisions: undefined }],
    ["a report that holds the value", { ...ENVELOPE, decisions: [{ id: ENVELOPE.plan.id, kind: "group-opaque", field: "groupId", value: "top table" }] }],
    ["a report of a kind nobody named", { ...ENVELOPE, decisions: [{ id: ENVELOPE.plan.id, kind: "dropped", field: "groupId" }] }],
    ["a report whose field is not of its kind", { ...ENVELOPE, decisions: [{ id: ENVELOPE.plan.id, kind: "number-replaced", field: "label" }] }],
    ["a report of a piece by no id", { ...ENVELOPE, decisions: [{ id: "piece 4", kind: "kept-on-server", field: "label" }] }],
  ])("is refused with %s", (_what, wrong) => {
    expect(PlanEnvelopeV1Schema.safeParse(wrong).success).toBe(false);
  });
});

describe("the refusals of a load", () => {
  it("name every refusal of the sign-in itself, and the two that speak of the plan", () => {
    // The three beside SIGN_IN_ENDED are today's sign-in check's own codes (the API's auth-email.ts and auth.ts). A client that did
    // not know them could take a person's 403 for a plan that is not theirs.
    expect([...PLAN_LOAD_REFUSAL_CODES].sort()).toEqual([
      "EMAIL_REQUIRED", "EMAIL_UNVERIFIED", "INVITATION_REQUIRED", "PLAN_NOT_FOUND", "PLAN_NOT_YOURS", "SIGN_IN_ENDED",
    ]);
    for (const code of PLAN_LOAD_REFUSAL_CODES) expect(PlanLoadRefusalCodeSchema.parse(code)).toBe(code);
    expect(PlanLoadRefusalCodeSchema.safeParse("NOT_FOUND").success).toBe(false);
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
