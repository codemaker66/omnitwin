import { describe, expect, it } from "vitest";
import { ContractDocumentSchema, contractDocumentDigest, sameContractContent, type ContractDocument } from "../contracts.js";
import {
  ProposalVersionPayloadSchema, QuoteSnapshotSchema, proposalVersionPayloadDigest, type ProposalVersionPayload, type QuoteSnapshot,
} from "../proposal.js";

// ---------------------------------------------------------------------------
// A quote that says what of it is VAT, and every quote that does not.
//
// A stored version is known by the hash of what it holds, and a client's
// signature by the hash of the contract. So a quote from before VAT could be
// said must read exactly as it did, and one that says it must keep it whole:
// a reader that dropped it would show another contract than the one signed.
// Prices are made up.
// ---------------------------------------------------------------------------

type Line = QuoteSnapshot["lineItems"][number];
type LineVat = NonNullable<Line["vat"]>;

const NONE: LineVat = { treatment: "exempt", rateBasisPoints: 0, vatMinor: 0 };
const twenty = (vatMinor: number): LineVat => ({ treatment: "standard", rateBasisPoints: 2000, vatMinor });
const line = (description: string, quantity: number, unitAmountMinor: number, vat?: LineVat): Line => ({
  description, quantity, unitAmountMinor, lineTotalMinor: quantity * unitAmountMinor, ...(vat === undefined ? {} : { vat }),
});

/** Prices with VAT in them: £1,330.00, of which £146.66 is VAT. */
const INCLUDED: QuoteSnapshot = {
  quoteId: null, currency: "GBP",
  lineItems: [line("Meeting room", 1, 45_000, NONE), line("Lunch", 40, 1_850, twenty(12_333)), line("Technician", 4, 3_500, twenty(2_333))],
  subtotalMinor: 133_000, totalMinor: 133_000, vat: { basis: "included", vatMinor: 14_666 },
};
/** The same lines written before VAT: £1,330.00 and £176.00 on it. */
const ADDED: QuoteSnapshot = {
  ...INCLUDED, lineItems: [line("Meeting room", 1, 45_000, NONE), line("Lunch", 40, 1_850, twenty(14_800)), line("Technician", 4, 3_500, twenty(2_800))],
  totalMinor: 150_600, vat: { basis: "added", vatMinor: 17_600 },
};
const UNSTATED: QuoteSnapshot = {
  quoteId: null, currency: "GBP",
  lineItems: [line("Grand Hall hire", 1, 250_000), line("Dinner", 110, 6_500)],
  subtotalMinor: 965_000, totalMinor: 965_000,
};
const NOT_REGISTERED: QuoteSnapshot = { ...UNSTATED, vat: { basis: "not_registered", vatMinor: 0 } };

function refusals(quote: unknown): readonly string[] {
  const read = QuoteSnapshotSchema.safeParse(quote);
  return read.success ? [] : read.error.issues.map((issue) => issue.path.map(String).join("."));
}

