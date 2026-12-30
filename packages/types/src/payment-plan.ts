import { z } from "zod";
import { MAX_MINOR_UNIT_AMOUNT } from "./minor-units.js";
import { SCHEDULE_PARTS_MAX, ScheduleDueSchema, ScheduleShareSchema, scheduleRefusalWords, type SchedulePart } from "./schedule.js";

// ---------------------------------------------------------------------------
// When the venue's clients usually pay (T-NNN): kept once in Venue settings,
// and what the first version of a proposal starts with. Shares and days alone:
// an amount and a date belong to one booking, and are worked out in its version
// (schedule.ts). A version already saved never reads this again.
// ---------------------------------------------------------------------------

export type PlanPart = Pick<SchedulePart, "share" | "due">;

const WHOLE = 10_000;

/** What is wrong with the first payment that cannot be, in the words said beside it, and whether it is its share or its day.
 *  What a sum in pounds leaves of a quote is not known here: a version that it is too much for says so. */
export function planProblem(parts: readonly PlanPart[]): { readonly at: number; readonly of: "share" | "due"; readonly words: string } | null {
  let percent = 0;
  let latest: number | null = null;
  for (const [at, { share, due }] of parts.entries()) {
    if (share.of !== "rest" && (share.of === "percent" ? share.basisPoints : share.amountMinor) < 1) return { at, of: "share", words: scheduleRefusalWords("nothing", parts, 0) };
    if (share.of === "amount" && share.amountMinor > MAX_MINOR_UNIT_AMOUNT) return { at, of: "share", words: "The most that can be entered is £1,000,000." };
    if (share.of === "percent") percent += share.basisPoints;
    if (percent >= WHOLE) return { at, of: "share", words: `These payments already come to ${String(percent / 100)}%, so nothing is left for the last one.` };
    const fromEvent = due.on === "before_event" ? -due.days : due.on === "after_event" ? due.days : null;
    if (fromEvent !== null && latest !== null && fromEvent < latest) return { at, of: "due", words: scheduleRefusalWords("out_of_order", parts, 0) };
    latest = fromEvent ?? latest;
  }
  return null;
}

/** The last payment, and no other, is the rest; only the first can be due on acceptance; none is on a date, which is one booking's own. */
function planIsWhole(parts: readonly PlanPart[], ctx: z.RefinementCtx): void {
  const refuse = (path: (string | number)[], message: string): void => { ctx.addIssue({ code: "custom", path, message }); };
  for (const [at, { share, due }] of parts.entries()) {
    if ((share.of === "rest") !== (at === parts.length - 1)) refuse([at, "share"], "The rest is the last payment, and only the last");
    if (due.on === "acceptance" && at > 0) refuse([at, "due"], "Only the first payment can be due on acceptance");
    if (due.on === "date") refuse([at, "due"], "A date is one booking's own");
  }
  const wrong = planProblem(parts);
  if (wrong !== null) refuse([wrong.at, wrong.of], wrong.words);
}

export const PlanPartsSchema = z.array(z.object({ share: ScheduleShareSchema, due: ScheduleDueSchema })).min(1).max(SCHEDULE_PARTS_MAX).superRefine(planIsWhole);

/** The plan as every colleague who writes quotes reads it. */
export const VenuePaymentPlanSchema = z.object({
  /** Null where a first version starts without payments: nobody has set any (revision 0), or somebody set none. */
  parts: PlanPartsSchema.nullable(),
  /** Goes up with each save; 0 before the first. */
  revision: z.number().int().nonnegative(),
  updatedAt: z.iso.datetime({ offset: true }).nullable(),
  /** The colleague's name, or FORMER_COLLEAGUE; null before the first save. */
  updatedBy: z.string().nullable(),
});
export type VenuePaymentPlan = z.infer<typeof VenuePaymentPlanSchema>;

/** A save of the whole plan, begun from the revision the page showed. */
export const SaveVenuePaymentPlanSchema = VenuePaymentPlanSchema.pick({ parts: true, revision: true }).strict();
export type SaveVenuePaymentPlan = z.infer<typeof SaveVenuePaymentPlanSchema>;

/** The code of a save made over a plan that was changed since the page read it. Its details are the plan that stands. */
export const PAYMENT_PLAN_CHANGED = "PAYMENT_PLAN_CHANGED";
