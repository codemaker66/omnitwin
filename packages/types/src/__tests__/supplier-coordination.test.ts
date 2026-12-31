import { describe, expect, it } from "vitest";
import {
  CreateSupplierAcknowledgementInputSchema,
  CreateSupplierCoordinationPackInputSchema,
  GenerateSupplierCoordinationShareTokenInputSchema,
  SupplierAcknowledgementSchema,
  SupplierAuthoredTextSchema,
  SupplierCoordinationPackItemSchema,
  SupplierCoordinationPackSchema,
  SupplierPassBoardSchema,
  SupplierPassDetailsSchema,
  SupplierPassScopeItemSchema,
  SupplierPassSummarySchema,
  SupplierSafeAcknowledgementSchema,
  SupplierSafePackItemSchema,
  SupplierSafePackViewSchema,
  checkSupplierPassExpiry,
  defaultSupplierPassExpiry,
  latestSupplierPassExpiry,
  supplierPassLinkExpiry,
  supplierCoordinationPayloadDigest,
  type SupplierCoordinationPack,
} from "../supplier-coordination.js";

const NOW = "2026-06-15T09:00:00.000Z";
const PACK_ID = "00000000-0000-4000-8000-000000000501";
const VENUE_ID = "00000000-0000-4000-8000-000000000502";
const HANDOFF_PACK_ID = "00000000-0000-4000-8000-000000000503";
const EVENT_ID = "00000000-0000-4000-8000-000000000504";
const SUPPLIER_ID = "00000000-0000-4000-8000-000000000505";
const INSTRUCTION_ID = "00000000-0000-4000-8000-000000000506";
const HASH = "f".repeat(64);

function packFixture(): SupplierCoordinationPack {
  return SupplierCoordinationPackSchema.parse({
    id: PACK_ID,
    venueId: VENUE_ID,
    handoffPackId: HANDOFF_PACK_ID,
    eventId: EVENT_ID,
    supplierId: SUPPLIER_ID,
    title: "Technical supplier coordination pack",
    contactName: "Sam Supplier",
    contactEmail: "sam@example.com",
    contactPhone: "+44 141 555 0100",
    status: "issued",
    sourceSnapshotHash: HASH,
    sourceDigest: HASH,
    sourceLabel: "Approved configuration snapshot v3",
    safeStatus: "supplier_safe_operations_handoff",
    createdBy: null,
    issuedAt: NOW,
    acknowledgedAt: null,
    expiresAt: null,
    revokedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
  });
}

/** What a supplier's page is sent today, with the venue's own record of the plan. */
function supplierViewFixture() {
  return {
    title: "Technical supplier coordination pack",
    venueName: "Trades Hall",
    supplierName: "Technical Supplier",
    contactName: "Sam Supplier",
    contactEmail: "sam@example.com",
    contactPhone: null,
    status: "issued",
    safeStatus: "supplier_safe_operations_handoff",
    issuedAt: NOW,
    expiresAt: null,
    source: {
      sourceLabel: "Approved configuration snapshot v3",
      handoffVersion: 3,
      compiledAt: NOW,
      snapshotHashPrefix: HASH.slice(0, 12),
      sourceDigest: HASH,
    },
    changesSincePreviousHandoff: {
      summary: "No previous approved snapshot is available for comparison.",
      addedCount: 0,
      removedCount: 0,
      changedCount: 0,
    },
    items: [{
      title: "Technical supplier handoff",
      detail: "Confirm delivery, setup order, and removal timing against the handoff pack.",
      kind: "requirement",
      arrivalWindow: "08:00-10:00",
      sourceRef: "snapshot.totals",
      sortOrder: 0,
    }],
    acknowledgements: [],
    supplierNotice: "Supplier-facing planning handoff from approved venue operations data. Confirm details with the venue team before arrival.",
  };
}

