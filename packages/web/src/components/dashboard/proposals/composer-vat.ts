import {
  MAX_MINOR_UNIT_AMOUNT, QUOTE_TOTAL_CHANGED, QUOTE_VAT_NOT_STATED, QuoteVatStandsSchema, VENUE_VAT_CHANGED, carriesVat, lineTreatment, quoteMoney, statesVat,
  type CreateQuote, type ProposalVersionPayload, type VatTreatment, type VenueVat,
} from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { formatMinorAsCurrency, parsePoundsToMinor } from "../../../lib/money-input.js";
import { treatmentName } from "../billing-details/billing-details-form.js";
import { venueSince } from "../enquiries/enquiry-desk-format.js";
import { wholeBookingOccasion } from "../pricing/rate-vat.js";
import { quoteTotal, readQuoteLines, type QuoteLineRead } from "./quote-lines.js";
import type { ComposerDraft, QuoteLineDraft } from "./proposals-desk-format.js";

// ---------------------------------------------------------------------------
// VAT in the composer (T-NNN). Pure: how each line stands with it, what the
// quote comes to, and every sentence about either.
//
// What is on screen is what a save sends, and the API holds it against its own
// sum: what is saved is what was read, or nothing is saved and the API's
// figures are shown here for the next press. So the line's word, the total
// under the lines and what is sent all come from one reading of the draft
// (composedQuote), and nothing is worked out anywhere else.
//
// A venue that has not said how it stands with VAT gets one line more than the
// composer had, and one that is not registered gets not a word about it.
// ---------------------------------------------------------------------------

/** The venue's answer as it stands, null while nobody has given one, and since when its prices are written that way, where the API said. */
export interface VenueStands {
  readonly vat: VenueVat | null;
  readonly since: string | null;
}

/** "absent": the API is from before a venue could answer. Then the composer says nothing of VAT, or of a total. */
export type ComposerVat = VenueStands | "absent";

type Registered = Exclude<VenueVat, { basis: "not_registered" }>;

/** The answers of a venue that is registered; null for any other, and where nobody knows. */
export function registeredVat(vat: ComposerVat | null): Registered | null {
  return vat === null || vat === "absent" || vat.vat === null || vat.vat.basis === "not_registered" ? null : vat.vat;
}

/** How a line stands: the one place where the composer asks for it. */
export function lineStands(line: QuoteLineDraft, whole: boolean, venue: Registered): VatTreatment {
  return lineTreatment({ whole, own: line.vat, entry: line.listed?.vatTreatment, usual: venue.usualTreatment });
}

export interface WholeQuoteTick {
  readonly set: boolean;
  /** "a wedding", where the venue's settings set it for the event. */
  readonly namedFor: string | null;
  /** Only where it does something: a line stands otherwise without it, or it is set, or the settings set it. */
  readonly shown: boolean;
}

/** `occasion` is the event's, by its key (occasionKeyOf), as everywhere below. */
export function wholeQuoteTick(draft: ComposerDraft, venue: Registered, occasion: string | null): WholeQuoteTick {
  const namedFor = wholeBookingOccasion(occasion, venue.wholeBookingOccasions);
  const set = draft.whole ?? namedFor !== null;
  return {
    set,
    namedFor,
    shown: draft.lines.length > 0 && (namedFor !== null || set || draft.lines.some((line) => !["standard", "outside"].includes(lineStands(line, false, venue)))),
  };
}

/** The quote as it stands in the composer, ready to be sent. */
export interface ComposedQuote {
  readonly ok: true;
  readonly lines: readonly QuoteLineRead[];
  readonly subtotalMinor: number;
  readonly vatMinor: number;
  /** What the client pays. */
  readonly totalMinor: number;
  /** What a save says of its VAT; none where the venue has not answered. */
  readonly vat?: NonNullable<CreateQuote["vat"]>;
}
/** `tooMuch`: nothing is missing; a line, or the lines or their VAT together, is more than a quote can hold. */
export type QuoteReading = ComposedQuote | { readonly ok: false; readonly problem: string; readonly tooMuch?: true };

