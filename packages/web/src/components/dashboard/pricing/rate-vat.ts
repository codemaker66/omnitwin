import { carriesVat, ENQUIRY_OCCASION_KEYS, occasionPhrase, type PriceVat, type VatTreatment } from "@omnitwin/types";
import { ADDED_TO_QUOTE, treatmentName } from "../billing-details/billing-details-form.js";

// ---------------------------------------------------------------------------
// VAT on the price list (T-NNN): the words for how the list stands with it, and
// for a rate that stands otherwise than the venue's usual. They speak of the
// price: a quote's own words are in proposals/composer-vat.ts. A venue that has
// not said it is registered is asked nothing and told nothing.
// ---------------------------------------------------------------------------

/** The venue's answers as the list reckons with them, and the day by which a rate of VAT is looked up. */
export type ListVat = Exclude<PriceVat, { basis: "not_registered" }> & { readonly day: string };

/** Null where a rate's VAT is neither asked nor said: also with an API that does not know of it. */
export function listVatOf(vat: PriceVat | null | undefined, day: string): ListVat | null {
  return vat === null || vat === undefined || vat.basis === "not_registered" ? null : { ...vat, day };
}

/** Whether a list that was read says otherwise than how the venue stands with VAT now. One from an API that says nothing of VAT never does. */
export function saysOtherwise(list: PriceVat | null | undefined, now: PriceVat | null): boolean {
  const says = (vat: PriceVat | null): string => JSON.stringify(vat === null || vat.basis === "not_registered" ? vat?.basis ?? null
    : [vat.basis, vat.usualTreatment, [...(vat.wholeBookingOccasions ?? [])].sort()]);
  return list !== undefined && says(list) !== says(now);
}

const WRITTEN = { included: "Prices include VAT", added: "Prices are before VAT" } as const;

/** At the head of the list, once: how its prices are written, and the usual VAT, since a rate that has it says nothing.
 *  A usual with no VAT in it is all there is to say: there is none for a price to include or to come before. */
export function listVatWords(vat: ListVat): string {
  const usual = vat.usualTreatment;
  if (!carriesVat(usual)) return `Prices are ${standing(usual, vat.day)} unless one says otherwise.`;
  return `${WRITTEN[vat.basis]}, ${treatmentName(usual, vat.day)} unless a price says otherwise.`;
}

/** Over the prices that a quote's lines are picked from: the same, or for an event with everything at one rate (`wholeBookingWords`) that. */
export function composerVatWords(vat: ListVat, wholeBooking: string | null): readonly string[] {
  const words = wholeBooking === null ? [listVatWords(vat)] : [`${WRITTEN[vat.basis]}.`, wholeBooking];
  const added = addedToQuoteWords(vat, wholeBooking);
  return added === null ? words : [...words, added];
}

/** With "Prices are before VAT": what a quote makes of that, as Venue settings says it. Null where that is not said. */
export function addedToQuoteWords(vat: ListVat, wholeBooking: string | null = null): string | null {
  return vat.basis === "added" && (wholeBooking !== null || carriesVat(vat.usualTreatment)) ? `${begun(ADDED_TO_QUOTE)}.` : null;
}

function begun(words: string): string {
  return `${words.slice(0, 1).toUpperCase()}${words.slice(1)}`;
}

/** "exempt from VAT", "outside VAT", "at 20% VAT": in a sentence. */
function standing(treatment: VatTreatment, day: string): string {
  if (treatment === "exempt") return "exempt from VAT";
  return treatment === "outside" ? "outside VAT" : `at ${treatmentName(treatment, day)} VAT`;
}

/** "Exempt from VAT", "Outside VAT", "5% VAT": beside a price or a quote's line. */
export function vatMark(treatment: VatTreatment, day: string): string {
  return begun(standing(treatment, day).replace(/^at /u, ""));
}

/** The same beside a price on the list. Where the usual has no VAT in it, nothing at the head of the list says how its
 *  prices are written: one that has VAT then says by itself whether that is in the figure. */
export function priceVatMark(treatment: VatTreatment, vat: ListVat): string {
  const mark = vatMark(treatment, vat.day);
  return !carriesVat(treatment) || carriesVat(vat.usualTreatment) ? mark : `${mark}, ${vat.basis === "included" ? "included" : "not in this price"}`;
}

/** Each occasion that the venue names, where there are many of it: one of two names is said by both. The last is no kind
 *  of event, so it is said by the name that Venue settings and the enquiry have for it. */
const MANY: Readonly<Record<string, readonly string[]>> = {
  wedding: ["weddings"], dinner: ["dinners"], conference: ["conferences"], reception: ["drinks receptions"], corporate: ["corporate events"],
  ceremony: ["ceremonies"], concert: ["concerts", "performances"], private: ["private celebrations"], other: ["events under “Other occasion”"],
};
const LIST = new Intl.ListFormat("en-GB", { type: "conjunction" });

