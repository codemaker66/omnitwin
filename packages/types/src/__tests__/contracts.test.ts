import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  CONTRACT_CONSENT_STATEMENT,
  CONTRACT_DOCUMENT_DIGEST_DOMAIN_PREFIX,
  CONTRACT_DOCUMENT_SCHEMA_VERSION,
  ClientContractViewSchema,
  ContractDocumentSchema,
  ContractSignatureRecordSchema,
  MAX_CONTRACT_TERMS_LENGTH,
  MAX_SIGNATURE_USER_AGENT_LENGTH,
  MAX_SIGNER_NAME_LENGTH,
  PrepareContractSchema,
  SignContractSchema,
  StaffContractVersionSchema,
  StaffContractViewSchema,
  contractDocumentDigest,
  sameContractContent,
  type ContractDocument,
} from "../contracts.js";

// ---------------------------------------------------------------------------
// The contract a client signs, and the record their signature keeps.
//
// A signature is evidence only while the document it was given to can be
// shown to be the one signed: the hash is taken of the document's stable
// JSON under a fixed domain, and the words the client ticked are kept as
// they were. These tests hold each rule of the module still, so a change to
// any of them (a word of the statement, the hash's domain, a limit, a field
// let through) fails here before it can reach a signed record.
// ---------------------------------------------------------------------------

const HASH = "b".repeat(64);

const DOCUMENT: ContractDocument = {
  schemaVersion: "venviewer.contract.v1",
  contractVersion: 2,
  preparedAt: "2027-03-01T09:30:00.000Z",
  venue: { name: "Trades Hall Glasgow", address: "85 Glassford Street, Glasgow G1 1UH" },
  client: { name: "Ada Client", email: "ada@example.test" },
  proposal: { title: "Autumn gala — dinner and dance", version: 3, versionHash: HASH },
  event: { eventDate: "2027-09-18", guestCount: 180, occasion: "gala", roomName: "Grand Hall", roomSlug: "grand-hall" },
  quote: {
    quoteId: null, currency: "GBP",
    lineItems: [{ description: "Grand Hall hire", quantity: 1, unitAmountMinor: 250_000, lineTotalMinor: 250_000 }],
    subtotalMinor: 250_000, totalMinor: 250_000,
  },
  terms: "1. The deposit is £625, a quarter of the hire fee.\n2. The balance is due 28 days before the event.",
};

/** The document's JSON with every object's keys in sorted order, written
 *  here independently of the module, as any verifier outside it would. */
function sortedJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(sortedJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${sortedJson(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** The same object with its keys in reverse order, at every depth. */
function reversedKeys<T>(value: T): T {
  if (Array.isArray(value)) return value.map(reversedKeys) as T;
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).reverse().map(([key, inner]) => [key, reversedKeys(inner)])) as T;
  }
  return value;
}

function refusal(result: { success: boolean; error?: { issues: readonly { path: PropertyKey[]; message: string }[] } }): readonly string[] {
  return result.success ? [] : (result.error?.issues ?? []).map((issue) => `${issue.path.map(String).join(".")}: ${issue.message}`);
}

describe("the identity a contract is signed under", () => {
  it("names the document's form and the domain of its hash exactly, so every stored hash can be checked again", () => {
    expect(CONTRACT_DOCUMENT_SCHEMA_VERSION).toBe("venviewer.contract.v1");
    expect(CONTRACT_DOCUMENT_DIGEST_DOMAIN_PREFIX).toBe("venviewer.contract.v1:");
  });

  it("keeps the statement a client ticks to sign word for word", () => {
    expect(CONTRACT_CONSENT_STATEMENT).toBe(
      "I have read this contract and agree to its terms. I understand that typing my name and pressing Sign is my electronic signature, and that it binds me as my handwritten signature would.",
    );
  });

  it("holds its limits: 20,000 characters of terms, 200 of a signer's name, 512 of a browser's description", () => {
    expect(MAX_CONTRACT_TERMS_LENGTH).toBe(20_000);
    expect(MAX_SIGNER_NAME_LENGTH).toBe(200);
    expect(MAX_SIGNATURE_USER_AGENT_LENGTH).toBe(512);
  });
});

