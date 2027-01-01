import { and, eq, isNull, sql } from "drizzle-orm";
import {
  CLOSED_ENQUIRY_STATES,
  EnquiryStatusSchema,
  OPEN_OPPORTUNITY_STAGES,
  enquiryMayBecomeEvent,
  eventDisplayName,
  holdsEmailAddress,
  occasionLabel,
  type NamedEvent,
} from "@omnitwin/types";
import { z } from "zod";
import { enquiries, events } from "../db/schema.js";
import { isPhoneNumberAlone, titleWithoutCallersNumber } from "./enquiry-contact.js";
import {
  BOOKING_TITLE_LENGTH,
  createEventFor,
  readEnquiryReach,
  setEnquiryEvent,
  titleWithoutEnquiryEmail,
  type BindConn,
  type EnquiryReach,
} from "./event-binding.js";

// ---------------------------------------------------------------------------
// The enquiry's event (the spine, part two). An enquiry gets its event the
// moment someone first works it: a reply that is not a turn-down, an
// approval, a viewing, a price; or when its team opens it as an event on
// purpose (POST /enquiries/:id/event). Each of those acts calls
// ensureEnquiryEvent inside the transaction that records it. A hold still
// gets its event through the bind (services/event-binding.ts), which joins
// the enquiry's own event first.
//
// It decides as step 1 of the join of old records decides
// (spine_join_old_records, the spine's links migration), case by case in the
// join's order, so the writer and the nightly join never disagree (but for
// the three departures below):
//   - the enquiry's own link, when it names a live event of its venue;
//   - else what of its own reaches a live event (readEnquiryReach): its held
//     dates, deals and proposals (M); its floor plan, with what its proposals
//     with no event reach (B). M holding more than one event, or one event
//     while B holds another, is several; M's one event is its event; else B
//     holding more than one is several, and B's one event is its event;
//   - else, nothing reaching any event, a new event for an open enquiry;
//     a closed one (CLOSED_ENQUIRY_STATES) gets none, as the join's step 1
//     makes none. (The join's steps 2 and 3 can still give a closed enquiry
//     an event, made for an open deal or a proposal of its own that has
//     none; the writer leaves that to the join, so it never makes what the
//     join would not.)
//     (A new open deal made from a closed enquiry is the one exception: the
//     join's step 2 makes the event for the enquiry and the deal together,
//     and so does eventForNewDeal in services/event-links.ts, which shares
//     eventReached and makeEnquiryEvent below.)
// It never chooses among several events and never makes one while something
// of the enquiry's own reaches one: the link stays as it was and the join
// lists the enquiry for a person. Joining is never a guess.
//
// It departs from the join three times, in which enquiries it decides:
//   (i) Unlike the join, it does not skip an enquiry already on the join's
//       list of joins to check: it decides on today's data, by the rules
//       above, and the join's step 0 then closes that question as joined. So
//       any later route that answers such a question must read the enquiry's
//       link again under the enquiry's lock, never trust the question row.
//   (ii) A link that names a soft-deleted event is treated as no link, as the
//       bind treats it: the enquiry is decided afresh and the link moves. The
//       join never reads such an enquiry (it reads only an empty link).
//   (iii) An open enquiry nobody has worked yet (no reply, live hold or
//       viewing, deal, proposal or quote) gets a new event when its team
//       opens it as an event on purpose (POST /enquiries/:id/event): the press
//       is the work. The join's step 1 makes none for such an enquiry; every
//       other caller works the enquiry first, or in the same transaction.
//
// An event made here is a draft with no dates and no guests, named as the
// enquiry's first hold would be titled (enquiryEventNaming; the join names
// one by the person's name alone), with the enquiry's occasion and fixture
// marker, and the house's default phases (createEventFor).
// ---------------------------------------------------------------------------

/** Why an enquiry has no event from this call. */
export type EnquiryEventRefusal =
  | "ENQUIRY_NOT_FOUND"
  | "ENQUIRY_NOT_SENT"
  | "NOT_A_BOOKING_ENQUIRY"
  | "ENQUIRY_CLOSED"
  | "ENQUIRY_REACHES_SEVERAL_EVENTS"
  | "ENQUIRY_EVENT_WAITS_ON_A_DEAL";

export type EnquiryEventOutcome =
  | { readonly ok: true; readonly eventId: string; readonly created: boolean }
  | { readonly ok: false; readonly code: EnquiryEventRefusal };

const CLOSED_STATES: ReadonlySet<string> = new Set(CLOSED_ENQUIRY_STATES);

