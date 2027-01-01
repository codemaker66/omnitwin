import { describe, expect, it } from "vitest";
import {
  AGREEMENT_NOTE_MAX,
  ClientAgreementRecordSchema,
  DeskAgreementSchema,
  RecordAcceptanceSchema,
  RecordSignatureSchema,
  SaveContractTermsSchema,
  WithdrawSignatureSchema,
  agreementStands,
  type RecordAcceptance,
  type RecordSignature,
} from "../agreements.js";
import { MAX_CONTRACT_TERMS_LENGTH } from "../contracts.js";
import { archivedUnsignedNote } from "../deposits.js";

const ON_PAPER: RecordSignature = {
  contractVersion: 1, documentHash: "a".repeat(64), signerName: "Ada Example", how: "paper", signedOn: "2026-12-26", note: null,
};
const BY_PHONE: RecordAcceptance = { version: 2, clientRecordId: null, acceptedBy: "Ada Example", how: "phone", acceptedOn: "2026-12-26", note: null };

describe("the venue's own terms as they are saved", () => {
  const terms = (text: string | null): unknown => SaveContractTermsSchema.parse({ terms: text, revision: 1 }).terms;

  it("are kept without the space around them, and are none when nothing is left", () => {
    expect(terms("  1. A deposit of 25%.\n")).toBe("1. A deposit of 25%.");
    expect(terms(" \n ")).toBeNull();
    expect(terms(null)).toBeNull();
  });

  it("are as long as an agreement's at most, and need the revision they were begun from", () => {
    expect(SaveContractTermsSchema.safeParse({ terms: "t".repeat(MAX_CONTRACT_TERMS_LENGTH), revision: 0 }).success).toBe(true);
    expect(SaveContractTermsSchema.safeParse({ terms: "t".repeat(MAX_CONTRACT_TERMS_LENGTH + 1), revision: 0 }).success).toBe(false);
    expect(SaveContractTermsSchema.safeParse({ terms: "1. Terms." }).success).toBe(false);
    expect(SaveContractTermsSchema.safeParse({ terms: "1.\u0000", revision: 0 }).success).toBe(false);
  });
});

describe("a signature as a colleague writes it down", () => {
  it("keeps the name and the note without the space around them, and no empty note", () => {
    expect(RecordSignatureSchema.parse({ ...ON_PAPER, signerName: " Ada Example ", note: "  " })).toEqual(ON_PAPER);
    expect(RecordSignatureSchema.parse({ ...ON_PAPER, note: " By post " }).note).toBe("By post");
  });

  it.each([
    ["nobody", { signerName: "  " }],
    ["a name PostgreSQL cannot store", { signerName: "Ada\u0000" }],
    ["a way there is not", { how: "in_person" }],
    ["a day there is not", { signedOn: "2026-02-30" }],
    ["a document of no kind", { documentHash: "abc" }],
    ["too long a note", { note: "n".repeat(AGREEMENT_NOTE_MAX + 1) }],
    ["the client's words of consent, which nobody ticked", { consent: true }],
  ])("refuses %s", (_what, over) => {
    expect(RecordSignatureSchema.safeParse({ ...ON_PAPER, ...over }).success).toBe(false);
  });

  it("is taken back for a reason, in words when it is another than those named", () => {
    expect(WithdrawSignatureSchema.parse({ reason: "wrong_day" })).toEqual({ reason: "wrong_day", note: null });
    expect(WithdrawSignatureSchema.safeParse({ reason: "other", note: "  " }).success).toBe(false);
    expect(WithdrawSignatureSchema.safeParse({ reason: "other", note: "The wrong year" }).success).toBe(true);
    expect(WithdrawSignatureSchema.safeParse({}).success).toBe(false);
  });
});

