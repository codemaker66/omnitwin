import { z } from "zod";
import { formatDepositMoney } from "./deposits.js";
import {
  InvoiceContentSchema, dayIn, invoiceContentDigest, invoiceRefusalWords, nextInvoice, type Happened, type InvoiceContent, type InvoiceFrom, type InvoiceRefusal,
} from "./invoice.js";
import type { InvoiceFor } from "./payments.js";
import type { ProposalVersionPayload } from "./proposal.js";
import { SCHEDULE_PARTS_MAX, schedulePartNames } from "./schedule.js";

// ---------------------------------------------------------------------------
// The invoice for one of an accepted proposal's payments, worked out and not
// issued (T-NNN): what the API answers, and the office's page shows.
//
// What it comes to is invoice.ts alone. Here stands what goes round it: why
// there is none, what is left to pay, and what such a paper cannot know. The
// page adds nothing up: every figure on it is one of these.
//
// Nothing here is an invoice. It has no number and no day of issue, and there
// is no field for either.
// ---------------------------------------------------------------------------

/** Which of the agreed payments, the first being 1. A booking without any has one. */
export const INVOICE_PART_MAX = SCHEDULE_PARTS_MAX;

/** The invoices that an accepted version can have, before any of them is worked out: none of one that asks for nothing. */
export function invoicesFor({ quote, schedule }: Pick<ProposalVersionPayload, "quote" | "schedule">): readonly InvoiceFor[] {
  if (quote === null) return [];
  const { parts } = schedule ?? { parts: [] };
  const names = schedulePartNames(parts);
  const agreed = parts.map(({ amountMinor }, index) => ({ part: index + 1, name: names[index] ?? null, amountMinor }));
  return agreed.length > 0 || quote.totalMinor <= 0 ? agreed : [{ part: 1, name: null, amountMinor: quote.totalMinor }];
}

const sumOf = (rows: readonly { readonly amountMinor: number }[]): number => rows.reduce((sum, { amountMinor }) => sum + amountMinor, 0);

/** What is still to be paid of a paper: all that it asks for, less what has come for it. */
export const leftToPay = ({ totalMinor, received }: Pick<InvoiceContent, "totalMinor" | "received">): number => totalMinor - sumOf(received);

/** The VAT agreed for the whole booking, where the paper takes what earlier ones left of it: its own can then be some pence away from its rate. */
function bookingVat({ about, less }: InvoiceContent, from: InvoiceFrom): number | null {
  const vatMinor = from.accepted?.quote?.vat?.vatMinor ?? 0;
  return less.length > 0 && vatMinor > 0 && about.payments.length > 0 ? vatMinor : null;
}

const WorkedOutSchema = z.object({
  paper: InvoiceContentSchema,
  /** The hash of the paper: another one means that something has changed since. */
  seen: z.string().min(1),
  leftMinor: z.number().int().nonnegative(),
  /** The VAT of the whole booking, where this paper has what earlier ones left of it. */
  bookingVatMinor: z.number().int().positive().nullable(),
  /** What the paper does not know, to be read beside it. None of it is on the paper. */
  notes: z.array(z.string().min(1)),
}).superRefine(({ paper, leftMinor }, ctx) => {
  if (leftMinor !== leftToPay(paper)) ctx.addIssue({ code: "custom", path: ["leftMinor"], message: "What is left to pay is what it asks for, less what has come for it" });
});
/** The paper of one payment, with what stands beside it. */
export type WorkedOut = z.infer<typeof WorkedOutSchema>;

/** Read leniently: a reason that a later API adds is still said, in its own words. */
const NoPaperSchema = z.object({
  refusal: z.string().min(1),
  error: z.string().min(1),
  /** What the reason is about: of a day that is needed, `because` says whether one was given that has passed. */
  details: z.looseObject({ because: z.string().optional() }),
});
/** Why there is none. */
export type NoPaper = z.infer<typeof NoPaperSchema>;

export const ProposalInvoicesSchema = z.object({
  /** Where the venue's numbers are taken. "not_started": in its own accounts, as everywhere until it can take them here. */
  numbers: z.string(),
  /** Since when they are taken here. */
  startedOn: z.string().nullable(),
  /** The invoices issued here. */
  invoices: z.array(z.looseObject({ id: z.string() })),
  /** The one that was asked for; null where none was. */
  next: z.union([WorkedOutSchema, NoPaperSchema]).nullable(),
});
export type ProposalInvoices = z.infer<typeof ProposalInvoicesSchema>;

/** Money that went back, as the notes say it. `reported`: the card company's one sum of all it refunded, with the day of its last report. */
export interface WentBack {
  readonly on: string;
  readonly amountMinor: number;
  readonly reported: boolean;
}

/** The money of a proposal as its papers read it, in the order in which it was written down, and what they cannot know of it. */
export interface MoneyOnRecord {
  readonly happened: readonly Happened[];
  readonly back: readonly WentBack[];
  /** Of each deposit that is on record by card and by the venue itself, how much is on both. */
  readonly twice: readonly number[];
  /** What the client has paid by card and the bank still settles: no money yet. */
  readonly onItsWay: readonly number[];
}

