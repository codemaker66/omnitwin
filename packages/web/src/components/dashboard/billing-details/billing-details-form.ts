import {
  BILLING_ADDRESS_MAX, BILL_CONTACT_MAX, COMPANY_NUMBER_MAX, ENQUIRY_OCCASION_KEYS, LEGAL_NAME_MAX, SaveVenueBillingDetailsSchema, VAT_NUMBER_FORM,
  occasionLabel, tidyLine, tidyLines, tidyVatNumber, unstorableCharacter, vatAddedTo, vatIncludedIn, vatRateOn,
  type SaveVenueBillingDetails, type VatTreatment, type VenueBillingDetails,
} from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { formatMinorAsCurrency } from "../../../lib/money-input.js";
import { UPDATING_WORDS, routeNotThere } from "../../../lib/older-api.js";
import { fieldStanding } from "../../../lib/saved-or-yours.js";
import { changedWhen } from "../changed-elsewhere.js";
import { venueCalendarDate, venueMoment } from "../enquiries/enquiry-desk-format.js";

// ---------------------------------------------------------------------------
// The venue's billing details in their form (T-NNN). Pure: the section holds
// one BillingWords, kept for the person in desk-words.ts, and every answer from
// the API goes through one of these. What is said of a save belongs to that
// save: the next letter typed, and the next reading, take it away.
//
// Venviewer keeps these answers and does nothing with them yet, so what a save
// does is said in two halves: what the answer means for a price, and
// QUOTES_TODAY, what a quote makes of it.
// ---------------------------------------------------------------------------

/** What the form holds, as typed and chosen. */
export interface BillingDraft {
  readonly legalName: string;
  readonly billingAddress: string;
  readonly companyNumber: string;
  readonly billContact: string;
  readonly registered: "yes" | "no" | "later";
  readonly vatNumber: string;
  readonly basis: "included" | "added" | null;
  readonly usual: VatTreatment | null;
  readonly occasions: readonly string[];
}

export type PaperField = "legalName" | "billingAddress" | "companyNumber" | "billContact";
/** What two people can disagree on. The VAT answers only make sense together, so they are one. */
export type BillingField = PaperField | "vat";
export const PAPER_FIELDS = ["legalName", "billingAddress", "companyNumber", "billContact"] as const satisfies readonly PaperField[];
const BILLING_FIELDS: readonly BillingField[] = [...PAPER_FIELDS, "vat"];

export const FIELD_NAMES: Readonly<Record<BillingField, string>> = {
  legalName: "Name on invoices", billingAddress: "Address on invoices", companyNumber: "Company number", billContact: "Contact for questions about a bill", vat: "VAT",
};
const LONGEST: Readonly<Record<PaperField, number>> = {
  legalName: LEGAL_NAME_MAX, billingAddress: BILLING_ADDRESS_MAX, companyNumber: COMPANY_NUMBER_MAX, billContact: BILL_CONTACT_MAX,
};

/** The words of a field as they would be kept. */
function tidied(draft: BillingDraft, field: PaperField): string {
  return field === "billingAddress" ? tidyLines(draft[field]) : tidyLine(draft[field]);
}

/** The occasions chosen, in the order the venue offers them. */
const inOrder = (occasions: readonly string[]): readonly string[] => ENQUIRY_OCCASION_KEYS.filter((key) => occasions.includes(key));

/** What a draft says in one field, however it was typed. */
function says(draft: BillingDraft, field: BillingField): string {
  if (field !== "vat") return tidied(draft, field);
  if (draft.registered !== "yes") return draft.registered;
  return JSON.stringify([tidyVatNumber(draft.vatNumber), draft.basis, draft.usual, inOrder(draft.occasions)]);
}
const same = (field: BillingField, one: BillingDraft, other: BillingDraft): boolean => says(one, field) === says(other, field);
const sameThroughout = (one: BillingDraft, other: BillingDraft): boolean => BILLING_FIELDS.every((field) => same(field, one, other));

/** The form as it opens over details that stand. */
export function draftOf({ vat, ...paper }: VenueBillingDetails): BillingDraft {
  const registered = vat === null || vat.basis === "not_registered" ? null : vat;
  return {
    legalName: paper.legalName ?? "", billingAddress: paper.billingAddress ?? "", companyNumber: paper.companyNumber ?? "", billContact: paper.billContact ?? "",
    registered: vat === null ? "later" : registered === null ? "no" : "yes",
    vatNumber: registered?.number ?? "", basis: registered?.basis ?? null, usual: registered?.usualTreatment ?? null, occasions: registered?.wholeBookingOccasions ?? [],
  };
}

