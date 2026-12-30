import { z } from "zod";
import type { VenueBillingValues } from "./billing-details.js";
import { isCalendarDate } from "./calendar-date.js";
import { CanonicalJsonValueSchema, sha256Hex, stableCanonicalJson } from "./canonical-layout-snapshot.js";
import { formatDepositMoney } from "./deposits.js";
import { refuseUnstorable } from "./event-day-ops.js";
import type { QuoteSnapshot } from "./proposal.js";
import { agreedSchedule, type AgreedPayment, type Schedule } from "./schedule.js";
import { VAT_RATE_WHOLE, VAT_TREATMENTS, linePaysMinor, vatIncludedIn, vatRateOn } from "./vat.js";

// ---------------------------------------------------------------------------
// What an invoice comes to, and the paper it is.
//
// How much follows the payments that were agreed; its VAT follows the rates of
// the booking. An invoice for a part is divided over the rates by what is still
// open of each, and the last one takes what is left, so that all of them come to
// the accepted total and to its VAT, to the penny. The VAT of the last can
// therefore be some pence away from its rate: half a penny for each line.
//
// Nothing here reads a clock, a time zone or a store. What it makes is either a
// paper or the reason why there can be none.
//
// The shape is closed. An issued paper is a tax record that is never changed:
// anything new in it needs its readers live a week before anything writes it.
// Its limits are its own and stand here in figures. A page that allows a shorter
// address from tomorrow must not make yesterday's paper unreadable.
// ---------------------------------------------------------------------------

export const INVOICE_SCHEMA_VERSION = "venviewer.invoice.v1";
export const INVOICE_PAPER_DIGEST_PREFIX = "venviewer.invoice-paper.v1:";
export const INVOICE_CONTENT_DIGEST_PREFIX = "venviewer.invoice-content.v1:";

export const INVOICE_ROW_WORDS_MAX = 1_500;
const ROWS_MAX = 200;
const LESS_MAX = 200;
const RECEIVED_MAX = 1_000;
const PAYMENTS_MAX = 24;
const MINOR_MAX = 100_000_000;
/** An invoice issued up to so many days after the event has its own day as its day of tax. */
const DAYS_TO_INVOICE = 14;

/** Words are refused where a reading would have to tidy them: what is read must be what the hash was made of. */
const Words = (max: number) => z.string().min(1).max(max).refine((words) => words === words.trim(), "Words begin and end with a letter, not with a space").superRefine(refuseUnstorable);
const Day = z.string().refine(isCalendarDate, "A day is written YYYY-MM-DD and is in the calendar");

const Minor = z.number().int().min(0).max(MINOR_MAX);
const Received = z.number().int().min(1).max(MINOR_MAX);

/** A rate as a line of the quote keeps it. */
export const InvoiceRateSchema = z.object({ treatment: z.enum(["standard", "reduced", "zero", "exempt", "outside"]), basisPoints: z.number().int().min(0).max(10_000) }).strict()
  .refine(({ treatment, basisPoints }) => (treatment === "standard" || treatment === "reduced") === basisPoints > 0, "Only the standard and the reduced rate are above nought, and both are");
export type InvoiceRate = z.infer<typeof InvoiceRateSchema>;

const Sums = {
  /** Null on every row of a venue that is not registered, whose paper has no word of VAT. */
  rate: InvoiceRateSchema.nullable(),
  netMinor: Minor,
  vatMinor: Minor,
  grossMinor: Minor,
};
type SumsRow = z.infer<z.ZodObject<typeof Sums>>;

function rowComesToItsSums({ rate, netMinor, vatMinor, grossMinor }: SumsRow, ctx: z.RefinementCtx): void {
  if (netMinor + vatMinor !== grossMinor) ctx.addIssue({ code: "custom", path: ["grossMinor"], message: "What is before VAT and the VAT must come to what is with it" });
  if (vatMinor > 0 && (rate?.basisPoints ?? 0) === 0) ctx.addIssue({ code: "custom", path: ["vatMinor"], message: "There is no VAT without a rate" });
}

const RowSchema = z.object({
  words: Words(INVOICE_ROW_WORDS_MAX),
  /** Both, on a row that is a line of the booking; neither, on one that is part of several. */
  quantity: z.number().int().min(1).max(10_000).nullable(),
  /** The price of one before VAT, in pounds. Four decimals where pence are not enough: the row's sum is the figure that counts. */
  each: z.string().regex(/^\d+\.\d{2}(?:\d{2})?$/u).nullable(),
  ...Sums,
}).strict().superRefine(rowComesToItsSums)
  .refine(({ quantity, each }) => (quantity === null) === (each === null), "A quantity and the price of one stand together");
export type InvoiceRow = z.infer<typeof RowSchema>;

/**
 * What is taken off the booking at one rate: what an earlier invoice comes to
 * after its credit notes, or, without a label, what credit notes have taken off
 * the booking itself. An earlier one has no day on a paper that is not issued
 * here, where its label is "the deposit".
 */
const LessSchema = z.object({ label: Words(60).nullable(), issuedOn: Day.nullable(), ...Sums }).strict().superRefine(rowComesToItsSums)
  .refine(({ label, issuedOn }) => label !== null || issuedOn === null, "Only an invoice has the day it was issued on");
export type InvoiceLess = z.infer<typeof LessSchema>;
const AmountSchema = z.object(Sums).strict().superRefine(rowComesToItsSums).refine(({ grossMinor }) => grossMinor > 0, "A rate of which nothing is asked is left out");
export type InvoiceAmount = z.infer<typeof AmountSchema>;

export const InvoiceReceiptSchema = z.object({ on: Day, how: Words(60), amountMinor: Received }).strict();
export type InvoiceReceipt = z.infer<typeof InvoiceReceiptSchema>;

export const InvoiceBillToSchema = z.object({ name: Words(200), address: Words(500), reference: Words(60).nullable() }).strict();
export type InvoiceBillTo = z.infer<typeof InvoiceBillToSchema>;

