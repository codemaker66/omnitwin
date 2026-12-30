import { describe, expect, it } from "vitest";
import {
  CreateProposalSchema,
  CreateQuoteSchema,
  findClaimInQuoteOrIncluded,
  findUnsupportedProposalClaim,
  guestsPricedFor,
  isProposalEditable,
  isValidProposalTransition,
  isValidQuoteTransition,
  MAX_MINOR_UNIT_AMOUNT,
  MAX_PROPOSAL_LAYOUT_ITEMS,
  MAX_PROPOSAL_ROOM_OUTLINE_POINTS,
  MinorUnitAmountSchema,
  ProposalFactsSchema,
  ProposalLayoutSnapshotSchema,
  PROPOSAL_STATUSES,
  PROPOSAL_STATUSES_REQUIRING_SENT_AT,
  PROPOSAL_UNSUPPORTED_CLAIM_PHRASES,
  PROPOSAL_VERSION_PAYLOAD_SCHEMA_VERSION,
  ProposalSchema,
  ProposalStatusHistoryEntrySchema,
  ProposalVersionContentSchema,
  ProposalVersionPayloadSchema,
  proposalVersionPayloadDigest,
  ProposalVersionSchema,
  QUOTE_STATUSES,
  QuoteLineItemSchema,
  QuoteSchema,
  QuoteSnapshotSchema,
  QuoteWithLineItemsSchema,
  VALID_PROPOSAL_TRANSITIONS,
  VALID_QUOTE_TRANSITIONS,
  type ProposalStatus,
  type ProposalVersionPayload,
  type QuoteStatus,
} from "../proposal.js";

const UUID_A = "11111111-1111-4111-8111-111111111111";
const UUID_B = "22222222-2222-4222-8222-222222222222";
const UUID_C = "33333333-3333-4333-8333-333333333333";
const UUID_D = "44444444-4444-4444-8444-444444444444";
const NOW = "2026-06-11T00:00:00.000Z";

describe("proposal status vocabulary", () => {
  it("has eight unique statuses", () => {
    expect(PROPOSAL_STATUSES).toHaveLength(8);
    expect(new Set(PROPOSAL_STATUSES).size).toBe(8);
  });

  it("declares a transition row for every status", () => {
    for (const status of PROPOSAL_STATUSES) {
      expect(VALID_PROPOSAL_TRANSITIONS[status]).toBeDefined();
    }
  });

  it("only ever transitions into known statuses", () => {
    const known = new Set<ProposalStatus>(PROPOSAL_STATUSES);
    for (const targets of Object.values(VALID_PROPOSAL_TRANSITIONS)) {
      for (const target of targets) {
        expect(known.has(target)).toBe(true);
      }
    }
  });

  it("permits the documented happy path", () => {
    expect(isValidProposalTransition("draft", "sent")).toBe(true);
    expect(isValidProposalTransition("sent", "accepted")).toBe(true);
    expect(isValidProposalTransition("sent", "changes_requested")).toBe(true);
    expect(isValidProposalTransition("changes_requested", "sent")).toBe(true);
    expect(isValidProposalTransition("accepted", "archived")).toBe(true);
  });

  it("rejects illegal jumps", () => {
    expect(isValidProposalTransition("draft", "accepted")).toBe(false);
    expect(isValidProposalTransition("accepted", "declined")).toBe(false);
    expect(isValidProposalTransition("archived", "draft")).toBe(false);
    expect(isValidProposalTransition("withdrawn", "sent")).toBe(false);
  });

  it("archived is the only status with no exits", () => {
    const terminal = PROPOSAL_STATUSES.filter(
      (status) => VALID_PROPOSAL_TRANSITIONS[status].length === 0,
    );
    expect(terminal).toEqual(["archived"]);
  });

  it("treats draft and changes_requested as editable", () => {
    const editable = PROPOSAL_STATUSES.filter(isProposalEditable);
    expect(editable).toEqual(["draft", "changes_requested"]);
  });

  it("statuses requiring sentAt are exactly the post-send lifecycle", () => {
    expect(PROPOSAL_STATUSES_REQUIRING_SENT_AT).toEqual([
      "sent",
      "changes_requested",
      "accepted",
      "declined",
      "expired",
    ]);
    for (const status of PROPOSAL_STATUSES_REQUIRING_SENT_AT) {
      expect(PROPOSAL_STATUSES).toContain(status);
    }
  });
});

