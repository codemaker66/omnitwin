import { z } from "zod";
import { BILLING_ADDRESS_MAX, BILL_CONTACT_MAX, COMPANY_NUMBER_MAX, LEGAL_NAME_MAX, VAT_NUMBER_FORM, type VenueBillingValues } from "./billing-details.js";
import { isCalendarDate } from "./calendar-date.js";
import { CanonicalJsonValueSchema, sha256Hex, stableCanonicalJson } from "./canonical-layout-snapshot.js";
import { formatDepositMoney } from "./deposits.js";
import { refuseUnstorable } from "./event-day-ops.js";
import { MAX_LINE_ITEM_QUANTITY, MAX_PROPOSAL_TITLE_LENGTH, MAX_QUOTE_LINE_ITEMS, MinorUnitAmountSchema, type QuoteSnapshot } from "./proposal.js";
import { agreedSchedule, type AgreedPayment, type Schedule } from "./schedule.js";
import { VAT_RATE_WHOLE, VAT_TREATMENTS, carriesVat, linePaysMinor, vatIncludedIn, vatRateOn } from "./vat.js";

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
// ---------------------------------------------------------------------------

export const INVOICE_SCHEMA_VERSION = "venviewer.invoice.v1";
export const INVOICE_PAPER_DIGEST_PREFIX = "venviewer.invoice-paper.v1:";
export const INVOICE_CONTENT_DIGEST_PREFIX = "venviewer.invoice-content.v1:";

export const INVOICE_ROW_WORDS_MAX = 1_500;
const LESS_MAX = 200;
const RECEIVED_MAX = 1_000;
/** An invoice issued up to so many days after the event has its own day as its day of tax. */
const DAYS_TO_INVOICE = 14;

/** Words are refused where a reading would have to tidy them: what is read must be what the hash was made of. */
const Words = (max: number) => z.string().min(1).max(max).refine((words) => words === words.trim(), "Words begin and end with a letter, not with a space").superRefine(refuseUnstorable);
const Day = z.string().refine(isCalendarDate, "A day is written YYYY-MM-DD and is in the calendar");

/** A rate as a line of the quote keeps it. */
export const InvoiceRateSchema = z.object({ treatment: z.enum(VAT_TREATMENTS), basisPoints: z.number().int().min(0).max(VAT_RATE_WHOLE) }).strict()
  .refine(({ treatment, basisPoints }) => carriesVat(treatment) === basisPoints > 0, "Only the standard and the reduced rate are above nought, and both are");
export type InvoiceRate = z.infer<typeof InvoiceRateSchema>;

const Sums = {
  /** Null on every row of a venue that is not registered, whose paper has no word of VAT. */
  rate: InvoiceRateSchema.nullable(),
  netMinor: MinorUnitAmountSchema,
  vatMinor: MinorUnitAmountSchema,
  grossMinor: MinorUnitAmountSchema,
};
type SumsRow = z.infer<z.ZodObject<typeof Sums>>;

function rowComesToItsSums({ rate, netMinor, vatMinor, grossMinor }: SumsRow, ctx: z.RefinementCtx): void {
  if (netMinor + vatMinor !== grossMinor) ctx.addIssue({ code: "custom", path: ["grossMinor"], message: "What is before VAT and the VAT must come to what is with it" });
  if (vatMinor > 0 && (rate?.basisPoints ?? 0) === 0) ctx.addIssue({ code: "custom", path: ["vatMinor"], message: "There is no VAT without a rate" });
}

const RowSchema = z.object({
  words: Words(INVOICE_ROW_WORDS_MAX),
  /** Both, on a row that is a line of the booking; neither, on one that is part of several. */
  quantity: z.number().int().min(1).max(MAX_LINE_ITEM_QUANTITY).nullable(),
  /** The price of one before VAT, in pounds. Four decimals where pence are not enough: the row's sum is the figure that counts. */
  each: z.string().regex(/^\d+\.\d{2}(?:\d{2})?$/u).nullable(),
  ...Sums,
}).strict().superRefine(rowComesToItsSums)
  .refine(({ quantity, each }) => (quantity === null) === (each === null), "A quantity and the price of one stand together");