// ---------------------------------------------------------------------------
// What is wrong with it, and what is sent
// ---------------------------------------------------------------------------

export type MistakeField = PaperField | "vatNumber" | "basis" | "usual";

/** What is wrong, by the field it is said at. */
export function mistakesOf(draft: BillingDraft): Readonly<Partial<Record<MistakeField, string>>> {
  const mistakes: Partial<Record<MistakeField, string>> = {};
  for (const field of PAPER_FIELDS) {
    const text = tidied(draft, field);
    if (text.length > LONGEST[field]) mistakes[field] = `At most ${String(LONGEST[field])} characters: this has ${String(text.length)}.`;
    else if (unstorableCharacter(text) !== null) mistakes[field] = "This has a character in it that cannot be kept. Type it again.";
  }
  if (draft.registered !== "yes") return mistakes;
  if (!VAT_NUMBER_FORM.test(tidyVatNumber(draft.vatNumber))) mistakes.vatNumber = "A VAT number is GB and nine digits, like GB123456789.";
  if (draft.basis === null) mistakes.basis = "Choose how your prices are written.";
  if (draft.usual === null) mistakes.usual = "Choose the usual VAT.";
  return mistakes;
}

/** The save of a draft over the revision it was begun from, held to what the API takes; null while something is wrong with it. */
export function saveOf(draft: BillingDraft, revision: number): SaveVenueBillingDetails | null {
  const sent = SaveVenueBillingDetailsSchema.safeParse({
    legalName: draft.legalName, billingAddress: draft.billingAddress, companyNumber: draft.companyNumber, billContact: draft.billContact,
    vat: draft.registered === "later" ? null
      : draft.registered === "no" ? { basis: "not_registered" }
      : { basis: draft.basis, number: draft.vatNumber, usualTreatment: draft.usual, wholeBookingOccasions: draft.occasions },
    revision,
  });
  return sent.success ? sent.data : null;
}

// ---------------------------------------------------------------------------
// The form's life
// ---------------------------------------------------------------------------

export interface BillingWords {
  readonly open: boolean;
  readonly typed: BillingDraft;
  /** The details a save is checked against. */
  readonly from: VenueBillingDetails;
  /** Fields typed here and changed elsewhere, waiting for the person's choice. */
  readonly asked: readonly BillingField[];
  /** On its way: it cannot be sent again until that has ended. */
  readonly sending: boolean;
  /** What was sent and never answered: it may be stored, or come to be. */
  readonly unanswered: readonly BillingDraft[];
  /** What became of the last save, said beside it. */
  readonly said: string | null;
}

/** The details as they stand, with nothing typed over them. */
export function restingWords(details: VenueBillingDetails): BillingWords {
  return { open: false, typed: draftOf(details), from: details, asked: [], sending: false, unanswered: [], said: null };
}

export function isBillingUnsaved({ typed, from }: BillingWords): boolean {
  return !sameThroughout(typed, draftOf(from));
}

/** Typing takes away what was said of the last save, but not a question that waits. */
export function typeIn(kept: BillingWords, part: Partial<BillingDraft>): BillingWords {
  return { ...kept, typed: { ...kept.typed, ...part }, said: kept.asked.length > 0 ? kept.said : null };
}

export const NOT_THERE = "No answer came to that save, and the details, read again just now, do not have it. What you typed is still here: save again.";
export const NOT_KNOWN = "No answer came to that save, and the details could not be read again, so nobody can tell whether it was saved. What you typed is still here. Saving again is safe.";
export const LANDED_SINCE = "An earlier save of yours went through after all. What you have typed since is not saved yet.";
const CHOOSE = " Choose which are to stand.";
const NOTHING_TO_CHOOSE = " What was changed is shown here now, and it is not what you typed in: save again.";

function changedWords({ updatedAt }: VenueBillingDetails, lost: boolean, nowMs: number): string {
  const when = updatedAt === null ? "" : changedWhen(updatedAt, nowMs);
  return lost
    ? `No answer came to that save, and the details have been changed elsewhere since${when === "" ? "" : `, ${when}`}. Nobody can tell whether yours stood in between.`
    : `These details were changed elsewhere${when === "" ? "" : ` ${when}`}, so yours are not saved.`;
}

