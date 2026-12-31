import { describe, expect, it } from "vitest";
import { AGREEMENT_MISSING_REASONS, type ProposalAgreement, type RecordedSignature } from "@omnitwin/types";
import {
  dayInWords, noAgreementWords, recordPressWords, recordedLine, recordedOn, recordedWords, signatureBody, signatureKeptHere, signatureKeptWords, signatureTakeBackBody,
  signatureTakenBack, signatureWrittenBy, startSignature,
  type SignatureForm, type SignaturePlace,
} from "../agreement-format.js";

// ---------------------------------------------------------------------------
// A signature the office writes down, in words: the press says what it writes,
// a record says how it was signed and who wrote it down, and never reads as the
// client's own signature on their link.
// ---------------------------------------------------------------------------

const TODAY = "2026-12-26";
const PLACE: SignaturePlace = { contractVersion: 2, documentHash: "c".repeat(64), signerName: "Ada Example" };
const FORM: SignatureForm = startSignature(PLACE, TODAY);
const RECORDED: RecordedSignature = {
  id: "1a6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", contractVersion: 2, signerName: "Ada Example", how: "paper", signedOn: TODAY, note: null, noteRemoved: false,
  recordedBy: "Ben Ross", recordedAt: "2026-12-26T14:05:00.000Z", takenBack: null,
};
const TAKEN: RecordedSignature = { ...RECORDED, takenBack: { reason: "wrong_day", note: null, noteRemoved: false, by: "Cat Tait", at: "2026-12-27T09:10:00.000Z" } };
const AGREEMENT: ProposalAgreement = { today: TODAY, agreement: null, toRecord: null, venueTerms: null, recorded: [] };

describe("the form that writes a signature down", () => {
  it("opens on paper, today, by the client the contract names, and on the version it names", () => {
    expect(FORM).toEqual({ kind: "record", onVersion: 2, signerName: "Ada Example", how: "paper", signedOn: TODAY, note: "" });
    expect(startSignature({ ...PLACE, signerName: null }, TODAY).signerName).toBe("");
  });

  it("says on its button exactly what will be written", () => {
    expect(recordPressWords(FORM, TODAY)).toBe("Record it as signed on paper on 26 December by Ada Example");
    expect(recordPressWords({ ...FORM, how: "phone", signedOn: "2025-12-30", signerName: " Bo Li " }, TODAY)).toBe("Record it as signed by phone on 30 December 2025 by Bo Li");
    expect(recordPressWords({ ...FORM, signerName: " ", signedOn: "" }, TODAY)).toBe("Record it as signed on paper");
  });

  it("sends the version and the document on the screen with it", () => {
    expect(signatureBody({ ...FORM, signerName: " Ada Example ", how: "email", note: "In the post" }, PLACE, TODAY)).toEqual({ body: {
      contractVersion: 2, documentHash: "c".repeat(64), signerName: "Ada Example", how: "email", signedOn: TODAY, note: "In the post",
    } });
  });

  it.each([
    ["no name", { signerName: "  " }, "name", "Write the name of whoever signed."],
    ["a number for a name", { signerName: "07700 900123" }, "name", "Write the name of whoever signed."],
    ["no day", { signedOn: "" }, "day", "Choose the day it was signed."],
    ["a day to come", { signedOn: "2026-12-27" }, "day", "That day is still to come. Choose the day it was signed."],
  ] as const)("stops at %s, and says so in its field", (_what, change, field, words) => {
    expect(signatureBody({ ...FORM, ...change }, PLACE, TODAY)).toEqual({ fault: { field, words } });
  });
});

describe("taking one back", () => {
  it("needs a reason, and words of its own for another one", () => {
    const form = { kind: "take back", signatureId: RECORDED.id, reason: null, note: "" } as const;
    expect(signatureTakeBackBody(form)).toEqual({ fault: { field: "reason", words: "Choose why the signature is taken back." } });
    expect(signatureTakeBackBody({ ...form, reason: "other", note: " " })).toEqual({ fault: { field: "note", words: "Say why the signature is taken back." } });
    expect(signatureTakeBackBody({ ...form, reason: "wrong_day" })).toEqual({ body: { reason: "wrong_day", note: "" } });
  });
});

