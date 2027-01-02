import { z } from "zod";
import type { VenueBillingValues } from "./billing-details.js";
import { isCalendarDate } from "./calendar-date.js";
import { CanonicalJsonValueSchema, sha256Hex, stableCanonicalJson } from "./canonical-layout-snapshot.js";
import { formatDepositMoney } from "./deposits.js";
import { refuseUnstorable } from "./event-day-ops.js";
import type { QuoteSnapshot } from "./proposal.js";
import { agreedSchedule, type AgreedPayment, type Schedule } from "./schedule.js";
import { VAT_RATE_WHOLE, VAT_TREATMENTS, linePaysMinor, statesVat, vatIncludedIn, vatRateOn } from "./vat.js";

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
export const invoicePaperDigest = (paper: InvoicePaper): string => digest(INVOICE_PAPER_DIGEST_PREFIX, paper);

/** What somebody read before they issued it: a press sends it back, and nothing is issued where it has become another. */
export const invoiceContentDigest = (content: InvoiceContent): string => digest(INVOICE_CONTENT_DIGEST_PREFIX, content);

/** A stored paper as it was issued, or null: one that is not what its hash was made of is never shown as an invoice. */
export function readInvoicePaper(stored: unknown, hash: string): InvoicePaper | null {
  const read = InvoicePaperSchema.safeParse(stored);
  return read.success && invoicePaperDigest(read.data) === hash ? read.data : null;
}

// ---------------------------------------------------------------------------
// The sums.
// ---------------------------------------------------------------------------

/** What the client pays at one rate, and the VAT in it. */
export interface RateSum { readonly rate: InvoiceRate | null; readonly grossMinor: number; readonly vatMinor: number }

type GrossAndVat = Pick<RateSum, "grossMinor" | "vatMinor">;
const added = (of: readonly GrossAndVat[]): GrossAndVat => ({ grossMinor: sum(of, ({ grossMinor }) => grossMinor), vatMinor: sum(of, ({ vatMinor }) => vatMinor) });

type QuoteLine = QuoteSnapshot["lineItems"][number];
const rateOf = ({ vat }: QuoteLine): InvoiceRate | null => (vat === undefined ? null : { treatment: vat.treatment, basisPoints: vat.rateBasisPoints });