/** What an enquiry is named from, and what it is filed under when its person
 *  gave no name: their email, or, for a caller who gave none, the number they
 *  rang from (T-1024). */
export interface EnquiryFiledUnder {
  readonly name: string;
  readonly email: string | null;
  readonly guestPhone: string | null;
}

/** Who a hold made from an enquiry is titled after: the enquiry's name, or
 *  its email when the name is blank (the number a caller rang from, when they
 *  gave no email). Public enquiries stored before
 *  GuestEnquirySchema treated a blank name as no name can hold "" here, and
 *  an empty title fails every Diary read for the venue. */
export function enquiryTitleName(enquiry: EnquiryFiledUnder): string {
  return [enquiry.name, enquiry.email, enquiry.guestPhone].map((said) => said?.trim() ?? "").find((said) => said !== "") ?? "";
}

/**
 * The title and client name an enquiry gives its first hold and its event,
 * as the hold route works them out (POST /bookings/from-enquiry): the title
 * is "<who> — <occasion>" cut to a booking title's length; the client name is
 * the enquiry's name, or none when that is an email address (a guest who gave
 * no name is filed under their email, and a name can hold another address) or
 * the number they rang from, which is no name either.
 */
export function enquiryEventNaming(enquiry: EnquiryFiledUnder & {
  readonly eventType: string | null;
}): { readonly title: string; readonly clientName: string | null } {
  const occasion = occasionLabel(enquiry.eventType);
  const who = enquiryTitleName(enquiry);
  const title = `${who}${occasion === null ? "" : ` — ${occasion}`}`.slice(0, BOOKING_TITLE_LENGTH);
  const filedUnderContact = holdsEmailAddress(who) || who.toLowerCase() === enquiry.email?.trim().toLowerCase()
    || isPhoneNumberAlone(who, enquiry.guestPhone);
  const clientName = filedUnderContact ? null : enquiry.name;
  return { title, clientName };
}

/** What an enquiry's own records reach (eventReached). */
export type EnquiryReachDecision =
  /** One live event: the enquiry joins it. */
  | { readonly kind: "one"; readonly eventId: string }
  /** Several, or paths that disagree: a person chooses (the join lists it). */
  | { readonly kind: "several" }
  /** The join waits for a deal before it settles the enquiry (EnquiryWaits): the writer writes nothing and leaves
   *  the enquiry to it. */
  | { readonly kind: "waits" }
  /** Nothing reaches any event. */
  | { readonly kind: "none" };

const SEVERAL: EnquiryReachDecision = { kind: "several" };
const WAITS: EnquiryReachDecision = { kind: "waits" };

/**
 * The deals the join decides before, or together with, an enquiry nothing of whose own reaches an event: read as
 * spine_join_old_records reads them (the spine's links migration), clause for clause. A writer acts at once and
 * cannot wait for the join, so there it writes nothing (eventReached's "waits").
 */
export interface EnquiryWaits {
  /** A deal that one of its proposals with no event sits under, not its own (another enquiry's, or no enquiry's), of
   *  the proposal's venue, undeleted and with no event yet: the second answer of the join's other_deals, as every
   *  round but a last one reads it (its $3 false: a writer is never inside a run's last round). */
  readonly crossDeal: boolean;
  /** An undeleted open deal of its own, of its venue, with no event, on which neither it nor the enquiry has an open
   *  question: a deal the join's step 2 decides (its loop's reading, its skip of a listed deal or enquiry, and its
   *  open stage), and the join settles the enquiry together with it. Where the deal's own proposals reach an event,
   *  step 2 joins the deal there and the enquiry follows; where they reach none, the round that makes gives the
   *  enquiry its event (step 1 for an open enquiry, step 2 through the deal for a closed one) and the deal joins it. */
  readonly ownDeal: boolean;
}

const EnquiryWaitsRow = z.object({ cross_deal: z.boolean(), own_deal: z.boolean() });