describe("the hash of a contract document", () => {
  it("is the SHA-256 of the domain and the document's sorted JSON, as any outside check would work it", () => {
    const outside = createHash("sha256").update(`venviewer.contract.v1:${sortedJson(DOCUMENT)}`, "utf8").digest("hex");
    expect(contractDocumentDigest(DOCUMENT)).toBe(outside);
    expect(contractDocumentDigest(DOCUMENT)).toBe("bf0da3ade70bb86c5c993537151c70e32f0feccfddb38b3ed2f2e837e600f314");
  });

  it("is the same whatever order the document's fields were written in", () => {
    const reordered = reversedKeys(DOCUMENT);
    expect(Object.keys(reordered)).toEqual(Object.keys(DOCUMENT).reverse());
    expect(contractDocumentDigest(reordered)).toBe(contractDocumentDigest(DOCUMENT));
  });

  it("is unmoved by reading a document from before a number could be guaranteed, and covers one that names it", () => {
    const read = ContractDocumentSchema.parse(DOCUMENT);
    expect(read).toEqual(DOCUMENT);
    expect(contractDocumentDigest(read)).toBe(contractDocumentDigest(DOCUMENT));
    const named = ContractDocumentSchema.parse({ ...DOCUMENT, event: { ...DOCUMENT.event, guestsGuaranteed: 150 } });
    expect(named.event.guestsGuaranteed).toBe(150);
    expect(contractDocumentDigest(named)).not.toBe(contractDocumentDigest(DOCUMENT));
  });

  it("changes with any word, figure or name in the document", () => {
    const changed: readonly ContractDocument[] = [
      { ...DOCUMENT, terms: `${DOCUMENT.terms} ` },
      { ...DOCUMENT, contractVersion: 3 },
      { ...DOCUMENT, preparedAt: "2027-03-01T09:30:01.000Z" },
      { ...DOCUMENT, client: { ...DOCUMENT.client, email: "ada@example.org" } },
      { ...DOCUMENT, proposal: { ...DOCUMENT.proposal, versionHash: "c".repeat(64) } },
      { ...DOCUMENT, event: { ...DOCUMENT.event, guestCount: 181 } },
      { ...DOCUMENT, quote: null },
    ];
    const digests = new Set([DOCUMENT, ...changed].map(contractDocumentDigest));
    expect(digests.size).toBe(changed.length + 1);
  });
});

describe("whether two versions say the same thing", () => {
  it("looks past the version's number and the moment it was prepared", () => {
    expect(sameContractContent(DOCUMENT, { ...DOCUMENT, contractVersion: 7, preparedAt: "2027-04-02T12:00:00.000+01:00" })).toBe(true);
    expect(sameContractContent(DOCUMENT, reversedKeys(DOCUMENT))).toBe(true);
  });

  it("sees a change to the terms, the price, the client or the event", () => {
    expect(sameContractContent(DOCUMENT, { ...DOCUMENT, terms: "1. The deposit is £700." })).toBe(false);
    expect(sameContractContent(DOCUMENT, { ...DOCUMENT, quote: null })).toBe(false);
    expect(sameContractContent(DOCUMENT, { ...DOCUMENT, client: { ...DOCUMENT.client, name: "Ada Clients" } })).toBe(false);
    expect(sameContractContent(DOCUMENT, { ...DOCUMENT, event: { ...DOCUMENT.event, eventDate: "2027-09-19" } })).toBe(false);
  });
});

