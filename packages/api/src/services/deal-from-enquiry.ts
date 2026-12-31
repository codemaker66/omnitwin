import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { OPEN_OPPORTUNITY_STAGES, isBookingEnquiry, occasionLabel } from "@omnitwin/types";
import {
  activities,
  clientAccounts,
  contacts,
  enquiries,
  followUpTasks,
  opportunities,
  opportunityStatusHistory,
  venues,
} from "../db/schema.js";
import { clipped } from "./client-answer-notice.js";
import { tomorrowAtNoon } from "./deal-next-action.js";
import { isPhoneNumberAlone } from "./enquiry-contact.js";
import { EventHasOpenDeal, eventForNewDeal } from "./event-links.js";
import { ensureEnquiryPerson, ensurePrimaryAccount } from "./people-link.js";
import { isCommercialMember, type PeopleTx } from "./people-records.js";

// ---------------------------------------------------------------------------
// The press that makes an enquiry's deal. Two buttons of the enquiry make it,
// and both by this one function: "Create opportunity" (POST
// /crm/from-enquiry/:id) and "Write the proposal", which goes on from the deal
// to its proposal (services/proposal-from-enquiry.ts).
//
// Its locks, in the house's order: the enquiry's own press lock below; the
// enquiry email's, the person, the enquiry, then the organisation
// (services/people-link.ts); the event last, as its writer takes it.
// ---------------------------------------------------------------------------

/** What opportunities.title holds (varchar(200)). */
const OPPORTUNITY_TITLE_MAX = 200;

/** Why no opportunity is made from an enquiry (422), as its team reads it. */
export const NO_OPPORTUNITY = {
  ENQUIRY_NOT_SENT: {
    error: "This enquiry has not been sent yet, so it cannot become an opportunity.",
    code: "ENQUIRY_NOT_SENT",
  },
  NOT_A_BOOKING_ENQUIRY: {
    error: "This request asks to book nothing, so no opportunity is made from it.",
    code: "NOT_A_BOOKING_ENQUIRY",
  },
} as const;

export type EnquiryRow = typeof enquiries.$inferSelect;
export type DealRow = typeof opportunities.$inferSelect;

export type EnquiryDeal =
  | { readonly kind: "existing"; readonly opportunity: DealRow }
  | { readonly kind: "refused"; readonly refusal: typeof NO_OPPORTUNITY[keyof typeof NO_OPPORTUNITY] }
  | {
    readonly kind: "made";
    readonly opportunity: DealRow;
    readonly account: typeof clientAccounts.$inferSelect;
    readonly contact: typeof contacts.$inferSelect;
    readonly followUpTask: typeof followUpTasks.$inferSelect;
  };

/** The event a new deal was to join, for naming an open deal the
 *  one-open-deal index met after the transaction has rolled back. */
export interface JoiningEvent { eventId: string | null }

/**
 * The enquiry's deal, or a new one with its person, its organisation, its
 * event and its first step, all inside the caller's transaction. One deal per
 * enquiry: a second press, another tab or a colleague pressing at the same
 * moment waits here, then finds the deal the first made and lands on it.
 * Throws EventHasOpenDeal when the enquiry's event already has an open deal,
 * so that the whole press is rolled back.
 */