function taking(typed: BillingDraft, fields: readonly BillingField[], from: BillingDraft): BillingDraft {
  const { legalName, billingAddress, companyNumber, billContact, ...vat } = from;
  const paper = { legalName, billingAddress, companyNumber, billContact };
  return fields.reduce<BillingDraft>((draft, field) => (field === "vat" ? { ...draft, ...vat } : { ...draft, [field]: paper[field] }), typed);
}

/**
 * The details read again under a form that may hold unsaved words: `refused`
 * when they came with the refusal of a save. A save of one's own that turns up
 * late is never called a change of somebody else's.
 */
export function meetDetails(kept: BillingWords, now: VenueBillingDetails, nowMs: number, refused = false): BillingWords {
  // A save on its way is settled by its own answer; a read older than what stands here says nothing.
  if (kept.sending || now.revision < kept.from.revision) return kept;
  const stands = draftOf(now);
  if (sameThroughout(kept.typed, stands)) return restingWords(now);
  if (kept.unanswered.some((sent) => sameThroughout(sent, stands))) {
    return { ...kept, from: now, asked: [], unanswered: [], said: LANDED_SINCE };
  }
  const { take, ask } = fieldStanding<BillingDraftFields, BillingField>(BILLING_FIELDS, (field, one, other) => one[field] === other[field],
    { shown: fieldsOf(draftOf(kept.from)), now: fieldsOf(stands), typed: fieldsOf(kept.typed) });
  const typed = taking(kept.typed, take, stands);
  // Nothing was typed here: the form shows what stands now, and there is nothing to tell.
  if (sameThroughout(typed, stands)) return { ...restingWords(now), open: kept.open };
  const asked = BILLING_FIELDS.filter((field) => ask.includes(field) || (kept.asked.includes(field) && !same(field, typed, stands)));
  const lost = !refused && kept.unanswered.length > 0;
  const moved = now.revision !== kept.from.revision;
  const said = asked.length > 0 ? changedWords(now, lost, nowMs) + CHOOSE
    : moved ? changedWords(now, lost, nowMs) + NOTHING_TO_CHOOSE
    : lost ? NOT_THERE : null;
  // Once the count has moved on, nothing sent over the older one can still be stored.
  return { ...kept, from: now, typed, asked, unanswered: refused || moved ? [] : kept.unanswered, said };
}

type BillingDraftFields = Readonly<Record<BillingField, string>>;
function fieldsOf(draft: BillingDraft): BillingDraftFields {
  return { legalName: says(draft, "legalName"), billingAddress: says(draft, "billingAddress"), companyNumber: says(draft, "companyNumber"), billContact: says(draft, "billContact"), vat: says(draft, "vat") };
}

/** One field settled. What is saved is already what a save is checked against, so keeping one's own needs nothing more. */
export function settleField(kept: BillingWords, field: BillingField, choice: "saved" | "yours"): BillingWords {
  const typed = choice === "saved" ? taking(kept.typed, [field], draftOf(kept.from)) : kept.typed;
  const asked = kept.asked.filter((one) => one !== field);
  if (asked.length > 0) return { ...kept, typed, asked };
  const settled = { ...kept, typed, asked, unanswered: [], said: null };
  return isBillingUnsaved(settled) ? settled : restingWords(kept.from);
}

const STILL_HERE = "What you typed is still here.";
export const SETTERS = "The venue's administrators and managers set these details";

/** Under the details once a save without an answer was let go: nobody can call it back. */
export const MAY_STILL_STAND = "No answer came to your last save. Should it still go through, it will stand here.";

/** Why a save did not go through, in words the person can act on. */
export function refusedWords(error: unknown): string {
  if (routeNotThere(error)) return `This save did not go through. ${STILL_HERE} ${UPDATING_WORDS}`;
  const status = error instanceof ApiError ? error.status : 0;
  if (status === 401) return `Your sign-in has expired, so this save did not go through. Sign in again in another tab, then save again. ${STILL_HERE}`;
  if (status === 403) return `${SETTERS}, so this save did not go through. ${STILL_HERE}`;
  if (status === 429) return `Too much was asked of Venviewer in a short time, so this save did not go through. Wait a minute, then save again. ${STILL_HERE}`;
  return `Venviewer could not take these details, so this save did not go through. ${STILL_HERE} Look them over, then save again.`;
}

// ---------------------------------------------------------------------------
// What the answers say, and what a save does
// ---------------------------------------------------------------------------

export const NOT_RECORDED = "Not recorded";
/** What the sentences reckon with: £100.00 on the list. */
const EXAMPLE_MINOR = 10_000;
const pounds = (minor: number): string => formatMinorAsCurrency(minor, "GBP");