describe("quote status vocabulary", () => {
  it("has six unique statuses with a transition row for each", () => {
    expect(QUOTE_STATUSES).toHaveLength(6);
    expect(new Set(QUOTE_STATUSES).size).toBe(6);
    for (const status of QUOTE_STATUSES) {
      expect(VALID_QUOTE_TRANSITIONS[status]).toBeDefined();
    }
  });

  it("permits draft→issued→accepted and rejects resurrection", () => {
    expect(isValidQuoteTransition("draft", "issued")).toBe(true);
    expect(isValidQuoteTransition("issued", "accepted")).toBe(true);
    expect(isValidQuoteTransition("issued", "superseded")).toBe(true);
    expect(isValidQuoteTransition("accepted", "draft")).toBe(false);
    expect(isValidQuoteTransition("superseded", "issued")).toBe(false);
  });

  it("all post-issue statuses are terminal", () => {
    const terminal = QUOTE_STATUSES.filter(
      (status: QuoteStatus) => VALID_QUOTE_TRANSITIONS[status].length === 0,
    );
    expect(terminal).toEqual(["accepted", "declined", "superseded", "expired"]);
  });
});

describe("MinorUnitAmountSchema — exact minor-unit money", () => {
  it("accepts zero and the £1,000,000 ceiling", () => {
    expect(MinorUnitAmountSchema.safeParse(0).success).toBe(true);
    expect(MinorUnitAmountSchema.safeParse(MAX_MINOR_UNIT_AMOUNT).success).toBe(true);
  });

  it("rejects negatives, fractions, and over-ceiling amounts", () => {
    expect(MinorUnitAmountSchema.safeParse(-1).success).toBe(false);
    expect(MinorUnitAmountSchema.safeParse(12.5).success).toBe(false);
    expect(MinorUnitAmountSchema.safeParse(MAX_MINOR_UNIT_AMOUNT + 1).success).toBe(false);
  });
});

function validLineItem(): Record<string, unknown> {
  return {
    id: UUID_A,
    quoteId: UUID_B,
    pricingRuleId: null,
    description: "Round table hire",
    quantity: 12,
    unitAmountMinor: 1250,
    lineTotalMinor: 15000,
    sortOrder: 0,
  };
}

describe("QuoteLineItemSchema", () => {
  it("accepts an exact line total (unit × quantity)", () => {
    expect(QuoteLineItemSchema.safeParse(validLineItem()).success).toBe(true);
  });

  it("rejects a drifted line total", () => {
    const result = QuoteLineItemSchema.safeParse({
      ...validLineItem(),
      lineTotalMinor: 15001,
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["lineTotalMinor"]);
    }
  });

  it("rejects zero quantity and fractional money", () => {
    expect(QuoteLineItemSchema.safeParse({ ...validLineItem(), quantity: 0 }).success).toBe(false);
    expect(
      QuoteLineItemSchema.safeParse({
        ...validLineItem(),
        unitAmountMinor: 12.5,
        lineTotalMinor: 150,
      }).success,
    ).toBe(false);
  });
});

function validQuote(): Record<string, unknown> {
  return {
    id: UUID_B,
    venueId: UUID_C,
    opportunityId: null,
    proposalId: null,
    enquiryId: null,
    spaceId: null,
    name: "Wedding package quote",
    status: "draft",
    currency: "GBP",
    subtotalMinor: 15000,
    totalMinor: 15000,
    validUntil: "2026-07-01",
    supersededByQuoteId: null,
    notes: null,
    createdBy: null,
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
  };
}

describe("QuoteSchema / QuoteWithLineItemsSchema", () => {
  it("accepts a valid quote row", () => {
    expect(QuoteSchema.safeParse(validQuote()).success).toBe(true);
  });

  it("rejects an unknown currency and a bad validUntil format", () => {
    expect(QuoteSchema.safeParse({ ...validQuote(), currency: "USD" }).success).toBe(false);
    expect(QuoteSchema.safeParse({ ...validQuote(), validUntil: "01/07/2026" }).success).toBe(false);
  });

  it("takes a valid-until date only when the calendar has it", () => {
    for (const impossible of ["2026-02-30", "2026-02-29", "2026-13-01", "2026-00-10"]) {
      expect(QuoteSchema.safeParse({ ...validQuote(), validUntil: impossible }).success, impossible).toBe(false);
    }
    expect(QuoteSchema.safeParse({ ...validQuote(), validUntil: "2028-02-29" }).success).toBe(true);
  });

  it("requires the subtotal to be the exact sum of line totals", () => {
    const ok = QuoteWithLineItemsSchema.safeParse({
      ...validQuote(),
      lineItems: [validLineItem()],
    });
    expect(ok.success).toBe(true);

    const drifted = QuoteWithLineItemsSchema.safeParse({
      ...validQuote(),
      subtotalMinor: 14999,
      lineItems: [validLineItem()],
    });
    expect(drifted.success).toBe(false);
    if (!drifted.success) {
      expect(drifted.error.issues[0]?.path).toEqual(["subtotalMinor"]);
    }
  });
});

