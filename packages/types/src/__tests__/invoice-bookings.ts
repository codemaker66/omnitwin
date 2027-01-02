import type { QuoteSnapshot } from "../proposal.js";
import { scheduleOf, type Schedule, type ScheduleDue, type ScheduleShare } from "../schedule.js";
import { quoteMoney, vatIncludedIn, type VatBasis, type VatTreatment } from "../vat.js";
import {
  InvoiceContentSchema, InvoicePaperSchema, invoiceRefusalWords, moneyOnInvoices, nextInvoice, shareOut, type CreditReason, type Happened, type InvoiceContent, type InvoiceFrom,
  type InvoicePaper, type InvoiceReceipt, type InvoiceRefusal, type MoneyNamed, type MoneyStands, type NextInvoice, type RateSum,
} from "../invoice.js";

// ---------------------------------------------------------------------------
// Bookings for the tests of what an invoice comes to: the ones worked through
// by hand, and made-up ones that are the same on every run. People, firms,
// prices and days are made up.
// ---------------------------------------------------------------------------

export const TODAY = "2027-03-03";

export type Line = readonly [description: string, quantity: number, unitAmountMinor: number, treatment?: VatTreatment];

/** A quote as the API stores one. */
export function quoteOf(basis: VatBasis, lines: readonly Line[], day = TODAY): QuoteSnapshot {
  const reckoned = lines.map(([, quantity, unit, treatment = "standard"]) => ({ lineTotalMinor: quantity * unit, treatment }));
  const money = quoteMoney(basis, reckoned, day);
  return {
    quoteId: null,
    currency: "GBP",
    lineItems: lines.map(([description, quantity, unitAmountMinor], index) => {
      const vat = money.lineVat?.[index];
      return { description, quantity, unitAmountMinor, lineTotalMinor: quantity * unitAmountMinor, ...(vat === undefined ? {} : { vat }) };
    }),
    subtotalMinor: money.subtotalMinor,
    totalMinor: money.totalMinor,
    vat: { basis, vatMinor: money.vatMinor },
  };
}

export const YES: ScheduleDue = { on: "acceptance" };
export const REST: ScheduleShare = { of: "rest" };
export const percent = (basisPoints: number): ScheduleShare => ({ of: "percent", basisPoints });
export const before = (days: number): ScheduleDue => ({ on: "before_event", days });
export const after = (days: number): ScheduleDue => ({ on: "after_event", days });

export function scheduled(quote: QuoteSnapshot, eventDay: string | null, ...terms: readonly (readonly [ScheduleShare, ScheduleDue])[]): Schedule {
  const result = scheduleOf(terms.map(([share, due]) => ({ share, due })), quote.totalMinor, eventDay, TODAY);
  if (!result.ok) throw new Error(result.refusal);
  return { parts: result.parts };
}

export const REGISTERED: InvoiceFrom["venue"] = {
  legalName: "Riverbank Rooms Ltd",
  billingAddress: "1 Quay Street\nExampletown\nEX1 1AA",
  companyNumber: "01234567",
  billContact: "accounts@riverbank.example.test",
  vat: { basis: "included", usualTreatment: "standard", number: "GB123456789", wholeBookingOccasions: [] },
};
export const NOT_REGISTERED: InvoiceFrom["venue"] = { ...REGISTERED, vat: { basis: "not_registered" } };

const BANK = { accountName: "Riverbank Rooms Ltd", sortCode: "12-34-56", accountNumber: "12345678" };
const COUPLE = { name: "Anna Example and Tom Example", address: "2 Sample Road\nExampletown\nEX2 2BB", reference: null };

type Happens<What extends Happened["what"]> = Extract<Happened, { readonly what: What }>;

/** A credit note: why, and of how much, from the highest rate down. Without a sum it takes all that is left. Its day where the case turns on it. */
export interface Note { readonly because: CreditReason; readonly minor?: number; readonly on?: string }

