import type { ScheduleDue, SchedulePart, ScheduleShare } from "./schedule.js";
import type { VatTreatment } from "./vat.js";

// ---------------------------------------------------------------------------
// Made-up quotes and when they are to be paid, for the tests of the two that
// work it out: the page that shows it and the server that stores it. Each is
// asked for every one of these, so the two agree to the penny and the day
// without either's tests knowing of the other.
//
// What they come to is worked out here another way: amounts in whole numbers of
// any size, never by a function of schedule.ts or vat.ts. No page reads this
// file, and the package's front door does not offer it.
// ---------------------------------------------------------------------------

export interface PaymentCase {
  readonly basis: "included" | "added";
  readonly lines: readonly { readonly quantity: number; readonly unitAmountMinor: number; readonly treatment: VatTreatment }[];
  readonly eventDay: string | null;
  readonly today: string;
  readonly terms: readonly { readonly share: ScheduleShare; readonly due: ScheduleDue }[];
  readonly totalMinor: number;
  readonly parts: readonly SchedulePart[];
}

/** a × b ÷ c to the nearest whole, an exact half going up. */
const share = (a: number, b: number, c: number): number => Number((2n * BigInt(a) * BigInt(b) + BigInt(c)) / (2n * BigInt(c)));

const DAY_MS = 86_400_000;
const dayAfter = (day: string, days: number): string => new Date(Date.parse(`${day}T12:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** The same ones for the same seed: every page and every server is asked for the very same. */
export function paymentCases(count: number, seed = 20_270_605): readonly PaymentCase[] {
  let state = seed;
  const next = (below: number): number => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
    return (state >>> 8) % below;
  };
  const cases: PaymentCase[] = [];
  while (cases.length < count) {
    const basis = next(2) === 0 ? "included" : "added";
    const lines = Array.from({ length: 1 + next(5) }, () => ({
      quantity: 1 + next(200), unitAmountMinor: 1 + next(20_000), treatment: (["standard", "reduced", "zero", "exempt", "outside"] as const)[next(5)] ?? "standard",
    }));
    const rate = (treatment: VatTreatment): number => treatment === "standard" ? 2_000 : treatment === "reduced" ? 500 : 0;
    const totalMinor = lines.reduce((sum, { quantity, unitAmountMinor, treatment }) => {
      const line = quantity * unitAmountMinor;
      return sum + line + (basis === "added" ? share(line, rate(treatment), 10_000) : 0);
    }, 0);

    const today = dayAfter("2027-01-01", next(500));
    const eventDay = next(5) === 0 ? null : dayAfter(today, next(400));
    // Days from the event, the earliest first, so that each is in its order.
    const days = Array.from({ length: 1 + next(6) }, () => next(300) - 240).sort((a, b) => a - b);
    const onYes = next(2) === 0;
    let left = totalMinor;
    const parts = days.map((from, index): SchedulePart => {
      const last = index === days.length - 1;
      const how: ScheduleShare = last ? { of: "rest" }
        : next(3) === 0 ? { of: "amount", amountMinor: 1 + next(Math.max(1, Math.floor(totalMinor / 4))) } : { of: "percent", basisPoints: 1 + next(3_000) };
      const amountMinor = how.of === "rest" ? left : how.of === "amount" ? how.amountMinor : share(totalMinor, how.basisPoints, 10_000);
      left -= amountMinor;
      if (onYes && index === 0) return { share: how, due: { on: "acceptance" }, amountMinor, dueOn: null };
      const day = eventDay === null ? null : dayAfter(eventDay, from);
      if (day !== null && day >= today && next(4) === 0) return { share: how, due: { on: "date", date: day }, amountMinor, dueOn: day };
      return { share: how, due: from > 0 ? { on: "after_event", days: from } : { on: "before_event", days: 0 - from }, amountMinor, dueOn: day };
    });
    // One that comes to nothing, or to more than there is, is no schedule: another is made.
    if (parts.some(({ amountMinor }) => amountMinor < 1)) continue;
    cases.push({ basis, lines, eventDay, today, terms: parts.map(({ share: how, due }) => ({ share: how, due })), totalMinor, parts });
  }
  return cases;
}