/** The draft's lines with their VAT and what they come to, on the venue's day. */
export function composedQuote(draft: ComposerDraft, vat: ComposerVat, occasion: string | null, day: string): QuoteReading {
  const venue = registeredVat(vat);
  const whole = venue !== null && wholeQuoteTick(draft, venue, occasion).set;
  const stands = (line: QuoteLineDraft): VatTreatment => venue === null ? "outside" : lineStands(line, whole, venue);
  const basis = vat === "absent" ? null : vat.vat?.basis ?? null;
  const read = readQuoteLines(draft.lines, (line) => basis === null ? null : basis === "added" && carriesVat(stands(line)));
  if (!read.ok) return read;
  const subtotalMinor = quoteTotal(read.lines);
  if (basis === null || read.lines.length === 0) return { ok: true, lines: read.lines, subtotalMinor, vatMinor: 0, totalMinor: subtotalMinor };
  const words = draft.lines.map(stands);
  const lines = venue === null ? read.lines : read.lines.map((line, index) => ({ ...line, vatTreatment: words[index] }));
  const { vatMinor, totalMinor } = quoteMoney(basis, read.lines.map((line, index) => ({ lineTotalMinor: line.quantity * line.unitAmountMinor, treatment: words[index] ?? "outside" })), day);
  if (totalMinor > MAX_MINOR_UNIT_AMOUNT) return { ok: false, tooMuch: true, problem: `With its VAT the quote comes to more than ${short(MAX_MINOR_UNIT_AMOUNT)}, the most one can hold.` };
  return { ok: true, lines, subtotalMinor, vatMinor, totalMinor, vat: { basis, vatMinor, totalMinor } };
}

/** Whether the quote stands otherwise by the venue's answer now than by the one there was when somebody began. */
export function turnedSince(began: ComposerVat | null, now: ComposerVat | null, draft: ComposerDraft, occasion: string | null, day: string): boolean {
  if (began === null || now === null || began === "absent" || now === "absent") return false;
  const by = (stands: ComposerVat): string => {
    const quote = composedQuote(draft, stands, occasion, day);
    return JSON.stringify(quote.ok ? [quote.vat, quote.lines.map((line) => line.vatTreatment)] : null);
  };
  return by(began) !== by(now);
}

const pounds = (minor: number): string => formatMinorAsCurrency(minor, "GBP");
const short = (minor: number): string => pounds(minor).replace(/\.00$/u, "");

// ---------------------------------------------------------------------------
// The total under the lines
// ---------------------------------------------------------------------------

export const READING_VAT = "Reading how the venue's prices stand with VAT…";
export const VAT_UNREAD = "How the venue's prices stand with VAT could not be read, so the total cannot be worked out.";
export const NO_TOTAL_YET = "Comes to a total once every line is complete.";
export const SAVE_WAITS = "Save again once the total is there: a version is saved with the total you have read.";
/** Behind the total, once it is there. */
export const SAVE_THAT = "Save again if that is right.";
export const VAT_NOT_STATED = "VAT is not stated.";

/** "Comes to £1,330.00", and what follows it: ", including £146.66 VAT.", ": £1,330.00 and £176.00 VAT." */
export function totalWords(quote: ComposedQuote): { readonly total: string; readonly rest: string } {
  const total = `Comes to ${pounds(quote.totalMinor)}`;
  if (quote.vat === undefined || quote.vat.basis === "not_registered") return { total, rest: "." };
  if (quote.vatMinor === 0) return { total, rest: ", with no VAT." };
  return { total, rest: quote.vat.basis === "included" ? `, including ${pounds(quote.vatMinor)} VAT.` : `: ${pounds(quote.subtotalMinor)} and ${pounds(quote.vatMinor)} VAT.` };
}

/** The line under the quote's lines, as it is said aloud. */
export function totalLine(quote: QuoteReading, { vat }: VenueStands): string {
  if (!quote.ok) return quote.tooMuch === true ? quote.problem : NO_TOTAL_YET;
  const { total, rest } = totalWords(quote);
  return `${total}${rest}${vat === null ? ` ${VAT_NOT_STATED}` : ""}`;
}

/** "Everything on this quote at 20%". */
export function wholeQuoteWords(day: string): string {
  return `Everything on this quote at ${treatmentName("standard", day)}`;
}