export const InvoicePayToSchema = z.object({ accountName: Words(200), sortCode: z.string().regex(/^\d{2}-\d{2}-\d{2}$/u), accountNumber: z.string().regex(/^\d{8}$/u) }).strict();
export type InvoicePayTo = z.infer<typeof InvoicePayToSchema>;

/** One of the agreed payments, the first being 1, and how much of the invoice is for it. */
const PaymentAskedSchema = z.object({ number: z.number().int().min(1).max(PAYMENTS_MAX), amountMinor: Received }).strict();
export type PaymentAsked = z.infer<typeof PaymentAskedSchema>;

/** How much of the invoice has another day of tax than the day it is issued, and the VAT in that. */
const TaxPointSchema = z.object({ on: Day, amountMinor: Received, vatMinor: Minor }).strict();
export type InvoiceTaxPoint = z.infer<typeof TaxPointSchema>;

const Content = {
  schemaVersion: z.literal(INVOICE_SCHEMA_VERSION),
  /** A test is no invoice: it says so, and has no bank details. */
  test: z.boolean(),
  from: z.object({
    name: Words(200), address: Words(500), companyNumber: Words(20).nullable(),
    vatNumber: z.string().regex(/^GB(?:\d{9}|\d{12})$/u).nullable(), contact: Words(200).nullable(),
  }).strict(),
  to: InvoiceBillToSchema,
  about: z.object({
    title: Words(200), eventDay: Day.nullable(), version: z.number().int().positive(),
    /** Which of the agreed payments: "Deposit", "Second payment and balance". Null where none were agreed, and for an event that is off. */
    part: Words(200).nullable(),
    /** The same by their numbers, so that a later one knows which of them has its invoice. */
    payments: z.array(PaymentAskedSchema).max(PAYMENTS_MAX),
    agreedTotalMinor: Minor,
  }).strict(),
  rows: z.array(RowSchema).min(1).max(ROWS_MAX),
  less: z.array(LessSchema).max(LESS_MAX),
  /** What is asked for at each rate, what is exempt apart from what is taxed. */
  amounts: z.array(AmountSchema).min(1).max(8),
  currency: z.literal("GBP"),
  netMinor: Minor,
  vatMinor: Minor,
  totalMinor: Minor,
  /** What had come for it before it was issued. */
  received: z.array(InvoiceReceiptSchema).max(RECEIVED_MAX),
  /** The days of tax that are not the day it is issued. */
  taxPoints: z.array(TaxPointSchema).max(RECEIVED_MAX + 1),
  payTo: InvoicePayToSchema.nullable(),
  dueOn: Day,
};

const sum = <Row>(rows: readonly Row[], of: (row: Row) => number): number => rows.reduce((total, row) => total + of(row), 0);
const keyOf = (rate: InvoiceRate | null): string => (rate === null ? "none" : `${rate.treatment} ${String(rate.basisPoints)}`);

/** The rows, less what earlier invoices took, come to the amounts at each rate, and those to the total. */
function addsUp(content: z.infer<z.ZodObject<typeof Content>>, ctx: z.RefinementCtx): void {
  const refuse = (path: string, message: string): void => { ctx.addIssue({ code: "custom", path: [path], message }); };
  const { about, rows, less, amounts, received, taxPoints, totalMinor } = content;
  const left = new Map<string, { gross: number; vat: number }>();
  const count = (of: readonly SumsRow[], sign: 1 | -1): void => {
    for (const { rate, grossMinor, vatMinor } of of) {
      const at = left.get(keyOf(rate)) ?? { gross: 0, vat: 0 };
      left.set(keyOf(rate), { gross: at.gross + sign * grossMinor, vat: at.vat + sign * vatMinor });
    }
  };
  count(rows, 1);
  count(less, -1);
  count(amounts, -1);
  if ([...left.values()].some(({ gross, vat }) => gross !== 0 || vat !== 0)) refuse("amounts", "The rows, less what earlier invoices took, must come to the amounts at each rate");
  if (new Set(amounts.map(({ rate }) => keyOf(rate))).size !== amounts.length) refuse("amounts", "Each rate has one amount");
  if (content.netMinor !== sum(amounts, (one) => one.netMinor) || content.vatMinor !== sum(amounts, (one) => one.vatMinor) || totalMinor !== sum(amounts, (one) => one.grossMinor)) {
    refuse("totalMinor", "The amounts must come to the total and its VAT");
  }
  const rated = rows.some(({ rate }) => rate !== null);
  if ([...rows, ...less, ...amounts].some(({ rate }) => (rate !== null) !== rated)) refuse("rows", "Every row has a rate or none has");
  if ((content.from.vatNumber !== null) !== rated) refuse("from", "The VAT number stands on a paper with rates, and on no other");
  if (!rated && taxPoints.length > 0) refuse("taxPoints", "A paper without rates has no day of tax");
  if (sum(received, ({ amountMinor }) => amountMinor) > totalMinor) refuse("received", "No more can have come for it than it is for");
  const dated = sum(taxPoints, ({ amountMinor }) => amountMinor), datedVat = sum(taxPoints, ({ vatMinor }) => vatMinor);
  if (dated > totalMinor || datedVat > content.vatMinor || (dated === totalMinor && datedVat !== content.vatMinor)) refuse("taxPoints", "The days of tax have no more than it is for, and all of it has all of its VAT");
  if (taxPoints.some(({ on, amountMinor, vatMinor }, index) => vatMinor > amountMinor || (index > 0 && on <= (taxPoints[index - 1]?.on ?? "")))) refuse("taxPoints", "Each day of tax stands once, in their order, with no more VAT than money");
  if ((about.part === null) !== (about.payments.length === 0)) refuse("about", "The payments it is for are named, and those it names are listed");
  if (about.payments.length > 0 && sum(about.payments, ({ amountMinor }) => amountMinor) !== totalMinor) refuse("about", "What it asks of each payment must come to the total");
  if (about.payments.some(({ number }, index) => index > 0 && number <= (about.payments[index - 1]?.number ?? 0))) refuse("about", "Each payment is listed once, in their order");
  if (content.test && content.payTo !== null) refuse("payTo", "A test has no bank details");
}