describe("a contract document", () => {
  it("reads a whole document", () => {
    expect(refusal(ContractDocumentSchema.safeParse(DOCUMENT))).toEqual([]);
    expect(ContractDocumentSchema.safeParse({ ...DOCUMENT, preparedAt: "2027-03-01T10:30:00+01:00" }).success).toBe(true);
  });

  it("refuses any field it does not know, at the top or inside the venue, the client or the proposal", () => {
    for (const extra of [
      { ...DOCUMENT, signedBy: "Ada Client" },
      { ...DOCUMENT, venue: { ...DOCUMENT.venue, phone: "0141 552 2911" } },
      { ...DOCUMENT, client: { ...DOCUMENT.client, phone: "07700 900000" } },
      { ...DOCUMENT, proposal: { ...DOCUMENT.proposal, status: "accepted" } },
    ]) {
      expect(ContractDocumentSchema.safeParse(extra).success, JSON.stringify(extra).slice(0, 80)).toBe(false);
    }
  });

  it("refuses another form, a version that is not a whole number from one, and a moment without its offset", () => {
    for (const bad of [
      { ...DOCUMENT, schemaVersion: "venviewer.contract.v2" },
      { ...DOCUMENT, contractVersion: 0 },
      { ...DOCUMENT, contractVersion: 1.5 },
      { ...DOCUMENT, preparedAt: "2027-03-01T09:30:00" },
      { ...DOCUMENT, preparedAt: "2027-03-01" },
      { ...DOCUMENT, proposal: { ...DOCUMENT.proposal, version: 0 } },
    ]) {
      expect(ContractDocumentSchema.safeParse(bad).success, JSON.stringify(bad).slice(0, 120)).toBe(false);
    }
  });

  it("takes a proposal hash only as 64 lowercase hex characters", () => {
    const withHash = (versionHash: string) => ContractDocumentSchema.safeParse({ ...DOCUMENT, proposal: { ...DOCUMENT.proposal, versionHash } });
    expect(withHash("0123456789abcdef".repeat(4)).success).toBe(true);
    expect(refusal(withHash("B".repeat(64)))).toEqual(["proposal.versionHash: Hash must be 64 lowercase hex characters"]);
    expect(withHash("b".repeat(63)).success).toBe(false);
    expect(withHash("b".repeat(65)).success).toBe(false);
    expect(withHash(`${"b".repeat(63)}g`).success).toBe(false);
  });

  it("holds the venue, the client and the terms to their lengths", () => {
    const parses = (document: unknown) => ContractDocumentSchema.safeParse(document).success;
    expect(parses({ ...DOCUMENT, venue: { ...DOCUMENT.venue, name: "v".repeat(200) } })).toBe(true);
    expect(parses({ ...DOCUMENT, venue: { ...DOCUMENT.venue, name: "v".repeat(201) } })).toBe(false);
    expect(parses({ ...DOCUMENT, venue: { ...DOCUMENT.venue, name: "" } })).toBe(false);
    expect(parses({ ...DOCUMENT, venue: { ...DOCUMENT.venue, address: "a".repeat(500) } })).toBe(true);
    expect(parses({ ...DOCUMENT, venue: { ...DOCUMENT.venue, address: "a".repeat(501) } })).toBe(false);
    expect(parses({ ...DOCUMENT, client: { ...DOCUMENT.client, name: "" } })).toBe(false);
    expect(parses({ ...DOCUMENT, client: { ...DOCUMENT.client, email: "not an email" } })).toBe(false);
    // None on record is said as none, never left out: the document always says which.
    expect(parses({ ...DOCUMENT, client: { ...DOCUMENT.client, email: null } })).toBe(true);
    expect(parses({ ...DOCUMENT, client: { name: "Ada Client" } })).toBe(false);
    expect(parses({ ...DOCUMENT, proposal: { ...DOCUMENT.proposal, title: "t".repeat(201) } })).toBe(false);
    expect(parses({ ...DOCUMENT, terms: "t".repeat(MAX_CONTRACT_TERMS_LENGTH) })).toBe(true);
    expect(parses({ ...DOCUMENT, terms: "t".repeat(MAX_CONTRACT_TERMS_LENGTH + 1) })).toBe(false);
    expect(parses({ ...DOCUMENT, terms: "" })).toBe(false);
  });
});