/** Under the tick: whose doing it is, wherever the venue's settings have a say. */
export function wholeQuoteWhy({ set, namedFor }: WholeQuoteTick): string | null {
  if (namedFor === null) return null;
  return set ? `Set for ${namedFor}, as in the venue's settings.` : `Cleared on this quote. The venue's settings set it for ${namedFor}.`;
}

const VENUE_TURNED = "How the venue's prices stand with VAT was changed";
/** Said where that happened while somebody was writing, and no save has met it. */
export const VAT_TURNED = `${VENUE_TURNED} after you began. The total goes by how they stand now.`;

/** How the venue stands, to begin a sentence with. Where its usual VAT comes to
 *  nothing its prices neither include any nor have any to come, so nothing of
 *  the kind is said of them. */
function standsWords({ vat, since }: VenueStands, nowMs: number): string {
  const at = since === null ? null : venueSince(since, nowMs);
  const when = at === null ? "now" : `since ${at}`;
  if (vat === null) return `The venue says nothing of VAT ${when}`;
  if (vat.basis === "not_registered") return `The venue is not registered for VAT ${when}`;
  if (!carriesVat(vat.usualTreatment)) return VENUE_TURNED;
  return vat.basis === "added" ? `The venue's prices are before VAT ${when}` : `The venue's prices include VAT ${when}`;
}

// ---------------------------------------------------------------------------
// A save the API refused for its VAT
// ---------------------------------------------------------------------------

/** Why, and the words the person had when it was: once a line changes, what was said of them is not said of the new ones. */
export interface VatRefusal {
  readonly kind: "venue" | "total";
  readonly stands: VenueStands;
  /** The lines and the tick it was said of (vatKey). */
  readonly of: string;
  /** What the page had: the quote that was sent. */
  readonly had: Pick<ComposedQuote, "vatMinor" | "totalMinor">;
  /** The API's own, where it had worked them out. */
  readonly now: Pick<ComposedQuote, "vatMinor" | "totalMinor"> | null;
}

/** The lines and the tick as they are written, to tell whether they are still the same. */
export function vatKey(draft: ComposerDraft): string {
  return JSON.stringify([draft.whole ?? null, draft.lines]);
}

export function vatRefusalOf(error: unknown, sent: ComposedQuote, draft: ComposerDraft): VatRefusal | null {
  if (!(error instanceof ApiError) || ![VENUE_VAT_CHANGED, QUOTE_TOTAL_CHANGED, QUOTE_VAT_NOT_STATED].includes(error.code)) return null;
  const told = QuoteVatStandsSchema.safeParse(error.details);
  if (!told.success) return null;
  const { vat, since, vatMinor, totalMinor } = told.data;
  return {
    kind: error.code === QUOTE_TOTAL_CHANGED ? "total" : "venue", stands: { vat, since }, of: vatKey(draft),
    had: { vatMinor: sent.vatMinor, totalMinor: sent.totalMinor }, now: vatMinor === null || totalMinor === null ? null : { vatMinor, totalMinor },
  };
}

/** The quote with the API's own figures in place of the page's, so that the total read is the one the next press sends. */
export function agreedQuote(quote: QuoteReading, refusal: VatRefusal | null): QuoteReading {
  if (!quote.ok || quote.vat === undefined || refusal?.now === undefined || refusal.now === null || refusal.stands.vat?.basis !== quote.vat.basis) return quote;
  return { ...quote, ...refusal.now, vat: { basis: quote.vat.basis, ...refusal.now } };
}

/** What became of the press, and what another does. `quote` is as it stands now. */
export function vatRefusalWords({ kind, stands, had }: VatRefusal, quote: ComposedQuote, nowMs: number): string {
  const [now, was] = [pounds(quote.totalMinor), pounds(had.totalMinor)];
  const nothing = "Nothing is saved yet. Save again";
  if (kind === "total") {
    return now === was ? `${pounds(quote.vatMinor)} of the quote is VAT, not ${pounds(had.vatMinor)} as this page had it. ${nothing} to take that.`
      : `The quote comes to ${now}, not ${was} as this page had it. ${nothing} to take ${now}.`;
  }
  return now === was ? `${standsWords(stands, nowMs)}. This quote still comes to ${now}. ${nothing} if that is right.`
    : `${standsWords(stands, nowMs)}, so this quote comes to ${now} instead of ${was}. ${nothing} if that is right.`;
}