/** An invoice, and the credit notes that were made for it since. */
export interface Earlier extends Omit<Happens<"invoice">, "what"> {
  readonly notes: readonly { readonly because: CreditReason; readonly on: string | null; readonly amounts: readonly RateSum[] }[];
}

/** What came and went back, each in a list of its own. */
export interface Money {
  readonly received: readonly (InvoiceReceipt & { readonly place?: string | null })[];
  readonly back: readonly Omit<Happens<"money went back">, "what">[];
}

/** A booking told by what stands now: `happenedIn` puts it in its order. */
export interface Told extends Omit<InvoiceFrom, "happened"> { readonly earlier: readonly Earlier[]; readonly money: Money }

/**
 * All of it in the order of its days, as an office would write it down. On one day
 * the money comes first, then the invoices and credit notes, and then what goes
 * back. A credit note without a day of its own was made before the invoice that
 * came in the place of its own one, and where there is none after the last.
 */
export function happenedIn({ earlier, money, today }: Pick<Told, "earlier" | "money" | "today">): readonly Happened[] {
  const all: { readonly on: string; readonly turn: number; readonly one: Happened }[] = money.received.map((came, index) =>
    ({ on: came.on, turn: -1, one: { what: "money came", id: `pay-${String(index).padStart(3, "0")}`, on: came.on, how: came.how, amountMinor: came.amountMinor, place: came.place ?? null } }));
  for (const [index, { notes, ...invoice }] of earlier.entries()) {
    all.push({ on: invoice.issuedOn ?? today, turn: index, one: { what: "invoice", ...invoice } });
    const again = earlier.findIndex(({ payments }, other) => other > index && (payments.length + invoice.payments.length === 0 || payments.some(({ number }) => invoice.payments.some((its) => its.number === number))));
    const after = again < 0 ? earlier.length - 1 : again - 1;
    for (const { on, because, amounts } of notes) {
      const day = on ?? earlier[after]?.issuedOn ?? today;
      all.push({ on: day, turn: after + 0.5, one: { what: "credit note", on: day, label: invoice.label, because, amounts } });
    }
  }
  for (const back of money.back) all.push({ on: back.on, turn: earlier.length, one: { what: "money went back", ...back } });
  return all.sort((a, b) => (a.on === b.on ? a.turn - b.turn : a.on < b.on ? -1 : 1)).map(({ one }) => one);
}
export const inItsOrder = ({ earlier, money, ...from }: Told): InvoiceFrom => ({ ...from, happened: happenedIn({ earlier, money, today: from.today }) });
export const nextOf = (from: Told): NextInvoice => nextInvoice(inItsOrder(from));

/** Everything there, nothing invoiced and nothing held, on the day of the yes. */
export function booking(quote: QuoteSnapshot | null, schedule: Schedule | undefined, eventDay: string | null, more: Partial<Told> = {}): Told {
  return {
    test: false, today: TODAY,
    accepted: { version: 2, title: "Anna and Tom's wedding", quote, schedule, recordedOn: TODAY },
    event: { day: eventDay, goingAhead: true },
    earlier: [], money: { received: [], back: [] },
    venue: quote?.vat?.basis === "not_registered" ? NOT_REGISTERED : REGISTERED, vatAnswers: [],
    billTo: COUPLE, payTo: BANK, dueOn: null, part: null, ...more,
  };
}

/** The conference: an exempt room beside catering at 20%, prices with VAT, a quarter first. */
export const CONFERENCE_DAY = "2027-04-15";
export const conference = quoteOf("included", [["Meeting room", 1, 45_000, "exempt"], ["Lunch", 40, 1_850], ["Technician", 4, 3_500]]);
export const conferenceParts = scheduled(conference, CONFERENCE_DAY, [percent(2_500), YES], [REST, after(14)]);

/** The wedding: prices before VAT, a quarter, a half and the rest. */
export const WEDDING_DAY = "2027-06-05";
export const wedding = quoteOf("added", [["Grand Hall hire", 1, 180_000], ["Dinner", 140, 6_235], ["Sound engineer", 1, 21_250]]);
export const weddingParts = scheduled(wedding, WEDDING_DAY, [percent(2_500), YES], [percent(5_000), before(60)], [REST, before(14)]);