describe("CreateQuoteSchema", () => {
  it("defaults currency to GBP and requires at least one line item", () => {
    const parsed = CreateQuoteSchema.parse({
      venueId: UUID_C,
      name: "Gala dinner quote",
      lineItems: [{ description: "Banquet chair", quantity: 100, unitAmountMinor: 350 }],
    });
    expect(parsed.currency).toBe("GBP");

    expect(
      CreateQuoteSchema.safeParse({
        venueId: UUID_C,
        name: "Empty quote",
        lineItems: [],
      }).success,
    ).toBe(false);
  });

  it("does not accept client-supplied totals", () => {
    const parsed = CreateQuoteSchema.parse({
      venueId: UUID_C,
      name: "Quote",
      subtotalMinor: 999999,
      lineItems: [{ description: "Stage deck", quantity: 1, unitAmountMinor: 20000 }],
    });
    expect("subtotalMinor" in parsed).toBe(false);
  });

  // The figures somebody read, held against the API's own (services/quote-money.ts).
  describe("with its VAT", () => {
    const line = { description: "Lunch", quantity: 40, unitAmountMinor: 1850 };
    const of20 = { ...line, vatTreatment: "standard" };
    const takes = (vat: unknown, ...lineItems: readonly unknown[]): boolean => CreateQuoteSchema.safeParse({ venueId: UUID_C, name: "Quote", lineItems, vat }).success;
    const figures = { vatMinor: 12_333, totalMinor: 74_000 };

    it.each(["included", "added"])("asks each line how it stands where the prices say %s", (basis) => {
      expect(takes({ basis, ...figures }, of20, { ...line, vatTreatment: "exempt" })).toBe(true);
      expect(takes({ basis, ...figures }, of20, line)).toBe(false);
      expect(takes({ basis, ...figures }, { ...line, vatTreatment: "20%" })).toBe(false);
    });

    it("lets no line say it where the quote does not, or the venue is not registered", () => {
      expect(takes(undefined, line)).toBe(true);
      expect(takes(undefined, line, of20)).toBe(false);
      expect(takes({ basis: "not_registered", vatMinor: 0, totalMinor: 74_000 }, line)).toBe(true);
      expect(takes({ basis: "not_registered", vatMinor: 0, totalMinor: 74_000 }, of20)).toBe(false);
    });

    it("takes the figures whole or not at all", () => {
      for (const half of [{ basis: "added" }, { basis: "added", vatMinor: 1 }, figures, { basis: "both", ...figures }, { basis: "added", vatMinor: 1.5, totalMinor: 2 }, { basis: "added", vatMinor: -1, totalMinor: 2 }]) {
        expect([half, takes(half, of20)]).toEqual([half, false]);
      }
    });
  });
});

function validPayload(): ProposalVersionPayload {
  return ProposalVersionPayloadSchema.parse({
    schemaVersion: PROPOSAL_VERSION_PAYLOAD_SCHEMA_VERSION,
    title: "Summer wedding — Grand Hall",
    clientMessage:
      "Planning-grade draft for your review. Human review required before anything is finalised.",
    configurationId: UUID_D,
    layoutRevision: 3,
    capacityNote:
      "Comfortable for around 120 guests at this layout style — planning estimate only, not a legal occupancy figure.",
    quote: {
      quoteId: null,
      currency: "GBP",
      lineItems: [
        { description: "Grand Hall hire", quantity: 1, unitAmountMinor: 250000, lineTotalMinor: 250000 },
        { description: "Round table", quantity: 12, unitAmountMinor: 1250, lineTotalMinor: 15000 },
      ],
      subtotalMinor: 265000,
      totalMinor: 265000,
    },
  });
}