describe("preparing a version", () => {
  it("keeps the terms without the space around them", () => {
    expect(PrepareContractSchema.parse({ terms: "  1. Terms as agreed.\n", version: 3 })).toEqual({ terms: "1. Terms as agreed.", version: 3 });
  });

  it("refuses terms that are empty, too long, or hold a character the database cannot store, in plain words", () => {
    expect(PrepareContractSchema.safeParse({ terms: "   ", version: 1 }).success).toBe(false);
    expect(PrepareContractSchema.safeParse({ terms: "t".repeat(MAX_CONTRACT_TERMS_LENGTH), version: 1 }).success).toBe(true);
    expect(PrepareContractSchema.safeParse({ terms: "t".repeat(MAX_CONTRACT_TERMS_LENGTH + 1), version: 1 }).success).toBe(false);
    expect(refusal(PrepareContractSchema.safeParse({ terms: "1. Terms\u0000", version: 1 }))).toEqual(["terms: Must not contain a NUL character"]);
  });

  it("may say which contract version the terms were begun from: a whole number, 0 for none", () => {
    const begun = (basedOn: unknown): boolean => PrepareContractSchema.safeParse({ terms: "1. Terms", version: 1, basedOn }).success;
    expect(PrepareContractSchema.parse({ terms: "1. Terms", version: 1, basedOn: 0 })).toEqual({ terms: "1. Terms", version: 1, basedOn: 0 });
    expect([begun(2), begun(undefined)]).toEqual([true, true]);
    expect([begun(-1), begun(1.5), begun("1"), begun(null)]).toEqual([false, false, false, false]);
  });

  it("refuses a version that is not a whole number from one, and any field it does not know", () => {
    expect(PrepareContractSchema.safeParse({ terms: "1. Terms", version: 0 }).success).toBe(false);
    expect(PrepareContractSchema.safeParse({ terms: "1. Terms", version: 2.5 }).success).toBe(false);
    expect(PrepareContractSchema.safeParse({ terms: "1. Terms", version: 1, venueId: "x" }).success).toBe(false);
  });
});

describe("signing", () => {
  const signing = {
    contractVersion: 2, documentHash: HASH, signerName: "  Ada Client ", consent: true, consentStatement: CONTRACT_CONSENT_STATEMENT,
  } as const;

  it("takes the exact version, its hash, the name typed without the space around it, the tick and the words ticked", () => {
    expect(SignContractSchema.parse(signing)).toEqual({ ...signing, signerName: "Ada Client" });
  });

  it("refuses a signature without the tick", () => {
    expect(SignContractSchema.safeParse({ ...signing, consent: false }).success).toBe(false);
    expect(SignContractSchema.safeParse({ ...signing, consent: "true" }).success).toBe(false);
    const { consent: _consent, ...unticked } = signing;
    expect(SignContractSchema.safeParse(unticked).success).toBe(false);
  });

  it("takes a name of up to 200 characters, and refuses one longer, empty, or holding a character the database cannot store", () => {
    expect(SignContractSchema.safeParse({ ...signing, signerName: "n".repeat(MAX_SIGNER_NAME_LENGTH) }).success).toBe(true);
    expect(SignContractSchema.safeParse({ ...signing, signerName: "n".repeat(MAX_SIGNER_NAME_LENGTH + 1) }).success).toBe(false);
    expect(SignContractSchema.safeParse({ ...signing, signerName: "   " }).success).toBe(false);
    expect(refusal(SignContractSchema.safeParse({ ...signing, signerName: "Ada\u0000Client" }))).toEqual(["signerName: Must not contain a NUL character"]);
  });

  it("refuses a hash that is not the document's form, and a version that is not a whole number from one", () => {
    expect(SignContractSchema.safeParse({ ...signing, documentHash: HASH.toUpperCase() }).success).toBe(false);
    expect(SignContractSchema.safeParse({ ...signing, documentHash: HASH.slice(1) }).success).toBe(false);
    expect(SignContractSchema.safeParse({ ...signing, contractVersion: 0 }).success).toBe(false);
  });

  it("keeps words ticked of up to 1,000 characters, and refuses none or more", () => {
    expect(SignContractSchema.safeParse({ ...signing, consentStatement: "w".repeat(1_000) }).success).toBe(true);
    expect(SignContractSchema.safeParse({ ...signing, consentStatement: "w".repeat(1_001) }).success).toBe(false);
    expect(SignContractSchema.safeParse({ ...signing, consentStatement: "" }).success).toBe(false);
  });

  it("refuses any field a client could add to the record, such as the moment or another name", () => {
    expect(SignContractSchema.safeParse({ ...signing, signedAt: "2027-03-02T10:00:00.000Z" }).success).toBe(false);
    expect(SignContractSchema.safeParse({ ...signing, signerEmail: "someone@example.test" }).success).toBe(false);
  });
});

