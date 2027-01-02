import { describe, expect, it } from "vitest";
import {
  BILLING_ADDRESS_MAX, BILL_CONTACT_MAX, COMPANY_NUMBER_MAX, LEGAL_NAME_MAX, PriceVatSchema, SaveVenueBillingDetailsSchema, otherVatOf, type SaveVenueBillingDetails,
} from "../billing-details.js";
import { VAT_TREATMENTS } from "../vat.js";

// ---------------------------------------------------------------------------
// The venue's billing details as they are saved (T-1162): what somebody types or
// pastes, and what is kept of it.
// ---------------------------------------------------------------------------

const REGISTERED = { basis: "included", number: "GB123456789", usualTreatment: "standard", wholeBookingOccasions: [] } as const;
const DETAILS: SaveVenueBillingDetails = {
  legalName: "Example Rooms Ltd", billingAddress: "1 Example Street\nGlasgow\nG1 1AA", companyNumber: "SC123456", billContact: "bills@venue.example",
  vat: { ...REGISTERED, wholeBookingOccasions: [] }, revision: 3,
};
const kept = (over: Partial<SaveVenueBillingDetails>) => SaveVenueBillingDetailsSchema.parse({ ...DETAILS, ...over });
const takes = (over: object): boolean => SaveVenueBillingDetailsSchema.safeParse({ ...DETAILS, ...over }).success;

describe("the venue's details on paper, as they are saved", () => {
  it("are kept as they were written, without the space around them", () => {
    expect(kept({ legalName: "  Example\u00a0Rooms   Ltd ", companyNumber: " SC123456 ", billContact: "\tbills@venue.example\n" }))
      .toMatchObject({ legalName: "Example Rooms Ltd", companyNumber: "SC123456", billContact: "bills@venue.example" });
  });

  it("keep a pasted address line by line, and no empty lines", () => {
    expect(kept({ billingAddress: "\r\n  1 Example Street \r\n\r\nGlasgow\rG1  1AA\n \n" }).billingAddress).toBe("1 Example Street\nGlasgow\nG1 1AA");
  });

  it("are not recorded where nothing but blanks was written", () => {
    expect(kept({ legalName: " \u00a0 ", billingAddress: " \n\t\n", companyNumber: "", billContact: null }))
      .toMatchObject({ legalName: null, billingAddress: null, companyNumber: null, billContact: null });
  });

  it.each([
    ["legalName", LEGAL_NAME_MAX], ["billingAddress", BILLING_ADDRESS_MAX], ["companyNumber", COMPANY_NUMBER_MAX], ["billContact", BILL_CONTACT_MAX],
  ])("take %s up to its length, counted as it is kept", (field, max) => {
    expect(takes({ [field]: `  ${"x".repeat(max)}  ` })).toBe(true);
    expect(takes({ [field]: "x".repeat(max + 1) })).toBe(false);
  });

  it("refuse what the database cannot store, a field there is not, and a save that does not say what it was begun from", () => {
    expect(takes({ legalName: "Example\u0000" })).toBe(false);
    expect(takes({ bankAccount: "made up" })).toBe(false);
    expect(takes({ revision: undefined })).toBe(false);
  });
});

describe("how the venue's prices stand with VAT, as it is saved", () => {
  const vat = (over: object): object => ({ vat: { ...REGISTERED, ...over } });

  it.each([
    ["with blanks", " GB 123 4567\u00a089 ", "GB123456789"],
    ["in small letters", "gb123456789", "GB123456789"],
    ["of a branch, with three digits more", "GB123456789001", "GB123456789001"],
  ])("keeps a VAT number typed %s", (_how, typed, number) => {
    expect(kept({ vat: { ...REGISTERED, wholeBookingOccasions: [], number: typed } }).vat).toMatchObject({ number });
  });

  it.each(["", "   ", "123456789", "GB12345678", "GB1234567890", "GB12345678901", "GB1234567890012", "IE123456789", "GB12345678A", "GB١٢٣٤٥٦٧٨٩"])("refuses %j for a VAT number", (number) => {
    expect(takes(vat({ number }))).toBe(false);
  });

  it("is nothing, or not registered, or registered with everything a price needs", () => {
    expect(kept({ vat: null }).vat).toBeNull();
    expect(kept({ vat: { basis: "not_registered" } }).vat).toEqual({ basis: "not_registered" });
    for (const missing of ["number", "usualTreatment", "wholeBookingOccasions"]) expect([missing, takes(vat({ [missing]: undefined }))]).toEqual([missing, false]);
    expect(takes({ vat: { basis: "not_registered", number: "GB123456789" } })).toBe(false);
    expect(takes(vat({ basis: "both" }))).toBe(false);
    expect(takes(vat({ usualTreatment: "20%" }))).toBe(false);
    expect(takes({ vat: undefined })).toBe(false);
  });

  it("keeps each occasion once, in the venue's order, and takes no other", () => {
    expect(kept({ vat: { ...REGISTERED, wholeBookingOccasions: ["dinner", "wedding", "dinner"] } }).vat).toMatchObject({ wholeBookingOccasions: ["wedding", "dinner"] });
    expect(takes(vat({ wholeBookingOccasions: ["A birthday"] }))).toBe(false);
  });
});

describe("what a price list is told of it", () => {
  const usual = { basis: "added", usualTreatment: "standard" } as const;

  it("is how the prices are written, the usual VAT and the occasions with one of their own, and nothing that stands on paper", () => {
    expect(PriceVatSchema.parse({ ...REGISTERED, wholeBookingOccasions: ["wedding"] })).toEqual({ basis: "included", usualTreatment: "standard", wholeBookingOccasions: ["wedding"] });
    // An API from before does not send the occasions.
    expect(PriceVatSchema.parse(usual)).toEqual(usual);
    expect(PriceVatSchema.parse({ basis: "not_registered", usualTreatment: null })).toEqual({ basis: "not_registered" });
    for (const half of [{ basis: "included" }, { basis: null, usualTreatment: null }, { basis: "both", usualTreatment: "standard" }]) {
      expect([half, PriceVatSchema.safeParse(half).success]).toEqual([half, false]);
    }
  });

  it("names the VAT of a rate only where that is another than the usual, at a venue that is registered", () => {
    expect(VAT_TREATMENTS.map((own) => otherVatOf(own, usual))).toEqual(VAT_TREATMENTS.map((own) => (own === "standard" ? null : own)));
    expect(otherVatOf("standard", { basis: "included", usualTreatment: "exempt" })).toBe("standard");
    for (const [own, vat] of [[null, usual], [undefined, usual], ["exempt", { basis: "not_registered" }], ["exempt", null], ["exempt", undefined]] as const) {
      expect([own, vat, otherVatOf(own, vat)]).toEqual([own, vat, null]);
    }
  });
});