/** Everything on an invoice but its number and its day. */
export const InvoiceContentSchema = z.object(Content).strict().superRefine(addsUp);
export type InvoiceContent = z.infer<typeof InvoiceContentSchema>;

/** An issued invoice. */
export const InvoicePaperSchema = z.object({ ...Content, label: z.string().min(1).max(20), number: z.number().int().positive(), issuedOn: Day }).strict()
  .superRefine((paper, ctx) => {
    addsUp(paper, ctx);
    const refuse = (path: string, message: string): void => { ctx.addIssue({ code: "custom", path: [path], message }); };
    const { issuedOn, label, number, less, received, taxPoints, dueOn } = paper;
    if (!label.endsWith(String(number).padStart(4, "0"))) refuse("label", "The label must have the number");
    if (dueOn < issuedOn) refuse("dueOn", "It cannot be due before it is issued");
    if (less.some((one) => one.label !== null && (one.issuedOn === null || one.issuedOn > issuedOn))) refuse("less", "An earlier invoice has the day it was issued on");
    if (received.some(({ on }) => on > issuedOn)) refuse("received", "Only what came before it was issued stands on it");
    if (taxPoints.some(({ on }) => on >= issuedOn)) refuse("taxPoints", "A day of tax that is not its own is an earlier one");
  });
export type InvoicePaper = z.infer<typeof InvoicePaperSchema>;

const digest = (prefix: string, paper: InvoiceContent | InvoicePaper): string => sha256Hex(`${prefix}${stableCanonicalJson(CanonicalJsonValueSchema.parse(paper))}`);

/** What an issued paper is known by, for as long as it is kept. */
export function invoicePaperDigest(paper: InvoicePaper): string {
  return digest(INVOICE_PAPER_DIGEST_PREFIX, paper);
}

/** What somebody read before they issued it: a press sends it back, and nothing is issued where it has become another. */
export function invoiceContentDigest(content: InvoiceContent): string {
  return digest(INVOICE_CONTENT_DIGEST_PREFIX, content);
}

/** A stored paper as it was issued, or null: one that is not what its hash was made of is never shown as an invoice. */
export function readInvoicePaper(stored: unknown, hash: string): InvoicePaper | null {
  const read = InvoicePaperSchema.safeParse(stored);
  return read.success && invoicePaperDigest(read.data) === hash ? read.data : null;
}

// ---------------------------------------------------------------------------
// The sums.
// ---------------------------------------------------------------------------

/** What the client pays at one rate, and the VAT in it. */
export interface RateSum {
  readonly rate: InvoiceRate | null;
  readonly grossMinor: number;
  readonly vatMinor: number;
}

type GrossAndVat = Pick<RateSum, "grossMinor" | "vatMinor">;
const added = (of: readonly GrossAndVat[]): GrossAndVat => ({ grossMinor: sum(of, ({ grossMinor }) => grossMinor), vatMinor: sum(of, ({ vatMinor }) => vatMinor) });
/** A sum less others, its VAT less theirs. */
function without(one: GrossAndVat, others: readonly GrossAndVat[]): GrossAndVat {
  const off = added(others);
  return { grossMinor: one.grossMinor - off.grossMinor, vatMinor: one.vatMinor - off.vatMinor };
}

type QuoteLine = QuoteSnapshot["lineItems"][number];
const rateOf = ({ vat }: QuoteLine): InvoiceRate | null => (vat === undefined ? null : { treatment: vat.treatment, basisPoints: vat.rateBasisPoints });

/** A quote's lines added up by rate: the highest first, then in the order of the treatments. One sum without a rate where its lines have none. */
export function ratesOf(quote: QuoteSnapshot): readonly RateSum[] {
  const byRate = new Map<string, RateSum>();
  for (const line of quote.lineItems) {
    const rate = rateOf(line);
    const at = byRate.get(keyOf(rate));
    byRate.set(keyOf(rate), { rate, grossMinor: (at?.grossMinor ?? 0) + linePaysMinor(quote, line), vatMinor: (at?.vatMinor ?? 0) + (line.vat?.vatMinor ?? 0) });
  }
  const place = ({ rate }: RateSum): number => (rate === null ? 0 : VAT_TREATMENTS.indexOf(rate.treatment));
  return [...byRate.values()].sort((a, b) => (b.rate?.basisPoints ?? 0) - (a.rate?.basisPoints ?? 0) || place(a) - place(b));
}

/**
 * An amount divided by the weight of what is open. The pennies left over go one
 * each to the largest remainders, of two that are equal to the earlier. In whole
 * numbers of any size: two sums of a million pounds multiplied are above what a
 * number counts without loss. Never asked for more than is open.
 */
export function shareOut(amountMinor: number, open: readonly number[]): readonly number[] {
  const all = BigInt(sum(open, (one) => one));
  if (all === 0n) return open.map(() => 0);
  const parts = open.map((one, index) => {
    const product = BigInt(amountMinor) * BigInt(one);
    return { index, share: Number(product / all), remainder: product % all };
  });
  const over = amountMinor - sum(parts, ({ share }) => share);
  const first = new Set([...parts].sort((a, b) => (a.remainder === b.remainder ? a.index - b.index : a.remainder < b.remainder ? 1 : -1)).slice(0, over).map(({ index }) => index));
  return parts.map(({ index, share }) => share + (first.has(index) ? 1 : 0));
}

/**
 * The part of what is open that an amount takes. Its VAT is worked out from its
 * own rate, never more than is open, and never so little that more VAT than money
 * would be left. So what takes all of a rate takes all its VAT, and a quote of
 * many lines of a few pence, which rounded line by line holds far more VAT than
 * its rate, still comes out.
 */
