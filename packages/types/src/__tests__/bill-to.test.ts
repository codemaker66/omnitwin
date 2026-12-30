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

  it("holds 200, 500 and 60 characters, counted once tidied, and not one more", () => {
    expect(BILL_TO_MAX).toEqual({ name: 200, address: 500, reference: 60 });
    for (const field of ["name", "address", "reference"] as const) {
      const full = "a".repeat(BILL_TO_MAX[field]);
      expect(kept({ [field]: ` ${full}  ` })).toMatchObject({ [field]: full });
      expect(refused({ ...SENT, [field]: `${full}a` })).toEqual([`${field}: too_big`]);
    }
  });

  it("is refused with a character that cannot be stored, in any of the three", () => {
    for (const field of ["name", "address", "reference"] as const) expect(refused({ ...SENT, [field]: "A\u0000B" })).toEqual([`${field}: invalid_format`]);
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
    name: SENT.name, address: SENT.address, reference: null, revision: 2, givenBy: "venue", updatedAt: "2027-03-04T10:15:00.000Z", acceptedName: "Anna Example", asks: true,
  };
  const DESK = { ...STANDS, updatedBy: "Moira Manager", known: { name: "Anna Example", address: SENT.address }, mayChange: true };

  it("tells the office who wrote it and what the People Book has", () => {
    expect(ProposalBillToSchema.parse(DESK)).toEqual(DESK);
  });

  it("tells the client neither, whatever is given to it", () => {
    expect(ClientBillToSchema.parse(DESK)).toEqual(STANDS);
  });
});