/** The paper once it has its number. */
export function issued(content: InvoiceContent, number: number, issuedOn: string): InvoicePaper {
  return { ...content, label: `VV-${String(number).padStart(4, "0")}`, number, issuedOn };
}

/** An invoice as it was issued, and what its credit notes took off it since. */
export function asEarlier(paper: InvoicePaper, ...notes: readonly Note[]): Earlier {
  const { label, issuedOn, received, about: { version, payments } } = paper;
  const left = paper.amounts.map(({ rate, grossMinor, vatMinor }) => ({ rate, grossMinor, vatMinor }));
  return {
    label, issuedOn, version, payments, received, amounts: paper.amounts.map(({ rate, grossMinor, vatMinor }) => ({ rate, grossMinor, vatMinor })),
    notes: notes.map(({ because, minor, on = null }) => {
      let wanted = minor ?? Infinity;
      const amounts: RateSum[] = [];
      for (const at of left) {
        const grossMinor = Math.min(wanted, at.grossMinor);
        if (grossMinor === 0) continue;
        wanted -= grossMinor;
        const vatMinor = grossMinor === at.grossMinor ? at.vatMinor : Math.min(at.vatMinor, vatIncludedIn(grossMinor, at.rate?.basisPoints ?? 0));
        at.grossMinor -= grossMinor;
        at.vatMinor -= vatMinor;
        amounts.push({ rate: at.rate, grossMinor, vatMinor });
      }
      return { because, on, amounts };
    }),
  };
}

// ---------------------------------------------------------------------------
// The made-up ones.
// ---------------------------------------------------------------------------

export type Chance = (below: number) => number;

/** The same numbers for the same seed. */
export function chance(seed: number): Chance {
  let state = seed;
  return (below) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
    return (state >>> 8) % below;
  };
}

