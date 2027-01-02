import { standingOf, type QuoteSnapshot, type Schedule, type SchedulePart, type ScheduleStanding } from "@omnitwin/types";

// ---------------------------------------------------------------------------
// One made-up wedding on Saturday 5 June 2027, its price, and the ways of
// saying when it is to be paid. The figures are worked by hand.
// ---------------------------------------------------------------------------

/** £12,889.80, which does not share out in whole pounds. */
export const PRICE: QuoteSnapshot = {
  quoteId: null, currency: "GBP",
  lineItems: [
    { description: "Grand Hall hire", quantity: 1, unitAmountMinor: 440_000, lineTotalMinor: 440_000 },
    { description: "Dinner", quantity: 110, unitAmountMinor: 7_718, lineTotalMinor: 848_980 },
  ],
  subtotalMinor: 1_288_980, totalMinor: 1_288_980,
};

const quarter = { of: "percent", basisPoints: 2_500 } as const;
const half = { of: "percent", basisPoints: 5_000 } as const;
const rest = { of: "rest" } as const;
const before = (days: number) => ({ on: "before_event", days }) as const;

const DEPOSIT: SchedulePart = { share: quarter, due: { on: "acceptance" }, amountMinor: 322_245, dueOn: null };

/** A quarter on acceptance, half sixty days before and the rest a fortnight before. */
export const THREE_PAYMENTS: Schedule = { parts: [
  DEPOSIT,
  { share: half, due: before(60), amountMinor: 644_490, dueOn: "2027-04-06" },
  { share: rest, due: before(14), amountMinor: 322_245, dueOn: "2027-05-22" },
] };

/** The same, saved while the event had no day. */
export const THREE_UNDATED: Schedule = { parts: THREE_PAYMENTS.parts.map((part) => ({ ...part, dueOn: null })) };

/** All of it, thirty-seven days before. */
export const ONE_PAYMENT: Schedule = { parts: [{ share: rest, due: before(37), amountMinor: 1_288_980, dueOn: "2027-04-29" }] };

/** Half on a day somebody typed, a quarter on the day of the event and the rest after it. */
export const AROUND_THE_DAY: Schedule = { parts: [
  { share: half, due: { on: "date", date: "2027-03-31" }, amountMinor: 644_490, dueOn: "2027-03-31" },
  { share: quarter, due: before(0), amountMinor: 322_245, dueOn: "2027-06-05" },
  { share: rest, due: { on: "after_event", days: 14 }, amountMinor: 322_245, dueOn: "2027-06-19" },
] };

/** How they stand with so much held, as the API works it out: accepted on 3 March 2027 and read on 20 April, unless told otherwise. */
export function standing({ heldMinor = 0, recordedOn = "2027-03-03", today = "2027-04-20", schedule = THREE_PAYMENTS, ...over }: Partial<Omit<ScheduleStanding, "parts">> & {
  readonly recordedOn?: string; readonly today?: string; readonly schedule?: Schedule;
} = {}): ScheduleStanding {
  const { eventDay = "2027-06-05", goingAhead = true } = over;
  return {
    version: 2, today, agreedForDay: "2027-06-05", recordedByVenue: false, depositFirst: true, ...over, eventDay, goingAhead,
    ...standingOf(schedule, { heldMinor, recordedOn, today, eventDay, goingAhead }),
  };
}
