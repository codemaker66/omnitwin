import { and, desc, eq, inArray, isNotNull, isNull, notInArray, sql } from "drizzle-orm";
import {
  CLOSED_ENQUIRY_STATES,
  OPEN_OPPORTUNITY_STAGES,
  SENT_PROPOSAL_STATUSES,
  EventNumbersReadingSchema,
  eventNumbersOf,
  type CarriedNumber,
  type DepartmentsLastTold,
  type EventNumbersCarried,
  type EventNumbersReading,
} from "@omnitwin/types";
import {
  configurationSheetSnapshots,
  configurations,
  enquiries,
  eventConfigurationLinks,
  eventPhases,
  events,
  opportunities,
  proposalVersions,
  proposals,
} from "../db/schema.js";
import type { Database } from "../db/client.js";
import type { BindConn } from "./event-binding.js";
import { departmentsOfEvent, isOver } from "./numbers-seen.js";

// ---------------------------------------------------------------------------
// Where an event's expected number goes with it (T-1079)
//
// The number is given once, on the event (updateEventCore), and the records
// that hold a copy are written in the same transaction: its open or won deal,
// its open enquiries, and the parts of the day that held the event's earlier
// number. A won deal follows the event's number. A lost or archived deal, and a
// rejected, withdrawn or archived enquiry, keep theirs. A part of the day with
// a number of its own keeps that; a layout's count belongs to the layout. What
// was sent or approved is frozen, and readEventNumbers says what number it
// holds.
// ---------------------------------------------------------------------------

type HeldCopy = { readonly id: string; readonly guests: number | null };

export interface NumberFollowers {
  readonly deal: HeldCopy | null;
  readonly enquiries: readonly HeldCopy[];
}

export const NO_FOLLOWERS: NumberFollowers = { deal: null, enquiries: [] };
export const NOTHING_CARRIED: EventNumbersCarried = { deal: null, enquiries: [], phases: [] };

const openEnquiryOf = (eventId: string) =>
  and(eq(enquiries.eventId, eventId), notInArray(enquiries.state, ["draft", ...CLOSED_ENQUIRY_STATES]));

const openDealOf = (eventId: string) =>
  and(eq(opportunities.eventId, eventId), isNull(opportunities.deletedAt), inArray(opportunities.stage, [...OPEN_OPPORTUNITY_STAGES]));

/**
 * The event's open enquiries and its open or won deal, held for the write. Called
 * before the event's own row is locked: the house order is the enquiries, the
 * deal, the event (docs/engineering/the-spine.md, "The lock rules").
 *
 * Each statement waits for whoever holds a row and then asks its question of
 * the row again, so a deal closed meanwhile, or an enquiry moved to another
 * event, is not in the answer and is not written. One linked to the event after
 * this has read keeps the number it came with, as it would a moment later.
 */
export async function holdNumberFollowers(tx: BindConn, eventId: string): Promise<NumberFollowers> {
  const asked = await tx.select({ id: enquiries.id, guests: enquiries.estimatedGuests })
    .from(enquiries).where(openEnquiryOf(eventId)).orderBy(enquiries.id).for("no key update");
  const [deal] = await tx.select({ id: opportunities.id, guests: opportunities.guestCount })
    .from(opportunities).where(openDealOf(eventId)).orderBy(opportunities.id).limit(1).for("no key update");
  return { deal: deal ?? null, enquiries: asked };
}

/**
 * Writes the event's expected number onto what follows it, under the event's
 * lock, and says what moved. A number taken away leaves the deal's and the
 * client's own alone, and leaves a part of the day that held it with none, so
 * the part reads the event's next number and not the one taken away.
 */
export async function carryExpectedNumber(
  tx: BindConn,
  change: { readonly eventId: string; readonly followers: NumberFollowers; readonly was: number | null; readonly now: number | null },
): Promise<EventNumbersCarried> {
  const { was, now } = change;
  const at = new Date();
  const moved = (copy: HeldCopy): CarriedNumber[] => (now === null || copy.guests === now ? [] : [{ id: copy.id, was: copy.guests, now }]);

  const asked = change.followers.enquiries.flatMap(moved);
  if (asked.length > 0) {
    await tx.update(enquiries).set({ estimatedGuests: now, updatedAt: at }).where(inArray(enquiries.id, asked.map((enquiry) => enquiry.id)));
  }
  const [deal] = change.followers.deal === null ? [] : moved(change.followers.deal);
  if (deal !== undefined) {
    await tx.update(opportunities).set({ guestCount: now, updatedAt: at }).where(eq(opportunities.id, deal.id));
  }
  const parts = was === null || was === now ? [] : await tx.update(eventPhases).set({ guestCount: now, updatedAt: at })
    .where(and(eq(eventPhases.eventId, change.eventId), eq(eventPhases.guestCount, was)))
    .returning({ id: eventPhases.id, name: eventPhases.name, sortOrder: eventPhases.sortOrder });

  return {
    deal: deal ?? null,
    enquiries: asked,
    phases: parts.sort((left, right) => left.sortOrder - right.sortOrder).map((part) => ({ id: part.id, name: part.name, was, now })),
  };
}

export function anythingCarried(carried: EventNumbersCarried): boolean {
  return carried.deal !== null || carried.enquiries.length > 0 || carried.phases.length > 0;
}