export type InvoiceRow = z.infer<typeof RowSchema>;

/** What an earlier invoice took of a rate. Without a day on a paper that is not issued here, where its label is "the deposit". */
const LessSchema = z.object({ label: Words(60), issuedOn: Day.nullable(), ...Sums }).strict().superRefine(rowComesToItsSums);
const AmountSchema = z.object(Sums).strict().superRefine(rowComesToItsSums).refine(({ grossMinor }) => grossMinor > 0, "A rate of which nothing is asked is left out");
export type InvoiceAmount = z.infer<typeof AmountSchema>;

const Received = z.number().int().min(1).max(100_000_000);
export const InvoiceReceiptSchema = z.object({ on: Day, how: Words(60), amountMinor: Received }).strict();
export type InvoiceReceipt = z.infer<typeof InvoiceReceiptSchema>;

export const InvoiceBillToSchema = z.object({ name: Words(200), address: Words(500), reference: Words(60).nullable() }).strict();
export type InvoiceBillTo = z.infer<typeof InvoiceBillToSchema>;

export const InvoicePayToSchema = z.object({ accountName: Words(200), sortCode: z.string().regex(/^\d{2}-\d{2}-\d{2}$/u), accountNumber: z.string().regex(/^\d{8}$/u) }).strict();
export type InvoicePayTo = z.infer<typeof InvoicePayToSchema>;

const Content = {
  schemaVersion: z.literal(INVOICE_SCHEMA_VERSION),
  /** A test is no invoice: it says so, and has no bank details. */
  test: z.boolean(),
  from: z.object({
    name: Words(LEGAL_NAME_MAX), address: Words(BILLING_ADDRESS_MAX), companyNumber: Words(COMPANY_NUMBER_MAX).nullable(),
    vatNumber: z.string().regex(VAT_NUMBER_FORM).nullable(), contact: Words(BILL_CONTACT_MAX).nullable(),
  }).strict(),
  to: InvoiceBillToSchema,
  about: z.object({
    title: Words(MAX_PROPOSAL_TITLE_LENGTH), eventDay: Day.nullable(), version: z.number().int().positive(),
    /** Which of the agreed payments: "Deposit", "Second payment and balance". Null where none were agreed, and for an event that is off. */
    part: Words(200).nullable(),
    agreedTotalMinor: MinorUnitAmountSchema,
  }).strict(),
  rows: z.array(RowSchema).min(1).max(MAX_QUOTE_LINE_ITEMS),
  less: z.array(LessSchema).max(LESS_MAX),
  /** What is asked for at each rate, what is exempt apart from what is taxed. */
  amounts: z.array(AmountSchema).min(1).max(8),
  currency: z.literal("GBP"),
  netMinor: MinorUnitAmountSchema,
  vatMinor: MinorUnitAmountSchema,
  totalMinor: MinorUnitAmountSchema,
  /** What had come for it before it was issued. */
  received: z.array(InvoiceReceiptSchema).max(RECEIVED_MAX),
  /** The days of tax that are not the day it is issued. */
  taxPoints: z.array(z.object({ on: Day, amountMinor: Received }).strict()).max(RECEIVED_MAX + 1),
  payTo: InvoicePayToSchema.nullable(),
  dueOn: Day,
};

const sum = <Row>(rows: readonly Row[], of: (row: Row) => number): number => rows.reduce((total, row) => total + of(row), 0);
const keyOf = (rate: InvoiceRate | null): string => (rate === null ? "none" : `${rate.treatment} ${String(rate.basisPoints)}`);