describe("a quote that says what of it is VAT", () => {
  it("reads back whole, with VAT in its prices, added to them, or charged by nobody", () => {
    for (const quote of [INCLUDED, ADDED, NOT_REGISTERED]) expect(QuoteSnapshotSchema.parse(quote)).toEqual(quote);
  });

  it("says it on every line or on none", () => {
    const bare = line("Lunch", 40, 1_850);
    expect(refusals({ ...INCLUDED, lineItems: [INCLUDED.lineItems[0], bare, INCLUDED.lineItems[2]] })).toContain("lineItems.1.vat");
    expect(refusals({ ...UNSTATED, lineItems: [line("Grand Hall hire", 1, 250_000, twenty(41_667)), UNSTATED.lineItems[1]] })).toEqual(["lineItems.0.vat"]);
    expect(refusals({ ...NOT_REGISTERED, lineItems: [line("Grand Hall hire", 1, 250_000, NONE), UNSTATED.lineItems[1]] })).toContain("lineItems.0.vat");
  });

  it("comes to the exact sum of its lines' VAT", () => {
    expect(refusals({ ...INCLUDED, vat: { basis: "included", vatMinor: 14_667 } })).toEqual(["vat.vatMinor"]);
    expect(refusals({ ...NOT_REGISTERED, vat: { basis: "not_registered", vatMinor: 1 } })).toEqual(["vat.vatMinor"]);
  });

  it("has a total that is what the client pays: the lines, and the VAT where it is added to them", () => {
    expect(refusals({ ...ADDED, totalMinor: ADDED.subtotalMinor })).toEqual(["totalMinor"]);
    expect(refusals({ ...INCLUDED, totalMinor: 147_666 })).toEqual(["totalMinor"]);
    expect(refusals({ ...NOT_REGISTERED, totalMinor: 965_001 })).toEqual(["totalMinor"]);
  });

  it("asks a rate of a line that carries VAT, and takes none from one that does not", () => {
    const only = (vat: LineVat, inside: number): unknown => ({
      quoteId: null, currency: "GBP", lineItems: [line("Hire", 1, 10_000, vat)], subtotalMinor: 10_000, totalMinor: 10_000, vat: { basis: "included", vatMinor: inside },
    });
    expect(refusals(only({ treatment: "standard", rateBasisPoints: 0, vatMinor: 0 }, 0))).toEqual(["lineItems.0.vat.rateBasisPoints"]);
    for (const treatment of ["zero", "exempt", "outside"] as const) {
      expect(refusals(only({ treatment, rateBasisPoints: 0, vatMinor: 0 }, 0))).toEqual([]);
      expect(refusals(only({ treatment, rateBasisPoints: 2000, vatMinor: 0 }, 0))).toEqual(["lineItems.0.vat.vatMinor"]);
      expect(refusals(only({ treatment, rateBasisPoints: 0, vatMinor: 1 }, 1))).toEqual(["lineItems.0.vat.vatMinor"]);
    }
    expect(refusals(only(twenty(10_001), 10_001))).toEqual(["lineItems.0.vat"]);
  });

  it("has no line whose VAT is more than the line, on top of it either: a free one has none", () => {
    const onTop = (unitAmountMinor: number, vatMinor: number): unknown => ({
      quoteId: null, currency: "GBP", lineItems: [line("Hire", 1, unitAmountMinor, twenty(vatMinor))],
      subtotalMinor: unitAmountMinor, totalMinor: unitAmountMinor + vatMinor, vat: { basis: "added", vatMinor },
    });
    expect(refusals(onTop(100_000, 50_000_000))).toContain("lineItems.0.vat");
    expect(refusals(onTop(0, 5_000))).toEqual(["lineItems.0.vat"]);
    expect(refusals(onTop(0, 0))).toEqual([]);
    expect(refusals(onTop(100_000, 20_000))).toEqual([]);
  });

  it("still opens where a line was rounded another way: what was accepted is not worked out again", () => {
    const otherwise = { ...INCLUDED, lineItems: [INCLUDED.lineItems[0], line("Lunch", 40, 1_850, twenty(12_334)), INCLUDED.lineItems[2]], vat: { basis: "included", vatMinor: 14_667 } };
    expect(refusals(otherwise)).toEqual([]);
  });

  it("is not read at all where it uses a word this release does not know, rather than shown as if nothing were said", () => {
    expect(refusals({ ...INCLUDED, vat: { basis: "margin", vatMinor: 14_666 } })).toEqual(["vat.basis"]);
    expect(refusals({ ...INCLUDED, lineItems: [{ ...INCLUDED.lineItems[0], vat: { ...NONE, treatment: "margin" } }, INCLUDED.lineItems[1], INCLUDED.lineItems[2]] }))
      .toEqual(["lineItems.0.vat.treatment"]);
  });

  it("leaves an older quote alone whose total was never held to its lines", () => {
    expect(refusals({ ...UNSTATED, totalMinor: 900_000 })).toEqual([]);
  });
});