function takenOf(amountMinor: number, open: readonly RateSum[]): readonly RateSum[] {
  const shares = shareOut(amountMinor, open.map(({ grossMinor }) => grossMinor));
  return open.map(({ rate, grossMinor, vatMinor }, index) => {
    const share = shares[index] ?? 0;
    const own = Math.min(vatMinor, vatIncludedIn(share, rate?.basisPoints ?? 0));
    return { rate, grossMinor: share, vatMinor: Math.max(own, vatMinor - (grossMinor - share)) };
  });
}

// ---------------------------------------------------------------------------
// The next invoice.
// ---------------------------------------------------------------------------

/**
 * Why some of an invoice was credited. It is wrong and will be made out again;
 * the event is not going ahead; the version accepted since comes to less; less
 * is to be paid than was agreed. Only the last takes something off the booking
 * itself, and only for as long as that version is the accepted one: a newer one
 * has it in its own total. Everything else can be invoiced again.
 */
export const CREDIT_REASONS = ["mistake", "cancelled", "version", "reduction"] as const;
export type CreditReason = (typeof CREDIT_REASONS)[number];

/** What a credit note took off an earlier invoice at one rate. */
export interface EarlierCredit extends GrossAndVat {
  readonly because: CreditReason;
  /** The version that was the accepted one when it was made. */
  readonly version: number;
}

/** What an earlier invoice asked for at one rate, and what credit notes have taken off it since. */
export interface EarlierAmount extends RateSum {
  readonly credits: readonly EarlierCredit[];
}

export interface EarlierInvoice {
  readonly label: string;
  readonly issuedOn: string | null;
  /** The accepted version it was for, and which of its payments: none where none were agreed, and for an event that was off. */
  readonly version: number;
  readonly payments: readonly PaymentAsked[];
  readonly amounts: readonly EarlierAmount[];
}

export interface MoneyHeld {
  /** Each payment that came, less what was put right of it as written down wrongly. */
  readonly received: readonly InvoiceReceipt[];
  /** What was given back since. */
  readonly backMinor: number;
}

/** All that an invoice is worked out from. Its days are days of the venue's calendar. */
export interface InvoiceFrom {
  readonly test: boolean;
  readonly today: string;
  /** The accepted version; null while none is. `recordedOn` is the day its acceptance went on record. */
  readonly accepted: { readonly version: number; readonly title: string; readonly quote: QuoteSnapshot | null; readonly schedule?: Schedule | undefined; readonly recordedOn: string } | null;
  readonly event: { readonly day: string | null; readonly goingAhead: boolean };
  /** The invoices of this proposal, the oldest first. */
  readonly earlier: readonly EarlierInvoice[];
  readonly money: MoneyHeld;
  readonly venue: VenueBillingValues;
  readonly billTo: InvoiceBillTo | null;
  readonly payTo: InvoicePayTo | null;
  /** The day somebody typed. Taken only where nothing agreed gives one. */
  readonly dueOn: string | null;
  /** Null where the numbers are taken here. Else the payment to work out, the first being 1: nothing here knows what those
   *  accounts have invoiced, so those before it count as invoiced the way they were agreed, and `earlier` is not looked at. */
  readonly part: number | null;
}

/** Why there can be no invoice, in the order in which they are said: what nobody can put right, what a new version does, what somebody fills in. */
export const INVOICE_REFUSALS = [
  "NOT_ACCEPTED", "NO_QUOTE", "NO_SUCH_PART", "EVENT_OFF", "VAT_NOT_STATED", "VAT_STATUS_CHANGED", "RATE_CHANGED", "CREDIT_FIRST", "NOTHING_LEFT",
  "BILLING_DETAILS_MISSING", "BILL_TO_MISSING", "DUE_DAY_NEEDED",
] as const;

export type InvoiceRefusal =
  | { readonly code: "NOT_ACCEPTED" | "BILL_TO_MISSING" }
  | { readonly code: "NO_QUOTE" | "NO_SUCH_PART"; readonly version: number }
  /** `aboveMinor` is what is held above all that this version can be invoiced for. */
  | { readonly code: "EVENT_OFF"; readonly forOnePart: boolean; readonly version: number; readonly aboveMinor: number }
  /** A new version puts these right, but nobody accepts one for an event that is off: `keptMinor` is what is held of that, else null. */
  | { readonly code: "VAT_NOT_STATED" | "VAT_STATUS_CHANGED" | "RATE_CHANGED"; readonly version: number; readonly keptMinor: number | null }
  /** Invoices come to more at this rate than the accepted version has. `creditMinor` is what to credit of the latest that has any of it. */
  | { readonly code: "CREDIT_FIRST"; readonly version: number; readonly rate: InvoiceRate | null; readonly invoicedMinor: number; readonly agreedMinor: number; readonly label: string; readonly creditMinor: number }
  | { readonly code: "NOTHING_LEFT"; readonly version: number; readonly agreedTotalMinor: number }
  /** Which of them are missing. */
  | { readonly code: "BILLING_DETAILS_MISSING"; readonly name: boolean; readonly address: boolean; readonly vat: boolean }
  | { readonly code: "DUE_DAY_NEEDED"; readonly version: number; readonly because: "no_payments" | "no_day" | "day_passed" };

export type NextInvoice = { readonly ok: true; readonly content: InvoiceContent } | { readonly ok: false; readonly refusal: InvoiceRefusal };

const heldMinor = ({ received, backMinor }: MoneyHeld): number => Math.max(0, sum(received, ({ amountMinor }) => amountMinor) - backMinor);

/** Where an invoice stands in the money: behind so much, and up to so much of it. */
export interface MoneyPlace { readonly fromMinor: number; readonly toMinor: number }

/**
 * The money that came for one invoice. All that is held is one line of pounds in
 * the order in which they came, and an invoice has those at its place. What went
 * back is taken off the latest.
 */