/** The venue's calendar day, by which a rate is looked up. */
export function vatDay(nowMs: number): string {
  return venueCalendarDate(new Date(nowMs).toISOString()) ?? "";
}

/** "20%", "0%", "Exempt", "Outside VAT". */
export function treatmentName(treatment: VatTreatment, day: string): string {
  if (treatment === "exempt") return "Exempt";
  if (treatment === "outside") return "Outside VAT";
  return `${String(vatRateOn(treatment, day) / 100)}%`;
}

interface ExamplePrice {
  readonly basis: "included" | "added";
  readonly vatMinor: number;
}

/** The VAT in £100.00 on the list, or on top of it; null while the answers do not say. */
function example({ registered, basis, usual }: Pick<BillingDraft, "registered" | "basis" | "usual">, day: string): ExamplePrice | null {
  if (registered !== "yes") return { basis: "included", vatMinor: 0 };
  if (basis === null || usual === null) return null;
  const rate = vatRateOn(usual, day);
  return { basis, vatMinor: basis === "added" ? vatAddedTo(EXAMPLE_MINOR, rate) : vatIncludedIn(EXAMPLE_MINOR, rate) };
}

/** "£100.00 is £120.00 with VAT", "£16.67 of £100.00 is VAT"; null where no VAT is reckoned. It speaks of a figure and
 *  never of what a client pays: that is the figure written on the quote, until VAT is written there too (quotesToday). */
function figureWords(price: ExamplePrice | null, where = ""): string | null {
  if (price === null || price.vatMinor === 0) return null;
  return price.basis === "added" ? `£100.00${where} is ${pounds(EXAMPLE_MINOR + price.vatMinor)} with VAT` : `${pounds(price.vatMinor)} of £100.00${where} is VAT`;
}

/** Under each way of writing prices: what it makes of £100.00 at 20%. */
export function basisHint(basis: "included" | "added", day: string): string {
  return `At ${treatmentName("standard", day)}, ${figureWords(example({ registered: "yes", basis, usual: "standard" }, day), " on the list") ?? ""}.`;
}

// What becomes of a quote today, whatever is answered here. The change that writes VAT on a quote rewrites these, and every sentence about £100.00 with them.
const WRITE_THAT = "Write the figure that the client is to pay.";
/** Beside the figure with VAT wherever it is read, also by somebody who never opens the form; and beside "Prices are before VAT" on the price list. */
export const BEFORE_VAT_TODAY = `Venviewer adds no VAT to a quote yet: a client pays the figures written on it. ${WRITE_THAT}`;

/** Whether a price on the list is another figure with its VAT: before VAT, with a usual VAT over nothing or an occasion at the standard rate. */
function isMoreWithVat(draft: BillingDraft, day: string): boolean {
  return draft.registered === "yes" && draft.basis === "added" && (draft.occasions.length > 0 || (example(draft, day)?.vatMinor ?? 0) > 0);
}

function quotesToday(typed: BillingDraft, day: string): string {
  return `Venviewer adds no VAT to a quote yet, and writes nothing about it there: a client pays the figures written on it. ${isMoreWithVat(typed, day) ? `${WRITE_THAT} ` : ""}Quotes, agreements and deposits already saved stay as they are.`;
}

export const PAPER_ONLY = "These details are kept for the office. No price changes, and nothing that a client opens.";
export const STILL_ASKED = "Answer the questions about VAT, and what they do is said here.";
const LET_GO = "The VAT number, the usual VAT and the occasions are let go.";

const COUNT_AS = { included: "Your prices count as including VAT.", added: "Your prices count as before VAT." } as const;

/** What the occasions come to, where they were changed or are reckoned otherwise than the rest. */
function wholeBookings(typed: BillingDraft, was: BillingDraft, day: string): readonly string[] {
  const changed = inOrder(typed.occasions).join() !== inOrder(was.occasions).join();
  const standard = treatmentName("standard", day);
  if (typed.registered !== "yes") return [];
  if (typed.occasions.length === 0) return changed ? [`No occasion has every item at ${standard} any more.`] : [];
  const there = example({ ...typed, usual: "standard" }, day);
  const otherwise = there?.vatMinor !== example(typed, day)?.vatMinor;
  if (!changed && !otherwise) return [];
  return [`For these occasions every item is at ${standard}: ${occasionsNamed(typed.occasions)}.${otherwise ? ` There ${figureWords(there, " on the list") ?? ""}.` : ""}`];
}