describe("ProposalVersionPayloadSchema — claim guard", () => {
  it("accepts SAFE planning-grade wording", () => {
    expect(() => validPayload()).not.toThrow();
  });

  it("rejects every unsupported claim phrase in client-facing text", () => {
    for (const phrase of PROPOSAL_UNSUPPORTED_CLAIM_PHRASES) {
      const result = ProposalVersionPayloadSchema.safeParse({
        ...validPayload(),
        clientMessage: `This layout is ${phrase}.`,
      });
      expect(result.success).toBe(false);
    }
  });

  it("matches claim phrases case-insensitively and in capacityNote", () => {
    const result = ProposalVersionPayloadSchema.safeParse({
      ...validPayload(),
      capacityNote: "This room is Fire APPROVED for 200 guests.",
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["capacityNote"]);
    }
  });

  it("findUnsupportedProposalClaim returns the phrase or null", () => {
    expect(findUnsupportedProposalClaim("totally fine wording")).toBeNull();
    expect(findUnsupportedProposalClaim("it is Survey-Grade accurate")).toBe("survey-grade");
  });

  it("rejects an unknown schemaVersion and a snapshot with drifted subtotal", () => {
    expect(
      ProposalVersionPayloadSchema.safeParse({
        ...validPayload(),
        schemaVersion: "venviewer.proposal-version.v2",
      }).success,
    ).toBe(false);

    expect(
      QuoteSnapshotSchema.safeParse({
        quoteId: null,
        currency: "GBP",
        lineItems: [{ description: "Hire", quantity: 1, unitAmountMinor: 100, lineTotalMinor: 100 }],
        subtotalMinor: 101,
        totalMinor: 101,
      }).success,
    ).toBe(false);
  });
});

describe("the number a client guarantees, among a version's facts", () => {
  const FACTS = { eventDate: "2027-06-05", guestCount: 160, occasion: "wedding", roomName: "Grand Hall", roomSlug: "grand-hall" };

  it("is left out while nobody has said, so a version saved before it was kept reads, and hashes, as it did", () => {
    const older = { ...validPayload(), facts: FACTS };
    const read = ProposalVersionPayloadSchema.parse(older);
    expect(read.facts).toEqual(FACTS);
    expect(Object.keys(read.facts ?? {})).not.toContain("guestsGuaranteed");
    expect(proposalVersionPayloadDigest(read)).toBe(proposalVersionPayloadDigest(older));
  });

  it("is kept beside the number expected, and is part of what the version's hash covers", () => {
    const given = ProposalVersionPayloadSchema.parse({ ...validPayload(), facts: { ...FACTS, guestsGuaranteed: 140 } });
    expect(given.facts).toEqual({ ...FACTS, guestsGuaranteed: 140 });
    expect(proposalVersionPayloadDigest(given)).not.toBe(proposalVersionPayloadDigest({ ...validPayload(), facts: FACTS }));
  });

  it("is a whole number of people from one: none said is no number, never nought", () => {
    for (const wrong of [0, -1, 12.5, null, "140"]) {
      expect(ProposalFactsSchema.safeParse({ ...FACTS, guestsGuaranteed: wrong }).success, String(wrong)).toBe(false);
    }
  });

  it("is what a price goes by once given, above or below the number expected, which it goes by until then", () => {
    expect(guestsPricedFor({ guestCount: 160 })).toBe(160);
    expect(guestsPricedFor({ guestCount: 160, guestsGuaranteed: 140 })).toBe(140);
    expect(guestsPricedFor({ guestCount: 160, guestsGuaranteed: 190 })).toBe(190);
    expect(guestsPricedFor({ guestCount: null, guestsGuaranteed: 140 })).toBe(140);
    expect(guestsPricedFor({ guestCount: null })).toBeNull();
  });
});

describe("proposalVersionPayloadDigest", () => {
  it("produces a stable 64-hex digest", () => {
    const digest = proposalVersionPayloadDigest(validPayload());
    expect(digest).toMatch(/^[a-f0-9]{64}$/);
    expect(proposalVersionPayloadDigest(validPayload())).toBe(digest);
  });

  it("changes when the payload changes", () => {
    const base = proposalVersionPayloadDigest(validPayload());
    const changed = proposalVersionPayloadDigest({
      ...validPayload(),
      title: "Winter wedding — Grand Hall",
    });
    expect(changed).not.toBe(base);
  });

  it("is independent of object key insertion order", () => {
    const payload = validPayload();
    const reorderedEntries = Object.entries(payload).reverse();
    const reordered = ProposalVersionPayloadSchema.parse(
      Object.fromEntries(reorderedEntries),
    );
    expect(proposalVersionPayloadDigest(reordered)).toBe(proposalVersionPayloadDigest(payload));
  });

  it("covers the layout snapshot in the immutable digest", () => {
    const base = proposalVersionPayloadDigest(validPayload());
    const withSnapshot = proposalVersionPayloadDigest({
      ...validPayload(),
      layoutSnapshot: {
        roomWidthM: 20,
        roomLengthM: 10,
        items: [{ shape: "round", kind: "table", xM: 4, zM: 3, widthM: 1.8, depthM: 1.8, rotationDeg: 0 }],
      },
    });
    expect(withSnapshot).not.toBe(base);
  });
});