describe("supplier coordination contracts", () => {
  it("parses a supplier-safe coordination pack", () => {
    const parsed = SupplierCoordinationPackSchema.parse(packFixture());
    expect(parsed.status).toBe("issued");
    expect(parsed.safeStatus).toBe("supplier_safe_operations_handoff");
  });

  it("rejects duplicate selected supplier instructions", () => {
    const result = CreateSupplierCoordinationPackInputSchema.safeParse({
      handoffPackId: HANDOFF_PACK_ID,
      supplierInstructionIds: [INSTRUCTION_ID, INSTRUCTION_ID],
    });
    expect(result.success).toBe(false);
  });

  it("blocks unsafe claim wording in text the venue writes for suppliers", () => {
    expect(CreateSupplierCoordinationPackInputSchema.safeParse({
      handoffPackId: HANDOFF_PACK_ID,
      supplierInstructionIds: [INSTRUCTION_ID],
      title: "Certified safe load-in pack",
    }).success).toBe(false);
  });

  it("holds a pass title to the 200 characters the record keeps", () => {
    const withTitle = (title?: string) => CreateSupplierCoordinationPackInputSchema.safeParse({
      handoffPackId: HANDOFF_PACK_ID,
      supplierInstructionIds: [INSTRUCTION_ID],
      ...(title === undefined ? {} : { title }),
    });
    const longest = "a".repeat(200);
    expect(withTitle(longest).data?.title).toBe(longest);
    expect(withTitle(`  ${longest}  `).data?.title).toBe(longest);

    const tooLong = withTitle("a".repeat(201));
    expect(tooLong.success).toBe(false);
    expect(tooLong.error?.issues.map((issue) => issue.path)).toEqual([["title"]]);

    expect(withTitle("Certified safe load-in pack").success).toBe(false);
    expect(withTitle().success).toBe(true);
  });

  it("requires supplier acknowledgement identity", () => {
    expect(CreateSupplierAcknowledgementInputSchema.safeParse({
      note: "Received with one timing question.",
    }).success).toBe(false);
    expect(CreateSupplierAcknowledgementInputSchema.safeParse({
      acknowledgedByEmail: "ops@example.com",
      note: "Received with one timing question.",
    }).success).toBe(true);
  });

  it("keeps public supplier views smaller than internal packs", () => {
    const publicView = SupplierSafePackViewSchema.parse(supplierViewFixture());

    expect(publicView.source?.snapshotHashPrefix).toHaveLength(12);
    expect(SupplierSafePackViewSchema.safeParse({
      ...publicView,
      createdBy: "00000000-0000-4000-8000-000000000507",
    }).success).toBe(false);
  });

  it("opens a supplier's view with or without the venue's record of the plan", () => {
    const view = supplierViewFixture();
    const { source, ...withoutSource } = view;
    const { changesSincePreviousHandoff: _changes, ...withoutChanges } = view;
    const { changesSincePreviousHandoff: _both, ...withoutEither } = withoutSource;
    expect(SupplierSafePackViewSchema.safeParse(withoutSource).success).toBe(true);
    expect(SupplierSafePackViewSchema.safeParse(withoutChanges).success).toBe(true);
    expect(SupplierSafePackViewSchema.parse(withoutEither)).toEqual(withoutEither);

    // What is sent is still checked in full, and nothing else may come with it.
    expect(SupplierSafePackViewSchema.parse(view)).toEqual(view);
    expect(SupplierSafePackViewSchema.safeParse({ ...view, source: { ...source, sourceDigest: "not a digest" } }).success).toBe(false);
    expect(SupplierSafePackViewSchema.safeParse({ ...withoutEither, handoffPackId: HANDOFF_PACK_ID }).success).toBe(false);
  });

  it("produces deterministic supplier pack digests", () => {
    const left = supplierCoordinationPayloadDigest({
      handoffPackId: HANDOFF_PACK_ID,
      sourceSnapshotHash: HASH,
      supplierInstructionIds: [INSTRUCTION_ID],
      itemTitles: ["Technical supplier handoff"],
      itemDetails: ["Confirm delivery."],
    });
    const right = supplierCoordinationPayloadDigest({
      itemDetails: ["Confirm delivery."],
      itemTitles: ["Technical supplier handoff"],
      supplierInstructionIds: [INSTRUCTION_ID],
      sourceSnapshotHash: HASH,
      handoffPackId: HANDOFF_PACK_ID,
    });

    expect(left).toMatch(/^[a-f0-9]{64}$/u);
    expect(right).toBe(left);
  });
});