/** The enquiry's EnquiryWaits, in one statement of plain reads, under the enquiry's lock the caller holds. */
export async function readEnquiryWaits(conn: BindConn, enquiry: { readonly id: string; readonly venueId: string }): Promise<EnquiryWaits> {
  const openStages = sql.join(OPEN_OPPORTUNITY_STAGES.map((stage) => sql`${stage}`), sql`, `);
  const result = await conn.execute(sql`
    SELECT
      EXISTS (SELECT 1 FROM proposals s
        JOIN opportunities o ON o.id = s.opportunity_id AND o.venue_id = s.venue_id
        WHERE s.venue_id = ${enquiry.venueId} AND s.enquiry_id = ${enquiry.id} AND s.deleted_at IS NULL AND s.event_id IS NULL
          AND o.source_enquiry_id IS DISTINCT FROM ${enquiry.id}
          AND o.event_id IS NULL AND o.deleted_at IS NULL) AS cross_deal,
      EXISTS (SELECT 1 FROM opportunities o
        WHERE o.source_enquiry_id = ${enquiry.id} AND o.venue_id = ${enquiry.venueId}
          AND o.deleted_at IS NULL AND o.event_id IS NULL AND o.stage IN (${openStages})
          AND NOT EXISTS (SELECT 1 FROM event_link_reviews l
            WHERE l.resolved_at IS NULL AND l.binding_review_id IS NULL
              AND ((l.subject_kind = 'opportunity' AND l.subject_id = o.id)
                OR (l.subject_kind = 'enquiry' AND l.subject_id = ${enquiry.id})))) AS own_deal
  `);
  const row = EnquiryWaitsRow.parse(result.rows[0]);
  return { crossDeal: row.cross_deal, ownDeal: row.own_deal };
}

/**
 * Step 1 of the join for an enquiry with no live link, in the join's order:
 * which event, if any, its own records reach. Whether a new event is made
 * when none is reached is each caller's rule: here, only for an open
 * enquiry; for an enquiry a new open deal is made from (eventForNewDeal in
 * services/event-links.ts), always, as the join's step 2 makes one.
 */
export function eventReached(reach: EnquiryReach, waits: EnquiryWaits): EnquiryReachDecision {
  // Its floor plan and what its proposals with no event reach, together (the join's B with P).
  const besides = [...new Set([...reach.plan, ...reach.proposals])];
  const [held] = reach.held;
  // The join's reaches_many_events, then its paths_disagree.
  if (reach.held.length > 1) return SEVERAL;
  if (held !== undefined) return besides.some((id) => id !== held) ? SEVERAL : { kind: "one", eventId: held };
  const [reached] = besides;
  if (besides.length > 1) return SEVERAL;
  if (reached !== undefined) return { kind: "one", eventId: reached };
  // Nothing of its own reaches an event: the live events of its proposals' deals that are not its own decide (the
  // join's other_deals), whatever the enquiry's state, but the join waits first while one of those deals has no
  // event yet; then several, the join lists it; one, it joins it.
  if (waits.crossDeal && reach.crossDeals.length > 0) return WAITS;
  const [crossed] = reach.crossDeals;
  if (reach.crossDeals.length > 1) return SEVERAL;
  if (crossed !== undefined) return { kind: "one", eventId: crossed };
  // Where the join would make an event, it waits while such a deal has no event yet; and it settles the enquiry
  // together with an open deal of the enquiry's own that has no event (EnquiryWaits.ownDeal): the writer leaves both
  // to it.
  if (waits.crossDeal || waits.ownDeal) return WAITS;
  return { kind: "none" };
}

/** What an event made for an enquiry is made from. */
export interface EnquiryForEvent extends EnquiryFiledUnder {
  readonly id: string;
  readonly venueId: string;
  readonly eventType: string | null;
  readonly fixtureSource: string | null;
}

/**
 * A new event for the enquiry, and the enquiry's link to it: named as its
 * first hold would be titled (enquiryEventNaming), with its occasion and
 * fixture marker, and the house's default phases (createEventFor). Call with
 * the enquiry row locked, once nothing of its own reaches an event.
 */
export async function makeEnquiryEvent(conn: BindConn, enquiry: EnquiryForEvent, byUserId: string | null): Promise<string> {
  const seed = enquiryEventSeed(enquiry);
  const eventId = await createEventFor(conn, {
    venueId: enquiry.venueId,
    title: seed.title,
    eventType: seed.eventType,
    startsAt: null,
    endsAt: null,
    createdBy: byUserId,
    clientName: seed.clientName,
    fixtureSource: enquiry.fixtureSource,
    // Named from the enquiry, so made for it: the rules that follow its name find the event by this.
    madeFor: { kind: "enquiry", id: enquiry.id },
  });
  await setEnquiryEvent(conn, enquiry.id, eventId);
  return eventId;
}