// ---------------------------------------------------------------------------
// What a new version makes of the VAT of the one before
// ---------------------------------------------------------------------------

/** Whether a line, the same in the version and here, stands otherwise with VAT than it did there. */
export function otherwiseStated(from: ProposalVersionPayload | null, quote: ComposedQuote): boolean {
  const before = from?.quote ?? null;
  return before !== null && statesVat(before) && quote.lines.some((line, index) => line.vatTreatment !== undefined && line.vatTreatment !== before.lineItems[index]?.vat?.treatment);
}

/** What changes of a quote though nobody typed it: its VAT is stated for the
 *  first time, or the venue's way of pricing or a rate is another now. Null
 *  where nothing does, and where the new one says nothing of VAT
 *  (vatNotCarried). `sameLines`: the lines are as they were. */
export function vatNews(from: ProposalVersionPayload | null, quote: ComposedQuote, sameLines: boolean): string | null {
  const before = from?.quote ?? null;
  if (before === null || quote.vat === undefined || quote.vat.basis === "not_registered") return null;
  const why = !statesVat(before) ? "VAT is stated for the first time"
    : before.vat?.basis !== quote.vat.basis ? "how the venue's prices stand with VAT has changed"
    : sameLines && before.vat.vatMinor !== quote.vatMinor && !otherwiseStated(from, quote) ? "the rate of VAT has changed"
    : null;
  if (why === null) return null;
  return sameLines && before.totalMinor !== quote.totalMinor
    ? `This version changes the quote from ${pounds(before.totalMinor)} to ${pounds(quote.totalMinor)}: ${why}.`
    : `${why.charAt(0).toUpperCase()}${why.slice(1)}.`;
}

/** What to do about prices that still stand as the version before has them,
 *  where VAT now comes on top. In a version with VAT in its prices they have
 *  it in already; in one that says nothing of VAT they may. Null once each such
 *  price is another, and for a line that VAT does not come on top of. */
export function oldPricesWords(from: ProposalVersionPayload | null, draft: ComposerDraft, vat: ComposerVat | null, occasion: string | null): string | null {
  const [before, venue] = [from?.quote ?? null, registeredVat(vat)];
  if (before === null || venue?.basis !== "added" || before.vat?.basis === "added") return null;
  const hadVat = before.vat?.basis === "included";
  const { set } = wholeQuoteTick(draft, venue, occasion);
  const stand = draft.lines.some((line) => {
    const was = line.carried === undefined ? undefined : before.lineItems[line.carried];
    return was !== undefined && was.unitAmountMinor > 0 && parsePoundsToMinor(line.pounds) === was.unitAmountMinor
      && carriesVat(lineStands(line, set, venue)) && (!hadVat || (was.vat !== undefined && carriesVat(was.vat.treatment)));
  });
  if (!stand) return null;
  return hadVat ? "Its prices had VAT in them: write them without, or it is charged twice." : "If a price already has VAT in it, write it without.";
}

/** What a version says of its VAT where the new one says nothing of it: the
 *  venue is not registered any more, or has taken its answer back. Where it is
 *  on top of the lines, the new total is so much less. */
export function vatNotCarried(from: ProposalVersionPayload): { readonly dropped: string; readonly sentence: string } | null {
  if (from.quote === null || from.quote.vat === undefined || !statesVat(from.quote)) return null;
  const { basis, vatMinor } = from.quote.vat;
  if (vatMinor === 0) return { dropped: "that there is no VAT in the total (now not said)", sentence: "That there is no VAT in its total is not carried over." };
  const said = short(vatMinor);
  return basis === "added"
    ? { dropped: `the VAT of ${said} on top of the lines (now left out)`, sentence: `The VAT of ${said} on top of its lines is not carried over, so the total is so much less.` }
    : { dropped: `the VAT of ${said} in the total (now not said)`, sentence: `That ${said} of its total is VAT is not carried over.` };
}