export function receiptsFor(money: MoneyHeld, places: readonly MoneyPlace[]): readonly InvoiceReceipt[] {
  const held = heldMinor(money);
  const its = new Map<string, InvoiceReceipt>();
  let from = 0;
  for (const { on, how, amountMinor } of [...money.received].sort((a, b) => (a.on < b.on ? -1 : a.on > b.on ? 1 : 0))) {
    const to = Math.min(held, from + amountMinor);
    const has = sum(places, ({ fromMinor, toMinor }) => Math.max(0, Math.min(to, toMinor) - Math.max(from, fromMinor)));
    from = to;
    if (has === 0) continue;
    const key = `${on} ${how}`;
    its.set(key, { on, how, amountMinor: (its.get(key)?.amountMinor ?? 0) + has });
  }
  return [...its.values()];
}

const daysAfter = (day: string, other: string): number => Math.round((Date.parse(`${other}T00:00:00.000Z`) - Date.parse(`${day}T00:00:00.000Z`)) / 86_400_000);

/**
 * The days of tax that are not the day of issue, each with its VAT. Money that
 * came before the event and before its invoice has its own day; the rest has the
 * event's once the invoice is more than 14 days behind it. Money that came after
 * the event makes no day of its own.
 */
function taxPointsOf(received: readonly InvoiceReceipt[], amounts: readonly RateSum[], today: string, eventDay: string | null): readonly InvoiceTaxPoint[] {
  const byDay = new Map<string, number>();
  for (const { on, amountMinor } of received) {
    if (on < today && (eventDay === null || on < eventDay)) byDay.set(on, (byDay.get(on) ?? 0) + amountMinor);
  }
  const rest = sum(amounts, ({ grossMinor }) => grossMinor) - sum([...byDay.values()], (amountMinor) => amountMinor);
  if (eventDay !== null && rest > 0 && daysAfter(eventDay, today) > DAYS_TO_INVOICE) byDay.set(eventDay, rest);
  let open = amounts;
  return [...byDay].map(([on, amountMinor]) => {
    const taken = takenOf(amountMinor, open);
    open = open.map((one, index) => ({ rate: one.rate, ...without(one, taken.slice(index, index + 1)) }));
    return { on, amountMinor, vatMinor: sum(taken, ({ vatMinor }) => vatMinor) };
  });
}

/**
 * Whether a rate of the quote is no longer the one for this sum. A sum has the
 * rate of its day of tax, and that can lie before a change: money that came
 * before it, or an event before it. For the rest of an event that is over, the
 * venue may keep to the event's own rate. A quote written after a change holds,
 * also for money from before it: no newer version could say that better.
 */
function hasAnotherRate(rate: InvoiceRate, days: readonly string[], restHasToday: boolean, today: string, eventDay: string | null): boolean {
  const holds = (day: string): boolean => vatRateOn(rate.treatment, day) === rate.basisPoints;
  if (holds(today)) return false;
  return days.some((day) => !holds(day)) || (restHasToday && !holds(eventDay !== null && eventDay < today ? eventDay : today));
}

const tidy = (words: string | null): string | null => (words === null || words.trim() === "" ? null : words.trim());
const small = (words: string): string => words.charAt(0).toLowerCase() + words.slice(1);

/** One invoice as it stands today, at each of its rates. */
interface InvoiceStands extends Omit<EarlierInvoice, "amounts"> {
  /** `toPay` is what the client pays of it after every credit note; `taken` what no later invoice may ask for again. */
  readonly rates: readonly { readonly rate: InvoiceRate | null; readonly toPay: GrossAndVat; readonly taken: GrossAndVat }[];
}

const standing = (earlier: readonly EarlierInvoice[], version: number): readonly InvoiceStands[] => earlier.map(({ amounts, ...its }) => ({
  ...its,
  rates: amounts.map(({ credits, ...asked }) => ({
    rate: asked.rate, toPay: without(asked, credits), taken: without(asked, credits.filter((one) => one.because !== "reduction" || one.version !== version)),
  })),
}));

interface RateStands {
  readonly rate: InvoiceRate | null;
  readonly agreed: GrossAndVat;
  readonly toPay: GrossAndVat;
  readonly taken: GrossAndVat;
  /** What the next invoices have still to ask for. */
  readonly open: RateSum;
}

/** The booking at each rate, first those of the accepted version, then any that only its invoices have. */
function byRateNow(agreed: readonly RateSum[], stands: readonly InvoiceStands[]): readonly RateStands[] {
  const invoiced = stands.flatMap(({ rates }) => rates);
  const rates = new Map([...agreed, ...invoiced].map(({ rate }) => [keyOf(rate), rate]));
  return [...rates].map(([key, rate]) => {
    const its = added(agreed.filter((one) => keyOf(one.rate) === key));
    const at = invoiced.filter((one) => keyOf(one.rate) === key);
    const taken = added(at.map((one) => one.taken));
    const grossMinor = Math.max(0, its.grossMinor - taken.grossMinor);
    // A newer version can have a penny less VAT than its older invoices took, by its other lines. None is given back here.
    return { rate, agreed: its, toPay: added(at.map(({ toPay }) => toPay)), taken, open: { rate, grossMinor, vatMinor: Math.min(grossMinor, Math.max(0, its.vatMinor - taken.vatMinor)) } };
  });
}

/** Whether what is open is just what the booking has less what was taken of it: then a paper can list the one and take off the other. */
const meets = ({ agreed, taken, open }: RateStands): boolean => open.grossMinor === agreed.grossMinor - taken.grossMinor && open.vatMinor === agreed.vatMinor - taken.vatMinor;

/** How much each of its payments has of what an invoice stands for: the first of them have theirs first. */
function overPayments(minor: number, payments: readonly PaymentAsked[]): readonly PaymentAsked[] {
  let left = minor;
  return payments.map(({ number, amountMinor }) => {
    const has = Math.min(left, amountMinor);
    left -= has;
    return { number, amountMinor: has };
  });
}

/**
 * What the invoices have of each agreed payment. Those of the accepted version
 * say which they were for. The others cannot: an older version had payments of its
 * own, and what is kept of an event that is off is for none.
 */