describe("supplier-authored text", () => {
  const RIGGING_QUESTION = "Is the rigging point certified safe for 300kg?";
  const HAZE_QUESTION = "Is the Grand Hall fire approved for a haze machine?";

  it("lets a supplier ask the venue a safety question in their reply", () => {
    for (const question of [RIGGING_QUESTION, HAZE_QUESTION]) {
      const asked = CreateSupplierAcknowledgementInputSchema.safeParse({
        status: "needs_clarification",
        acknowledgedByName: "Sam Supplier",
        note: question,
      });
      expect(asked.success).toBe(true);
      expect(asked.data?.note).toBe(question);

      expect(CreateSupplierAcknowledgementInputSchema.safeParse({
        acknowledgedByEmail: "ops@example.com",
        note: `Read, thanks. ${question}`,
      }).success).toBe(true);

      expect(SupplierAuthoredTextSchema.safeParse(question).success).toBe(true);
    }
  });

  it("reads a stored supplier question back on the venue and supplier sides", () => {
    expect(SupplierAcknowledgementSchema.safeParse({
      id: "00000000-0000-4000-8000-000000000508",
      packId: PACK_ID,
      shareTokenId: null,
      status: "needs_clarification",
      acknowledgedByName: "Sam Supplier",
      acknowledgedByEmail: null,
      note: RIGGING_QUESTION,
      createdAt: NOW,
    }).success).toBe(true);
    expect(SupplierSafeAcknowledgementSchema.safeParse({
      status: "needs_clarification",
      acknowledgedByName: "Sam Supplier",
      note: HAZE_QUESTION,
      createdAt: NOW,
    }).success).toBe(true);
  });

  it("refuses empty and over-long supplier text, as before", () => {
    expect(SupplierAuthoredTextSchema.safeParse("").success).toBe(false);
    expect(SupplierAuthoredTextSchema.safeParse("   ").success).toBe(false);
    expect(SupplierAuthoredTextSchema.safeParse("a".repeat(4000)).success).toBe(true);
    expect(SupplierAuthoredTextSchema.safeParse("a".repeat(4001)).success).toBe(false);
    expect(SupplierAuthoredTextSchema.parse("  Can we arrive at 07:30?  ")).toBe("Can we arrive at 07:30?");

    expect(CreateSupplierAcknowledgementInputSchema.safeParse({
      acknowledgedByName: "Sam Supplier",
      note: "",
    }).success).toBe(false);
    expect(CreateSupplierAcknowledgementInputSchema.safeParse({
      acknowledgedByName: "Sam Supplier",
      note: "a".repeat(4001),
    }).success).toBe(false);
  });

  it("still refuses claim phrases in instruction text the venue writes", () => {
    const venueTitle = "Rigging point certified safe for 300kg";
    expect(SupplierCoordinationPackItemSchema.safeParse({
      id: "00000000-0000-4000-8000-000000000509",
      packId: PACK_ID,
      supplierInstructionId: INSTRUCTION_ID,
      kind: "handoff_instruction",
      title: venueTitle,
      detail: "Load-in through the east door.",
      arrivalWindow: null,
      sourceRef: null,
      sortOrder: 0,
      createdAt: NOW,
    }).success).toBe(false);
    expect(SupplierSafePackItemSchema.safeParse({
      title: venueTitle,
      detail: "Load-in through the east door.",
      kind: "handoff_instruction",
      arrivalWindow: null,
      sourceRef: null,
      sortOrder: 0,
    }).success).toBe(false);
    expect(SupplierPassScopeItemSchema.safeParse({
      instructionId: INSTRUCTION_ID,
      supplierId: SUPPLIER_ID,
      category: "Technical",
      title: venueTitle,
      detail: "Load-in through the east door.",
      arrivalWindow: null,
    }).success).toBe(false);
  });
});

describe("supplier pass stop dates", () => {
  const EVENT_END = new Date("2026-10-24T23:00:00.000Z");
  const NOW_DATE = new Date("2026-10-16T09:00:00.000Z");

  it("defaults to seven days after the event, and to nothing while the event has no date", () => {
    expect(defaultSupplierPassExpiry(EVENT_END)?.toISOString()).toBe("2026-10-31T23:00:00.000Z");
    expect(defaultSupplierPassExpiry(null)).toBeNull();
  });

  it("allows thirty days after the event at most, or thirty days from now without a date", () => {
    expect(latestSupplierPassExpiry(EVENT_END, NOW_DATE).toISOString()).toBe("2026-11-23T23:00:00.000Z");
    expect(latestSupplierPassExpiry(null, NOW_DATE).toISOString()).toBe("2026-11-15T09:00:00.000Z");
  });

  it("refuses a missing, past or too-late stop date and accepts one inside the window", () => {
    expect(checkSupplierPassExpiry(null, EVENT_END, NOW_DATE)).toBe("missing");
    expect(checkSupplierPassExpiry(new Date("not a date"), EVENT_END, NOW_DATE)).toBe("missing");
    expect(checkSupplierPassExpiry(NOW_DATE, EVENT_END, NOW_DATE)).toBe("past");
    expect(checkSupplierPassExpiry(new Date("2026-11-24T00:00:00.000Z"), EVENT_END, NOW_DATE)).toBe("too_late");
    expect(checkSupplierPassExpiry(new Date("2026-10-31T23:00:00.000Z"), EVENT_END, NOW_DATE)).toBe("ok");
  });

  // The Diary moves an event, and the pass made before it keeps the day it was given.
  it("works a new link's stop date out from the event as it is now, never from the pass's older date", () => {
    const own = new Date("2026-10-20T23:00:00.000Z");
    const again = { requested: null, own, firstLink: false, eventLastMoment: EVENT_END, now: NOW_DATE };
    expect(supplierPassLinkExpiry(again)?.toISOString()).toBe("2026-10-31T23:00:00.000Z");
    // An event brought forward: its own older date would lie past the last day any pass may have.
    expect(supplierPassLinkExpiry({ ...again, own: new Date("2027-01-31T23:00:00.000Z") })?.toISOString()).toBe("2026-10-31T23:00:00.000Z");
  });

  it("keeps the day somebody chose: with the link, or when the pass was made and its first link follows", () => {
    const own = new Date("2026-10-20T23:00:00.000Z");
    const first = { requested: null, own, firstLink: true, eventLastMoment: EVENT_END, now: NOW_DATE };
    expect(supplierPassLinkExpiry(first)).toEqual(own);
    expect(supplierPassLinkExpiry({ ...first, own: null })?.toISOString()).toBe("2026-10-31T23:00:00.000Z");
    const requested = new Date("2026-10-22T23:00:00.000Z");
    expect(supplierPassLinkExpiry({ ...first, requested })).toEqual(requested);
    expect(supplierPassLinkExpiry({ ...first, firstLink: false, requested })).toEqual(requested);
  });

  it("keeps the pass's own date where the event gives none that is still to come", () => {
    const own = new Date("2026-11-20T23:00:00.000Z");
    const again = { requested: null, own, firstLink: false, eventLastMoment: null, now: NOW_DATE };
    expect(supplierPassLinkExpiry(again)).toEqual(own);
    // Eight days after the event: its week is over, and the pass was given longer.
    expect(supplierPassLinkExpiry({ ...again, eventLastMoment: EVENT_END, now: new Date("2026-11-01T09:00:00.000Z") })).toEqual(own);
    expect(supplierPassLinkExpiry({ ...again, own: null })).toBeNull();
  });
});

