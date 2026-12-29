import type { QuoteSnapshot } from "../proposal.js";
import { scheduleOf, type Schedule, type ScheduleDue, type ScheduleShare } from "../schedule.js";
import { quoteMoney, type VatBasis, type VatTreatment } from "../vat.js";
import type { EarlierInvoice, InvoiceContent, InvoiceFrom, InvoicePaper } from "../invoice.js";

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

/** Everything there, nothing invoiced and nothing held, on the day of the yes. */
export function booking(quote: QuoteSnapshot | null, schedule: Schedule | undefined, eventDay: string | null, more: Partial<InvoiceFrom> = {}): InvoiceFrom {
  return {
    test: false, today: TODAY,
    accepted: { version: 2, title: "Anna and Tom's wedding", quote, schedule, recordedOn: TODAY },
    event: { day: eventDay, goingAhead: true },
    earlier: [], money: { received: [], backMinor: 0 },
    venue: quote?.vat?.basis === "not_registered" ? NOT_REGISTERED : REGISTERED,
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

/** The paper once it has its number, and the same invoice as the next one is told of it. */
export function issued(content: InvoiceContent, number: number, issuedOn: string): InvoicePaper {
  return { ...content, label: `VV-${String(number).padStart(4, "0")}`, number, issuedOn };
}
export function asEarlier(paper: InvoicePaper, credited: "none" | "off" | "again" = "none"): EarlierInvoice {
  return {
    label: paper.label, issuedOn: paper.issuedOn,
    amounts: paper.amounts.map(({ rate, grossMinor, vatMinor }) => ({
      rate, grossMinor, vatMinor, creditedMinor: credited === "none" ? 0 : grossMinor,
      again: credited === "again" ? { grossMinor, vatMinor } : { grossMinor: 0, vatMinor: 0 },
    })),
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
export function madeUp(next: Chance): InvoiceFrom {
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
