import { planProblem, scheduleOf, type PlanPart, type VenuePaymentPlan } from "@omnitwin/types";
import { formatMinorAsCurrency } from "../../../lib/money-input.js";
import { LANDED_SINCE, changedWords } from "../billing-details/billing-details-form.js";
import { dayField, paymentRowWords, readPayments, rowsFrom, samePayments, termsOf, type PaymentProblem, type PaymentRow, type PaymentsReading, FIRST_ROWS } from "../proposals/payments-draft.js";

// ---------------------------------------------------------------------------
// When the venue's clients usually pay, in its form (T-NNN), as the billing
// details are in theirs. The whole list is one answer: half of one plan and half
// of another is nobody's, so where two changed it, one of the two is to stand.
// ---------------------------------------------------------------------------

/** The rows as they are typed, or null where a first version is to start without payments. */
export type PlanRows = readonly PaymentRow[] | null;

export interface PlanWords {
  readonly open: boolean;
  readonly typed: PlanRows;
  /** The plan a save is checked against. */
  readonly from: VenuePaymentPlan;
  /** Typed here and changed elsewhere: the person says which is to stand. */
  readonly asked: boolean;
  /** On its way: it cannot be sent again until that has ended. */
  readonly sending: boolean;
  /** What was sent and never answered: it may be stored, or come to be. */
  readonly unanswered: readonly PlanRows[];
  /** What became of the last save, said beside it. */
  readonly said: string | null;
}

export const planRows = ({ parts }: VenuePaymentPlan): PlanRows => parts === null ? null : rowsFrom(parts);

/** The plan as it stands, with nothing typed over it. */
export function restingWords(plan: VenuePaymentPlan): PlanWords {
  return { open: false, typed: planRows(plan), from: plan, asked: false, sending: false, unanswered: [], said: null };
}
/** Its form, with a deposit and a balance to fill in where there is nothing yet. */
export const openedWords = (kept: PlanWords): PlanWords => ({ ...kept, open: true, typed: kept.typed ?? FIRST_ROWS });

/** Whether a save would change nothing. Before the first save, nothing said is not yet "none". */
export const standsSo = ({ typed, from }: PlanWords): boolean => from.revision > 0 && samePayments(typed, planRows(from));

/** Whether anything would be lost with the form: two empty rows are not something to lose, and after a save that was never
 *  answered whatever else is there may be. */
export function isPlanUnsaved({ typed, from, unanswered }: PlanWords): boolean {
  return !samePayments(typed, FIRST_ROWS) && (unanswered.length > 0 || !samePayments(typed, planRows(from)));
}

/** Typing takes away what was said of the last save, but not a question that waits. */
export const typeIn = (kept: PlanWords, typed: PlanRows): PlanWords => ({ ...kept, typed, said: kept.asked ? kept.said : null });

export const NOT_THERE = "No answer came to that save, and the payments, read again just now, do not have it. What you typed is still here: save again.";
export const NOT_KNOWN = "No answer came to that save, and the payments could not be read again, so nobody can tell whether it was saved. What you typed is still here. Saving again is safe.";

/**
 * The plan read again under a form that may hold unsaved rows: `refused` when
 * it came with the refusal of a save. A save of one's own that turns up late is
 * never called a change of somebody else's.
 */
export function meetPlan(kept: PlanWords, now: VenuePaymentPlan, nowMs: number, refused = false): PlanWords {
  // A save on its way is settled by its own answer; a read older than what stands here says nothing.
  if (kept.sending || now.revision < kept.from.revision) return kept;
  const next = { ...kept, from: now };
  if (standsSo(next)) return restingWords(now);
  const moved = now.revision !== kept.from.revision;
  // What was sent is an answer whatever it says, "none" where nothing is set too.
  if (!refused && !isPlanUnsaved(kept)) return kept.open && !moved ? next : kept.open ? openedWords(restingWords(now)) : restingWords(now);
  if (moved && kept.unanswered.some((sent) => samePayments(sent, planRows(now)))) return { ...next, asked: false, unanswered: [], said: LANDED_SINCE };
  const lost = !refused && kept.unanswered.length > 0;
  // Once the count has moved on, nothing sent over the older one can still be stored.
  if (moved) return { ...next, asked: true, unanswered: [], said: `${changedWords(now, lost, nowMs, "payments")} Choose which are to stand.` };
  return kept.asked ? next : { ...next, said: lost ? NOT_THERE : null };
}

/** The choice made. What is saved is already what a save is checked against, so keeping one's own needs nothing more. */
export const settlePlan = (kept: PlanWords, choice: "saved" | "yours"): PlanWords => choice === "saved" ? restingWords(kept.from) : { ...kept, asked: false, said: null };

export interface PlanReading {
  readonly reading: PaymentsReading;
  readonly problems: readonly PaymentProblem[];
  /** What a save sends; null while anything is wrong. */
  readonly parts: readonly PlanPart[] | null;
}

/** The rows as a plan: by themselves, without a quote or an event. */
export function readPlan(rows: readonly PaymentRow[]): PlanReading {
  const reading = readPayments(rows, null, null, "");
  const parts = termsOf(rows);
  const wrong = parts === null ? null : planProblem(parts);
  if (wrong === null) return { reading, problems: reading.problems, parts };
  const share = wrong.of === "share";
  return { reading, problems: [{ at: wrong.at, field: share ? "figure" : dayField(rows[wrong.at]), kind: share ? "sum" : "days", words: wrong.words }], parts: null };
}

const pounds = (minor: number): string => formatMinorAsCurrency(minor, "GBP");
const LIST = new Intl.ListFormat("en-GB", { style: "long", type: "conjunction" });

/** What the plan makes of a round quote: of £1,000.00, or of the first larger one that its sums in pounds fit into. */
export function exampleWords(parts: readonly PlanPart[]): string | null {
  for (const total of [100_000, 1_000_000, 10_000_000]) {
    const worked = scheduleOf(parts, total, null, "");
    if (worked.ok) return `For a quote of ${pounds(total)}: ${LIST.format(worked.parts.map(({ amountMinor }) => pounds(amountMinor)))}.`;
  }
  return null;
}

export const NONE = "A first version starts without payments.";
/** The plan in words, one payment to a line. */
export const planWords = (rows: PlanRows): readonly string[] => rows === null ? [NONE] : paymentRowWords(rows);