export async function dealFromEnquiry(tx: PeopleTx, enquiry: EnquiryRow, byUserId: string, joining: JoiningEvent): Promise<EnquiryDeal> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`crm-from-enquiry:${enquiry.id}`}, 0))`);
  // More than one only where a second was made for it through the API, which no
  // page does: the one still open is the one to land on, then the newest.
  const [existing] = await tx.select()
    .from(opportunities)
    .where(and(eq(opportunities.sourceEnquiryId, enquiry.id), isNull(opportunities.deletedAt)))
    .orderBy(desc(inArray(opportunities.stage, [...OPEN_OPPORTUNITY_STAGES])), desc(opportunities.createdAt), desc(opportunities.id))
    .limit(1);
  if (existing !== undefined) return { kind: "existing", opportunity: existing };
  // A deal it already has is landed on whatever the enquiry is; a new one
  // is made only of an enquiry that was sent and asks to book. Judged on
  // the row the caller read, which is not locked here (its turn is below),
  // and before anything is written.
  if (enquiry.state === "draft") return { kind: "refused", refusal: NO_OPPORTUNITY.ENQUIRY_NOT_SENT };
  if (!isBookingEnquiry(enquiry.eventType)) return { kind: "refused", refusal: NO_OPPORTUNITY.NOT_A_BOOKING_ENQUIRY };

  const clientName = enquiry.guestName ?? enquiry.name;
  const clientEmail = enquiry.guestEmail ?? enquiry.email;
  const clientPhone = enquiry.guestPhone;
  const eventLabel = occasionLabel(enquiry.eventType) ?? "Event";
  // opportunities.title holds 200 characters; the occasion (up to 100)
  // and the guest's name (up to 200) together can be longer. A caller who
  // gave no name is filed under their number, and the deal is not named by
  // it: its title goes on to the proposal, the contract and the payment.
  const title = clipped(isPhoneNumberAlone(clientName, clientPhone) ? eventLabel : `${eventLabel} — ${clientName}`, OPPORTUNITY_TITLE_MAX);

  // The person and household the venue already knows (T-665), rather
  // than a new account and contact on every press. The locks after the
  // one above, in order: the enquiry email's, the person, the enquiry,
  // then the organisation (services/people-link.ts). Anyone new is owned
  // by the presser when they are on the venue's commercial team.
  const ownerUserId = await isCommercialMember(tx, enquiry.venueId, byUserId) ? byUserId : null;
  const person = await ensureEnquiryPerson(tx, {
    id: enquiry.id,
    venueId: enquiry.venueId,
    contactId: enquiry.contactId,
    email: clientEmail,
    name: clientName,
    phone: clientPhone,
  }, ownerUserId);
  // The deal's event (services/event-links.ts): its enquiry taken next,
  // after the person and before the organisation the deal joins, as the
  // order above has it. A refusal rolls the whole press back. The deal's
  // id is chosen first: an event made for the deal records it.
  const dealId = randomUUID();
  const linked = await eventForNewDeal(tx, {
    id: dealId,
    venueId: enquiry.venueId,
    sourceEnquiryId: enquiry.id,
    title,
    eventType: enquiry.eventType,
    createdBy: byUserId,
  });
  if (!linked.ok) throw new EventHasOpenDeal(linked.dealId);
  joining.eventId = linked.eventId;
  const [named] = await tx.select({ name: contacts.name }).from(contacts)
    .where(and(eq(contacts.id, person.contactId), eq(contacts.venueId, enquiry.venueId)))
    .limit(1);
  if (named === undefined) throw new Error("The enquiry's person could not be read back");
  const { account } = await ensurePrimaryAccount(
    tx,
    { id: person.contactId, venueId: enquiry.venueId, name: named.name },
    { sourceEnquiryId: enquiry.id, createdBy: byUserId, ownerUserId },
  );
  // The person as the response shows them: after the mirror refresh,
  // their last contact brought forward to this deal.
  const [contact] = await tx.update(contacts)
    .set({ lastContactAt: sql`GREATEST(${contacts.lastContactAt}, now())` })
    .where(and(eq(contacts.id, person.contactId), eq(contacts.venueId, enquiry.venueId)))
    .returning();
  if (contact === undefined) throw new Error("The enquiry's person could not be updated");

  // The deal's first step and its task are due at one and the same moment.
  const [venue] = await tx.select({ timezone: venues.timezone }).from(venues)
    .where(eq(venues.id, enquiry.venueId))
    .limit(1);
  const firstStepDueAt = tomorrowAtNoon(Date.now(), venue?.timezone);

  const [opportunity] = await tx.insert(opportunities).values({
    id: dealId,
    venueId: enquiry.venueId,
    clientAccountId: account.id,
    primaryContactId: contact.id,
    sourceEnquiryId: enquiry.id,
    ownerUserId: byUserId,
    title,
    stage: "new",
    eventId: linked.eventId,
    eventType: enquiry.eventType,
    preferredDate: enquiry.preferredDate,
    guestCount: enquiry.estimatedGuests,
    estimatedValueMinor: 0,
    currency: "GBP",
    nextAction: "Prepare a proposal draft and confirm room, date, and guest-count assumptions with the client.",
    nextActionDueAt: firstStepDueAt,
  }).returning();
  if (opportunity === undefined) throw new Error("opportunity insert returned no row");

  await tx.insert(activities).values({
    venueId: enquiry.venueId,
    opportunityId: opportunity.id,
    type: "system",
    body: "Opportunity created from enquiry. Planning details still require venue-team review.",
    createdBy: byUserId,
  });

  await tx.insert(opportunityStatusHistory).values({
    opportunityId: opportunity.id,
    fromStage: "new",
    toStage: "new",
    changedBy: byUserId,
    note: "Created from enquiry",
  });

  const [followUpTask] = await tx.insert(followUpTasks).values({
    opportunityId: opportunity.id,
    assignedTo: byUserId,
    title: "Draft proposal and confirm planning assumptions",
    dueAt: firstStepDueAt,
    status: "open",
  }).returning();
  if (followUpTask === undefined) throw new Error("follow-up task insert returned no row");

  return { kind: "made", opportunity, account, contact, followUpTask };
}
