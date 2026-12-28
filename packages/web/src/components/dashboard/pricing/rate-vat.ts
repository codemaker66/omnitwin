import type { PriceVat, VatTreatment } from "@omnitwin/types";
import { treatmentName } from "../billing-details/billing-details-form.js";

// ---------------------------------------------------------------------------
// VAT on the price list (T-NNN): the words for how the list stands with it, and
// for a rate that stands otherwise than the venue's usual. They speak of the
// price alone: no quote has VAT in it yet. A venue that has not said it is
// registered is asked nothing and told nothing.
// ---------------------------------------------------------------------------

/** The venue's answers as the list reckons with them, and the day by which a rate of VAT is looked up. */
export type ListVat = Exclude<PriceVat, { basis: "not_registered" }> & { readonly day: string };

/** Null where a rate's VAT is neither asked nor said: also with an API that does not know of it. */
export function listVatOf(vat: PriceVat | null | undefined, day: string): ListVat | null {
  return vat === null || vat === undefined || vat.basis === "not_registered" ? null : { ...vat, day };
}

/** At the head of the list, once. */
export function listVatWords(vat: ListVat): string {
  return vat.basis === "included" ? "Prices include VAT." : "Prices are before VAT.";
}

/** "exempt from VAT", "outside VAT", "at 20% VAT": in a sentence. */
function standing(treatment: VatTreatment, day: string): string {
  if (treatment === "exempt") return "exempt from VAT";
  return treatment === "outside" ? "outside VAT" : `at ${treatmentName(treatment, day)} VAT`;
}

/** "Exempt from VAT", "Outside VAT", "5% VAT": beside a price. */
export function vatMark(treatment: VatTreatment, day: string): string {
  const words = standing(treatment, day).replace(/^at /u, "");
  return `${words.slice(0, 1).toUpperCase()}${words.slice(1)}`;
}

/** What a rate's form chooses from: "" is the venue's usual. */
export type VatChoice = VatTreatment | "";

/** "as usual (20%)", "Exempt". */
export function choiceWords(choice: VatChoice, vat: ListVat): string {
  return choice === "" ? `as usual (${treatmentName(vat.usualTreatment, vat.day)})` : treatmentName(choice, vat.day);
}

/** Under the choice: whether the rate goes with the venue's usual VAT, or keeps its own. */
export function choiceHint(choice: VatChoice): string {
  return choice === "" ? "Follows the venue's usual VAT, also when that changes." : "Kept with this rate, also when the venue's usual VAT changes.";
}

/** Before a save that changes a rate's VAT, or gives a new rate its own. */
export function vatChangeWords(was: VatChoice, now: VatChoice, isNew: boolean, vat: ListVat): readonly string[] {
  if (was === now) return [];
  const change = isNew ? [] : [`VAT: ${choiceWords(was, vat)} becomes ${choiceWords(now, vat)}.`];
  return [...change, "This is kept with the price. Quotes do not show VAT yet."];
}

/** Said of a rate that takes the place of another that stands otherwise. Null where the two stand alike, or the other's could not be read. */
export function otherwiseWords(name: string, theirs: VatTreatment | null | undefined, ours: VatTreatment | null | undefined, vat: ListVat): string | null {
  const [their, our] = [theirs ?? vat.usualTreatment, ours ?? vat.usualTreatment];
  return theirs === undefined || their === our ? null : `“${name}” is ${standing(their, vat.day)}, and this rate is ${standing(our, vat.day)}.`;
}