/** The rows, less what earlier invoices took, come to the amounts at each rate, and those to the total. */
function addsUp(content: z.infer<z.ZodObject<typeof Content>>, ctx: z.RefinementCtx): void {
  const refuse = (path: string, message: string): void => { ctx.addIssue({ code: "custom", path: [path], message }); };
  const { rows, less, amounts, received, taxPoints, totalMinor } = content;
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
  if (sum(taxPoints, ({ amountMinor }) => amountMinor) > totalMinor) refuse("taxPoints", "No more can have a day of tax than it is for");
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
    const { issuedOn, label, number, less, received, dueOn } = paper;
    if (!label.endsWith(String(number).padStart(4, "0"))) refuse("label", "The label must have the number");
    if (dueOn < issuedOn) refuse("dueOn", "It cannot be due before it is issued");
    if (less.some((one) => one.issuedOn === null || one.issuedOn > issuedOn)) refuse("less", "An earlier invoice has the day it was issued on");
    if (received.some(({ on }) => on > issuedOn)) refuse("received", "Only what came before it was issued stands on it");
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

/** What an earlier invoice asked for at one rate, and what credit notes have done to it since. */
export interface EarlierAmount extends RateSum {
  /** All that was credited of it. */
  readonly creditedMinor: number;
  /** Of that, what can be invoiced again: credited as a mistake, or under an earlier accepted version, whose successor has it in its own total. */
  readonly again: { readonly grossMinor: number; readonly vatMinor: number };
}

export interface EarlierInvoice {
  readonly label: string;
  readonly issuedOn: string | null;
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
  | { readonly code: "NO_QUOTE" | "NO_SUCH_PART" | "VAT_NOT_STATED" | "VAT_STATUS_CHANGED" | "RATE_CHANGED"; readonly version: number }
  | { readonly code: "EVENT_OFF"; readonly forOnePart: boolean }
  /** Invoices come to more at this rate than the accepted version has. `creditMinor` is what to credit of the latest that has any of it. */
  | { readonly code: "CREDIT_FIRST"; readonly version: number; readonly rate: InvoiceRate | null; readonly invoicedMinor: number; readonly agreedMinor: number; readonly label: string; readonly creditMinor: number }
  | { readonly code: "NOTHING_LEFT"; readonly version: number; readonly agreedTotalMinor: number }
  /** Which of them are missing. */
  | { readonly code: "BILLING_DETAILS_MISSING"; readonly name: boolean; readonly address: boolean; readonly vat: boolean }
  | { readonly code: "DUE_DAY_NEEDED"; readonly version: number; readonly because: "no_payments" | "no_day" | "day_passed" };

export type NextInvoice = { readonly ok: true; readonly content: InvoiceContent } | { readonly ok: false; readonly refusal: InvoiceRefusal };

const heldMinor = ({ received, backMinor }: MoneyHeld): number => Math.max(0, sum(received, ({ amountMinor }) => amountMinor) - backMinor);

/**
 * The money that came for one invoice: what is held is one pot, whose first
 * pounds belong to the oldest invoice. `beforeMinor` is what the invoices before
 * it are still to be paid, after credits. What went back is taken off the latest.
 */
export function receiptsFor(money: MoneyHeld, beforeMinor: number, minor: number): readonly InvoiceReceipt[] {
  let held = heldMinor(money);
  let before = beforeMinor;
  let wanted = minor;
  const its = new Map<string, InvoiceReceipt>();
  for (const { on, how, amountMinor } of [...money.received].sort((a, b) => (a.on < b.on ? -1 : a.on > b.on ? 1 : 0))) {
    const still = Math.min(held, amountMinor);
    held -= still;
    const passed = Math.min(before, still);
    before -= passed;
    const has = Math.min(wanted, still - passed);
    wanted -= has;
    if (has === 0) continue;
    const key = `${on} ${how}`;
    its.set(key, { on, how, amountMinor: (its.get(key)?.amountMinor ?? 0) + has });
  }
  return [...its.values()];
}

const daysAfter = (day: string, other: string): number => Math.round((Date.parse(`${other}T00:00:00.000Z`) - Date.parse(`${day}T00:00:00.000Z`)) / 86_400_000);

/**
 * The days of tax that are not the day of issue. Money that came before the
 * event and before its invoice has its own day; the rest has the event's once
 * the invoice is more than 14 days behind it. Money that came after the event
 * makes no day of its own.
 */
function taxPointsOf(received: readonly InvoiceReceipt[], totalMinor: number, today: string, eventDay: string | null): readonly { on: string; amountMinor: number }[] {
  const byDay = new Map<string, number>();
  for (const { on, amountMinor } of received) {
    if (on < today && (eventDay === null || on < eventDay)) byDay.set(on, (byDay.get(on) ?? 0) + amountMinor);
  }
  const points = [...byDay].map(([on, amountMinor]) => ({ on, amountMinor }));
  const rest = totalMinor - sum(points, ({ amountMinor }) => amountMinor);
  return eventDay !== null && rest > 0 && daysAfter(eventDay, today) > DAYS_TO_INVOICE ? [...points, { on: eventDay, amountMinor: rest }] : points;
}

const tidy = (words: string | null): string | null => (words === null || words.trim() === "" ? null : words.trim());
const small = (words: string): string => words.charAt(0).toLowerCase() + words.slice(1);

/** "Deposit", "Deposit and second payment", "Rest of the deposit, second payment and balance". */
function namesOf(names: readonly string[], beginsWithRest: boolean): string {
  const said = names.map((name, index) => (index > 0 ? small(name) : beginsWithRest ? `Rest of the ${small(name)}` : name));
  return said.length < 2 ? said.join("") : `${said.slice(0, -1).join(", ")} and ${said.at(-1) ?? ""}`;
}

interface PartAsked {
  readonly amountMinor: number;
  readonly names: string | null;
  /** Whether it takes everything that is still open. */
  readonly last: boolean;
  /** Its agreed day: null where it has none, or none were agreed. */
  readonly day: string | null;
}

/**
 * Which of the agreed payments it is for. What is invoiced already fills them
 * from the top, as money does. The next invoice is for the first that is not
 * full, with every one up to the last whose day is today or past: two late
 * payments are one paper. `one` asks for the first alone.
 */
function partAsked(payments: readonly AgreedPayment[], invoicedMinor: number, openMinor: number, today: string, one: boolean): PartAsked {
  let above = 0;
  const parts = payments.map((payment) => {
    const filled = Math.min(payment.amountMinor, Math.max(0, invoicedMinor - above));
    above += payment.amountMinor;
    return { ...payment, filled, leftMinor: payment.amountMinor - filled };
  });
  const first = parts.findIndex(({ leftMinor }) => leftMinor > 0);
  if (first < 0) return { amountMinor: openMinor, names: null, last: true, day: null };
  const until = one ? first : parts.reduce((latest, { countsFrom }, index) => (index > first && countsFrom !== null && countsFrom <= today ? index : latest), first);
  const its = parts.slice(first, until + 1);
  return {
    amountMinor: sum(its, ({ leftMinor }) => leftMinor),
    names: namesOf(its.map(({ name }) => name), (its[0]?.filled ?? 0) > 0),
    last: until === parts.length - 1,
    day: until > first ? today : its[0]?.countsFrom ?? null,
  };
}

/** The payments before one, as though each had been invoiced the way it was agreed. */
function asAgreed(agreed: readonly RateSum[], payments: readonly AgreedPayment[]): readonly EarlierInvoice[] {
  let open = agreed;
  return payments.map(({ name, amountMinor }) => {
    const taken = takenOf(amountMinor, open);
    open = open.map((one, index) => ({ ...one, grossMinor: one.grossMinor - (taken[index]?.grossMinor ?? 0), vatMinor: one.vatMinor - (taken[index]?.vatMinor ?? 0) }));
    return { label: `the ${small(name)}`, issuedOn: null, amounts: taken.map((one) => ({ ...one, creditedMinor: 0, again: { grossMinor: 0, vatMinor: 0 } })) };
  });
}

/** What the invoices still stand for at each rate: what they asked for, less what can be asked for again. */
const standing = (earlier: readonly EarlierInvoice[]): readonly (RateSum & Pick<EarlierInvoice, "label" | "issuedOn"> & { readonly toCreditMinor: number })[] =>
  earlier.flatMap(({ label, issuedOn, amounts }) => amounts.map(({ rate, grossMinor, vatMinor, creditedMinor, again }) => (
    { label, issuedOn, rate, grossMinor: grossMinor - again.grossMinor, vatMinor: vatMinor - again.vatMinor, toCreditMinor: grossMinor - creditedMinor }
  ))).filter(({ grossMinor }) => grossMinor > 0);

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
const withNet = ({ rate, grossMinor, vatMinor }: RateSum): InvoiceAmount => ({ rate, netMinor: grossMinor - vatMinor, vatMinor, grossMinor });

/** The next invoice of a booking, or why there can be none. */
export function nextInvoice(from: InvoiceFrom): NextInvoice {
  const { accepted, event, today, venue, billTo } = from;
  if (accepted === null) return refused({ code: "NOT_ACCEPTED" });
  const { version, quote } = accepted;
  if (quote === null) return refused({ code: "NO_QUOTE", version });
  const payments = agreedSchedule(accepted, accepted.recordedOn, event.day);
  const one = from.part !== null;
  if (from.part !== null && (from.part < 1 || from.part > Math.max(1, payments.length))) return refused({ code: "NO_SUCH_PART", version });

  const agreed = ratesOf(quote);
  const earlier = from.part === null ? from.earlier : asAgreed(agreed, payments.slice(0, from.part - 1));
  const stands = standing(earlier);
  const invoicedMinor = sum(stands, ({ grossMinor }) => grossMinor);
  const openMinor = quote.totalMinor - invoicedMinor;
  const toBePaidMinor = sum(earlier, ({ amounts }) => sum(amounts, ({ grossMinor, creditedMinor }) => grossMinor - creditedMinor));
  // Of an event that is off, only money that is held and stands on no invoice: the deposit that a venue keeps.
  const keptMinor = Math.min(heldMinor(from.money) - toBePaidMinor, openMinor, (from.part === null ? undefined : payments[from.part - 1]?.amountMinor) ?? openMinor);
  if (!event.goingAhead && keptMinor <= 0) return refused({ code: "EVENT_OFF", forOnePart: one });

  if (quote.vat === undefined) return refused({ code: "VAT_NOT_STATED", version });
  if (venue.vat !== null && (venue.vat.basis === "not_registered") !== (quote.vat.basis === "not_registered")) return refused({ code: "VAT_STATUS_CHANGED", version });
  if (quote.lineItems.some(({ vat }) => vat !== undefined && vatRateOn(vat.treatment, today) !== vat.rateBasisPoints)) return refused({ code: "RATE_CHANGED", version });

  const rates = [...agreed, ...stands.filter(({ rate }) => !agreed.some((its) => keyOf(its.rate) === keyOf(rate)))].map(({ rate }) => rate);
  const open = [...new Map(rates.map((rate) => [keyOf(rate), rate])).values()].map((rate) => {
    const same = (of: readonly RateSum[]): readonly RateSum[] => of.filter((its) => keyOf(its.rate) === keyOf(rate));
    const had = same(agreed);
    const took = same(stands);
    return { rate, agreedMinor: sum(had, (its) => its.grossMinor), invoicedMinor: sum(took, (its) => its.grossMinor), vatMinor: sum(had, (its) => its.vatMinor) - sum(took, (its) => its.vatMinor) };
  });
  for (const { rate, agreedMinor, invoicedMinor: at } of open) {
    if (at <= agreedMinor) continue;
    const latest = [...stands].reverse().find((its) => keyOf(its.rate) === keyOf(rate) && its.toCreditMinor > 0);
    return refused({ code: "CREDIT_FIRST", version, rate, invoicedMinor: at, agreedMinor, label: latest?.label ?? "", creditMinor: Math.min(at - agreedMinor, latest?.toCreditMinor ?? 0) });
  }
  if (openMinor === 0) return refused({ code: "NOTHING_LEFT", version, agreedTotalMinor: quote.totalMinor });

  const [name, address] = [tidy(venue.legalName), tidy(venue.billingAddress)];
  if (name === null || address === null || venue.vat === null) {
    return refused({ code: "BILLING_DETAILS_MISSING", name: name === null, address: address === null, vat: venue.vat === null });
  }
  const to = { name: tidy(billTo?.name ?? null), address: tidy(billTo?.address ?? null), reference: tidy(billTo?.reference ?? null) };
  if (to.name === null || to.address === null) return refused({ code: "BILL_TO_MISSING" });

  const asked: PartAsked = event.goingAhead ? partAsked(payments, invoicedMinor, openMinor, today, one) : { amountMinor: keptMinor, names: null, last: false, day: today };
  if (asked.day === null && (from.dueOn === null || from.dueOn < today)) {
    return refused({ code: "DUE_DAY_NEEDED", version, because: from.dueOn !== null ? "day_passed" : payments.length === 0 ? "no_payments" : "no_day" });
  }
  const day = asked.day ?? from.dueOn ?? today;

  // A newer version can have a penny less VAT than its older invoices took, by its other lines. None is given back here.
  const still = open.map(({ rate, agreedMinor, invoicedMinor: at, vatMinor }): RateSum => ({ rate, grossMinor: agreedMinor - at, vatMinor: Math.min(agreedMinor - at, Math.max(0, vatMinor)) }));
  const meets = still.every(({ vatMinor }, index) => vatMinor === open[index]?.vatMinor);
  const amounts = takenOf(asked.amountMinor, still).filter(({ grossMinor }) => grossMinor > 0).map(withNet);
  const listed = asked.last && meets && stands.length <= LESS_MAX;
  const totalMinor = sum(amounts, ({ grossMinor }) => grossMinor);
  const received = receiptsFor(from.money, toBePaidMinor, totalMinor);
  const registered = venue.vat.basis !== "not_registered";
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
      about: { title: accepted.title.trim(), eventDay: event.day, version, part: asked.names, agreedTotalMinor: quote.totalMinor },
      rows: [...(listed ? rowsOfBooking(quote) : rowsByRate(quote, amounts, event.goingAhead ? asked.names ?? "Balance" : "Payment received", version))],
      less: listed ? stands.map((its) => ({ label: its.label, issuedOn: its.issuedOn, ...withNet(its) })) : [],
      amounts,
      currency: "GBP",
      netMinor: sum(amounts, ({ netMinor }) => netMinor),
      vatMinor: sum(amounts, ({ vatMinor }) => vatMinor),
      totalMinor,
      received: [...received],
      taxPoints: registered ? [...taxPointsOf(received, totalMinor, today, event.goingAhead ? event.day : null)] : [],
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
  switch (refusal.code) {
    case "NOT_ACCEPTED": return "An invoice can be made once the client has accepted the proposal.";
    case "NO_QUOTE": return `Version ${String(refusal.version)} has no quote, so there is nothing to invoice.`;
    case "NO_SUCH_PART": return `Version ${String(refusal.version)} has no such payment. Read this page again.`;
    case "EVENT_OFF": return refusal.forOnePart
      ? "This event is not going ahead, and no money is on record for this payment, so it is not invoiced."
      : "This event is not going ahead, and no money is on record that has no invoice, so nothing more is invoiced.";
    case "VAT_NOT_STATED": return `Version ${String(refusal.version)} does not say what of its price is VAT, so no invoice can be made from it.`;
    case "VAT_STATUS_CHANGED": return `Whether the venue is registered for VAT has changed since version ${String(refusal.version)} was written, so its figures no longer hold.`;
    case "RATE_CHANGED": return `A rate of VAT has changed since version ${String(refusal.version)} was written, so its figures no longer hold.`;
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