describe("ProposalLayoutSnapshotSchema (T-427 phase 7)", () => {
  function validSnapshot(): unknown {
    return {
      roomWidthM: 20,
      roomLengthM: 10,
      items: [
        { shape: "round", kind: "table", xM: 4, zM: 3, widthM: 1.8, depthM: 1.8, rotationDeg: 0 },
        { shape: "rect", kind: "chair", xM: 4, zM: 4.5, widthM: 0.45, depthM: 0.45, rotationDeg: 90 },
      ],
    };
  }

  it("accepts a valid client-safe snapshot", () => {
    expect(ProposalLayoutSnapshotSchema.safeParse(validSnapshot()).success).toBe(true);
  });

  it("rejects non-positive room dimensions and negative coordinates", () => {
    expect(ProposalLayoutSnapshotSchema.safeParse({ ...(validSnapshot() as object), roomWidthM: 0 }).success).toBe(false);
    expect(
      ProposalLayoutSnapshotSchema.safeParse({
        roomWidthM: 20,
        roomLengthM: 10,
        items: [{ shape: "rect", kind: "chair", xM: -1, zM: 3, widthM: 0.45, depthM: 0.45, rotationDeg: 0 }],
      }).success,
    ).toBe(false);
  });

  it("rejects unknown shapes/kinds and over-cap item arrays", () => {
    expect(
      ProposalLayoutSnapshotSchema.safeParse({
        roomWidthM: 20,
        roomLengthM: 10,
        items: [{ shape: "triangle", kind: "table", xM: 1, zM: 1, widthM: 1, depthM: 1, rotationDeg: 0 }],
      }).success,
    ).toBe(false);

    const tooMany = {
      roomWidthM: 20,
      roomLengthM: 10,
      items: Array.from({ length: MAX_PROPOSAL_LAYOUT_ITEMS + 1 }, () => ({
        shape: "rect", kind: "chair", xM: 1, zM: 1, widthM: 0.45, depthM: 0.45, rotationDeg: 0,
      })),
    };
    expect(ProposalLayoutSnapshotSchema.safeParse(tooMany).success).toBe(false);
  });

  it("keeps the room's corners and the count of pieces left out, and reads a version saved without either", () => {
    const corners = [{ xM: 0, zM: 0 }, { xM: 20, zM: 0 }, { xM: 20, zM: 4 }, { xM: 0, zM: 10 }];
    const whole = { ...(validSnapshot() as object), outline: corners, itemsOmitted: 12 };
    expect(ProposalLayoutSnapshotSchema.parse(whole)).toEqual(whole);
    const older = ProposalLayoutSnapshotSchema.parse(validSnapshot());
    expect("outline" in older).toBe(false);
    expect("itemsOmitted" in older).toBe(false);

    const refused = [
      { outline: corners.slice(0, 2) },
      { outline: Array.from({ length: MAX_PROPOSAL_ROOM_OUTLINE_POINTS + 1 }, (_, at) => ({ xM: at, zM: 0 })) },
      { outline: [...corners, { xM: -1, zM: 0 }] },
      { itemsOmitted: -1 },
      { itemsOmitted: 1.5 },
    ];
    for (const part of refused) {
      expect(ProposalLayoutSnapshotSchema.safeParse({ ...(validSnapshot() as object), ...part }).success, JSON.stringify(part).slice(0, 80)).toBe(false);
    }
  });
});