describe("what the client and the venue are shown", () => {
  const record = {
    signerName: "Ada Client", signerEmail: "ada@example.test", signedAt: "2027-03-02T10:00:00.000Z", documentHash: HASH,
    consentStatement: CONTRACT_CONSENT_STATEMENT, userAgent: null, shareTokenPrefix: "abcd",
  };
  const version = {
    id: "00000000-0000-4000-8000-000000000001", version: 2, proposalVersion: 3, document: DOCUMENT, documentHash: HASH,
    createdAt: "2027-03-01T09:30:00.000Z", createdByLabel: null, signature: record,
  };

  it("shows the client one version, signed or not, or none", () => {
    const contract = { version: 2, document: DOCUMENT, documentHash: HASH, signature: null, signable: true };
    expect(ClientContractViewSchema.safeParse({ consentStatement: CONTRACT_CONSENT_STATEMENT, contract }).success).toBe(true);
    expect(ClientContractViewSchema.safeParse({ consentStatement: CONTRACT_CONSENT_STATEMENT, contract: null }).success).toBe(true);
    const signed = { ...contract, signature: { signerName: "Ada Client", signedAt: "2027-03-02T10:00:00.000Z" } };
    expect(ClientContractViewSchema.safeParse({ consentStatement: CONTRACT_CONSENT_STATEMENT, contract: signed }).success).toBe(true);
  });

  it("shows the client nothing of the record beyond the name and the moment, and needs to say whether it can be signed", () => {
    const contract = { version: 2, document: DOCUMENT, documentHash: HASH, signature: null, signable: true };
    const withEmail = { ...contract, signature: { signerName: "Ada Client", signedAt: "2027-03-02T10:00:00.000Z", signerEmail: "ada@example.test" } };
    expect(ClientContractViewSchema.safeParse({ consentStatement: CONTRACT_CONSENT_STATEMENT, contract: withEmail }).success).toBe(false);
    const { signable: _signable, ...unsaid } = contract;
    expect(ClientContractViewSchema.safeParse({ consentStatement: CONTRACT_CONSENT_STATEMENT, contract: unsaid }).success).toBe(false);
    expect(ClientContractViewSchema.safeParse({ consentStatement: CONTRACT_CONSENT_STATEMENT, contract, extra: 1 }).success).toBe(false);
    const undated = { ...contract, signature: { signerName: "Ada Client", signedAt: "2027-03-02 10:00" } };
    expect(ClientContractViewSchema.safeParse({ consentStatement: CONTRACT_CONSENT_STATEMENT, contract: undated }).success).toBe(false);
  });

  it("shows the venue every version with the whole record of its signature", () => {
    expect(ContractSignatureRecordSchema.safeParse(record).success).toBe(true);
    expect(ContractSignatureRecordSchema.safeParse({ ...record, ipAddress: "192.0.2.1" }).success).toBe(false);
    expect(ContractSignatureRecordSchema.safeParse({ ...record, documentHash: "x" }).success).toBe(false);
    expect(StaffContractVersionSchema.safeParse(version).success).toBe(true);
    expect(StaffContractVersionSchema.safeParse({ ...version, signature: null }).success).toBe(true);
    expect(StaffContractVersionSchema.safeParse({ ...version, id: "version-2" }).success).toBe(false);
    expect(StaffContractVersionSchema.safeParse({ ...version, proposalVersion: 0 }).success).toBe(false);
    expect(StaffContractVersionSchema.safeParse({ ...version, notes: "x" }).success).toBe(false);
    expect(StaffContractViewSchema.safeParse({ acceptedVersion: 3, clientEmail: "ada@example.test", versions: [version] }).success).toBe(true);
    expect(StaffContractViewSchema.safeParse({ acceptedVersion: null, clientEmail: null, versions: [] }).success).toBe(true);
    expect(StaffContractViewSchema.safeParse({ acceptedVersion: 0, clientEmail: null, versions: [] }).success).toBe(false);
    expect(StaffContractViewSchema.safeParse({ acceptedVersion: null, clientEmail: null, versions: [], venueId: "x" }).success).toBe(false);
  });
});