describe("supplier pass contracts", () => {
  it("accepts a fresh pass that replaces an earlier one, and nothing else on the link request", () => {
    expect(GenerateSupplierCoordinationShareTokenInputSchema.safeParse({ supersedesPackId: PACK_ID }).success).toBe(true);
    expect(GenerateSupplierCoordinationShareTokenInputSchema.safeParse({ supersedesPackId: "not-a-pack" }).success).toBe(false);
    expect(GenerateSupplierCoordinationShareTokenInputSchema.safeParse({ token: "chosen-by-client" }).success).toBe(false);
  });

  it("carries the plain words of the supplier page without system fields", () => {
    const details = SupplierPassDetailsSchema.parse({
      addressedTo: "Sam",
      eventStartsAt: NOW,
      eventEndsAt: null,
      rooms: ["Grand Hall"],
      venueAddress: "85 Glassford Street, Glasgow",
      venueTimeZone: "Europe/London",
      updatedAt: NOW,
      planChangedAt: null,
      changesForYou: { since: NOW, added: ["Aisle candles"], removed: [], changed: ["Table centrepieces"] },
      venueContact: { name: "Kerry Mackay", phone: null },
    });
    expect(details.rooms).toEqual(["Grand Hall"]);
    expect(SupplierPassDetailsSchema.safeParse({ ...details, tokenHash: HASH }).success).toBe(false);
  });

  it("describes a pass on the staff board with its stop date and who has read it", () => {
    const summary = SupplierPassSummarySchema.parse({
      id: PACK_ID,
      title: "Bloom & Co",
      supplierId: SUPPLIER_ID,
      supplierName: "Bloom & Co",
      contactName: "Sam",
      contactEmail: null,
      contactPhone: null,
      status: "acknowledged",
      live: true,
      createdAt: NOW,
      issuedAt: NOW,
      expiresAt: "2026-10-31T23:00:00.000Z",
      expiryAssumed: false,
      revokedAt: null,
      builtFromCompiledAt: NOW,
      planChangedAt: null,
      madeBy: { name: "Kerry Mackay", phone: "0141 496 0100" },
      items: [{ title: "Table centrepieces", arrivalWindow: "07:00-08:00" }],
      link: { tokenPrefix: "abcdefgh", createdAt: NOW, expiresAt: "2026-10-31T23:00:00.000Z", revokedAt: null, lastViewedAt: NOW },
      openedAt: NOW,
      acknowledgements: [{ status: "acknowledged", acknowledgedByName: "Sam", note: null, createdAt: NOW }],
    });
    expect(summary.live).toBe(true);
    // The board never carries a token or its hash.
    expect(SupplierPassSummarySchema.safeParse({ ...summary, tokenHash: HASH }).success).toBe(false);
    expect(SupplierPassBoardSchema.safeParse({
      eventId: EVENT_ID,
      venueName: "Trades Hall Glasgow",
      venueAddress: null,
      venueTimeZone: "Europe/London",
      eventStartsAt: NOW,
      eventLastMomentAt: NOW,
      rooms: [],
      defaultExpiresAt: null,
      latestExpiresAt: NOW,
      canIssue: false,
      handoff: null,
      issuer: null,
      scope: [],
      suppliers: [],
      passes: [summary],
    }).success).toBe(true);
  });
});