/** A quote's lines added up by rate: the highest first, then in the order of the treatments. One sum without a rate where its lines have none. */
export function ratesOf(quote: QuoteSnapshot): readonly RateSum[] {
  const byRate = new Map<string, RateSum>();
  for (const line of quote.lineItems) {
    const rate = rateOf(line), at = byRate.get(keyOf(rate));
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
 * So much of what is open at a rate, with the VAT that is its own: never more than
 * is open, and never so little that more VAT than money would be left. So what
 * takes all of a rate takes all its VAT, and a quote of many lines of a few pence,
 * which rounded line by line holds far more VAT than its rate, still comes out.
 */
const partOf = ({ rate, grossMinor, vatMinor }: RateSum, part: number, own: number): RateSum =>
  ({ rate, grossMinor: part, vatMinor: Math.max(Math.min(vatMinor, own), vatMinor - (grossMinor - part)) });

/** The part of what is open that an amount takes, by weight, with the VAT of its rate: together with what the same paper has at that rate already (`beside`). */
function takenOf(amountMinor: number, open: readonly RateSum[], beside: readonly RateSum[] = []): readonly RateSum[] {
  const shares = shareOut(amountMinor, open.map(({ grossMinor }) => grossMinor));
  return open.map((one, index) => {
    const part = shares[index] ?? 0, has = added(beside.slice(index, index + 1));
    return partOf(one, part, Math.max(0, vatIncludedIn(has.grossMinor + part, one.rate?.basisPoints ?? 0) - has.vatMinor));
  });
}

/** These sums at the rates of the booking, in its order. */
const atRates = (agreed: readonly RateSum[], sums: readonly RateSum[]): readonly RateSum[] => agreed.map(({ rate }) => ({ rate, ...added(sums.filter((one) => keyOf(one.rate) === keyOf(rate))) }));
/** What is left open once that is taken. */
const leftOf = (open: readonly RateSum[], taken: readonly RateSum[]): readonly RateSum[] => open.map(({ rate, grossMinor, vatMinor }, index) =>
  ({ rate, grossMinor: grossMinor - (taken[index]?.grossMinor ?? 0), vatMinor: vatMinor - (taken[index]?.vatMinor ?? 0) }));

// ---------------------------------------------------------------------------
// What happened, in its order.
//
// Whose place an invoice takes and which money it has depends on what came
// before. So all of it is gone through once, invoice by invoice and day by day:
// at every moment each pound that is held is in one place, and so is each penny of
// the booking at each rate. Which payment went back is said and never guessed.
// ---------------------------------------------------------------------------

/**
 * Why some of an invoice was credited. It is wrong and will be made out again;
 * the event is not going ahead; less is to be paid than was agreed. Only the
 * last takes something off the booking itself, and it stays off when the rest of
 * that invoice is found wrong afterwards. Everything else can be invoiced again.
 * A newer version that comes to less is no reduction: whatever stores a credit
 * note has to refuse one there, or it would be taken off twice.
 */
export const CREDIT_REASONS = ["mistake", "cancelled", "reduction"] as const;
export type CreditReason = (typeof CREDIT_REASONS)[number];

/** So much of one payment. */
export interface MoneyNamed { readonly id: string; readonly amountMinor: number }

export type Happened =
  /** A payment, less what was put right of it as written down wrongly. `place` is what it was for: a deposit by its id, or null for other money. */
  | InvoiceReceipt & { readonly what: "money came"; readonly id: string; readonly place: string | null }
  /** On the day on which the money moved. `id` is the payment that it was: what went back of two is two of these. Without it the one payment on record is meant, or the one with that `place`, or all of them where all that was left went back; never one that came later. */
  | { readonly what: "money went back"; readonly on: string; readonly amountMinor: number; readonly id?: string | undefined; readonly place?: string | null | undefined }
  /** `payments` are none where none were agreed, and for an event that was off. `received` is as its paper says it; `money` the same by payment, where that was kept. */
  | {
    readonly what: "invoice"; readonly label: string; readonly issuedOn: string | null; readonly version: number; readonly payments: readonly PaymentAsked[];
    readonly amounts: readonly RateSum[]; readonly received: readonly InvoiceReceipt[]; readonly money?: readonly MoneyNamed[] | undefined;
  }
  /** What a credit note took off the invoice with that label, at each rate. */
  | { readonly what: "credit note"; readonly on: string; readonly label: string; readonly because: CreditReason; readonly amounts: readonly RateSum[] };
type Of<What extends Happened["what"]> = Extract<Happened, { readonly what: What }>;

type Summed = { readonly amountMinor: number };
const total = (of: readonly Summed[]): number => sum(of, ({ amountMinor }) => amountMinor);
const grossOf = (rates: readonly GrossAndVat[]): number => added(rates).grossMinor;

/** A list cut in two: the first so much of it, and what comes behind. Less than nothing is nothing. */
function split<One extends Summed>(list: readonly One[], minor: number): readonly [readonly One[], readonly One[]] {
  let left = Math.max(0, minor);
  const first = list.map(({ amountMinor }) => { const here = Math.min(left, amountMinor); left -= here; return here; });
  const parts = (of: (one: One, here: number) => number): readonly One[] => list.map((one, index) => ({ ...one, amountMinor: of(one, first[index] ?? 0) })).filter(({ amountMinor }) => amountMinor > 0);
  return [parts((_, here) => here), parts(({ amountMinor }, here) => amountMinor - here)];
}

/** A payment, or the part of one that is in one place: on an invoice, put by with what a credit note gave back, or, with null, on none. What a paper names `stays` there, and so does what is put by for a cancelled invoice. */
interface Held extends InvoiceReceipt { readonly id: string; readonly place: string | null; readonly where: string | null; readonly stays: boolean }
const isAt = (key: string | null) => ({ where }: Held): boolean => where === key;

/** An invoice, the `nth` that was issued. `toPay` is what the client pays of it after every credit note, `taken` what no later invoice may ask for again. */
interface Paper {
  readonly key: string; readonly nth: number; readonly label: string; readonly issuedOn: string | null; readonly payments: readonly PaymentAsked[];
  readonly toPay: readonly RateSum[]; readonly taken: readonly RateSum[];
}

/** What a credit note gave back to be invoiced again, divided as it was. `of` is its invoice, for those payments. What a later one has taken of `toPay` is gone from it. */
interface Lot { readonly key: string; readonly of: string; readonly because: CreditReason; readonly payments: readonly PaymentAsked[]; readonly toPay: readonly RateSum[] }

/** The papers stand in their line for money, one that is made in the place of another right behind it, and the lots in the order of their papers. `back` is what went back and left an invoice short, from where it was, the last first, `returned` each payment that went back, or some of it. */
interface Stands {
  readonly agreed: readonly RateSum[]; readonly payments: readonly AgreedPayment[];
  readonly papers: readonly Paper[]; readonly lots: readonly Lot[]; readonly money: readonly Held[]; readonly back: readonly Held[]; readonly returned: readonly string[];
}

const byDay = (a: { readonly on: string }, b: { readonly on: string }): number => (a.on < b.on ? -1 : a.on > b.on ? 1 : 0);

/** Of one day what was for a deposit stands first, then it goes by id: so it makes no difference which was written down first. */
const arrivalOf = ({ on, place, id }: Pick<Held, "on" | "place" | "id">): string => `${on} ${place === null ? "2" : "1"} ${id}`;
const inLine = (coin: Held): string => `${arrivalOf(coin)} ${String(coin.where)} ${coin.stays ? "1" : "2"}`;

/** The money once so much of it is somewhere else or, without a place, no longer held. */
function moved(money: readonly Held[], its: readonly Held[], to?: string | null, stays?: boolean): readonly Held[] {
  const all = new Map<string, Held>();
  for (const coin of [...money, ...its.map((one) => ({ ...one, amountMinor: -one.amountMinor })), ...(to === undefined ? [] : its.map((one) => ({ ...one, where: to, stays: to !== null && (stays ?? one.stays) })))]) {
    all.set(inLine(coin), { ...coin, amountMinor: (all.get(inLine(coin))?.amountMinor ?? 0) + coin.amountMinor });
  }
  return [...all].filter(([, { amountMinor }]) => amountMinor > 0).sort(([a], [b]) => (a < b ? -1 : 1)).map(([, coin]) => coin);
}

/** Who waits for money: each invoice and, right behind it, what was called wrong of it, until that is made again. Of that what was credited first was the last of it. Nobody waits for what was cancelled. */
const lineOf = ({ papers, lots }: Stands): readonly (Paper | Lot)[] => papers.flatMap((one) => [one, ...lots.filter(({ of, because }) => of === one.key && because === "mistake").reverse()]);

/** What is on no invoice goes down that line: by the agreed payments, and before them those that name none. The first money goes first, by its day, and before
 *  it what a credit note took off that invoice itself. An invoice stands for the first of its payments, and the last of them are what is made again. One that would
 *  be paid but for a return has, behind all that, what is put by for a cancelled one, where some of that payment went back too: then that was the part of it which did. */
function settled(stands: Stands): Stands {
  const line = lineOf(stands).flatMap((one) => {
    const asks = grossOf(one.toPay), [first, last] = split<PaymentAsked>(one.payments, "of" in one ? total(one.payments) - asks : asks);
    const its = one.payments.length === 0 ? [{ number: 0, amountMinor: asks }] : "of" in one ? last : first;
    return its.map(({ number }, index) => ({ key: one.key, from: "of" in one ? one.of : one.key, number, upToMinor: total(its.slice(0, index + 1)) }));
  });
  return { ...stands, money: line.sort((a, b) => a.number - b.number).reduce((now, { key, from, upToMinor }) => {
    const putBy = (is: (lot: Lot) => boolean): readonly Held[] => stands.lots.filter(is).flatMap((lot) => now.filter(isAt(lot.key)));
    const lacks = upToMinor - total(now.filter(isAt(key))), lost = total(stands.back.filter(({ where }) => where === key || where === from));
    const again = lacks > lost ? [] : putBy(({ of, because }) => because === "cancelled" && of !== from).filter(({ id }) => stands.returned.includes(id));
    const [its] = split([...putBy(({ of, because }) => of === from && (from === key || because === "cancelled")), ...now.filter(isAt(null)), ...again], lacks);
    return its.length === 0 ? now : moved(now, its, key);
  }, stands.money) };
}

/** What is on an invoice, or is put by for a wrong one, and is named by no paper: it came since. */
const cameSince = ({ money }: Stands): readonly Held[] => money.filter(({ where, stays }) => where !== null && !stays);

/** What the next invoices have still to ask for. */
const openOf = ({ agreed, papers }: Stands): readonly RateSum[] => papers.reduce((open, { taken }) => leftOf(open, taken), agreed);

/** An agreed payment that is not covered yet. `rest` is whether an invoice stands for another part of it. */
interface Lacking extends PaymentAsked { readonly name: string; readonly countsFrom: string | null; readonly rest: boolean }

/** Each agreed payment has what its own invoices still stand for, an invoice for two of them the first of them first. What
 *  was kept while the event was off, whose invoice names none, fills them from the top, as money does. */
function lackingOf({ payments, papers }: Stands): readonly Lacking[] {
  const all = payments.map(({ name, amountMinor, countsFrom }, index): Lacking => ({ number: index + 1, name, amountMinor, countsFrom, rest: false }));
  return [...papers].sort((a, b) => Number(a.payments.length === 0) - Number(b.payments.length === 0)).reduce((open, { payments: asked, toPay, taken }) => {
    const [its] = split<PaymentAsked>(asked.length === 0 ? open : asked, grossOf(taken));
    return open.map((one) => {
      const minor = total(its.filter(({ number }) => number === one.number));
      return { ...one, amountMinor: one.amountMinor - minor, rest: one.rest || (minor > 0 && grossOf(toPay) > 0) };
    });
  }, all).filter(({ amountMinor }) => amountMinor > 0);
}

/**
 * What an invoice takes, by the credit note that gave it back, or, with null, of
 * all that is open. First what was given back, each divided as it was: for its own
 * payments, the last credited first, and then what no payment waits for, or all of
 * it where it names none. The rest goes by the weight of what is open. Of an event
 * that is off the VAT follows the money: each part of what is `kept` is divided as the
 * invoice was that it was paid on. What was on none, or was set free by a reduction, goes by weight.
 */
function partsOf(stands: Stands, numbers: readonly number[], totalMinor: number, kept: readonly Held[] | null): ReadonlyMap<string | null, readonly RateSum[]> {
  const waits = numbers.length === 0 ? [] : lackingOf(stands).map(({ number }) => number), open = openOf(stands), parts = new Map<string | null, readonly RateSum[]>();
  const isFor = (of: readonly number[]) => ({ payments }: Lot): boolean => payments.some(({ number }) => of.includes(number)), { lots } = stands;
  let still = open;
  for (const lot of [...(kept === null ? [...lots.filter(isFor(numbers)).reverse(), ...lots.filter((one) => !isFor([...numbers, ...waits])(one))] : lots), null]) {
    const there = lot?.toPay ?? still, mostMinor = lot === null || kept === null ? totalMinor : total(kept.filter(isAt(lot.key)));
    const minor = Math.min(mostMinor, grossOf(there), totalMinor - sum([...parts.values()], grossOf));
    if (minor === 0) continue;
    const rates = takenOf(minor, there, leftOf(open, still));
    parts.set(lot?.key ?? null, rates);
    still = leftOf(still, rates);
  }
  return parts;
}

/** The money that is on no invoice: first what is put by with these lots, in their order, then what is on none, and then what is put by with others. */
function loose({ lots, money }: Stands, lotsFirst: Iterable<string | null> = lots.map(({ key }) => key)): readonly Held[] {
  const order = [...lotsFirst, null], rank = ({ where }: Held): number => (order.includes(where) ? order.indexOf(where) : order.length);
  return money.filter(({ where }) => where === null || lots.some(({ key }) => key === where)).sort((a, b) => rank(a) - rank(b));
}

/** What was given back is no more than what is open, and once nothing is left of it, its money is free. */
function fitted(stands: Stands): Stands {
  let left = openOf(stands);
  const lots = stands.lots.map((lot) => {
    const toPay = left.map((one, index) => partOf(one, Math.max(0, Math.min(one.grossMinor, lot.toPay[index]?.grossMinor ?? 0)), lot.toPay[index]?.vatMinor ?? 0));
    left = leftOf(left, toPay);
    return { ...lot, toPay };
  });
  return { ...stands, lots, money: moved(stands.money, lots.filter(({ toPay }) => grossOf(toPay) === 0).flatMap(({ key }) => stands.money.filter(isAt(key))), null) };
}

/** A payment that is found and written down late goes by its own day: later money makes room for it, but none that stays. A return that it makes good is over, but not as far as that invoice still lacks some. */
function came(stands: Stands, { id, on, how, place, amountMinor }: Of<"money came">): Stands {
  const { papers, lots, back } = stands, coin: Held = { id, on, how, place, amountMinor, where: null, stays: false }, now = settled({ ...stands, money: moved([...stands.money, coin], cameSince(stands).filter((one) => inLine(one) > inLine(coin)), null) });
  const still = (its: readonly Held[], has: readonly Held[], toPay: number): readonly Held[] => split(its, Math.max(total(its) - total(has.filter((one) => one.id === id)), toPay - total(has)))[0];
  return { ...now, back: [...papers, ...lots].flatMap(({ key, toPay }) => still(back.filter(isAt(key)), now.money.filter(isAt(key)), grossOf(toPay))) };
}

/** Of the payment that went back first what is on none goes, then what is put by for a cancelled invoice, for a wrong one, and then what is on the invoices, each time
 *  the last in the line first. What an invoice can have again, of what is put by for itself, goes before what it would miss. Where one misses some, a credit note is still to come. */
function wentBack(stands: Stands, id: string, amountMinor: number): Stands {
  const { papers, lots, money } = stands, its = (key: string | null): readonly Held[] => money.filter((coin) => coin.id === id && coin.where === key);
  const last = [...papers].reverse(), putBy = [false, true].flatMap((wrong) => last.flatMap(({ key }) => lots.filter(({ of, because }) => of === key && (because === "mistake") === wrong)));
  const cuts = last.map(({ key }) => split(its(key), total(money.filter((coin) => coin.id !== id && lots.some((lot) => lot.of === key && lot.key === coin.where)))));
  const free = [...its(null), ...putBy.flatMap(({ key }) => its(key)), ...cuts.flatMap(([again]) => again)];
  const [gone] = split([...free, ...cuts.flatMap(([, rest]) => rest)], amountMinor);
  return { ...stands, money: moved(money, gone), back: amountMinor > total(free) ? [...gone, ...stands.back] : stands.back, returned: [...stands.returned, id] };
}

/** It has the money that its paper names, first of what is on no invoice, and what it asked for is open no longer. */
function invoiced(stands: Stands, { label, issuedOn, payments, amounts, received, money: known }: Of<"invoice">): Stands {
  const { papers, lots } = stands, key = `invoice ${String(papers.length)}`, asks = atRates(stands.agreed, amounts);
  // One that names no payment and leaves something open is of an event that was off: which money it kept says what it takes.
  const its = payments.length === 0 && grossOf(asks) < grossOf(openOf(stands)) ? null : partsOf(stands, payments.map(({ number }) => number), grossOf(asks), null);
  const [names, money] = (known ?? received).reduce<readonly [readonly Held[], readonly Held[]]>(([all, left], one) => {
    const now = { ...stands, money: left }, there = [...new Set([...loose(now, its?.keys()), ...cameSince(now)])];
    const [part] = split(there.filter((coin) => ("id" in one ? coin.id === one.id : coin.on === one.on && coin.how === one.how)), one.amountMinor);
    return [[...all, ...part], moved(left, part, key, true)];
  }, [[], stands.money]);
  const parts = its ?? partsOf(stands, [], grossOf(asks), names);
  const at = Math.min(papers.length, ...lots.filter((lot) => parts.has(lot.key)).map(({ of }) => papers.findIndex((one) => one.key === of) + 1));
  const now = { ...stands, money, lots: lots.map((lot) => ({ ...lot, toPay: leftOf(lot.toPay, parts.get(lot.key) ?? []) })),
    back: stands.back.map((one) => (lots.some(({ key: lot, of, because }) => because === "mistake" && parts.has(lot) && (one.where === lot || one.where === of)) ? { ...one, where: key } : one)) };
  return fitted({ ...now, papers: [...papers.slice(0, at), { key, nth: papers.length, label, issuedOn, payments, toPay: asks, taken: asks }, ...papers.slice(at)] });
}

/** What one day's credit notes take off a wrong or a cancelled invoice is open again, divided as it was, and the money that it no longer asks for, the last of it,
 *  stays with that. What a reduction sets free is on no invoice. A return and its credit note come to the same, whichever was first: what went back off an invoice
 *  stands on it again, and once all the credit notes are done it is taken off what they set free. What was loose and had filled the gap is loose again, but for a
 *  wrong invoice, which is made again with the money it has. */
function credited(stands: Stands, notes: readonly Of<"credit note">[]): Stands {
  const cuts = [...stands.papers, ...stands.lots].map((one) => {
    const its = stands.money.filter(isAt(one.key)), lacks = grossOf(one.toPay) - total(its), off = sum(notes, ({ label, because, amounts }) => ("label" in one && one.label === label && because !== "mistake" ? grossOf(amounts) : 0));
    const [again, rest] = split(stands.back.filter(isAt(one.key)), Math.max(lacks, off)), own = ({ id, stays }: Held): number => (again.some((coin) => coin.id === id) ? 2 : Number(stays));
    return { again, rest, over: split(its.reverse().sort((a, b) => own(a) - own(b)), total(again) - lacks)[0] };
  });
  const now = notes.reduce<Stands>((so, { label, because, amounts }) => {
    const { papers, lots, money } = so, wrong = papers.find((one) => one.label === label);
    if (wrong === undefined) return so;
    const off = atRates(so.agreed, amounts), paper = { ...wrong, toPay: leftOf(wrong.toPay, off), taken: because === "reduction" ? wrong.taken : leftOf(wrong.taken, off) };
    const [, goes] = split(money.filter(isAt(wrong.key)), grossOf(paper.toPay)), lot = { key: `credit note ${String(lots.length)}`, of: wrong.key, because, payments: wrong.payments, toPay: off };
    const then = { ...so, papers: papers.map((one) => (one === wrong ? paper : one)), money: moved(money, goes, because === "reduction" ? null : lot.key, because === "cancelled" || undefined) };
    return because === "reduction" ? then : fitted({ ...then, lots: papers.flatMap(({ key }) => [...lots, lot].filter(({ of }) => of === key)) });
  }, { ...stands, money: moved([...stands.money, ...cuts.flatMap(({ again }) => again)], cuts.flatMap(({ over }) => over), null), back: cuts.flatMap(({ rest }) => rest) });
  return moved([], cuts.flatMap(({ again }) => again), null).reduce((so, { id, amountMinor }) => settled(wentBack(so, id, amountMinor)), settled(now));
}

/**
 * How it stands on a day, or what has to be said first: which payment went back, or
 * that more did than it had left. Between two invoices all goes by its day, and
 * of one day first the credit notes, a reduction before the others, then what came,
 * then what went back: the order in which it was written down decides nothing. What is
 * for a day to come has not happened yet. An older version can have a rate of its own.
 */
function standsOn(today: string, happened: readonly Happened[], agreed: readonly RateSum[], payments: readonly AgreedPayment[]): Stands | Extract<InvoiceRefusal, { readonly on: string }> {
  const had = new Map<string, Of<"money came"> & { readonly at: string }>(), returns: (Of<"money went back"> & { readonly day: string })[] = [], gone = new Map<string, Map<string, number>>();
  const steps: { readonly at: string; readonly then: (now: Stands) => Stands }[] = [], notes = new Map<string, readonly Of<"credit note">[]>();
  const rates = happened.flatMap((one) => (one.what === "invoice" ? one.amounts : [])).reduce((all, { rate }) => (all.some((its) => keyOf(its.rate) === keyOf(rate)) ? all : [...all, { rate, grossMinor: 0, vatMinor: 0 }]), agreed);
  let nth = 0;
  for (const one of happened.filter((its) => !("on" in its) || its.on <= today)) {
    const day = `${String(nth).padStart(6, "0")} ${"on" in one ? one.on : "~"}`, at = `${day} ${one.what} ${JSON.stringify(one)}`;
    if (one.what === "money went back") returns.push({ ...one, day });
    else if (one.what === "credit note") notes.set(day, [...(notes.get(day) ?? []), one].sort((a, b) => Number(b.because === "reduction") - Number(a.because === "reduction") || (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1)));
    else steps.push({ at, then: (now) => (one.what === "invoice" ? invoiced(now, one) : came(now, one)) });
    if (one.what === "money came") had.set(one.id, { ...one, at: day });
    if (one.what === "invoice") nth += 1;
  }
  // Of one day those that say their payment come first: they can leave one alone that the others can be of.
  const saidOf = ({ id, place }: typeof returns[number]): string => `${String(id)} ${String(place)}`;
  for (const { on, amountMinor, id, place, day } of returns.sort((a, b) => byDay(a, b) || Number(a.id === undefined) - Number(b.id === undefined) || a.amountMinor - b.amountMinor || (saidOf(a) < saidOf(b) ? -1 : 1))) {
    // The payments that it can be of, and those of them that have something left.
    const its = [...had.values()].filter((one) => (id === undefined ? place === undefined || one.place === place : one.id === id)), all = total([...had.values()]);
    const left = its.filter((one) => one.amountMinor > 0), none = its.length === 0 || (id === undefined && left.length === 0);
    if (none || amountMinor > all) return { code: "PAYMENT_MISSING", on, amountMinor: none ? amountMinor : amountMinor - all };
    const most = Math.max(0, ...left.map((one) => one.amountMinor)), come = left.filter((one) => one.on <= on);
    // What came later can only have gone back where somebody says so: one of the two days is wrong then, or a payment is missing.
    const early = id === undefined && come.length < left.length && amountMinor > total(come);
    if (amountMinor > most && (early || amountMinor !== total(left))) return { code: "SEVERAL_PAYMENTS", on, amountMinor, early };
    if (amountMinor <= most && (early || left.length > 1)) return { code: "WHICH_PAYMENT", on, amountMinor, early };
    // One alone can be meant, or all that is left of each went back.
    for (const one of left) {
      // Not before it came, where the day of one that is named was written down wrongly.
      const goes = Math.min(one.amountMinor, amountMinor), when = day < one.at ? one.at : day, its = gone.get(when) ?? new Map<string, number>();
      had.set(one.id, { ...one, amountMinor: one.amountMinor - goes });
      gone.set(when, its.set(one.id, (its.get(one.id) ?? 0) + goes));
    }
  }
  // All that went back on one day goes together, the last in the line first, and only then has money who waits for some: so one transfer and a row for each payment in it come to the same.
  const line = [...had.values()].sort((a, b) => (arrivalOf(a) < arrivalOf(b) ? 1 : -1));
  const together = (now: Stands, its: ReadonlyMap<string, number>): Stands => line.reduce((so, { id }) => { const goes = its.get(id); return goes === undefined ? so : wentBack(so, id, goes); }, now);
  return [...steps, ...[...notes].map(([day, its]) => ({ at: `${day} credit note`, then: (now: Stands) => credited(now, its) })), ...[...gone].map(([day, its]) => ({ at: `${day} money went back`, then: (now: Stands) => together(now, its) }))].sort((a, b) => (a.at < b.at ? -1 : 1)).reduce<Stands>((now, { then }) => settled(then(now)), { agreed: rates, payments, papers: [], lots: [], money: [], back: [], returned: [] });
}

// ---------------------------------------------------------------------------
// The next invoice.
//
// It is made for one accepted version and one way of charging VAT. Where a
// newer version was accepted after an invoice, or a booking lies on both sides
// of a change of VAT, there is none: what is right then is not decided here.
// ---------------------------------------------------------------------------

export interface VatAnswer { readonly on: string; readonly registered: boolean }

/** All that an invoice is worked out from. Its days are days of the venue's calendar. */
export interface InvoiceFrom {
  readonly test: boolean;
  readonly today: string;
  /** The accepted version; null while none is. `recordedOn` is the day its acceptance went on record. */
  readonly accepted: { readonly version: number; readonly title: string; readonly quote: QuoteSnapshot | null; readonly schedule?: Schedule | undefined; readonly recordedOn: string } | null;
  readonly event: { readonly day: string | null; readonly goingAhead: boolean };
  /** The money, the invoices and the credit notes of this proposal, in the order in which they were written down. */
  readonly happened: readonly Happened[];
  readonly venue: VenueBillingValues;
  /** Whether the venue is registered for VAT, as it was answered on each of these days, the oldest first. Whoever has an answer
   *  in `venue` and none here has made a mistake: it counts as though it had always been so. */
  readonly vatAnswers: readonly VatAnswer[];
  readonly billTo: InvoiceBillTo | null;
  readonly payTo: InvoicePayTo | null;
  /** The day somebody typed. Taken only where nothing agreed gives one. */
  readonly dueOn: string | null;
  /** Null where the numbers are taken here. Else the payment to work out, the first being 1: nothing here knows what those
   *  accounts have invoiced, so those before it count as invoiced the way they were agreed, and of what happened only the money is looked at. */
  readonly part: number | null;
}

/** Why there can be no invoice, in the order in which they are said: where nothing is to be invoiced or nothing here can do
 *  it, what the venue has not said of itself, what a change of VAT stops, and what this one invoice still needs. */
export const INVOICE_REFUSALS = [
  "NOT_ACCEPTED", "NO_QUOTE", "NO_SUCH_PART", "NEWER_VERSION", "WHICH_PAYMENT", "SEVERAL_PAYMENTS", "PAYMENT_MISSING", "EVENT_OFF", "NOTHING_LEFT",
  "BILLING_DETAILS_MISSING", "ACCOUNTANT_DECIDES", "VAT_NOT_STATED", "VAT_STATUS_CHANGED", "RATE_CHANGED", "BILL_TO_MISSING", "DUE_DAY_NEEDED",
] as const;

export type InvoiceRefusal =
  | { readonly code: "NOT_ACCEPTED" | "BILL_TO_MISSING" }
  | { readonly code: "NO_QUOTE" | "NO_SUCH_PART"; readonly version: number }
  /** `label` is the latest invoice from before the version that is accepted now. */
  | { readonly code: "NEWER_VERSION"; readonly version: number; readonly label: string }
  /** What went back on that day: of a payment that is not said, though there are several; or of more than one, and it is not said how much of each. `early` where less had come by that day of all that it can be of. */
  | { readonly code: "WHICH_PAYMENT" | "SEVERAL_PAYMENTS"; readonly on: string; readonly amountMinor: number; readonly early: boolean }
  /** So much more went back on that day than is left of all that is on record; or all of it, where nothing on record that it can be of has anything left. */
  | { readonly code: "PAYMENT_MISSING"; readonly on: string; readonly amountMinor: number }
  /** `aboveMinor` is what is held above all that this version can be invoiced for, `unpaid` the last invoice in the line that is not paid while money is on none, `inPart` where it has some. */
  | { readonly code: "EVENT_OFF"; readonly forOnePart: boolean; readonly version: number; readonly aboveMinor: number; readonly unpaid: { readonly label: string; readonly inPart: boolean } | null }
  | { readonly code: "NOTHING_LEFT"; readonly version: number; readonly agreedTotalMinor: number }
  /** Which of them are missing. */
  | { readonly code: "BILLING_DETAILS_MISSING"; readonly name: boolean; readonly address: boolean; readonly vat: boolean }
  /** The booking lies on both sides of a change: of the venue's registration, or of a rate. */
  | { readonly code: "ACCOUNTANT_DECIDES"; readonly because: "registration" | "rate" }
  /** The figures alone are at fault. `keptMinor` is what is held of an event that is off, else null. */
  | { readonly code: "VAT_NOT_STATED" | "VAT_STATUS_CHANGED" | "RATE_CHANGED"; readonly version: number; readonly keptMinor: number | null }
  | { readonly code: "DUE_DAY_NEEDED"; readonly version: number; readonly because: "no_payments" | "no_day" | "day_passed" };

/** `money` is what the paper names by day and kind, payment by payment: kept beside the paper, it says later which of two payments of one day it was. */
export type NextInvoice = { readonly ok: true; readonly content: InvoiceContent; readonly money: readonly MoneyNamed[] } | { readonly ok: false; readonly refusal: InvoiceRefusal };

const daysAfter = (day: string, other: string): number => Math.round((Date.parse(`${other}T00:00:00.000Z`) - Date.parse(`${day}T00:00:00.000Z`)) / 86_400_000);

/**
 * The days of tax that are not the day of issue, each with its VAT. Money that
 * came before the event and before its invoice has its own day; the rest has the
 * event's once the invoice is more than 14 days behind it. Money that came after
 * the event makes no day of its own. Each part of a paper is asked by itself: it
 * has the money that was put by with it, and then what is left over of the rest.
 */
function taxPointsOf({ lots }: Stands, parts: ReadonlyMap<string | null, readonly RateSum[]>, money: readonly Held[], today: string, eventDay: string | null): readonly InvoiceTaxPoint[] {
  const days = new Map<string, InvoiceTaxPoint>();
  const own = [...lots.map(({ key }) => key), null].map((key) => ({ rates: parts.get(key) ?? [], cut: split(money.filter(isAt(key)), key === null ? 0 : grossOf(parts.get(key) ?? [])) }));
  let spare = own.flatMap(({ cut: [, over] }) => over).sort(byDay);
  for (const { rates, cut: [its] } of own) {
    const [more, others] = split(spare, grossOf(rates) - total(its)), dated = new Map<string, number>();
    spare = [...others];
    for (const { on, amountMinor } of [...its, ...more].sort(byDay)) if (on < today && (eventDay === null || on < eventDay)) dated.set(on, (dated.get(on) ?? 0) + amountMinor);
    const rest = grossOf(rates) - sum([...dated.values()], (amountMinor) => amountMinor);
    if (eventDay !== null && rest > 0 && daysAfter(eventDay, today) > DAYS_TO_INVOICE) dated.set(eventDay, rest);
    let open = rates;
    for (const [on, amountMinor] of dated) {
      const taken = takenOf(amountMinor, open), at = days.get(on);
      open = leftOf(open, taken);
      days.set(on, { on, amountMinor: (at?.amountMinor ?? 0) + amountMinor, vatMinor: (at?.vatMinor ?? 0) + added(taken).vatMinor });
    }
  }
  return [...days.values()].sort(byDay);
}

const tidy = (words: string | null): string | null => (words === null || words.trim() === "" ? null : words.trim());
const small = (words: string): string => words.charAt(0).toLowerCase() + words.slice(1);

/** "Deposit", "Deposit and second payment", "Rest of the deposit, second payment and balance". */
function namesOf(its: readonly Lacking[]): string {
  const said = its.map(({ name, rest }, index) => (rest ? `${index === 0 ? "Rest" : "rest"} of the ${small(name)}` : index === 0 ? name : small(name)));
  return said.length < 2 ? said.join("") : `${said.slice(0, -1).join(", ")} and ${said.at(-1) ?? ""}`;
}

/**
 * The next invoice is for the first agreed payment that is not covered, with every
 * other one that is not, up to the last whose day is today or past: two late
 * payments are one paper, and a payment without a day that stands between them
 * goes with them. `one` asks for the first alone.
 */
const askedOf = (lacking: readonly Lacking[], today: string, one: boolean): readonly Lacking[] =>
  lacking.slice(0, one ? 1 : lacking.reduce((until, { countsFrom }, index) => (countsFrom !== null && countsFrom <= today ? index + 1 : until), 1));

/** Whether the venue was registered on that day: the last answer of the day counts, and before the first one it stood as that says. */
const wasRegistered = (answers: readonly VatAnswer[], day: string, now: boolean): boolean =>
  answers.filter(({ on }) => on <= day || on <= (answers[0]?.on ?? day)).at(-1)?.registered ?? now;

/**
 * What a change of VAT stops. What is still open is sold on the event's day once
 * that is past, else today; money and invoices from before then have their own
 * days. Where the venue stood otherwise on one of these days than it does now, or
 * one has another rate than the figures, tax law leaves a choice, and it is not
 * made here. Where figures written today would be right for all of them, only
 * those of the version are at fault, and that is what is said.
 */
function stoppedByVat(from: InvoiceFrom, accepted: { readonly version: number; readonly quote: QuoteSnapshot }, open: readonly RateSum[], { papers, money }: Stands, keptMinor: number | null): InvoiceRefusal | null {
  const { event, today, venue } = from, { version, quote } = accepted;
  const issued = from.part === null ? papers.map(({ issuedOn }) => issuedOn ?? today) : [];
  const soldOn = event.goingAhead && event.day !== null && event.day < today ? event.day : today;
  const days = [soldOn, ...[...money.map(({ on }) => on), ...issued].filter((day) => day < soldOn)];

  const registered = venue.vat !== null && venue.vat.basis !== "not_registered";
  const otherwise = registered !== statesVat(quote);
  if ((otherwise && issued.length > 0) || days.some((day) => wasRegistered(from.vatAnswers, day, registered) !== registered)) return { code: "ACCOUNTANT_DECIDES", because: "registration" };
  if (otherwise && !registered) return { code: "VAT_STATUS_CHANGED", version, keptMinor };

  const rates = open.flatMap(({ rate, grossMinor }) => (rate === null || grossMinor === 0 ? [] : [rate]));
  if (!otherwise && rates.every(({ treatment, basisPoints }) => days.every((day) => vatRateOn(treatment, day) === basisPoints))) return null;
  const hold = VAT_TREATMENTS.every((treatment) => days.every((day) => vatRateOn(treatment, day) === vatRateOn(treatment, today)));
  if (issued.length > 0 || !hold) return { code: "ACCOUNTANT_DECIDES", because: "rate" };
  return { code: !otherwise ? "RATE_CHANGED" : quote.vat === undefined ? "VAT_NOT_STATED" : "VAT_STATUS_CHANGED", version, keptMinor };
}

/** The payments before one, as though each had been invoiced the way it was agreed. */
function asAgreed(agreed: readonly RateSum[], payments: readonly AgreedPayment[], version: number): readonly Happened[] {
  let open = agreed;
  return payments.map(({ name, amountMinor }, index) => {
    const taken = takenOf(amountMinor, open);
    open = leftOf(open, taken);
    return { what: "invoice", label: `the ${small(name)}`, issuedOn: null, version, payments: [{ number: index + 1, amountMinor }], amounts: taken, received: [] };
  });
}

/** The price of one before VAT: in pounds and pence where that is exact, else with four decimals, half of the last going up. */
function eachBeforeVat(unitMinor: number, rateInIt: number): string {
  const whole = VAT_RATE_WHOLE + rateInIt, inPence = unitMinor * VAT_RATE_WHOLE;
  const [figure, decimals] = inPence % whole === 0 ? [inPence / whole, 2] : [Math.floor((2 * inPence * 100 + whole) / (2 * whole)), 4];
  const digits = String(figure).padStart(decimals + 1, "0");
  return `${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`;
}

/** The booking's own lines, as they were agreed. */
function rowsOfBooking(quote: QuoteSnapshot): readonly InvoiceRow[] {
  return quote.lineItems.map((line) => {
    const grossMinor = linePaysMinor(quote, line), vatMinor = line.vat?.vatMinor ?? 0;
    return {
      words: line.description.trim(), quantity: line.quantity, each: eachBeforeVat(line.unitAmountMinor, quote.vat?.basis === "included" ? line.vat?.rateBasisPoints ?? 0 : 0),
      rate: rateOf(line), netMinor: grossMinor - vatMinor, vatMinor, grossMinor,
    };
  });
}

const withNet = ({ rate, grossMinor, vatMinor }: RateSum): InvoiceAmount => ({ rate, netMinor: grossMinor - vatMinor, vatMinor, grossMinor });

/** What is taken off them: each invoice that still asks for something, in the order in which they were issued, and at the end what was taken off the booking itself. */
function lessOf(stands: Stands): readonly InvoiceLess[] {
  const off = stands.papers.reduce((left, { toPay }) => leftOf(left, toPay), leftOf(stands.agreed, openOf(stands)));
  return [...[...stands.papers].sort((a, b) => a.nth - b.nth), { label: null, issuedOn: null, toPay: off }].flatMap(({ label, issuedOn, toPay }) => toPay.map((one) => ({ label, issuedOn, ...withNet(one) }))).filter(({ grossMinor }) => grossMinor > 0);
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

/** Money as a paper prints it: in the order in which it came, each day and kind once. */
function printed(money: readonly Held[]): readonly InvoiceReceipt[] {
  const once = new Map<string, InvoiceReceipt>();
  for (const { on, how, amountMinor } of money) once.set(`${on} ${how}`, { on, how, amountMinor: (once.get(`${on} ${how}`)?.amountMinor ?? 0) + amountMinor });
  return [...once.values()];
}

const named = (money: readonly Held[]): readonly MoneyNamed[] => money.map(({ id, amountMinor }) => ({ id, amountMinor }));

/** Which money is on each invoice that still asks for some: what its paper named, as far as that is still there, and what came since. `none` is on no invoice. */
export interface MoneyStands { readonly invoices: readonly { readonly label: string; readonly toPayMinor: number; readonly money: readonly MoneyNamed[] }[]; readonly none: readonly MoneyNamed[] }
const onInvoices = ({ papers, money }: Stands): MoneyStands["invoices"] =>
  papers.map((one) => ({ label: one.label, toPayMinor: grossOf(one.toPay), money: named(moved([], money.filter(isAt(one.key)), "", false)) })).filter(({ toPayMinor }) => toPayMinor > 0);

export function moneyOnInvoices({ accepted, event, today, happened }: Pick<InvoiceFrom, "accepted" | "event" | "today" | "happened">): (MoneyStands & { readonly ok: true }) | { readonly ok: false; readonly refusal: InvoiceRefusal } {
  const stands = standsOn(today, happened, accepted === null || accepted.quote === null ? [] : ratesOf(accepted.quote), accepted === null ? [] : agreedSchedule(accepted, accepted.recordedOn, event.day));
  return "code" in stands ? { ok: false, refusal: stands } : { ok: true, invoices: onInvoices(stands), none: named(loose(stands, [])) };
}

/** The next invoice of a booking, or why there can be none. */
export function nextInvoice(from: InvoiceFrom): NextInvoice {
  const { accepted, event, today, venue, billTo } = from;
  if (accepted === null) return refused({ code: "NOT_ACCEPTED" });
  const { version, quote } = accepted;
  if (quote === null) return refused({ code: "NO_QUOTE", version });
  const agreed = ratesOf(quote), payments = agreedSchedule(accepted, accepted.recordedOn, event.day);
  if (from.part !== null && (from.part < 1 || from.part > Math.max(1, payments.length))) return refused({ code: "NO_SUCH_PART", version });
  const happened = from.part === null ? from.happened
    : [...asAgreed(agreed, payments.slice(0, from.part - 1), version), ...from.happened.filter(({ what }) => what === "money came" || what === "money went back")];
  const older = happened.flatMap((its) => (its.what === "invoice" && its.version !== version ? [its] : [])).at(-1);
  if (older !== undefined) return refused({ code: "NEWER_VERSION", version, label: older.label });

  const stands = standsOn(today, happened, agreed, payments);
  if ("code" in stands) return refused(stands);
  const free = loose(stands), freeMinor = total(free), open = openOf(stands), openMinor = grossOf(open);
  // Of an event that is off, only money that is held and stands on no invoice: the deposit that a venue keeps. While an invoice that stands is not paid, that is settled first.
  const unpaid = freeMinor === 0 ? null : onInvoices(stands).filter(({ toPayMinor, money }) => total(money) < toPayMinor).map(({ label, money }) => ({ label, inPart: money.length > 0 })).at(-1) ?? null;
  const keptMinor = event.goingAhead ? null : Math.min(freeMinor, (from.part === null ? undefined : payments[from.part - 1]?.amountMinor) ?? openMinor);
  if (keptMinor === 0 || (keptMinor !== null && unpaid !== null)) return refused({ code: "EVENT_OFF", forOnePart: from.part !== null, version, aboveMinor: Math.max(0, freeMinor - openMinor), unpaid });
  if (openMinor === 0) return refused({ code: "NOTHING_LEFT", version, agreedTotalMinor: quote.totalMinor });

  const [name, address] = [tidy(venue.legalName), tidy(venue.billingAddress)];
  if (name === null || address === null || venue.vat === null) return refused({ code: "BILLING_DETAILS_MISSING", name: name === null, address: address === null, vat: venue.vat === null });

  const asked = keptMinor === null ? askedOf(lackingOf(stands), today, from.part !== null) : [];
  const about = { part: asked.length === 0 ? null : namesOf(asked), payments: asked.map(({ number, amountMinor }) => ({ number, amountMinor })) };
  const totalMinor = keptMinor ?? (payments.length === 0 ? openMinor : total(asked));
  const kept = keptMinor === null ? null : split(free, keptMinor)[0], parts = partsOf(stands, about.payments.map(({ number }) => number), totalMinor, kept);
  const amounts = leftOf(open, [...parts.values()].reduce(leftOf, open)).map(withNet).filter(({ grossMinor }) => grossMinor > 0);
  // What is put by with all that it takes, and then what is on none.
  const its = kept ?? split(loose(stands, parts.keys()).filter(({ where }) => where === null || parts.has(where)), totalMinor)[0], received = moved([], its, "", false);

  const stopped = stoppedByVat(from, { version, quote }, open, stands, keptMinor);
  if (stopped !== null) return refused(stopped);

  const to = { name: tidy(billTo?.name ?? null), address: tidy(billTo?.address ?? null), reference: tidy(billTo?.reference ?? null) };
  if (to.name === null || to.address === null) return refused({ code: "BILL_TO_MISSING" });
  // Where all of it has come there is nothing left to pay, and no day to pay it by.
  const agreedDay = total(received) === totalMinor || asked.length > 1 ? today : asked[0]?.countsFrom ?? null;
  if (agreedDay === null && (from.dueOn === null || from.dueOn < today)) {
    return refused({ code: "DUE_DAY_NEEDED", version, because: from.dueOn !== null ? "day_passed" : payments.length === 0 ? "no_payments" : "no_day" });
  }
  const day = agreedDay ?? from.dueOn ?? today;

  const less = lessOf(stands), listed = keptMinor === null && (asked.at(-1)?.number ?? 0) === payments.length && less.length <= LESS_MAX;
  return {
    ok: true,
    money: named(received),
    content: {
      schemaVersion: INVOICE_SCHEMA_VERSION,
      test: from.test,
      from: {
        name, address, companyNumber: tidy(venue.companyNumber),
        vatNumber: venue.vat.basis === "not_registered" ? null : venue.vat.number, contact: tidy(venue.billContact),
      },
      to: { name: to.name, address: to.address, reference: to.reference },
      about: { title: accepted.title.trim(), eventDay: event.day, version, ...about, agreedTotalMinor: quote.totalMinor },
      rows: [...(listed ? rowsOfBooking(quote) : rowsByRate(quote, amounts, event.goingAhead ? about.part ?? "Balance" : "Payment received", version))],
      less: listed ? [...less] : [],
      amounts,
      currency: "GBP",
      netMinor: sum(amounts, ({ netMinor }) => netMinor),
      vatMinor: sum(amounts, ({ vatMinor }) => vatMinor),
      totalMinor,
      received: [...printed(received)],
      taxPoints: statesVat(quote) ? [...taxPointsOf(stands, parts, its, today, event.goingAhead ? event.day : null)] : [],
      payTo: from.test ? null : from.payTo,
      dueOn: day < today ? today : day,
    },
  };
}

/** "2 September". */
const dayInWords = (day: string): string => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${day}T12:00:00.000Z`));

/** A refusal in the venue's words. */
export function invoiceRefusalWords(refusal: InvoiceRefusal): string {
  const money = (minor: number): string => formatDepositMoney(minor, "GBP");
  // Until a client can accept a newer version than the one accepted, no office can write one, and no sentence asks for it.
  const elsewhere = "Make this invoice in your accounts.";
  const wayOut = (keptMinor: number | null): string => (keptMinor === null ? elsewhere
    : `As the event is not going ahead, enter the ${money(keptMinor)} that is kept in your accounts instead.`);
  switch (refusal.code) {
    case "NOT_ACCEPTED": return "An invoice can be made once the client has accepted the proposal.";
    case "NO_QUOTE": return `Version ${String(refusal.version)} has no quote, so there is nothing to invoice.`;
    case "NO_SUCH_PART": return `Version ${String(refusal.version)} has no such payment. Read this page again.`;
    case "NEWER_VERSION": return `The client accepted version ${String(refusal.version)} after invoice ${refusal.label} was issued, and invoices for that cannot be made here yet. ${elsewhere}`;
    case "WHICH_PAYMENT": return refusal.early
      ? `${money(refusal.amountMinor)} was given back on ${dayInWords(refusal.on)}, but by then less than that was left of the payments on record that it could be of. If a payment is missing, write it down. If not, say which payment it was. If it was of more than one, take that record back and write down how much of each payment went back.`
      : `${money(refusal.amountMinor)} was given back on ${dayInWords(refusal.on)}. Say which payment it was. If it was of more than one, take that record back and write down how much of each payment went back.`;
    case "SEVERAL_PAYMENTS": return refusal.early
      ? `${money(refusal.amountMinor)} was given back on ${dayInWords(refusal.on)}, but by then less than that was left of the payments on record that it could be of. If a payment is missing, write it down. If not, take that record back, and write down the right day and how much of each payment went back.`
      : `${money(refusal.amountMinor)} was given back on ${dayInWords(refusal.on)}. No one payment that it could be of had so much left. Take that record back, and write down how much of each payment went back.`;
    case "PAYMENT_MISSING": return `Of what was given back on ${dayInWords(refusal.on)}, ${money(refusal.amountMinor)} is of no payment that is on record. Write down the payment that is missing, or take that record back.`;
    case "EVENT_OFF": {
      if (refusal.forOnePart) return "This event is not going ahead, and no money is on record for this payment, so it is not invoiced.";
      if (refusal.unpaid !== null) return `Invoice ${refusal.unpaid.label} ${refusal.unpaid.inPart ? "is paid only in part. Credit the rest" : "is not paid. Credit it"} if it is no longer to be paid.`;
      return refusal.aboveMinor === 0 ? "This event is not going ahead, and no money is on record that has no invoice, so nothing more is invoiced."
        : `This event is not going ahead, and version ${String(refusal.version)} has nothing more to invoice. ${money(refusal.aboveMinor)} is on record that no invoice stands for: give it back, or enter it in your accounts.`;
    }
    case "NOTHING_LEFT": return refusal.agreedTotalMinor === 0
      ? `Version ${String(refusal.version)} comes to nothing, so there is nothing to invoice.` : `Everything in version ${String(refusal.version)} is invoiced.`;
    case "BILLING_DETAILS_MISSING": {
      const who = refusal.name && refusal.address ? "The venue's name and address on invoices are not set."
        : refusal.name ? "The venue's name on invoices is not set." : refusal.address ? "The venue's address on invoices is not set." : null;
      return [who, refusal.vat ? "Nobody has said yet whether the venue is registered for VAT." : null].filter((said) => said !== null).join(" ");
    }
    case "ACCOUNTANT_DECIDES": {
      const [changed, open] = refusal.because === "registration" ? ["Whether the venue is registered for VAT has changed", "what of it is VAT"] : ["A rate of VAT has changed", "which rate it has"];
      return `${changed}, and part of this booking is from before that: an invoice, money or the event itself. The venue's accountant has to say ${open}. ${elsewhere}`;
    }
    case "VAT_NOT_STATED": return `Version ${String(refusal.version)} does not say what of its price is VAT, so no invoice can be made from it. ${wayOut(refusal.keptMinor)}`;
    case "VAT_STATUS_CHANGED": return `Whether the venue is registered for VAT has changed since version ${String(refusal.version)} was written, so its figures no longer hold. ${wayOut(refusal.keptMinor)}`;
    case "RATE_CHANGED": return `A rate of VAT has changed since version ${String(refusal.version)} was written, and this invoice falls after the change. ${wayOut(refusal.keptMinor)}`;
    case "BILL_TO_MISSING": return "Nobody has said yet whom the invoice is made out to.";
    case "DUE_DAY_NEEDED": return {
      no_payments: `No payments were agreed in version ${String(refusal.version)}. Say by when this is to be paid.`,
      no_day: "This payment has no day yet, because the event has none. Say by when it is to be paid.",
      day_passed: "That day has passed. Say by when this is to be paid.",
    }[refusal.because];
  }
}