const FACTS = { eventDate: "2027-09-18", guestCount: 126, occasion: "gala", roomName: "Grand Hall", roomSlug: "grand-hall" };
const PLAIN = {
  schemaVersion: "venviewer.proposal-version.v1", title: "Autumn gala", clientMessage: null, configurationId: null, layoutRevision: null, capacityNote: null, quote: null,
};
const PRICED = { ...PLAIN, clientMessage: "For your gala on 18 September.", quote: UNSTATED, facts: FACTS };
const COUNTED = { ...PRICED, facts: { ...FACTS, guestsGuaranteed: 110 } };
const CONTRACT = {
  schemaVersion: "venviewer.contract.v1", contractVersion: 2, preparedAt: "2027-03-01T09:30:00.000Z",
  venue: { name: "Trades Hall Glasgow", address: "85 Glassford Street, Glasgow G1 1UH" }, client: { name: "Ada Client", email: "ada@example.test" },
  proposal: { title: "Autumn gala", version: 3, versionHash: "b".repeat(64) }, event: COUNTED.facts, quote: UNSTATED, terms: "1. The deposit is a quarter of the hire fee.",
};

describe("what was stored before a quote could say its VAT", () => {
  // Worked out from the documents' own JSON, outside this package, before the
  // quote's shape gained anything: never to be renewed from what this prints.
  it.each([
    ["a version with no quote", PLAIN, "7c7d3a056bc4da8ad10f9630597599a6d8d2ad3d44130b7dceaac19f5f2d9a25"],
    ["one with a quote", PRICED, "e902c6e90a29d9f622f6efb3257c93ef561f294c6d3462010d33b3c3c34f5c54"],
    ["one with guests guaranteed", COUNTED, "9c4ae08f4b5e006e85d7ac0f91cf88d5590debde133211b5ae7b1f8d21f954c7"],
  ])("keeps the hash it has: %s", (_which, stored, hash) => {
    const read = ProposalVersionPayloadSchema.parse(stored);
    expect(read).toEqual(stored);
    expect(proposalVersionPayloadDigest(read)).toBe(hash);
  });

  it("keeps the hash a contract was signed under", () => {
    const read = ContractDocumentSchema.parse(CONTRACT);
    expect(contractDocumentDigest(read)).toBe("cfb9a41a30f239e3f192e6ae92c81ebd3917a448466968bff141ddddb365aa99");
  });
});

/** A quote as a release that never heard of VAT reads it: every word of it dropped. */
function withoutVat(quote: QuoteSnapshot): QuoteSnapshot {
  const { vat: _quoteVat, lineItems, ...rest } = quote;
  return { ...rest, lineItems: lineItems.map(({ vat: _lineVat, ...item }) => item) };
}

describe("a stored version and a contract that say their VAT", () => {
  it("are covered by the hash, VAT and all, through the schema and back", () => {
    const payload: ProposalVersionPayload = ProposalVersionPayloadSchema.parse({ ...PRICED, quote: ADDED });
    expect(payload.quote).toEqual(ADDED);
    expect(proposalVersionPayloadDigest(payload)).toBe(proposalVersionPayloadDigest(ProposalVersionPayloadSchema.parse(JSON.parse(JSON.stringify(payload)))));
    const document: ContractDocument = ContractDocumentSchema.parse({ ...CONTRACT, quote: ADDED });
    const hash = contractDocumentDigest(document);
    expect(contractDocumentDigest(ContractDocumentSchema.parse(JSON.parse(JSON.stringify(document))))).toBe(hash);
    // Why a release that cannot read VAT may not follow one that has written
    // it: it would find the contract changed since it was signed.
    expect(contractDocumentDigest({ ...document, quote: withoutVat(ADDED) })).not.toBe(hash);
  });

  it("are not the same contract as one that says it otherwise", () => {
    const document = ContractDocumentSchema.parse({ ...CONTRACT, quote: INCLUDED });
    expect(sameContractContent(document, { ...document, contractVersion: 3 })).toBe(true);
    expect(sameContractContent(document, { ...document, quote: withoutVat(INCLUDED) })).toBe(false);
  });
});