describe("ProposalVersionContentSchema: a version as it is written", () => {
  const content = (change: Record<string, unknown> = {}): Record<string, unknown> => ({
    schemaVersion: PROPOSAL_VERSION_PAYLOAD_SCHEMA_VERSION, title: "Crawford wedding", clientMessage: null,
    configurationId: null, layoutRevision: null, capacityNote: null, packageSummary: ["Linen"],
    quote: { quoteId: null, currency: "GBP", subtotalMinor: 100, totalMinor: 100,
      lineItems: [{ description: "Staging", quantity: 1, unitAmountMinor: 100, lineTotalMinor: 100 }] },
    ...change,
  });
  const claiming = (description: string): Record<string, unknown> => content({
    quote: { quoteId: null, currency: "GBP", subtotalMinor: 200, totalMinor: 200, lineItems: [
      { description: "Staging", quantity: 1, unitAmountMinor: 100, lineTotalMinor: 100 },
      { description, quantity: 1, unitAmountMinor: 100, lineTotalMinor: 100 },
    ] },
  });

  it("refuses an unsupported claim in a quote line or in what is included, naming the place", () => {
    for (const phrase of PROPOSAL_UNSUPPORTED_CLAIM_PHRASES) {
      const line = ProposalVersionContentSchema.safeParse(claiming(`Hall, ${phrase.toUpperCase()}`));
      expect(line.success, phrase).toBe(false);
      expect(line.error?.issues.map((issue) => issue.path)).toEqual([["quote", "lineItems", 1, "description"]]);
      const included = ProposalVersionContentSchema.safeParse(content({ packageSummary: ["Linen", phrase] }));
      expect(included.error?.issues.map((issue) => issue.path)).toEqual([["packageSummary", 1]]);
    }
    expect(ProposalVersionContentSchema.safeParse(content()).success).toBe(true);
    expect(ProposalVersionContentSchema.safeParse(content({ quote: null, packageSummary: [] })).success).toBe(true);
  });

  it("still reads a version stored before those texts were checked, so its client can open, sign and pay", () => {
    const stored = ProposalVersionPayloadSchema.safeParse(claiming("Certified safe staging"));
    expect(stored.success).toBe(true);
    if (stored.success) {
      expect(findClaimInQuoteOrIncluded(stored.data)).toEqual({ path: ["quote", "lineItems", 1, "description"], claim: "certified safe" });
    }
  });
});

describe("ProposalSchema / ProposalVersionSchema / history", () => {
  const proposal = {
    id: UUID_A,
    venueId: UUID_C,
    opportunityId: null,
    enquiryId: null,
    configurationId: UUID_D,
    title: "Summer wedding proposal",
    status: "draft",
    currentVersion: 0,
    shareCode: null,
    sentAt: null,
    createdBy: UUID_B,
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
  };

  it("accepts a valid proposal row and rejects malformed fields", () => {
    expect(ProposalSchema.safeParse(proposal).success).toBe(true);
    expect(ProposalSchema.safeParse({ ...proposal, shareCode: "ab" }).success).toBe(false);
    expect(ProposalSchema.safeParse({ ...proposal, currentVersion: -1 }).success).toBe(false);
    expect(ProposalSchema.safeParse({ ...proposal, status: "approved" }).success).toBe(false);
  });

  it("accepts a valid CreateProposal input and rejects an empty title", () => {
    expect(
      CreateProposalSchema.safeParse({ venueId: UUID_C, title: "New proposal" }).success,
    ).toBe(true);
    expect(CreateProposalSchema.safeParse({ venueId: UUID_C, title: "" }).success).toBe(false);
  });

  it("requires a positive version and a lowercase 64-hex source hash", () => {
    const version = {
      id: UUID_B,
      proposalId: UUID_A,
      version: 1,
      payload: validPayload(),
      sourceHash: proposalVersionPayloadDigest(validPayload()),
      createdBy: null,
      createdAt: NOW,
    };
    expect(ProposalVersionSchema.safeParse(version).success).toBe(true);
    expect(ProposalVersionSchema.safeParse({ ...version, version: 0 }).success).toBe(false);
    expect(
      ProposalVersionSchema.safeParse({
        ...version,
        sourceHash: version.sourceHash.toUpperCase(),
      }).success,
    ).toBe(false);
  });

  it("accepts a valid status-history entry and rejects unknown statuses", () => {
    const entry = {
      id: UUID_D,
      proposalId: UUID_A,
      fromStatus: "draft",
      toStatus: "sent",
      changedBy: null,
      note: "Sent to client after internal review.",
      createdAt: NOW,
    };
    expect(ProposalStatusHistoryEntrySchema.safeParse(entry).success).toBe(true);
    expect(
      ProposalStatusHistoryEntrySchema.safeParse({ ...entry, toStatus: "emailed" }).success,
    ).toBe(false);
  });
});