/** Under the list's sentence, and before a save that gives a rate another VAT: the occasions for which no price's own
 *  VAT counts. Null where the venue has named none. */
export function wholeBookingsWords(vat: ListVat): string | null {
  const named = ENQUIRY_OCCASION_KEYS.filter((key) => vat.wholeBookingOccasions?.includes(key) === true).flatMap((key) => MANY[key] ?? []);
  return named.length === 0 ? null : `For ${LIST.format(named)} everything is ${standing("standard", vat.day)}.`;
}

/** "a wedding": one event of an occasion that the venue has named, by the occasion's key. Null for any other. */
export function wholeBookingOccasion(occasion: string | null, named: readonly string[] | undefined): string | null {
  if (occasion === null || MANY[occasion] === undefined || named?.includes(occasion) !== true) return null;
  return occasion === "other" ? "an event under “Other occasion”" : occasionPhrase(occasion) ?? occasion;
}

/** The same of one event, by its occasion's key, at the rate of the day. Null where the venue has not named that occasion. */
export function wholeBookingWords(occasion: string | null, vat: ListVat, day: string): string | null {
  const one = wholeBookingOccasion(occasion, vat.wholeBookingOccasions);
  return one === null ? null : `For ${one} everything is ${standing("standard", day)}.`;
}

/** The same of one quote, where a person has set it by hand. */
export function wholeQuoteAtWords(day: string): string {
  return `Everything on this quote is ${standing("standard", day)}.`;
}

/** What a rate's form chooses from: "" is the venue's usual. */
export type VatChoice = VatTreatment | "";

/** "as usual (20%)", "Exempt". */
export function choiceWords(choice: VatChoice, vat: ListVat): string {
  return choice === "" ? `as usual (${treatmentName(vat.usualTreatment, vat.day)})` : treatmentName(choice, vat.day);
}

const KEPT = "Kept with this rate, also when the venue's usual VAT changes.";

/** A rate's own VAT, as its panel says it. */
export function ownVatWords(treatment: VatTreatment, vat: ListVat): string {
  return `${priceVatMark(treatment, vat)}. ${KEPT}`;
}

/** Under the choice in its form: whether the rate goes with the venue's usual VAT, or keeps its own; and whether that is in the price, where only the price says so. */
export function choiceHint(choice: VatChoice, vat: ListVat): string {
  if (choice === "") return "Follows the venue's usual VAT, also when that changes.";
  return priceVatMark(choice, vat) === vatMark(choice, vat.day) ? KEPT : ownVatWords(choice, vat);
}

/** Before a save that changes a rate's VAT, or gives a new rate its own. */
export function vatChangeWords(was: VatChoice, now: VatChoice, isNew: boolean, vat: ListVat): readonly string[] {
  if (was === now) return [];
  const change = isNew ? [] : [`VAT: ${choiceWords(was, vat)} becomes ${choiceWords(now, vat)}.`];
  const occasions = wholeBookingsWords(vat);
  return [...change, ...(occasions === null ? [] : [occasions]), "New quotes take this VAT with the price. Quotes already saved do not change."];
}

/** The most rates that are named before the rest are counted. */
const MOST_NAMED = 3;

/** Before a save that changes a rate's VAT, of the rates that take its place on dates of their own and will stand otherwise: each with how it stands. */
export function stayingWords(rates: readonly { readonly name: string; readonly vatTreatment?: VatTreatment | null | undefined }[], vat: ListVat): string {
  const named = rates.slice(0, MOST_NAMED).map((rate) => `“${rate.name}” (${standing(rate.vatTreatment ?? vat.usualTreatment, vat.day).replace(/^at /u, "")})`);
  const said = LIST.format(rates.length > MOST_NAMED ? [...named, `${String(rates.length - MOST_NAMED)} more`] : named);
  return rates.length === 1 ? `${said} takes the place of this rate on its own dates, and stays as it is.` : `${said} take the place of this rate on their own dates, and stay as they are.`;
}

/** Said of a rate that takes the place of another that stands otherwise. Null where the two stand alike, or the other's could not be read. */
export function otherwiseWords(name: string, theirs: VatTreatment | null | undefined, ours: VatTreatment | null | undefined, vat: ListVat): string | null {
  const [their, our] = [theirs ?? vat.usualTreatment, ours ?? vat.usualTreatment];
  return theirs === undefined || their === our ? null : `“${name}” is ${standing(their, vat.day)}, and this rate is ${standing(our, vat.day)}.`;
}