/** What a copy said, where it was not the event's own earlier number: once written over, only the change's words still say it. */
function saidBefore(copy: CarriedNumber, eventWas: number | null): string {
  if (copy.was === eventWas) return "";
  return copy.was === null || copy.was === 0 ? " (it had none)" : ` (it said ${String(copy.was)})`;
}

/**
 * What went with the guest count, for the change's own words: "The guest count
 * of 150 is also on the deal (it said 120), the enquiry and Dinner." It names
 * the number itself: the words before it may end on another of the three, or
 * say none. One taken away leaves only parts of the day without theirs
 * (carryExpectedNumber): "Dinner has no guest count now either."
 */
export function carriedWords(carried: EventNumbersCarried, eventWas: number | null, eventNow: number | null): string {
  const enquiry = carried.enquiries.length === 1 ? "the enquiry" : "an enquiry";
  const named = [
    ...(carried.deal === null ? [] : [`the deal${saidBefore(carried.deal, eventWas)}`]),
    ...carried.enquiries.map((copy) => `${enquiry}${saidBefore(copy, eventWas)}`),
    ...(carried.phases.length > 3 ? [`${String(carried.phases.length)} parts of the day`] : carried.phases.map((part) => part.name)),
  ];
  const last = named.pop();
  if (last === undefined) return "";
  const all = named.length === 0 ? last : `${named.join(", ")} and ${last}`;
  if (eventNow === null) return `${all} ${carried.phases.length === 1 ? "has" : "have"} no guest count now either.`;
  return `The guest count of ${String(eventNow)} is also on ${all}.`;
}

/** A count read out of a frozen document, or none: what is stored there is not held to a shape by the database. */
function frozenCount(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : null;
}

/** The event's numbers, what a new expected number will take with it, what keeps the number it holds, and who has to be told. */
export async function readEventNumbers(db: BindConn, event: typeof events.$inferSelect): Promise<EventNumbersReading> {
  const numbers = eventNumbersOf(event);
  const [deal] = await db.select({ id: opportunities.id, name: opportunities.title, guests: opportunities.guestCount })
    .from(opportunities).where(openDealOf(event.id)).orderBy(opportunities.id).limit(1);
  const asked = await db.select({ id: enquiries.id, name: enquiries.name, guests: enquiries.estimatedGuests })
    .from(enquiries).where(openEnquiryOf(event.id)).orderBy(enquiries.createdAt, enquiries.id);
  const parts = await db.select({ id: eventPhases.id, name: eventPhases.name, guests: eventPhases.guestCount })
    .from(eventPhases).where(eq(eventPhases.eventId, event.id)).orderBy(eventPhases.sortOrder, eventPhases.id);
  const follows = (part: { readonly guests: number | null }): boolean => part.guests === null || part.guests === numbers.headcountExpected;

  const sent = await db.select({
    id: proposals.id, name: proposals.title, version: proposalVersions.version, status: proposals.status,
    guests: sql<unknown>`${proposalVersions.payload} #> '{facts,guestCount}'`,
    guestsGuaranteed: sql<unknown>`${proposalVersions.payload} #> '{facts,guestsGuaranteed}'`,
  }).from(proposals)
    .innerJoin(proposalVersions, and(eq(proposalVersions.proposalId, proposals.id), eq(proposalVersions.version, proposals.sentVersion)))
    .where(and(eq(proposals.eventId, event.id), isNull(proposals.deletedAt), inArray(proposals.status, [...SENT_PROPOSAL_STATUSES])))
    .orderBy(proposals.createdAt, proposals.id);
  // A layout can be linked to the event more than once, and approved more than once: its newest approved version, once.
  const approved = await db.selectDistinctOn([configurations.id], {
    id: configurations.id, name: configurations.name, version: configurationSheetSnapshots.version,
    guests: sql<unknown>`${configurationSheetSnapshots.payload} #> '{config,guestCount}'`,
  }).from(eventConfigurationLinks)
    .innerJoin(configurations, eq(configurations.id, eventConfigurationLinks.configurationId))
    .innerJoin(configurationSheetSnapshots, eq(configurationSheetSnapshots.configurationId, configurations.id))
    .where(and(
      eq(eventConfigurationLinks.eventId, event.id),
      eq(configurations.reviewStatus, "approved"),
      isNull(configurations.deletedAt),
      isNotNull(configurationSheetSnapshots.approvedAt),
    ))
    .orderBy(configurations.id, desc(configurationSheetSnapshots.version));

  return EventNumbersReadingSchema.parse({
    numbers,
    follows: { deal: deal ?? null, enquiries: asked, phases: parts.filter(follows) },
    keeps: {
      phases: parts.filter((part) => !follows(part)),
      proposals: sent.map((row) => ({
        ...row, guests: frozenCount(row.guests), guestsGuaranteed: frozenCount(row.guestsGuaranteed) ?? undefined, ...(row.status === "accepted" ? { accepted: true } : {}),
      })),
      layouts: approved.map((row) => ({ ...row, guests: frozenCount(row.guests) })),
    },
    departments: await departmentsLastTold(db, event),
  });
}

/** The departments the venue tells, each with what it was last told of this event. Once the event is over there is nobody to tell. */
export async function departmentsLastTold(
  db: Pick<Database, "select">, event: Pick<typeof events.$inferSelect, "id" | "venueId" | "status" | "startsAt" | "endsAt">,
): Promise<DepartmentsLastTold> {
  if (isOver(event, Date.now())) return [];
  return (await departmentsOfEvent(db, event)).map(({ name, last }) => ({ name, last: last?.numbers ?? null }));
}