const DAY_MS = 86_400_000;
export const dayAfter = (day: string, days: number): string => new Date(Date.parse(`${day}T12:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);

const TREATMENTS = ["standard", "standard", "reduced", "zero", "exempt", "outside"] as const;

/** One booking at the yes: one to eight lines, all treatments, all three ways of pricing, none to six payments. */
export function madeUp(next: Chance): Told {
  for (;;) {
    const basis = (["included", "added", "not_registered"] as const)[next(8) % 3] ?? "included";
    // Now and then prices of a few pence, and a line that costs nothing.
    const most = [60, 9_000, 200_000][next(3)] ?? 60;
    const lines = Array.from({ length: 1 + next(8) }, (_, index): Line => [`Item ${String(index + 1)}`, 1 + next(200), next(12) === 0 ? 0 : 1 + next(most), TREATMENTS[next(6)]]);
    const total = lines.reduce((sum, [, quantity, unit]) => sum + quantity * unit, 0);
    if (total < 1 || total > 80_000_000) continue;
    const quote = quoteOf(basis, lines);
    const eventDay = next(6) === 0 ? null : dayAfter(TODAY, next(300));
    if (next(7) === 0) return booking(quote, undefined, eventDay, { dueOn: dayAfter(TODAY, 30) });

    const days = Array.from({ length: 1 + next(6) }, () => next(300) - 240).sort((a, b) => a - b);
    const onYes = next(2) === 0;
    const terms = days.map((from, index): { share: ScheduleShare; due: ScheduleDue } => ({
      share: index === days.length - 1 ? REST : next(3) === 0 ? { of: "amount", amountMinor: 1 + next(Math.max(1, Math.floor(quote.totalMinor / 4))) } : percent(1 + next(3_000)),
      due: onYes && index === 0 ? YES : from > 0 ? after(from) : before(0 - from),
    }));
    const result = scheduleOf(terms, quote.totalMinor, eventDay, TODAY);
    if (result.ok) return booking(quote, { parts: result.parts }, eventDay, { dueOn: dayAfter(TODAY, 30) });
  }
}

// ---------------------------------------------------------------------------
// What comes out.
// ---------------------------------------------------------------------------

/** Whatever it makes is what a stored paper is held to. */
function made(answer: NextInvoice): InvoiceContent {
  if (!answer.ok) throw new Error(`refused: ${answer.refusal.code}`);
  return InvoiceContentSchema.parse(answer.content);
}
export const paper = (from: Told): InvoiceContent => made(nextOf(from));
export function refusal(from: Told): InvoiceRefusal {
  const answer = nextOf(from);
  if (answer.ok) throw new Error("it made an invoice");
  return answer.refusal;
}
export const said = (from: Told): string => invoiceRefusalWords(refusal(from));
export const sums = ({ totalMinor, vatMinor }: InvoiceContent): readonly [number, number] => [totalMinor, vatMinor];
export const byRate = ({ amounts }: InvoiceContent): readonly (readonly [string | null, number, number])[] =>
  amounts.map(({ rate, grossMinor, vatMinor }) => [rate?.treatment ?? null, grossMinor, vatMinor]);
export const words = ({ rows }: InvoiceContent): readonly string[] => rows.map((row) => row.words);

/** Every invoice of a booking in turn, each issued on the day given. */
export function inTurn(from: Told, ...days: readonly string[]): readonly InvoicePaper[] {
  const papers: InvoicePaper[] = [];
  for (const [index, today] of days.entries()) papers.push(InvoicePaperSchema.parse(issued(paper({ ...from, today, earlier: papers.map((one) => asEarlier(one)) }), index + 1, today)));
  return papers;
}

// ---------------------------------------------------------------------------
// A booking told day by day.
// ---------------------------------------------------------------------------

type Days = readonly (readonly [on: string, amountMinor: number])[];
/** Which payments, how much with how much VAT, what had come for it, and the days of tax that are not its own. */
export type Says = readonly [part: string | null, totalMinor: number, vatMinor: number, received: Days, taxPoints: readonly (readonly [on: string, amountMinor: number, vatMinor: number])[]];
export const says = ({ about, totalMinor, vatMinor, received, taxPoints }: InvoiceContent): Says =>
  [about.part, totalMinor, vatMinor, received.map(({ on, amountMinor }) => [on, amountMinor]), taxPoints.map((one) => [one.on, one.amountMinor, one.vatMinor])];

export interface Diary {
  /** Its id is the next one, unless one is given: a store gives them out in no order. */
  came(on: string, amountMinor: number, known?: { readonly id?: string; readonly how?: string; readonly place?: string }): string;
  /** What went back, and of which payment: by its id, by the day on which it alone had come, or by what it was for. */
  back(on: string, amountMinor: number, known?: { readonly id?: string; readonly cameOn?: string; readonly place?: string | null }): void;
  /** A payment that was written down by mistake, and is taken back: it is on record no longer. */
  neverCame(id: string): void;
  /** What went back on that day, written down by mistake and taken back in the same way. */
  neverWentBack(on: string): void;
  /** The next invoice as it would read on that day, or the sentence that says why there is none. */
  asks(today: string): Says | string;
  /** The same, made. */
  issue(today: string): Says;
  /** What the next one asks for at each rate. */
  rates(today: string): ReturnType<typeof byRate>;
  /** Of an invoice by its number: all that is left of it; so much, by the weight of its rates; or so much at one of them. */
  credit(number: number, because: CreditReason, on: string, minor?: number, treatment?: VatTreatment): void;
  goes(ahead: boolean): void;
  /** What is on each invoice that still asks for something: by its label, how much that is and the money. */
  holds(today: string): Readonly<Record<string, readonly [toPayMinor: number, money: Days]>>;
  /** And what is on none. */
  holdsLoose(today: string): Days;
}

/** What happens is written down in the order in which it is said here. With `ids` the store keeps which payments a paper named. */
export function diary({ earlier: _none, money: _no, ...start }: Told, ids: boolean): Diary {
  let from: InvoiceFrom = { ...start, happened: [] };
  let papers = 0;
  const came = new Map<string, string>();
  const open = new Map<string, readonly RateSum[]>();
  const write = (one: Happened): void => { from = { ...from, happened: [...from.happened, one] }; };
  const asked = (today: string): NextInvoice => nextInvoice({ ...from, today });
  const stands = (today: string): MoneyStands => {
    const answer = moneyOnInvoices({ ...from, today });
    if (!answer.ok) throw new Error(invoiceRefusalWords(answer.refusal));
    return answer;
  };
  const daysOf = (money: readonly MoneyNamed[]): Days => money.map(({ id, amountMinor }) => [came.get(id) ?? id, amountMinor]);
  return {
    came(on, amountMinor, { how = "bank transfer", place, id = `pay-${String(came.size + 1).padStart(3, "0")}` } = {}) {
      came.set(id, on);
      write({ what: "money came", id, on, how, amountMinor, place: place ?? null });
      return id;
    },
    back(on, amountMinor, { cameOn, ...known } = {}) {
      const its = cameOn === undefined ? [] : [...came].filter(([, day]) => day === cameOn);
      if (cameOn !== undefined && its.length !== 1) throw new Error(`${String(its.length)} payments came on ${cameOn}`);
      write({ what: "money went back", on, amountMinor, ...known, ...Object.fromEntries(its.map(([id]) => ["id", id])) });
    },
    neverCame(id) { from = { ...from, happened: from.happened.filter((one) => one.what !== "money came" || one.id !== id) }; },
    neverWentBack(on) { from = { ...from, happened: from.happened.filter((one) => one.what !== "money went back" || one.on !== on) }; },
    asks(today) {
      const answer = asked(today);
      return answer.ok ? says(made(answer)) : invoiceRefusalWords(answer.refusal);
    },
    rates(today) { return byRate(made(asked(today))); },
    issue(today) {
      const answer = asked(today);
      papers += 1;
      const its = InvoicePaperSchema.parse(issued(made(answer), papers, today));
      const { label, about: { version, payments }, received } = its;
      const amounts = its.amounts.map(({ rate, grossMinor, vatMinor }) => ({ rate, grossMinor, vatMinor }));
      open.set(label, amounts);
      write({ what: "invoice", label, issuedOn: today, version, payments, amounts, received, ...(ids && answer.ok ? { money: answer.money } : {}) });
      return says(its);
    },
    credit(number, because, on, minor, treatment) {
      const label = `VV-${String(number).padStart(4, "0")}`;
      const left = open.get(label) ?? [];
      const at = left.map(({ rate, grossMinor }) => (treatment === undefined || rate?.treatment === treatment ? grossMinor : 0));
      const shares = minor === undefined ? at : shareOut(minor, at);
      const amounts = left.map(({ rate, grossMinor, vatMinor }, index) => {
        const gross = shares[index] ?? 0;
        return { rate, grossMinor: gross, vatMinor: gross === grossMinor ? vatMinor : Math.min(vatMinor, vatIncludedIn(gross, rate?.basisPoints ?? 0)) };
      });
      open.set(label, left.map((one, index) => ({ rate: one.rate, grossMinor: one.grossMinor - (amounts[index]?.grossMinor ?? 0), vatMinor: one.vatMinor - (amounts[index]?.vatMinor ?? 0) })));
      write({ what: "credit note", on, label, because, amounts: amounts.filter(({ grossMinor }) => grossMinor > 0) });
    },
    goes(ahead) { from = { ...from, event: { ...from.event, goingAhead: ahead } }; },
    holds(today) {
      return Object.fromEntries(stands(today).invoices.map(({ label, toPayMinor, money }) => [label, [toPayMinor, daysOf(money)]]));
    },
    holdsLoose(today) { return daysOf(stands(today).none); },
  };
}