/** What is not read off the sums, and is said beside a paper or in place of one. */
export interface BesideAPaper extends Omit<MoneyOnRecord, "happened"> {
  /** The other versions that were accepted before the one that stands. */
  readonly acceptedBefore: readonly number[];
  /** Since when it is gone whom the invoices are made out to, where it was there once. */
  readonly billToClearedOn: string | null;
}

const listed = (words: readonly string[]): string => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1) ?? ""}`);

/** What is said beside a paper once money went back: it knows of no credit note in the venue's own accounts, nor when each of several card refunds was made. */
export function wentBackNotes(back: readonly WentBack[], today: string): readonly string[] {
  if (back.length === 0) return [];
  const said = back.map(({ on, amountMinor }) => `${formatDepositMoney(amountMinor, "GBP")} was given back on ${dayIn(on, today)}`);
  const known = back.length === 1 ? "If your accounts have a credit note for it, this paper does not know of it." : "If your accounts have credit notes for these, this paper does not know of them.";
  const reported = [...new Set(back.filter((one) => one.reported).map(({ on }) => dayIn(on, today)))];
  return [
    `${listed(said)}. ${known}`,
    ...(reported.length === 0 ? [] : [`What was refunded by card is reported as one sum: ${listed(reported)} is the day last reported, and some of it can have gone back before.`]),
  ];
}

function noPaper(refusal: InvoiceRefusal, today: string, clearedOn: string | null): NoPaper {
  const { code, ...details } = refusal;
  const gone = code === "BILL_TO_MISSING" && clearedOn !== null ? `Whom the invoice is made out to was removed on ${dayIn(clearedOn, today)}. It is needed again.` : null;
  return { refusal: code, error: gone ?? invoiceRefusalWords(refusal, today), details };
}

/** What was accepted before can have been invoiced in the venue's own accounts: a second invoice would then ask for it twice. */
export function acceptedBeforeNotes(versions: readonly number[]): readonly string[] {
  if (versions.length === 0) return [];
  return [versions.length === 1
    ? `Version ${String(versions[0])} was accepted before this one. If your accounts have an invoice from it, this paper does not know of it.`
    : `Versions ${listed(versions.map(String))} were accepted before this one. If your accounts have invoices from them, this paper does not know of them.`];
}

/** The client has done their part, and would be asked for it again by a paper that leaves it out without a word. */
export function onItsWayNotes(onItsWay: readonly number[]): readonly string[] {
  return onItsWay.map((minor) => `${formatDepositMoney(minor, "GBP")} of the deposit is on its way by card, and is on no paper until it has come.`);
}

/**
 * What the client's card and the venue's own record both say of one deposit.
 * The two can be one payment seen twice. What is held is then the larger of
 * them, and the papers have both, one or each on its own, for nothing says
 * which it is.
 */
export function heldTwiceNotes(twice: readonly number[]): readonly string[] {
  return twice.map((minor) => `${formatDepositMoney(minor, "GBP")} of the deposit is on record twice, by card and by the venue itself, and the papers here count both. If it is the same money, take the venue's own record back.`);
}

/** Money above all that the booking comes to is on none of its papers, and is said beside the last of them. What is on record twice is said by itself. */
export function aboveNotes({ accepted, happened, part }: Pick<InvoiceFrom, "accepted" | "happened" | "part">, twice: readonly number[]): readonly string[] {
  const quote = accepted?.quote ?? null;
  if (quote === null || part !== invoicesFor({ quote, schedule: accepted?.schedule }).length) return [];
  const signed = happened.reduce((sum, one) => (one.what === "money came" ? sum + one.amountMinor : one.what === "money went back" ? sum - one.amountMinor : sum), 0);
  const above = twice.reduce((sum, minor) => sum - minor, signed) - quote.totalMinor;
  return above <= 0 ? [] : [`${formatDepositMoney(above, "GBP")} more has come than the whole booking comes to. None of that is on a paper here.`];
}

/** The paper of a payment with what stands beside it, or why there is none. */
export function workedOut(from: InvoiceFrom, { acceptedBefore, back, twice, onItsWay, billToClearedOn }: BesideAPaper): WorkedOut | NoPaper {
  const next = nextInvoice(from);
  if (!next.ok) return noPaper(next.refusal, from.today, billToClearedOn);
  const { content: paper } = next;
  return {
    paper, seen: invoiceContentDigest(paper), leftMinor: leftToPay(paper), bookingVatMinor: bookingVat(paper, from),
    notes: [...acceptedBeforeNotes(acceptedBefore), ...wentBackNotes(back, from.today), ...heldTwiceNotes(twice), ...onItsWayNotes(onItsWay), ...aboveNotes(from, twice)],
  };
}

export const isWorkedOut = (next: WorkedOut | NoPaper): next is WorkedOut => "paper" in next;