function byPayment(stands: readonly InvoiceStands[], version: number, of: "toPay" | "taken"): { readonly own: ReadonlyMap<number, number>; readonly others: number } {
  const own = new Map<number, number>();
  let others = 0;
  for (const { version: its, payments, rates } of stands) {
    const minor = sum(rates, (rate) => rate[of].grossMinor);
    if (its !== version || payments.length === 0) others += minor;
    else for (const { number, amountMinor } of overPayments(minor, payments)) own.set(number, (own.get(number) ?? 0) + amountMinor);
  }
  return { own, others };
}

/** "Deposit", "Deposit and second payment", "Rest of the deposit, second payment and balance". */
function namesOf(its: readonly { readonly name: string; readonly filledMinor: number }[]): string {
  const said = its.map(({ name, filledMinor }, index) => (filledMinor > 0 ? `${index === 0 ? "Rest" : "rest"} of the ${small(name)}` : index === 0 ? name : small(name)));
  return said.length < 2 ? said.join("") : `${said.slice(0, -1).join(", ")} and ${said.at(-1) ?? ""}`;
}

interface Asked {
  readonly payments: readonly PaymentAsked[];
  readonly names: string | null;
  /** Whether the last of the booking is in it. */
  readonly last: boolean;
  /** Its agreed day: null where it has none, or none were agreed. */
  readonly day: string | null;
}

/**
 * Which of the agreed payments it is for. Each has what its own invoices still
 * stand for; what the others took fills them from the top, as money does. The
 * next invoice is for the first that is not full, with every other one that is
 * not, up to the last whose day is today or past: two late payments are one
 * paper, and a payment without a day that stands between them goes with them.
 * `one` asks for the first alone.
 */
function askedOf(agreed: readonly AgreedPayment[], stands: readonly InvoiceStands[], version: number, takenMinor: number, today: string, one: boolean): Asked {
  const { own } = byPayment(stands, version, "taken");
  let others = takenMinor - sum([...own.values()], (minor) => minor);
  const open = agreed.map(({ name, amountMinor, countsFrom }, index) => {
    const has = own.get(index + 1) ?? 0;
    const more = Math.min(others, amountMinor - has);
    others -= more;
    return { number: index + 1, name, countsFrom, filledMinor: has + more, amountMinor: amountMinor - has - more };
  }).filter(({ amountMinor }) => amountMinor > 0);
  const until = one ? 0 : open.reduce((latest, { countsFrom }, index) => (countsFrom !== null && countsFrom <= today ? index : latest), 0);
  const its = open.slice(0, until + 1);
  return {
    payments: its.map(({ number, amountMinor }) => ({ number, amountMinor })), names: namesOf(its),
    last: its.at(-1)?.number === agreed.length, day: its.length > 1 ? today : its[0]?.countsFrom ?? null,
  };
}

/**
 * Its places in the money. The agreed payments have it from the top, whatever
 * was invoiced first, so a deposit that is made out again has the money that came
 * for the deposit. Before them all stand the invoices that name no payment of
 * this version. One that names none itself comes after everything.
 */
function placesOf(payments: readonly PaymentAsked[], totalMinor: number, stands: readonly InvoiceStands[], version: number): readonly MoneyPlace[] {
  const { own, others } = byPayment(stands, version, "toPay");
  const before = (number: number): number => others + sum([...own], ([its, minor]) => (its <= number ? minor : 0)) + sum(payments, (one) => (one.number < number ? one.amountMinor : 0));
  return (payments.length === 0 ? [{ number: Infinity, amountMinor: totalMinor }] : payments)
    .map(({ number, amountMinor }) => ({ fromMinor: before(number), toMinor: before(number) + amountMinor }));
}

/** The payments before one, as though each had been invoiced the way it was agreed. */
function asAgreed(agreed: readonly RateSum[], payments: readonly AgreedPayment[], version: number): readonly EarlierInvoice[] {
  let open = agreed;
  return payments.map(({ name, amountMinor }, index) => {
    const taken = takenOf(amountMinor, open);
    open = open.map((one, at) => ({ rate: one.rate, ...without(one, taken.slice(at, at + 1)) }));
    return { label: `the ${small(name)}`, issuedOn: null, version, payments: [{ number: index + 1, amountMinor }], amounts: taken.map((one) => ({ ...one, credits: [] })) };
  });
}

/** The price of one before VAT: in pounds and pence where that is exact, else with four decimals, half of the last going up. */
function eachBeforeVat(unitMinor: number, rateInIt: number): string {
  const whole = VAT_RATE_WHOLE + rateInIt;
  const inPence = unitMinor * VAT_RATE_WHOLE;
  const [figure, decimals] = inPence % whole === 0 ? [inPence / whole, 2] : [Math.floor((2 * inPence * 100 + whole) / (2 * whole)), 4];
  const digits = String(figure).padStart(decimals + 1, "0");
  return `${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`;
}

/** The booking's own lines, as they were agreed. */
function rowsOfBooking(quote: QuoteSnapshot): readonly InvoiceRow[] {
  return quote.lineItems.map((line) => {
    const grossMinor = linePaysMinor(quote, line);
    const vatMinor = line.vat?.vatMinor ?? 0;
    return {
      words: line.description.trim(), quantity: line.quantity, each: eachBeforeVat(line.unitAmountMinor, quote.vat?.basis === "included" ? line.vat?.rateBasisPoints ?? 0 : 0),
      rate: rateOf(line), netMinor: grossMinor - vatMinor, vatMinor, grossMinor,
    };
  });
}

const withNet = ({ rate, grossMinor, vatMinor }: RateSum): InvoiceAmount => ({ rate, netMinor: grossMinor - vatMinor, vatMinor, grossMinor });