describe("a recorded signature in words", () => {
  it("says the way, the day and the name, and that the venue recorded it", () => {
    expect(recordedWords(RECORDED, TODAY)).toBe("Signed on paper on 26 December by Ada Example, recorded by the venue.");
    expect(recordedLine(RECORDED, TODAY)).toBe("Version 2: signed on paper on 26 December by Ada Example");
    expect(signatureWrittenBy(RECORDED)).toBe("Written down by Ben Ross, Sat 26 Dec, 14:05.");
  });

  it("gives the year of any other year", () => {
    expect(dayInWords("2026-03-01", TODAY)).toBe("1 March");
    expect(dayInWords("2025-12-26", TODAY)).toBe("26 December 2025");
    expect(dayInWords("", TODAY)).toBeNull();
  });

  it("says who took it back and why; another reason is its note's to say", () => {
    if (TAKEN.takenBack === null) throw new Error("this one is taken back");
    expect(signatureTakenBack(TAKEN.takenBack)).toBe("Taken back by Cat Tait, Sun 27 Dec, 09:10. The day was wrong.");
    expect(signatureTakenBack({ ...TAKEN.takenBack, reason: "other" })).toBe("Taken back by Cat Tait, Sun 27 Dec, 09:10.");
  });

  it("stands for a version only while it is not taken back", () => {
    expect(recordedOn(2, { ...AGREEMENT, recorded: [RECORDED] })?.id).toBe(RECORDED.id);
    expect(recordedOn(1, { ...AGREEMENT, recorded: [RECORDED] })).toBeNull();
    expect(recordedOn(2, { ...AGREEMENT, recorded: [TAKEN] })).toBeNull();
    expect(recordedOn(2, null)).toBeNull();
  });

  it("leaves to say what the press did", () => {
    expect(signatureKeptWords({ signature: RECORDED, view: AGREEMENT })).toBe("It is on record as signed on paper on 26 December by Ada Example.");
    // Beside the record itself, which says how, when and by whom.
    expect(signatureKeptHere({ signature: RECORDED, view: AGREEMENT })).toBe("It is on record.");
    const unsigned: ProposalAgreement = { ...AGREEMENT, agreement: { state: "to_sign", why: null, version: 2, onLink: true, signerName: null, signedOn: null, how: null, toSign: true } };
    expect(signatureKeptWords({ signature: TAKEN, view: unsigned })).toBe("The signature of Ada Example is taken back. The contract is unsigned again.");
    expect(signatureKeptWords({ signature: TAKEN, view: AGREEMENT })).toBe("The signature of Ada Example is taken back.");
    expect(signatureKeptHere({ signature: TAKEN, view: unsigned })).toBe("The signature of Ada Example is taken back. The contract is unsigned again.");
  });
});

describe("why an accepted proposal has no contract", () => {
  it("is said for every reason the API gives, and for none it does not", () => {
    for (const why of AGREEMENT_MISSING_REASONS) expect(noAgreementWords(why, true), why).not.toBeNull();
    expect(noAgreementWords(null, true)).toBeNull();
    expect(noAgreementWords("a_reason_of_a_later_release", true)).toBeNull();
  });

  it("says plainly that there was no price to agree on, and that one can be prepared all the same", () => {
    for (const setsTerms of [true, false]) {
      expect(noAgreementWords("no_price", setsTerms)).toBe("No contract prepared itself, because the accepted version has no price. The form below prepares one if you want it.");
    }
  });

  it("points a manager to where the terms are kept, and a colleague to whoever may keep them", () => {
    expect(noAgreementWords("no_terms", true)).toContain("Kept once in Venue settings, the next one prepares itself.");
    expect(noAgreementWords("no_terms", false)).toContain("Once an administrator or manager keeps them in Venue settings, the next one prepares itself.");
  });
});
