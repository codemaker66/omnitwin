import { and, eq, isNull } from "drizzle-orm";
import { SCHEDULE_CHANGED, SCHEDULE_REFUSED, scheduleOf, scheduleRefusalWords, type Schedule, type ScheduleRefusal, type SchedulePart } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { opportunities, type proposals } from "../db/schema.js";
import { holdProposalEnquiries } from "./proposal-event.js";
import { clientFacts } from "./proposal-taken.js";

// ---------------------------------------------------------------------------
// When a version's quote is to be paid, as it is saved: worked out here, from
// the quote as it is stored and the event's day as the venue holds it. What the
// page showed is only held against that: what was read is saved, or nothing is.
// ---------------------------------------------------------------------------

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Proposal = typeof proposals.$inferSelect;

/** The event's day, held until the version is written with the enquiry and the deal it is read from, in that order. Call it
 *  once the proposal is held (docs/engineering/the-spine.md, the lock rules). */
export async function holdEventDay(tx: Tx, proposal: Proposal): Promise<string | null> {
  const { opportunityId, venueId } = proposal;
  const itsDeal = opportunityId === null ? undefined
    : and(eq(opportunities.id, opportunityId), eq(opportunities.venueId, venueId), isNull(opportunities.deletedAt));
  const [deal] = itsDeal === undefined || proposal.enquiryId !== null ? []
    : await tx.select({ enquiryId: opportunities.sourceEnquiryId }).from(opportunities).where(itsDeal);
  await holdProposalEnquiries(tx, [proposal.enquiryId ?? deal?.enquiryId ?? null], venueId);
  if (itsDeal !== undefined) await tx.select({ id: opportunities.id }).from(opportunities).where(itsDeal).for("no key update");
  return (await clientFacts(tx, proposal)).eventDate;
}

type Refused = { readonly error: string; readonly code: string; readonly details: Schedule | { readonly at: number; readonly refusal: ScheduleRefusal } };
export type HeldSchedule = { readonly is: "whole"; readonly schedule: Schedule } | { readonly is: "another day" } | { readonly is: "refused"; readonly status: 409 | 422; readonly body: Refused };

/** What is stored of the payments sent, or why nothing is; another day is an event that changed after the page read it. */
export function heldSchedule(sent: Schedule, totalMinor: number, eventDate: string | null, today: string): HeldSchedule {
  const worked = scheduleOf(sent.parts, totalMinor, eventDate, today);
  if (!worked.ok) {
    const { at, refusal } = worked;
    return { is: "refused", status: 422, body: { error: scheduleRefusalWords(refusal, sent.parts, totalMinor), code: SCHEDULE_REFUSED, details: { at, refusal } } };
  }
  const schedule = { parts: worked.parts };
  const same = (of: (part: SchedulePart) => unknown): boolean => worked.parts.every((part, index) => { const was = sent.parts[index]; return was !== undefined && of(part) === of(was); });
  if (!same(({ amountMinor }) => amountMinor)) {
    return { is: "refused", status: 409, body: { error: "The payments do not come to what this page showed, so nothing was saved. Read them again and save.", code: SCHEDULE_CHANGED, details: schedule } };
  }
  return same(({ dueOn }) => dueOn) ? { is: "whole", schedule } : { is: "another day" };
}