/**
 * What makeEnquiryEvent gives createEventFor from an enquiry: the title its
 * first hold would have (enquiryEventNaming), its occasion, and its client's
 * name. A title that is only the enquiry's email cut short names nothing
 * (titleWithoutEnquiryEmail; eventNameFor sees any other address), and a
 * caller's number is left out of it (titleWithoutCallersNumber): an event's
 * name travels to the client's page, the hallkeeper's sheet and supplier
 * passes. The copied name's forms (writtenCopyOf, services/people-erasure.ts) are read
 * off this and createEventFor's naming (eventNameOfSeed), so they cannot
 * drift from what is written.
 */
export function enquiryEventSeed(enquiry: EnquiryFiledUnder & { readonly eventType: string | null }): {
  readonly title: string;
  readonly eventType: string | null;
  readonly clientName: string | null;
} {
  const naming = enquiryEventNaming(enquiry);
  const title = titleWithoutCallersNumber(titleWithoutEnquiryEmail(naming.title, enquiry.email), enquiry.guestPhone);
  return { title, eventType: enquiry.eventType, clientName: naming.clientName };
}

/**
 * What an event's booking is called on its client's own pages. Staff title a
 * hold by whoever asked, so one made for somebody who gave no name opens with
 * their email address or the number they rang from ("0141 552 2418 — Wedding").
 * The desk works from that; the page of anybody signed in as the event's
 * client shows the event's name there. A title somebody wrote stays as it is.
 */
export function bookingNameForTheClient(
  title: string,
  askedBy: { readonly email: string | null; readonly guestPhone: string | null },
  event: NamedEvent,
  timeZone: string,
): string {
  const said = titleWithoutCallersNumber(titleWithoutEnquiryEmail(title, askedBy.email), askedBy.guestPhone);
  return said === title && !holdsEmailAddress(title) ? title : eventDisplayName(event, timeZone);
}

/**
 * The enquiry's event: its own, the one its records already reach, or a new
 * one (above). The only way an enquiry is given its event outside a hold.
 * Locks the enquiry row FOR NO KEY UPDATE (a re-lock when the caller's
 * transaction already holds it), then reads plainly under that lock and
 * writes the link, making the event first when it makes one. Call inside the
 * transaction that records the act, before any insert in it that references
 * the enquiry. A refusal writes nothing.
 */
export async function ensureEnquiryEvent(conn: BindConn, enquiryId: string, byUserId: string | null): Promise<EnquiryEventOutcome> {
  const [enquiry] = await conn.select({
    id: enquiries.id,
    venueId: enquiries.venueId,
    state: enquiries.state,
    name: enquiries.name,
    email: enquiries.email,
    guestPhone: enquiries.guestPhone,
    eventType: enquiries.eventType,
    eventId: enquiries.eventId,
    configurationId: enquiries.configurationId,
    fixtureSource: enquiries.fixtureSource,
  })
    .from(enquiries)
    .where(eq(enquiries.id, enquiryId))
    .limit(1)
    .for("no key update");
  if (enquiry === undefined) return { ok: false, code: "ENQUIRY_NOT_FOUND" };
  const state = EnquiryStatusSchema.parse(enquiry.state);
  if (state === "draft") return { ok: false, code: "ENQUIRY_NOT_SENT" };
  if (!enquiryMayBecomeEvent({ state, eventType: enquiry.eventType })) return { ok: false, code: "NOT_A_BOOKING_ENQUIRY" };

  if (enquiry.eventId !== null) {
    const [own] = await conn.select({ id: events.id })
      .from(events)
      .where(and(eq(events.id, enquiry.eventId), eq(events.venueId, enquiry.venueId), isNull(events.deletedAt)))
      .limit(1);
    if (own !== undefined) return { ok: true, eventId: own.id, created: false };
  }

  const reached = eventReached(await readEnquiryReach(conn, enquiry), await readEnquiryWaits(conn, enquiry));
  if (reached.kind === "several") return { ok: false, code: "ENQUIRY_REACHES_SEVERAL_EVENTS" };
  if (reached.kind === "waits") return { ok: false, code: "ENQUIRY_EVENT_WAITS_ON_A_DEAL" };
  if (reached.kind === "one") {
    await setEnquiryEvent(conn, enquiry.id, reached.eventId);
    return { ok: true, eventId: reached.eventId, created: false };
  }
  // Nothing reaches any event: a closed enquiry gets none, as the join's step 1 makes none.
  if (CLOSED_STATES.has(state)) return { ok: false, code: "ENQUIRY_CLOSED" };
  return { ok: true, eventId: await makeEnquiryEvent(conn, enquiry, byUserId), created: true };
}