/** What is taken off them: each invoice that still asks for something, and at the end what was taken off the booking itself. */
function lessOf(stands: readonly InvoiceStands[], rates: readonly RateStands[]): readonly InvoiceLess[] {
  return [
    ...stands.flatMap(({ label, issuedOn, rates: its }) => its.map(({ rate, toPay }) => ({ label, issuedOn, ...withNet({ rate, ...toPay }) }))),
    ...rates.map(({ rate, taken, toPay }) => ({ label: null, issuedOn: null, ...withNet({ rate, ...without(taken, [toPay]) }) })),
  ].filter(({ grossMinor }) => grossMinor > 0);
}

/** What a row for a part says: "Deposit for: Grand Hall hire; Dinner". Too long, it stops at a whole item and says where the others stand. */
export function invoiceRowWords(what: string, items: readonly string[], version: number): string {
  const others = ` and the other items of version ${String(version)} of the proposal`;
  let words = `${what} for: `;
  for (const [index, item] of items.entries()) {
    const longer = `${words}${index === 0 ? "" : "; "}${item}`;
    if (longer.length + (index === items.length - 1 ? 0 : others.length) > INVOICE_ROW_WORDS_MAX) return `${words}${others}`;
    words = longer;
  }
  return words;
}

/** One row for each rate, which names what it is for. */
function rowsByRate(quote: QuoteSnapshot, amounts: readonly InvoiceAmount[], what: string, version: number): readonly InvoiceRow[] {
  return amounts.map((amount) => {
    const items = quote.lineItems.filter((line) => keyOf(rateOf(line)) === keyOf(amount.rate) && line.lineTotalMinor > 0).map(({ description }) => description.trim().replace(/\s+/gu, " "));
    return { words: invoiceRowWords(what, [...new Set(items)], version), quantity: null, each: null, ...amount };
  });
}

const refused = (refusal: InvoiceRefusal): NextInvoice => ({ ok: false, refusal });

/** The first rate of which the client is asked for more than was agreed, with the latest invoice that still asks for some of it. */
function creditFirst(rates: readonly RateStands[], stands: readonly InvoiceStands[], version: number): InvoiceRefusal | null {
  const over = rates.find(({ agreed, toPay }) => toPay.grossMinor > agreed.grossMinor);
  if (over === undefined) return null;
  const left = stands.map(({ label, rates: its }) => ({ label, minor: sum(its, ({ rate, toPay }) => (keyOf(rate) === keyOf(over.rate) ? toPay.grossMinor : 0)) })).filter(({ minor }) => minor > 0).at(-1);
  const [agreedMinor, invoicedMinor] = [over.agreed.grossMinor, over.toPay.grossMinor];
  return { code: "CREDIT_FIRST", version, rate: over.rate, invoicedMinor, agreedMinor, label: left?.label ?? "", creditMinor: Math.min(invoicedMinor - agreedMinor, left?.minor ?? 0) };
}

/** The next invoice of a booking, or why there can be none. */
export function nextInvoice(from: InvoiceFrom): NextInvoice {
  const { accepted, event, today, venue, billTo } = from;
  if (accepted === null) return refused({ code: "NOT_ACCEPTED" });
  const { version, quote } = accepted;
  if (quote === null) return refused({ code: "NO_QUOTE", version });
  const agreed = agreedSchedule(accepted, accepted.recordedOn, event.day);
  const one = from.part !== null;
  if (from.part !== null && (from.part < 1 || from.part > Math.max(1, agreed.length))) return refused({ code: "NO_SUCH_PART", version });

  const stands = standing(from.part === null ? from.earlier : asAgreed(ratesOf(quote), agreed.slice(0, from.part - 1), version), version);
  const rates = byRateNow(ratesOf(quote), stands);
  const open = rates.map((rate) => rate.open);
  const openMinor = sum(open, ({ grossMinor }) => grossMinor);
  // A payment written down for a day to come has not come yet.
  const money = { ...from.money, received: from.money.received.filter(({ on }) => on <= today) };
  // Of an event that is off, only money that is held and stands on no invoice: the deposit that a venue keeps.
  const aheadMinor = heldMinor(money) - sum(rates, ({ toPay }) => toPay.grossMinor);
  const keptMinor = event.goingAhead ? null : Math.min(aheadMinor, (from.part === null ? undefined : agreed[from.part - 1]?.amountMinor) ?? openMinor);
  if (keptMinor !== null && keptMinor <= 0) return refused({ code: "EVENT_OFF", forOnePart: one, version, aboveMinor: openMinor === 0 ? Math.max(0, aheadMinor) : 0 });
  if (quote.vat === undefined) return refused({ code: "VAT_NOT_STATED", version, keptMinor });

  const asked: Asked = keptMinor !== null ? { payments: [], names: null, last: false, day: today }
    : agreed.length === 0 ? { payments: [], names: null, last: true, day: null } : askedOf(agreed, stands, version, quote.totalMinor - openMinor, today, one);
  const totalMinor = keptMinor ?? (agreed.length === 0 ? openMinor : sum(asked.payments, ({ amountMinor }) => amountMinor));
  const amounts = takenOf(totalMinor, open).filter(({ grossMinor }) => grossMinor > 0).map(withNet);
  const received = receiptsFor(money, placesOf(asked.payments, totalMinor, stands, version));
  const eventDay = event.goingAhead ? event.day : null;
  const taxPoints = quote.vat.basis === "not_registered" ? [] : taxPointsOf(received, amounts, today, eventDay);
  // What is wholly invoiced was right on the day of its invoices, whatever has changed since.
  if (openMinor > 0) {
    if (venue.vat !== null && (venue.vat.basis === "not_registered") !== (quote.vat.basis === "not_registered")) return refused({ code: "VAT_STATUS_CHANGED", version, keptMinor });
    const [days, restHasToday] = [taxPoints.map(({ on }) => on), sum(taxPoints, ({ amountMinor }) => amountMinor) < totalMinor];
    if (amounts.some(({ rate }) => rate !== null && hasAnotherRate(rate, days, restHasToday, today, eventDay))) return refused({ code: "RATE_CHANGED", version, keptMinor });
  }
  const credit = creditFirst(rates, stands, version);
  if (credit !== null) return refused(credit);
  if (openMinor === 0) return refused({ code: "NOTHING_LEFT", version, agreedTotalMinor: quote.totalMinor });

  const [name, address] = [tidy(venue.legalName), tidy(venue.billingAddress)];
  if (name === null || address === null || venue.vat === null) {
    return refused({ code: "BILLING_DETAILS_MISSING", name: name === null, address: address === null, vat: venue.vat === null });
  }
  const to = { name: tidy(billTo?.name ?? null), address: tidy(billTo?.address ?? null), reference: tidy(billTo?.reference ?? null) };
  if (to.name === null || to.address === null) return refused({ code: "BILL_TO_MISSING" });
  if (asked.day === null && (from.dueOn === null || from.dueOn < today)) {
    return refused({ code: "DUE_DAY_NEEDED", version, because: from.dueOn !== null ? "day_passed" : agreed.length === 0 ? "no_payments" : "no_day" });
  }
  const day = asked.day ?? from.dueOn ?? today;

  const less = lessOf(stands, rates);
  const listed = asked.last && rates.every(meets) && less.length <= LESS_MAX;
  return {
    ok: true,
    content: {
      schemaVersion: INVOICE_SCHEMA_VERSION,
      test: from.test,
      from: {
        name, address, companyNumber: tidy(venue.companyNumber),
        vatNumber: venue.vat.basis === "not_registered" ? null : venue.vat.number, contact: tidy(venue.billContact),
      },
      to: { name: to.name, address: to.address, reference: to.reference },
      about: { title: accepted.title.trim(), eventDay: event.day, version, part: asked.names, payments: [...asked.payments], agreedTotalMinor: quote.totalMinor },
      rows: [...(listed ? rowsOfBooking(quote) : rowsByRate(quote, amounts, event.goingAhead ? asked.names ?? "Balance" : "Payment received", version))],
      less: listed ? [...less] : [],
      amounts,
      currency: "GBP",
      netMinor: sum(amounts, ({ netMinor }) => netMinor),
      vatMinor: sum(amounts, ({ vatMinor }) => vatMinor),
      totalMinor,
      received: [...received],
      taxPoints: [...taxPoints],
      payTo: from.test ? null : from.payTo,
      dueOn: day < today ? today : day,
    },
  };
}

