import {
  ProposalInvoicesSchema, quoteMoney, scheduleOf, workedOut,
  type BesideAPaper, type InvoiceFrom, type NoPaper, type ProposalInvoices, type QuoteSnapshot, type Schedule, type ScheduleDue, type ScheduleShare, type VatBasis, type VatTreatment, type WorkedOut,
} from "@omnitwin/types";

// ---------------------------------------------------------------------------
// Invoices as the API answers them, worked out by the same function, for the
// tests of the pages that show them. A wedding and a conference, both made up:
// people, firms, prices and account numbers are nobody's.
// ---------------------------------------------------------------------------

type Line = readonly [description: string, quantity: number, unitAmountMinor: number, treatment?: VatTreatment];
export const TODAY = "2027-03-03";

/** A quote as the API stores one. */
export function quoteOf(basis: VatBasis, lines: readonly Line[]): QuoteSnapshot {
  const money = quoteMoney(basis, lines.map(([, quantity, unit, treatment = "standard"]) => ({ lineTotalMinor: quantity * unit, treatment })), TODAY);
  return {
    quoteId: null, currency: "GBP", subtotalMinor: money.subtotalMinor, totalMinor: money.totalMinor, vat: { basis, vatMinor: money.vatMinor },
    lineItems: lines.map(([description, quantity, unitAmountMinor], index) => {
      const vat = money.lineVat?.[index];
      return { description, quantity, unitAmountMinor, lineTotalMinor: quantity * unitAmountMinor, ...(vat === undefined ? {} : { vat }) };
    }),
  };
}
function agreed(quote: QuoteSnapshot, eventDay: string, ...terms: readonly (readonly [ScheduleShare, ScheduleDue])[]): Schedule {
  const made = scheduleOf(terms.map(([share, due]) => ({ share, due })), quote.totalMinor, eventDay, TODAY);
  if (!made.ok) throw new Error(made.refusal);
  return { parts: made.parts };
}

const VENUE: InvoiceFrom["venue"] = {
  legalName: "Riverbank Rooms Ltd", billingAddress: "1 Quay Street\nExampletown\nEX1 1AA", companyNumber: "01234567", billContact: "accounts@riverbank.example.test",
  vat: { basis: "included", usualTreatment: "standard", number: "GB123456789", wholeBookingOccasions: [] },
};
const from = (title: string, day: string, quote: QuoteSnapshot, schedule?: Schedule): InvoiceFrom => ({
  test: false, today: TODAY, accepted: { version: 2, title, quote, schedule, recordedOn: TODAY }, event: { day, goingAhead: true }, happened: [], venue: VENUE, vatAnswers: [],
  billTo: { name: "Anna Example and Tom Example", address: "2 Sample Road\nExampletown\nEX2 2BB", reference: null },
  payTo: { accountName: "Riverbank Rooms Ltd", sortCode: "12-34-56", accountNumber: "12345678" }, dueOn: null, part: 1,
});

const WEDDING_LINES: readonly Line[] = [["Grand Hall hire", 1, 180_000], ["Dinner", 140, 6_235], ["Sound engineer", 1, 21_250]];
const QUARTER: readonly [ScheduleShare, ScheduleDue] = [{ of: "percent", basisPoints: 2_500 }, { on: "acceptance" }];
const inThree = (quote: QuoteSnapshot): Schedule => agreed(quote, "2027-06-05", QUARTER, [{ of: "percent", basisPoints: 5_000 }, { on: "before_event", days: 60 }], [{ of: "rest" }, { on: "before_event", days: 14 }]);
const [wedding, unregistered] = [quoteOf("added", WEDDING_LINES), quoteOf("not_registered", WEDDING_LINES)];
/** £12,889.80 with £2,148.30 of VAT, in three payments. */
export const WEDDING = from("Anna and Tom's wedding", "2027-06-05", wedding, inThree(wedding));
/** The same at a venue that is not registered for VAT. */
export const NOT_REGISTERED: InvoiceFrom = { ...from("Anna and Tom's wedding", "2027-06-05", unregistered, inThree(unregistered)), venue: { ...VENUE, vat: { basis: "not_registered" } } };
const meeting = quoteOf("included", [["Meeting room", 1, 45_000, "exempt"], ["Lunch", 40, 1_850], ["Technician", 4, 3_500]]);
/** £1,330.00 with £146.66 of VAT, of which the room has none, in two payments. */
export const CONFERENCE = from("Example Society conference", "2027-04-15", meeting, agreed(meeting, "2027-04-15", QUARTER, [{ of: "rest" }, { on: "after_event", days: 14 }]));
/** Nothing agreed of when it is paid. */
export const WHOLE: InvoiceFrom = { ...WEDDING, accepted: WEDDING.accepted === null ? null : { ...WEDDING.accepted, schedule: undefined } };

export const came = (amountMinor: number, on = TODAY, how = "by bank transfer"): InvoiceFrom["happened"][number] => ({ what: "money came", id: `came ${on} ${String(amountMinor)}`, on, how, amountMinor, place: null });

/** What the API works out of it. */
export const invoiceOf = (of: InvoiceFrom, over: Partial<InvoiceFrom> = {}, beside: Partial<BesideAPaper> = {}): WorkedOut | NoPaper =>
  workedOut({ ...of, ...over }, { acceptedBefore: [], back: [], twice: [], onItsWay: [], billToClearedOn: null, ...beside });
/** The same as its answer, read as a page reads it. */
export const answerOf = (next: WorkedOut | NoPaper | null): ProposalInvoices => ProposalInvoicesSchema.parse({ numbers: "not_started", startedOn: null, invoices: [], next });
export function paperOf(of: InvoiceFrom, over: Partial<InvoiceFrom> = {}): WorkedOut {
  const next = invoiceOf(of, over);
  if (!("paper" in next)) throw new Error(next.error);
  return next;
}