/** What the form says of itself as it stands, sentence by sentence, before the press. */
export function savingDoes(typed: BillingDraft, from: VenueBillingDetails, day: string): readonly string[] {
  const was = draftOf(from);
  if (sameThroughout(typed, was)) return ["Nothing has changed yet."];
  if (same("vat", typed, was)) return [PAPER_ONLY];
  const lets = was.registered === "yes" && typed.registered !== "yes" ? [LET_GO] : [];
  if (typed.registered === "later") return ["Nothing is kept any more about how your prices stand with VAT.", ...lets, quotesToday(typed, day)];
  const now = example(typed, day);
  if (now === null) return [STILL_ASKED];
  const turned = typed.registered !== was.registered || typed.basis !== was.basis;
  const means = typed.registered === "no" ? "The venue counts as not registered for VAT."
    : !turned && typed.usual !== null && typed.usual !== was.usual ? `Your usual VAT is ${treatmentName(typed.usual, day)}.`
    : COUNT_AS[typed.basis ?? "included"];
  const figure = figureWords(now, " on it");
  return [means, `The figures on your price list stay as they are${figure === null ? "" : `: ${figure}`}.`, ...wholeBookings(typed, was, day), ...lets, quotesToday(typed, day)];
}

/** What the button does, by its name: a press that changes how the prices stand with VAT says so. */
export function saveName(typed: BillingDraft, from: VenueBillingDetails, day: string): string {
  const was = draftOf(from);
  const plain = "Save the billing details";
  if (was.registered === "later" || same("vat", typed, was)) return plain;
  if (typed.registered === "no") return "Save as not registered for VAT";
  if (typed.registered === "later") return "Save with no answer about VAT";
  if (typed.basis !== null && (typed.basis !== was.basis || was.registered === "no")) {
    return typed.basis === "added" ? "Save, with prices before VAT" : "Save, with prices including VAT";
  }
  return typed.usual !== null && typed.usual !== was.usual ? `Save, with ${treatmentName(typed.usual, day)} as the usual VAT` : plain;
}

/** "Wedding, Dinner", or that there is none. */
function occasionsNamed(occasions: readonly string[]): string {
  return occasions.length === 0 ? "No occasion" : inOrder(occasions).map((key) => occasionLabel(key) ?? key).join(", ");
}

export interface BillingFact {
  readonly name: string;
  readonly words: string;
  /** What it means for a quote, read under it. */
  readonly note?: string;
}

/** The VAT answers as they are read. */
export function vatFacts(details: VenueBillingDetails, day: string): readonly BillingFact[] {
  return factsOf(draftOf(details), day);
}

function factsOf(draft: BillingDraft, day: string): readonly BillingFact[] {
  const registered: BillingFact = { name: "Registered for VAT", words: draft.registered === "yes" ? "Yes" : draft.registered === "no" ? "No" : NOT_RECORDED };
  if (draft.registered !== "yes") return [registered];
  const number = tidyVatNumber(draft.vatNumber);
  const figure = figureWords(example(draft, day));
  return [
    registered,
    { name: "VAT number", words: number === "" ? NOT_RECORDED : number },
    {
      name: "Prices on the list and in quotes",
      words: draft.basis === null ? NOT_RECORDED : `${draft.basis === "added" ? "Are before VAT" : "Include VAT"}.${figure === null ? "" : ` ${figure}.`}`,
      ...(isMoreWithVat(draft, day) ? { note: BEFORE_VAT_TODAY } : {}),
    },
    { name: "Usual VAT", words: draft.usual === null ? NOT_RECORDED : treatmentName(draft.usual, day) },
    { name: `Everything at ${treatmentName("standard", day)} for`, words: occasionsNamed(draft.occasions) },
  ];
}

/** What a field says, in full, beside what somebody else saved in it. */
export function fieldWords(draft: BillingDraft, field: BillingField, day: string): string {
  if (field === "vat") return factsOf(draft, day).map(({ name, words, note }) => `${name}: ${words}${note === undefined ? "" : `\n${note}`}`).join("\n");
  const text = tidied(draft, field);
  return text === "" ? NOT_RECORDED : text;
}

/** "Last saved by Catherine Tait, Tue 27 Oct, 14:05." */
export function lastSavedWords({ updatedAt, updatedBy }: VenueBillingDetails): string {
  if (updatedAt === null) return "The venue has not kept any billing details here yet.";
  return `Last saved${updatedBy === null ? "" : ` by ${updatedBy}`}, ${venueMoment(updatedAt) ?? updatedAt}.`;
}