describe("an acceptance as a colleague writes it down", () => {
  it("names who, how, which day and which version", () => {
    expect(RecordAcceptanceSchema.parse({ ...BY_PHONE, acceptedBy: " Ada Example " })).toEqual(BY_PHONE);
    for (const missing of ["version", "clientRecordId", "acceptedBy", "how", "acceptedOn"] as const) {
      const { [missing]: _left, ...rest } = BY_PHONE;
      expect(RecordAcceptanceSchema.safeParse(rest).success, missing).toBe(false);
    }
  });

  it.each(["07700 900123", "+44 (0)141 552 2418 ext 4"])("asks for a name where a number was written for one, of whoever accepted and of whoever signed: %s", (number) => {
    expect(RecordAcceptanceSchema.safeParse({ ...BY_PHONE, acceptedBy: number }).error?.issues).toMatchObject([{ path: ["acceptedBy"], message: "Write the name of whoever accepted it." }]);
    expect(RecordSignatureSchema.safeParse({ ...ON_PAPER, signerName: number }).error?.issues).toMatchObject([{ path: ["signerName"], message: "Write the name of whoever signed." }]);
  });

  it("takes no note that would read as the history's own record of an archive", () => {
    expect(RecordAcceptanceSchema.safeParse({ ...BY_PHONE, note: ` ${archivedUnsignedNote(3)} ` }).success).toBe(false);
    expect(RecordAcceptanceSchema.safeParse({ ...BY_PHONE, note: "Rang at noon" }).success).toBe(true);
  });
});

describe("where an accepted proposal's agreement stands", () => {
  const latest = { version: 2, forAcceptedVersion: true, onLink: true };
  const signature = { signerName: "Ada Example", signedOn: "2026-12-26", how: null };
  const stands = (over: Partial<Parameters<typeof agreementStands>[0]> = {}) => agreementStands({ priced: true, termsKept: true, latest, signature: null, ...over });

  it("waits to be signed once there is one for the version accepted", () => {
    expect(stands()).toEqual({ state: "to_sign", why: null, version: 2, onLink: true, signerName: null, signedOn: null, how: null, toSign: true });
    expect(stands({ latest: { ...latest, onLink: false } })).toMatchObject({ state: "to_sign", onLink: false, toSign: true });
  });

  it("tells the client's own signature from one the venue wrote down, and counts neither", () => {
    expect(stands({ signature })).toMatchObject({ state: "signed", how: null, signerName: "Ada Example", signedOn: "2026-12-26", toSign: false });
    expect(stands({ signature: { ...signature, how: "paper" } })).toMatchObject({ state: "recorded", how: "paper", toSign: false });
  });

  it("says why there is none, and counts it once there could be one", () => {
    expect(stands({ latest: null })).toMatchObject({ state: "not_prepared", why: "not_yet", version: null, toSign: true });
    expect(stands({ latest: null, termsKept: false })).toMatchObject({ state: "not_prepared", why: "no_terms", toSign: false });
  });

  it("misses none where the client accepted no price, and waits for one a colleague prepared all the same", () => {
    for (const none of [{ latest: null }, { latest: null, termsKept: false }, { latest: { ...latest, forAcceptedVersion: false }, signature }]) {
      expect(stands({ ...none, priced: false })).toMatchObject({ state: "not_prepared", why: "no_price", version: null, signerName: null, toSign: false });
    }
    expect(stands({ priced: false })).toEqual(stands());
    expect(stands({ priced: false, signature })).toEqual(stands({ signature }));
  });

  it("takes neither an agreement for an earlier version nor the signature on it for this one's", () => {
    for (const termsKept of [true, false]) {
      expect(stands({ termsKept, latest: { ...latest, forAcceptedVersion: false }, signature }))
        .toMatchObject({ state: "not_prepared", why: "older_version", version: null, signerName: null, toSign: true });
    }
  });

  it("is read by a page that does not know a later release's state", () => {
    expect(DeskAgreementSchema.safeParse({ ...stands(), state: "witnessed", why: "another", how: "in_person" }).success).toBe(true);
  });
});

it("the client is told the signer, the way and the day, and a page drops anything else that was sent", () => {
  const recorded = { contractVersion: 1, signerName: "Ada Example", how: "paper", signedOn: "2026-12-26" };
  expect(ClientAgreementRecordSchema.parse({ recorded: { ...recorded, recordedBy: "Bo Example", note: "In the blue folder" } })).toEqual({ recorded });
});
