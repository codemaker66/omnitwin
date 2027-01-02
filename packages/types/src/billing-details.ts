import { z } from "zod";
import { refuseUnstorable } from "./event-day-ops.js";
import { ENQUIRY_OCCASION_KEYS } from "./occasion.js";
import { VAT_TREATMENTS, type VatTreatment } from "./vat.js";

// ---------------------------------------------------------------------------
// Who the venue is on paper, and how its prices stand with VAT (T-1162): kept
// once in Venue settings, for whatever is written from them later.
//
// They are the venue's own facts. A venue that has given none is a venue about
// which nothing is known, which is not "not registered": nothing may be said
// of its VAT. A VAT number is checked for the way it is written and no more.
// ---------------------------------------------------------------------------

export const LEGAL_NAME_MAX = 200;
export const BILLING_ADDRESS_MAX = 500;
export const COMPANY_NUMBER_MAX = 20;
export const BILL_CONTACT_MAX = 200;

/** GB and nine digits; a branch of a group has three more. */
export const VAT_NUMBER_FORM = /^GB(?:\d{9}|\d{12})$/u;

/** One line as it is kept: whatever stood around and between its words is one space. */
export function tidyLine(text: string): string {
  return text.replace(/\s+/gu, " ").trim();
}

/** An address as it is kept: its lines, each tidied, and no empty ones. */
export function tidyLines(text: string): string {
  return text.split(/\r\n|\r|\n/u).map(tidyLine).filter((line) => line !== "").join("\n");
}

/** A VAT number as it is kept, from however it was typed: "gb 123 4567 89". */
export function tidyVatNumber(text: string): string {
  return text.replace(/\s+/gu, "").toUpperCase();
}

/** Words as they are kept, or null where nothing is left of them. */
function kept(tidy: (text: string) => string, max: number) {
  return z.string().transform(tidy).pipe(z.string().max(max).superRefine(refuseUnstorable))
    .nullable().transform((text) => (text === "" ? null : text));
}

const OccasionKey = z.string().refine((key) => ENQUIRY_OCCASION_KEYS.includes(key), "Choose from the venue's occasions.");

/** What a registered venue says besides: all of it, or it has not answered. */
const RegisteredVat = {
  basis: z.enum(["included", "added"]),
  usualTreatment: z.enum(VAT_TREATMENTS),
};

/** How the venue's prices stand with VAT: not registered, or registered with everything a price needs. */
export const VenueVatSchema = z.discriminatedUnion("basis", [
  z.object({ basis: z.literal("not_registered") }),
  z.object({ ...RegisteredVat, number: z.string(), wholeBookingOccasions: z.array(z.string()) }),
]);
export type VenueVat = z.infer<typeof VenueVatSchema>;

/** What a price list is told of it: how its prices are written, the VAT that a rate has where it says none of its own, and
 *  the occasions for which everything is at the standard rate. An API from before does not send those, which reads as none. */
export const PriceVatSchema = z.discriminatedUnion("basis", [
  z.object({ basis: z.literal("not_registered") }),
  z.object({ ...RegisteredVat, wholeBookingOccasions: z.array(z.string()).optional() }),
]);
export type PriceVat = z.infer<typeof PriceVatSchema>;

/** A rate's own VAT where it is another than the venue's usual; null where nothing is to be said of it. */
export function otherVatOf(own: VatTreatment | null | undefined, vat: PriceVat | null | undefined): VatTreatment | null {
  if (own === null || own === undefined || vat === null || vat === undefined || vat.basis === "not_registered") return null;
  return own === vat.usualTreatment ? null : own;
}

/** The details as every colleague who writes quotes reads them. */
export const VenueBillingDetailsSchema = z.object({
  legalName: z.string().nullable(),
  /** Its lines, one under the other. */
  billingAddress: z.string().nullable(),
  companyNumber: z.string().nullable(),
  billContact: z.string().nullable(),
  /** Null while nobody has said: then nothing may be said of the venue's VAT. */
  vat: VenueVatSchema.nullable(),
  /** Goes up with each save; 0 before the first. */
  revision: z.number().int().nonnegative(),
  updatedAt: z.iso.datetime({ offset: true }).nullable(),
  /** The colleague's name, or FORMER_COLLEAGUE; null before the first save. */
  updatedBy: z.string().nullable(),
});
export type VenueBillingDetails = z.infer<typeof VenueBillingDetailsSchema>;

/** What a save stores: the details without who saved them. */
export type VenueBillingValues = Pick<VenueBillingDetails, "legalName" | "billingAddress" | "companyNumber" | "billContact" | "vat">;

export const SaveVenueBillingDetailsSchema = z.object({
  legalName: kept(tidyLine, LEGAL_NAME_MAX),
  billingAddress: kept(tidyLines, BILLING_ADDRESS_MAX),
  companyNumber: kept(tidyLine, COMPANY_NUMBER_MAX),
  billContact: kept(tidyLine, BILL_CONTACT_MAX),
  vat: z.discriminatedUnion("basis", [
    z.object({ basis: z.literal("not_registered") }).strict(),
    z.object({
      ...RegisteredVat,
      number: z.string().transform(tidyVatNumber).pipe(z.string().regex(VAT_NUMBER_FORM, "A VAT number is GB and nine digits, like GB123456789.")),
      /** The occasions whose every line is at the standard rate: each once, in the order the venue offers them. */
      wholeBookingOccasions: z.array(OccasionKey).transform((chosen) => ENQUIRY_OCCASION_KEYS.filter((key) => chosen.includes(key))),
    }).strict(),
  ]).nullable(),
  /** The revision the page showed. */
  revision: z.number().int().nonnegative(),
}).strict();
export type SaveVenueBillingDetails = z.input<typeof SaveVenueBillingDetailsSchema>;

/** A quote's save made with another way of pricing than the venue's: nothing was saved. */
export const VENUE_VAT_CHANGED = "VENUE_VAT_CHANGED";
/** A quote's save whose VAT or total is not the API's own: nothing was saved. */
export const QUOTE_TOTAL_CHANGED = "QUOTE_TOTAL_CHANGED";
/** A quote's save that says nothing of VAT at a venue that adds it: nothing was saved. */
export const QUOTE_VAT_NOT_STATED = "QUOTE_VAT_NOT_STATED";

/** What all three say besides: how the venue stands, and what the quote comes to where that could be worked out. */
export const QuoteVatStandsSchema = z.object({
  vat: VenueVatSchema.nullable(),
  /** When the way its prices are written last became another; null where it never did. */
  since: z.iso.datetime({ offset: true }).nullable(),
  vatMinor: z.number().int().nonnegative().nullable(),
  totalMinor: z.number().int().nonnegative().nullable(),
});
export type QuoteVatStands = z.infer<typeof QuoteVatStandsSchema>;

/** The code of a save made over details that were changed since the page read
 *  them. Its details are the ones that stand (VenueBillingDetailsSchema). */
export const BILLING_DETAILS_CHANGED = "BILLING_DETAILS_CHANGED";