const RATE_WORDS = { zero: "at the zero rate", exempt: "exempt from VAT", outside: "outside VAT" } as const;

function rateWords(rate: InvoiceRate | null): string {
  if (rate === null) return "without VAT";
  return rate.treatment === "standard" || rate.treatment === "reduced" ? `at ${String(rate.basisPoints / 100)}%` : RATE_WORDS[rate.treatment];
}

/** A refusal in the venue's words. */
export function invoiceRefusalWords(refusal: InvoiceRefusal): string {
  const money = (minor: number): string => formatDepositMoney(minor, "GBP");
  const wayOut = (keptMinor: number | null): string => (keptMinor === null
    ? "A new version that the client accepts puts that right."
    : `As the event is not going ahead, enter the ${money(keptMinor)} that is kept in your accounts instead.`);
  switch (refusal.code) {
    case "NOT_ACCEPTED": return "An invoice can be made once the client has accepted the proposal.";
    case "NO_QUOTE": return `Version ${String(refusal.version)} has no quote, so there is nothing to invoice.`;
    case "NO_SUCH_PART": return `Version ${String(refusal.version)} has no such payment. Read this page again.`;
    case "EVENT_OFF": {
      if (refusal.forOnePart) return "This event is not going ahead, and no money is on record for this payment, so it is not invoiced.";
      return refusal.aboveMinor === 0 ? "This event is not going ahead, and no money is on record that has no invoice, so nothing more is invoiced."
        : `This event is not going ahead, and version ${String(refusal.version)} has nothing more to invoice. ${money(refusal.aboveMinor)} is on record that no invoice stands for: give it back, or enter it in your accounts.`;
    }
    case "VAT_NOT_STATED": return `Version ${String(refusal.version)} does not say what of its price is VAT, so no invoice can be made from it. ${wayOut(refusal.keptMinor)}`;
    case "VAT_STATUS_CHANGED": return `Whether the venue is registered for VAT has changed since version ${String(refusal.version)} was written, so its figures no longer hold. ${wayOut(refusal.keptMinor)}`;
    case "RATE_CHANGED": return `A rate of VAT has changed since version ${String(refusal.version)} was written, and this invoice falls after the change. ${wayOut(refusal.keptMinor)}`;
    case "CREDIT_FIRST": {
      const at = rateWords(refusal.rate);
      const has = refusal.agreedMinor === 0 ? "nothing" : `only ${money(refusal.agreedMinor)}`;
      return `Invoices already come to ${money(refusal.invoicedMinor)} ${at}, and version ${String(refusal.version)} has ${has} ${at}. Credit ${money(refusal.creditMinor)} of invoice ${refusal.label} first.`;
    }
    case "NOTHING_LEFT": return refusal.agreedTotalMinor === 0
      ? `Version ${String(refusal.version)} comes to nothing, so there is nothing to invoice.` : `Everything in version ${String(refusal.version)} is invoiced.`;
    case "BILLING_DETAILS_MISSING": {
      const who = refusal.name && refusal.address ? "The venue's name and address on invoices are not set."
        : refusal.name ? "The venue's name on invoices is not set." : refusal.address ? "The venue's address on invoices is not set." : null;
      return [who, refusal.vat ? "Nobody has said yet whether the venue is registered for VAT." : null].filter((said) => said !== null).join(" ");
    }
    case "BILL_TO_MISSING": return "Nobody has said yet whom the invoice is made out to.";
    case "DUE_DAY_NEEDED": return {
      no_payments: `No payments were agreed in version ${String(refusal.version)}. Say by when this is to be paid.`,
      no_day: "This payment has no day yet, because the event has none. Say by when it is to be paid.",
      day_passed: "That day has passed. Say by when this is to be paid.",
    }[refusal.because];
  }
}
