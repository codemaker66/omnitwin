import { describe, expect, it } from "vitest";
import { BILL_TO_MAX, ClientBillToSchema, ProposalBillToSchema, SaveBillToSchema } from "../bill-to.js";

// ---------------------------------------------------------------------------
// Whom an invoice is made out to (T-NNN): what may be kept, and in which form.
// An invoice copies these words as they stand, so nothing is kept that would
// have to be tidied there.
// ---------------------------------------------------------------------------

const SENT = { name: "Anna Example and Tom Example", address: "2 Sample Road\nExampletown\nEX2 2BB", reference: "PO 77", revision: 0 };
const kept = (over: Record<string, unknown>): unknown => SaveBillToSchema.parse({ ...SENT, ...over });
const refused = (body: unknown): readonly string[] => SaveBillToSchema.safeParse(body).error?.issues.map(({ path, code }) => `${path.join(".")}: ${code}`) ?? [];

describe("whom an invoice is made out to, as it is saved", () => {
  it("is a name, an address in lines and, if there is one, a reference", () => {
    expect(kept({})).toEqual(SENT);
    expect(kept({ reference: null })).toEqual({ ...SENT, reference: null });
  });

  it("is tidied before it is kept: no space at an end, none doubled, and no empty line in the address", () => {
    expect(kept({ name: "  Anna   Example\tand\nTom Example ", address: "\n 2  Sample Road \r\n\r\n  Exampletown\r EX2 2BB \n\n", reference: "  PO   77 " })).toEqual(SENT);
    expect(kept({ reference: "   " })).toEqual({ ...SENT, reference: null });
  });

  it("is refused without a name or an address, also where only spaces were typed", () => {
    for (const nothing of ["", "  \t ", "\n \r\n"]) {
      expect(refused({ ...SENT, name: nothing })).toEqual(["name: too_small"]);
      expect(refused({ ...SENT, address: nothing })).toEqual(["address: too_small"]);
    }
  });

  it("is refused with a name or an address in which nothing can be seen, and needs no reference for one", () => {
    for (const unseen of ["\u200B", "\u2060 \u3164", "\u00AD", "\u0007", "\u202E", "\u2800", "\uFEFF\u180E"]) {
      expect([unseen, refused({ ...SENT, name: unseen }), refused({ ...SENT, address: `${unseen}\n${unseen}` })]).toEqual([unseen, ["name: too_small"], ["address: too_small"]]);
      expect(kept({ reference: unseen })).toEqual({ ...SENT, reference: null });
    }
  });

  it("leaves out control characters and what turns the direction of the words after it, and ends a line where the pasted text did", () => {
    expect(kept({
      name: "\u202EAnna\u202C Example\u0007 and\u00A0Tom\u2028\u0000Exam\u001Bple\u2066", address: "2 Sample\u00A0Road\u0085Exampletown\u2028\u200B\u2029EX2\t2BB\u0085", reference: "\u0002PO\u000B77\u0003",
    })).toEqual(SENT);
  });

  it("keeps the letters of any script, with what joins and parts them", () => {
    for (const name of ["Zo\u00EB O\u2019Neill-M\u00F8ller", "\u0639\u0644\u06CC\u200C\u0631\u0636\u0627", "\u05E9\u05D9\u05E8\u05D4 (Shira)\u200F", "\u0E2A\u0E21\u200B\u0E0A\u0E32\u0E22", "\u674E\u5C0F\u9F8D", "\u0915\u094D\u200D\u0937", "\u{1E900}\u{1E922}", "\u{1F469}\u200D\u{1F373} Ltd"]) {
      expect(kept({ name, address: name, reference: name })).toEqual({ ...SENT, name, address: name, reference: name });
    }
  });

  it("holds 200, 500 and 60 characters, counted once tidied, and not one more", () => {
    expect(BILL_TO_MAX).toEqual({ name: 200, address: 500, reference: 60 });
    for (const field of ["name", "address", "reference"] as const) {
      const full = "a".repeat(BILL_TO_MAX[field]);
      expect(kept({ [field]: ` ${full}  ` })).toMatchObject({ [field]: full });
      expect(refused({ ...SENT, [field]: `${full}a` })).toEqual([`${field}: too_big`]);
    }
  });

  it("is refused with a character that cannot be stored, in any of the three", () => {
    for (const field of ["name", "address", "reference"] as const) expect(refused({ ...SENT, [field]: "A\uD800B" })).toEqual([`${field}: invalid_format`]);
  });

  it("says what it was begun from, and carries nothing else", () => {
    const { revision: _begun, ...without } = SENT;
    expect(refused(without)).toEqual(["revision: invalid_type"]);
    expect(refused({ ...SENT, revision: -1 })).toEqual(["revision: too_small"]);
    expect(refused({ ...SENT, givenBy: "venue" })).toEqual([": unrecognized_keys"]);
  });
});

describe("whom an invoice is made out to, as it is read", () => {
  const STANDS = {
    name: SENT.name, address: SENT.address, reference: null, revision: 2, givenBy: "venue", updatedAt: "2027-03-04T10:15:00.000Z", acceptedName: "Anna Example", asks: true, mayChange: true,
  };
  const DESK = { ...STANDS, updatedBy: "Moira Manager", clearedAt: null, known: { name: "Anna Example", address: SENT.address } };

  it("tells the office who wrote it and what the People Book has", () => {
    expect(ProposalBillToSchema.parse(DESK)).toEqual(DESK);
  });

  it("tells the client neither, whatever is given to it", () => {
    expect(ClientBillToSchema.parse(DESK)).toEqual(STANDS);
  });

  it("tells the office alone since when what was there is gone", () => {
    const gone = { ...DESK, name: null, address: null, givenBy: null, updatedAt: null, updatedBy: null, revision: 3, clearedAt: "2028-03-01T02:00:00.000Z" };
    expect(ProposalBillToSchema.parse(gone)).toEqual(gone);
    expect(ClientBillToSchema.parse(gone)).not.toHaveProperty("clearedAt");
    // An answer without it says nothing of it.
    const { clearedAt: _cleared, ...without } = DESK;
    expect(ProposalBillToSchema.parse(without).clearedAt).toBeNull();
  });
});
