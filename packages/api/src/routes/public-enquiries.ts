import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  ENQUIRY_OCCASION_KEYS,
  GuestEnquirySchema,
  VENUE_ACCESS_ENQUIRY_TYPE,
  VENVIEWER_PRICING_ENQUIRY_TYPE,
  attributeEnquiry,
  isBookingEnquiry,
  occasionLabel,
  occasionPhrase,
  type EnquiryAttributionRecord,
  type EnquirySource,
} from "@omnitwin/types";
import type { PlanSendRequest } from "@omnitwin/types/plan-send";
import { eq, and, isNull, inArray, like, notInArray, sql } from "drizzle-orm";
import { enquiries, enquiryStatusHistory, configurations, configurationClaimSecrets, emailSends, spaces, users, venues } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { besideTheRequest } from "../db/connection-wait.js";
import { resolveEmailReplyTo, sendEmailAsync, type SendLimit } from "../services/email.js";
import { enquiryAcknowledgement, enquiryNobodyIsToldOf, formatCalendarDay, newEnquiryNotification } from "../services/email-templates.js";
import { notifyCommercialTeam } from "../services/commercial-notifications.js";
import { acquisitionContextFor, funnelBrowserSignalsEnabled, recordEnquiryEngagement } from "../services/enquiry-funnel.js";
import { flagshipRoom } from "../services/flagship-room.js";
import { keepGuestLead } from "../services/guest-lead-lock.js";
import { cutToCharacters } from "../lib/cut-text.js";
import { reportFailureAfterWrite } from "../observability/report-failure.js";
import { linkEnquiryToPerson, type LinkOutcome } from "../services/people-link.js";
import { networkAddressKey } from "../middleware/rate-limit-identity.js";
import { sqlStateOf } from "../utils/sql-state.js";
import { claimSecretMatches, presentedClaimSecret } from "../services/configuration-claim-secrets.js";
import { keptEnquiry, sendKeyOf } from "../services/enquiry-send-key.js";
import { twinPublicVenueSlugs } from "../services/enquiry-venues.js";
import type { Transaction } from "../services/plan-access.js";
import { planForEnquiry } from "../services/plan-enquiry.js";
import { asOneSend } from "../services/plan-send.js";
import { SEND_KEY_REUSED } from "../services/plan-send-refusals.js";
import { ENQUIRY_LIMITS, createEnquiryLimits, enquiryRefusalBody, type EnquirySender } from "../services/enquiry-limits.js";

// ---------------------------------------------------------------------------
// Zod schemas
// ---------------------------------------------------------------------------

const GuestEnquiryBody = GuestEnquirySchema;

/** Who is emailed a new web enquiry: the people who sell, so a lead reaches
 *  them the moment it lands, and the venue's hallkeepers, as before (Blake,
 *  18 October 2026). Office staff and admins keep the in-app notice. */
const ENQUIRY_EMAIL_ROLES = ["sales", "manager", "hallkeeper"] as const;

/** What enquiries.name holds (varchar(200)). An email is ASCII (z.email()),
 *  so cutting it by code unit never splits a character. */
const ENQUIRY_NAME_MAX = 200;

/**
 * The occasion in the venue's own words when it is one the venue offers
 * (ENQUIRY_OCCASION_KEYS), and null for one typed in free. The guest's
 * acknowledgement is sent in the venue's name to whatever address the
 * enquiry gives, which nobody has confirmed, so it repeats none of a
 * stranger's text in its facts (audit enquiries-crm-3). Every form the venue
 * publishes sends one of its own occasions; the enquiry and the team's email
 * keep a typed one as it was typed.
 */
function offeredOccasionLabel(eventType: string | undefined): string | null {
  const key = eventType?.trim().toLowerCase() ?? "";
  return ENQUIRY_OCCASION_KEYS.includes(key) ? occasionLabel(key) : null;
}

/** An enquiry's acknowledgement is recorded in email_sends under this key and its id. */
const ACKNOWLEDGEMENT_KEY = "enquiry-acknowledged:";

/**
 * At most one acknowledgement to one address in 24 hours (Blake, 12 November
 * 2026, decision (c)): it goes in the venue's name to an address nobody has
 * confirmed, so without this anyone could have the venue mail a stranger as
 * often as they liked. Counted from the acknowledgements email_sends holds for
 * the address, lower-cased, recorded in the 24 hours before this one is
 * decided. One that reached nobody does not count: one this limit held back
 * ("suppressed"), or one the provider did not take ("failed"), whose guest
 * may well ask again because no reply came. Decided under a
 * transaction-scoped advisory lock on the address, so of two sent at once
 * one goes. The enquiry is kept and the team told whatever it decides.
 */
function oneAcknowledgementADay(recipient: string): SendLimit {
  const address = recipient.toLowerCase();
  return {
    lockKey: `enquiry-acknowledgement-to:${address}`,
    allows: async (tx) => {
      const [recent] = await tx.select({ id: emailSends.id })
        .from(emailSends)
        .where(and(
          like(emailSends.idempotencyKey, `${ACKNOWLEDGEMENT_KEY}%`),
          sql`lower(${emailSends.recipient}) = ${address}`,
          notInArray(emailSends.status, ["suppressed", "failed"]),
          sql`${emailSends.createdAt} > now() - interval '24 hours'`,
        ))
        .limit(1);
      return recent === undefined;
    },
  };
}

/**
 * The least time a person takes over a public enquiry form before Send (Blake,
 * 12 November 2026: "a minimum fill of about 3 s").
 */
const TRAP_LEAST_OPEN_MS = 3000;

/** What there is to say of an enquiry answered with the one it already made. */
const NOTHING_NEW = { replay: true, link: null, linkFailure: null, engagementFailure: null, plan: null } as const;

/** Which of the public forms' hidden traps an enquiry hit. */
type TrapHit = "field" | "time" | "field and time";

/**
 * Whether an enquiry hit the public forms' hidden trap (Blake, 12 November
 * 2026): its hidden field holds anything, or its form was open under
 * TRAP_LEAST_OPEN_MS before Send. The forms send both readings
 * (web components/shared/EnquiryTrap.tsx); a field that is absent is no hit,
 * so a page open since before the trap, which sends neither, is judged as
 * every enquiry was before it. "A hit keeps the enquiry, suppresses the
 * emails and logs it, never refuses": it is answered and stored as any other
 * and the team is told in the app, so a person caught by mistake is still
 * seen, but neither the guest's acknowledgement nor the team's email goes.
 */
function trapHit(reading: { readonly trap?: string; readonly openMs?: number }): TrapHit | null {
  const field = reading.trap !== undefined && reading.trap !== "";
  const time = reading.openMs !== undefined && reading.openMs < TRAP_LEAST_OPEN_MS;
  if (field && time) return "field and time";
  if (field) return "field";
  return time ? "time" : null;
}

/** A send held back whatever else would allow it, under the same lock as
 *  `limit`: recorded as "suppressed", as one the one-a-day limit holds back
 *  is, and so never counted against that address's day. */
function heldBack(limit: SendLimit): SendLimit {
  return { lockKey: limit.lockKey, allows: () => Promise.resolve(false) };
}

/**
 * Where the venue's team opens one enquiry: the Enquiries desk with it open,
 * behind their sign-in (the web's /dashboard admits only the venue's own
 * roles, and GET /enquiries/:id only the venue's team). It is the link the
 * team's email carries, and through the enquiry, to the layout a guest sent
 * with it. It holds the enquiry's id and nothing else: never the plan's own
 * address (/plan/:id opens and edits a guest's plan for anyone holding it),
 * a view link or a plan's claim secret, so a forwarded email opens nothing
 * without a venue sign-in.
 */
export function enquiryDeskUrl(frontendUrl: string, enquiryId: string): string {
  return `${frontendUrl}/dashboard?view=enquiries&enquiry=${encodeURIComponent(enquiryId)}`;
}

/** How a notice says where an enquiry came from, when it names no room. */
const SOURCE_PHRASE: Readonly<Record<EnquirySource, string>> = {
  website: "from the website",
  walkthrough: "from the walkthrough",
  planner: "from the planner",
  phone: "by phone",
  email: "by email",
  listing: "through a listing site",
  assistant: "through an AI assistant",
};

/**
 * What a failure to find an enquiry's person may say in a log: its class and
 * its SQLSTATE (drizzle wraps the driver's error as the cause). Never its
 * message, which drizzle builds from the query's parameters, the guest's
 * email among them.
 */
function linkFailureOf(error: unknown): { errorName: string; pgCode: string | null } {
  return {
    errorName: error instanceof Error ? error.name : typeof error,
    pgCode: sqlStateOf(error),
  };
}

// ---------------------------------------------------------------------------
// Plugin — public guest enquiry submission
// ---------------------------------------------------------------------------

export async function publicEnquiryRoutes(
  server: FastifyInstance,
  opts: { db: Database },
): Promise<void> {
  const { db } = opts;
  // How many enquiries each sender and each network may send in an hour
  // (services/enquiry-limits.ts), this server's own. They belong to the app's
  // rate limiting, with the posts a minute below: a server built without the
  // limiter (middleware/rate-limits.ts), as most route tests build one, keeps
  // none of them.
  const limits = server.hasDecorator("rateLimit") ? createEnquiryLimits() : null;
  /** A refusal of too many posts whose network's hour is also full waits for
   *  the hour, not the minute: the wait it names, for its Retry-After. */
  const hourBeforeMinute = new WeakMap<FastifyRequest, number>();

  // POST /public/enquiries — submit guest enquiry without auth.
  // The posts a minute are the plugin's, at onRequest, before the body is read;
  // the hourly limits are below, once the request has said who sent it.
  server.post("/enquiries", {
    config: {
      rateLimit: {
        max: ENQUIRY_LIMITS.postsPerMinute,
        timeWindow: ENQUIRY_LIMITS.postsWindowMs,
        // By network address alone: a signed-in token (rate-limit-identity.ts
        // keys a known one by its user) brings no allowance of its own here.
        keyGenerator: networkAddressKey,
        // The error normaliser sends `error`, `code` and `details`; the plugin
        // sets Retry-After to the minute's wait. When the network's sixty for
        // the hour are taken as well, nothing is taken from it before the hour
        // ends, so that later wait is named, and sent as Retry-After below.
        errorResponseBuilder: (request, context) => {
          const minute = Math.ceil(context.ttl / 1000);
          const hour = limits?.networkWait(request.ip) ?? null;
          if (hour !== null && hour > minute) hourBeforeMinute.set(request, hour);
          return {
            statusCode: context.statusCode,
            ...(hour !== null && hour > minute ? enquiryRefusalBody("network", hour) : enquiryRefusalBody("posts", minute)),
          };
        },
      },
    },
    onSend: async (request, reply, payload) => {
      const hour = hourBeforeMinute.get(request);
      if (hour !== undefined) reply.header("Retry-After", String(hour));
      return payload;
    },
  }, async (request, reply) => {
    const parsed = GuestEnquiryBody.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }
    const sendKey = sendKeyOf(request.headers);
    // A version of the plan is only sent under a key: without one, a Send made again after a lost answer would give the
    // venue the plan twice.
    if (parsed.data.plan !== undefined && sendKey === null) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: [{ path: ["idempotency-key"], message: "Idempotency-Key must be a uuid" }] });
    }

    // Resolve the enquiry's anchor — venueId + spaceId (+ configurationId) —
    // from EITHER a public-preview config (planner path) or a venue slug (twin
    // path). Both paths keep the same security posture: the config path only
    // accepts PUBLIC-PREVIEW configs (a private config id would let anyone
    // attach enquiries to another user's workspace); the venue path only
    // resolves a live venue by its already-public slug and never trusts a
    // client-supplied venueId.
    // `roomName` is the room the guest chose, or null when they named none:
    // the enquiry is then filed against the venue's first room, and nothing
    // sent or shown may call that room their choice.
    let anchor: {
      venueId: string;
      spaceId: string;
      configurationId: string | null;
      roomName: string | null;
      venuePath: boolean;
      /** The venue's database slug when the path named it. */
      venueSlug: string | null;
    };
    // Who this enquiry is counted against: the email address it gives, from
    // this network address, unless the request proves it comes from the
    // browser that made its plan.
    let sender: EnquirySender = { kind: "email", address: request.ip, email: parsed.data.email };

    if (parsed.data.configurationId !== undefined) {
      // The plan's room and venue, while the venue is live: a deleted venue
      // takes no enquiry here, as it takes none on the venue path below.
      // Deleting a venue leaves its rooms and its guests' plans as they were.
      const [planned] = await db.select({
        // The id as the database holds it: the request's may be any letter case.
        configurationId: configurations.id,
        spaceId: spaces.id, venueId: spaces.venueId, roomName: spaces.name, roomRemovedAt: spaces.deletedAt, venueSlug: venues.slug,
        claimSecretHash: configurationClaimSecrets.secretHash,
      })
        .from(configurations)
        .innerJoin(spaces, eq(spaces.id, configurations.spaceId))
        .innerJoin(venues, eq(venues.id, spaces.venueId))
        .leftJoin(configurationClaimSecrets, eq(configurationClaimSecrets.configurationId, configurations.id))
        .where(and(
          eq(configurations.id, parsed.data.configurationId),
          eq(configurations.isPublicPreview, true),
          isNull(configurations.deletedAt),
          isNull(venues.deletedAt),
        ))
        .limit(1);
      if (planned === undefined) {
        return reply.status(404).send({ error: "Configuration not found", code: "NOT_FOUND" });
      }
      // The venue path's gate, and its answer: a venue whose walkthrough is
      // not published takes no enquiry by either path.
      if (!twinPublicVenueSlugs().includes(planned.venueSlug)) {
        return reply.status(404).send({ error: "Venue not found", code: "NOT_FOUND" });
      }
      // The plan's own browser holds its claim secret; nobody else was given
      // it. One that matches makes the plan the sender, with a count of its
      // own, kept under the id the database holds: PostgreSQL finds the same
      // plan for its id in any letter case, so the id as typed would give one
      // plan a count for each spelling.
      const presented = presentedClaimSecret(request.headers);
      if (presented !== null && planned.claimSecretHash !== null && claimSecretMatches(planned.claimSecretHash, presented)) {
        sender = { kind: "plan", configurationId: planned.configurationId };
      }
      // Taking a room out of use leaves the plans guests made in it (review
      // of #404, P5). An enquiry from one is filed as the venue path files
      // one naming no room: against the venue's first room in use, or the
      // plan's own when none is left, since the enquiry matters more than the room.
      let filedIn: { spaceId: string; roomName: string | null } = { spaceId: planned.spaceId, roomName: planned.roomName };
      if (planned.roomRemovedAt !== null) {
        // Never the plan's id: whoever holds the id of a guest's plan can open and change it.
        request.log.warn(
          { event: "enquiry.room_removed", venueId: planned.venueId, spaceId: planned.spaceId },
          "enquiry came from a plan whose room was taken out of use",
        );
        filedIn = { spaceId: (await flagshipRoom(db, planned.venueId))?.id ?? planned.spaceId, roomName: null };
      }
      anchor = {
        venueId: planned.venueId,
        spaceId: filedIn.spaceId,
        configurationId: parsed.data.configurationId,
        roomName: filedIn.roomName,
        venuePath: false,
        venueSlug: null,
      };
    } else {
      // venueSlug path. A room the guest names (roomSlug) is filed as their
      // choice; otherwise the venue-wide enquiry is filed against the venue's
      // flagship space (lowest sortOrder) and recorded as naming no room.
      // venueId is the routing key. Every miss below returns the SAME 404 so
      // status codes can't be used to enumerate tenants (security review).
      const slug = parsed.data.venueSlug ?? "";
      // Opt-in gate first (before any DB hit): unpublished slugs are 404, so a
      // non-twin tenant is indistinguishable from a non-existent one.
      if (!twinPublicVenueSlugs().includes(slug)) {
        return reply.status(404).send({ error: "Venue not found", code: "NOT_FOUND" });
      }
      const [venue] = await db.select({ id: venues.id })
        .from(venues)
        .where(and(eq(venues.slug, slug), isNull(venues.deletedAt)))
        .limit(1);
      if (venue === undefined) {
        return reply.status(404).send({ error: "Venue not found", code: "NOT_FOUND" });
      }
      const flagship = await flagshipRoom(db, venue.id);
      // A published venue with no space is a real onboarding state, not an
      // internal error — collapse it into the same 404 (not a 500 that would
      // leak "this venue exists but is unconfigured").
      if (flagship === undefined) {
        return reply.status(404).send({ error: "Venue not found", code: "NOT_FOUND" });
      }
      // A named room must be one of this venue's live rooms. One it does not
      // have (a renamed room in an older page) is filed as naming none rather
      // than refused: the guest's enquiry matters more than the room.
      const roomSlug = parsed.data.roomSlug;
      const [named] = roomSlug === undefined ? [] : await db.select({ id: spaces.id, name: spaces.name })
        .from(spaces)
        .where(and(eq(spaces.venueId, venue.id), eq(spaces.slug, roomSlug), isNull(spaces.deletedAt)))
        .limit(1);
      if (roomSlug !== undefined && named === undefined) {
        request.log.warn({ event: "enquiry.room_unknown", venueId: venue.id, roomSlug }, "enquiry named a room the venue does not have");
      }
      anchor = named === undefined
        ? { venueId: venue.id, spaceId: flagship.id, configurationId: null, roomName: null, venuePath: true, venueSlug: slug }
        : { venueId: venue.id, spaceId: named.id, configurationId: null, roomName: named.name, venuePath: true, venueSlug: slug };
    }

    // Two senders ride this route without booking this venue's rooms: the
    // workspace gate's "Request access" (someone asking to be let into the
    // venue's Venviewer workspace) and the pricing page's "Talk to us about
    // your venue" (a venue asking about Venviewer for its own rooms). Each is
    // stored and announced as what it is, and the booking acknowledgement
    // below (rooms, dates, costs) is sent only for a real room enquiry; both
    // screens that send the others already confirm the request in place.
    const accessRequest = parsed.data.eventType === VENUE_ACCESS_ENQUIRY_TYPE;
    const pricingEnquiry = parsed.data.eventType === VENVIEWER_PRICING_ENQUIRY_TYPE;
    // How it reached the venue, kept in its own column rather than written
    // into the guest's message. The planner sends a configuration. On the
    // venue path the website's own form (the front door and /fresh) says it
    // is the website's, and the workspace gate and the pricing page are the
    // website's whatever they send. One that names no source is the
    // walkthrough's, which predates the field (GUEST_ENQUIRY_SOURCES).
    const source: EnquirySource = !anchor.venuePath ? "planner"
      : accessRequest || pricingEnquiry ? "website"
        : parsed.data.source ?? "walkthrough";

    // Where the person found the venue (migration 0100), when the page sent
    // it: only the referring site's host and three cleaned UTM tags are kept,
    // with the channel they name. Read only once the privacy notice describes
    // it (funnelBrowserSignalsEnabled); until then whatever a page sends is
    // ignored and the columns stay empty.
    const browserSignals = funnelBrowserSignalsEnabled();
    let attribution: EnquiryAttributionRecord | null = null;
    if (browserSignals && parsed.data.attribution !== undefined) {
      const venueSlug = anchor.venueSlug ?? (await db.select({ slug: venues.slug }).from(venues)
        .where(eq(venues.id, anchor.venueId)).limit(1))[0]?.slug ?? null;
      attribution = attributeEnquiry(parsed.data.attribution, acquisitionContextFor(venueSlug));
    }

    // The enquiry (status: submitted, skipping draft), its status history and
    // the guest lead are written together or not at all; the person the
    // enquiry came from is found or made in the same transaction, in a
    // savepoint of its own (below). The guest is not signed in and
    // can be anyone, so nothing they send is trusted to choose a person: the
    // enquiry finds the venue's one live person who holds its email, however
    // it was typed, or makes them, locked on the venue and the email so two
    // at once make one person. An email two people share (a couple) links
    // neither and makes no third. The answer below is the same whichever
    // happened, so it never says whether an email is known. An access request
    // or a Venviewer pricing enquiry rides this route without being one of
    // the venue's clients, so it is neither linked nor made a person, as the
    // People Book's backfill (0098) leaves those out.
    const displayName = parsed.data.name ?? parsed.data.email;
    const engagement = browserSignals ? parsed.data.engagement ?? [] : [];
    // The same Send again, after an answer that was lost on its way: the form
    // gives it the key it had (services/enquiry-send-key.ts), and it is
    // answered with the enquiry it made. Asked before the hourly limits, which
    // count enquiries kept and have counted this one.
    const sent = {
      guestEmail: parsed.data.email,
      guestPhone: parsed.data.phone ?? null,
      guestName: parsed.data.name ?? null,
      preferredDate: parsed.data.eventDate ?? null,
      eventType: parsed.data.eventType ?? null,
      estimatedGuests: parsed.data.guestCount ?? null,
      message: parsed.data.message ?? null,
      configurationId: anchor.configurationId,
      spaceId: anchor.spaceId,
      roomChosen: anchor.roomName !== null,
    };
    const before = sendKey === null ? null : await keptEnquiry(db, anchor.venueId, sendKey, sent);
    // The sender's and the network's hourly limits, before anything is
    // stored. A refusal keeps nothing and counts nothing. It says which limit
    // was met and when the guest can send again, in its sentence and in its
    // details, from which a form can say it in its own words. Nothing is
    // awaited between taking an enquiry and writing it, and one that cannot
    // be written gives its counts back: only enquiries kept are counted.
    const answered = parsed.data.plan === undefined ? before?.same === true : before?.words === true;
    const taken = limits === null || answered ? null : limits.take(sender, request.ip);
    if (taken !== null && !taken.allowed) {
      request.log.info({ event: "enquiry.limited", limit: taken.limit }, "enquiry refused: an hourly limit is full");
      return reply.status(429)
        .header("Retry-After", String(taken.retryAfterSeconds))
        .send(enquiryRefusalBody(taken.limit, taken.retryAfterSeconds));
    }
    const giveBack = (): void => { if (taken?.allowed === true) taken.release(); };
    const row = {
      ...sent,
      venueId: anchor.venueId,
      userId: null,
      state: "submitted" as const,
      // enquiries.name holds 200 characters and an email may be 255: a guest
      // who gives no name is filed under their email cut to the column, as
      // the person made from it is (people-link.ts), never refused for it.
      name: cutToCharacters(displayName, ENQUIRY_NAME_MAX),
      email: parsed.data.email,
      source,
      ...(attribution === null ? {} : {
        referrerHost: attribution.referrerHost,
        utmSource: attribution.utmSource,
        utmMedium: attribution.utmMedium,
        utmCampaign: attribution.utmCampaign,
        acquisitionChannel: attribution.acquisitionChannel,
      }),
    };
    /** The enquiry's own row, or none when this venue keeps one under the key already. */
    const insertUnder = async (tx: Transaction, key: string): Promise<typeof enquiries.$inferSelect | undefined> =>
      (await tx.insert(enquiries).values({ ...row, idempotencyKey: key })
        .onConflictDoNothing({ target: [enquiries.venueId, enquiries.idempotencyKey] }).returning())[0];
    /** What is kept with every enquiry, in the transaction that wrote it. */
    const keepWith = async (tx: Transaction, enquiry: typeof enquiries.$inferSelect) => {
      // A guest submission is attributed to nobody (changedBy is null).
      await tx.insert(enquiryStatusHistory).values({
        enquiryId: enquiry.id,
        fromStatus: "draft",
        toStatus: "submitted",
        changedBy: null,
        note: "Guest submission",
      });

      // Finding the person enriches the enquiry; the enquiry is the venue's
      // business record. So the link runs in a savepoint: should it fail, it
      // is rolled back alone (its advisory lock with it, which is safe, as
      // nothing it guarded was written) and the enquiry, its history and its
      // lead are still kept, with no person. Create-from-enquiry links it
      // when the team works it.
      let link: LinkOutcome | null = null;
      let linkFailure: { errorName: string; pgCode: string | null } | null = null;
      if (isBookingEnquiry(parsed.data.eventType)) {
        try {
          link = await tx.transaction((savepoint) => linkEnquiryToPerson(savepoint, {
            id: enquiry.id,
            venueId: enquiry.venueId,
            contactId: null,
            email: parsed.data.email,
            name: parsed.data.name ?? null,
            phone: parsed.data.phone ?? null,
          }, { ownerUserId: null, whenShared: "leave" }));
        } catch (error) {
          linkFailure = linkFailureOf(error);
        }
      }

      await keepGuestLead(tx, {
        email: parsed.data.email,
        phone: parsed.data.phone ?? null,
        name: parsed.data.name ?? null,
        enquiryId: enquiry.id,
      });

      // What happened before the person sent it (a 30-second walk of the
      // twin), attached to this enquiry and nothing else, under the same rule
      // as attribution. Like the link it enriches the enquiry, so it runs in a
      // savepoint of its own: should it fail, it is rolled back alone and the
      // enquiry is kept, never turned into a failed submission the guest
      // would send again.
      let engagementFailure: { errorName: string; pgCode: string | null } | null = null;
      if (engagement.length > 0) {
        try {
          await tx.transaction((savepoint) => recordEnquiryEngagement(savepoint, {
            venueId: anchor.venueId,
            enquiryId: enquiry.id,
            spaceId: anchor.roomName === null ? null : anchor.spaceId,
            kinds: engagement,
          }));
        } catch (error) {
          engagementFailure = linkFailureOf(error);
        }
      }
      return { enquiry, replay: false, link, linkFailure, engagementFailure, plan: null };
    };
    const keep = async () => {
      if (before?.same === true) return { ...NOTHING_NEW, enquiry: before.enquiry };
      return db.transaction(async (tx) => {
        let enquiry: typeof enquiries.$inferSelect | undefined;
        if (sendKey !== null && before === null) {
          enquiry = await insertUnder(tx, sendKey);
          if (enquiry === undefined) {
            // The same Send landed twice at once: this one waited for the other
            // to be kept, and is answered with it.
            const first = await keptEnquiry(tx, anchor.venueId, sendKey, sent);
            if (first?.same === true) return { ...NOTHING_NEW, enquiry: first.enquiry };
          }
        }
        // It came with no key; or with one that other words came with, which is
        // no reason to lose it: it is kept as its own, without the key.
        if (enquiry === undefined) [enquiry] = await tx.insert(enquiries).values(row).returning();
        return enquiry === undefined ? null : keepWith(tx, enquiry);
      });
    };
    // With the version of the plan the guest has on screen: the enquiry and the
    // version are kept together, or neither is and the guest is told why. The
    // plan is held and judged first, before a word of the enquiry is written.
    const keepWithPlan = (planId: string, version: PlanSendRequest, key: string) => asOneSend(db, request.log, (pgCode) => {
      // Never the plan's id, as above.
      request.log.warn({ event: "enquiry.plan_retry", venueId: anchor.venueId, pgCode }, "an enquiry with its plan met a lock conflict");
    }, async (tx, refuse, switches) => {
      const plan = await planForEnquiry(tx, {
        planId, key, request: version, claimSecret: presentedClaimSecret(request.headers),
        baseUrl: process.env["FRONTEND_URL"] ?? `${request.protocol}://${request.hostname}`,
      }, switches);
      if (plan.kind === "refused") return plan;
      const kept = await keptEnquiry(tx, anchor.venueId, key, sent);
      // Went before: with these words, or the key is another send's.
      if (plan.kind === "sent") return kept?.words === true ? { ...NOTHING_NEW, enquiry: kept.enquiry, plan: plan.answer } : SEND_KEY_REUSED;
      if (kept !== null) return SEND_KEY_REUSED;
      const enquiry = await insertUnder(tx, key);
      // Another enquiry was kept under the key since it was asked for.
      if (enquiry === undefined) return refuse(SEND_KEY_REUSED);
      return { ...await keepWith(tx, enquiry), plan: await plan.freeze() };
    });
    const { plan: version } = parsed.data;
    const stored = await (version === undefined || sendKey === null || anchor.configurationId === null ? keep() : keepWithPlan(anchor.configurationId, version, sendKey))
      .catch((error: unknown) => {
        giveBack();
        throw error;
      });

    if (stored === null) {
      giveBack();
      return reply.status(500).send({ error: "Failed to create enquiry", code: "INTERNAL_ERROR" });
    }
    if ("kind" in stored) {
      giveBack();
      return reply.status(stored.status).send(stored.body);
    }
    const { enquiry, replay, link, linkFailure, engagementFailure } = stored;
    if (replay) {
      giveBack();
      request.log.info(
        { event: "enquiry.sent_again", enquiryId: enquiry.id, venueId: anchor.venueId },
        "an enquiry sent again after a lost answer was answered with the one it made",
      );
    }
    // Ids, the outcome and a failure's class and SQLSTATE only: never the
    // guest's email, name or phone, nor an error's message.
    if (link !== null) {
      request.log.info(
        { event: "enquiry.person_linked", enquiryId: enquiry.id, venueId: anchor.venueId, outcome: link.outcome },
        "enquiry.person_linked",
      );
    }
    if (linkFailure !== null) {
      request.log.error(
        { event: "enquiry.person_link_failed", enquiryId: enquiry.id, venueId: anchor.venueId, ...linkFailure },
        "enquiry kept without a person: finding or making its person failed",
      );
    }
    if (engagementFailure !== null) {
      request.log.error(
        { event: "enquiry.engagement_failed", enquiryId: enquiry.id, venueId: anchor.venueId, ...engagementFailure },
        "enquiry kept without its engagement: recording it failed",
      );
    }
    // The hidden trap (trapHit): stored and answered as any other, told to
    // the team in the app below, and emailed to nobody. The line names the
    // enquiry, the trap and the time the form says it was open; never the
    // guest, their address or their words, nor what the field held.
    const trapped = trapHit(parsed.data);
    if (trapped !== null && !replay) {
      request.log.warn(
        { event: "enquiry.trapped", enquiryId: enquiry.id, venueId: anchor.venueId, trap: trapped, openMs: parsed.data.openMs ?? null },
        "enquiry kept and its emails held back: it hit the public form's hidden trap",
      );
    }

    // Notify hallkeeper(s) of the venue
    const roomName = anchor.roomName;
    // The occasion as a person reads it: "a corporate event", never "a corporate".
    const occasion = occasionPhrase(parsed.data.eventType);
    // And its date: "Friday 14 May 2027", never "2027-05-14"; null where there is none to say.
    const eventDay = formatCalendarDay(parsed.data.eventDate ?? null);
    const eventTypeWords = accessRequest ? "Access request" : pricingEnquiry ? "Venviewer enquiry" : occasionLabel(parsed.data.eventType);
    // Everything below tells people of the stored enquiry; none of it is what
    // the guest waits for. A busy minute delays it rather than dropping it, and
    // it never holds the guest's answer past the request's own time
    // (db/connection-wait.ts).
    await besideTheRequest(async () => {
      // The venue's name, for the notice and the emails below. The enquiry is
      // already stored, so a read that fails here is reported and logged, never
      // answered as a failed enquiry the guest would send again; the name then
      // falls back to the words used when the venue has none.
      let venueName = "our venue";
      try {
        const [venueRow] = await db.select({ name: venues.name })
          .from(venues)
          .where(eq(venues.id, anchor.venueId))
          .limit(1);
        venueName = venueRow?.name ?? "our venue";
      } catch (err) {
        reportFailureAfterWrite(request.log, err, {
          event: "enquiry.venue_name_failed",
          message: "enquiry stored but its venue's name could not be read",
          fields: { enquiryId: enquiry.id, venueId: anchor.venueId },
          tags: { "enquiry.event": "enquiry.venue_name_failed", "enquiry.id": enquiry.id, "enquiry.venue": anchor.venueId },
        });
      }

      // In-app notification for the commercial team (staff, venue admin, sales).
      // Email alone was the whole announcement path: a hallkeeper who never
      // opened their inbox had no signal at all, and staff and sales were never
      // told. This is venue-scoped and carries no event, which the notification
      // list route already supports. A failure here must not fail the guest's
      // submission — the enquiry row is already committed and is the record of
      // truth — so it is reported and logged loudly instead.
      // An enquiry sent again was announced when it first came. Its emails
      // below are asked for again all the same: each is kept to one by its own
      // key, so one that a restart cut off before it was recorded still goes.
      if (!replay) try {
        const notified = await notifyCommercialTeam(db, {
          venueId: anchor.venueId,
          ...(accessRequest ? {
            title: "Access request",
            body: `${displayName} asked for access to ${venueName}'s Venviewer workspace. Open Enquiries to read the request.`,
          } : pricingEnquiry ? {
            title: "Venviewer enquiry",
            body: `${displayName} asked about Venviewer for their own venue, from the pricing page. Open Enquiries to read it.`,
          } : {
            title: roomName === null ? "New enquiry" : `New enquiry — ${roomName}`,
            body: `${displayName} ${roomName === null ? `enquired ${SOURCE_PHRASE[source]}` : `enquired about ${roomName}`}${
              occasion === null ? "" : ` for ${occasion}`
            }${
              eventDay === null ? "" : ` on ${eventDay}`
            }${roomName === null ? ", without choosing a room" : ""}. Open Enquiries to respond.`,
          }),
          severity: "attention",
          actionPath: "/dashboard?view=enquiries",
        });
        request.log.info(
          { event: "enquiry.notified", enquiryId: enquiry.id, venueId: anchor.venueId, notified },
          "enquiry.notified",
        );
      } catch (err) {
        // The error goes under `err` (reportFailureAfterWrite), so the logger's
        // error serializer owns the policy: a drizzle failure's message carries
        // the notification's parameters (the guest's name or email), which
        // `error: err.message` would log. Reported first, and the log line is
        // guarded, so an error the serializer cannot read never turns the
        // stored enquiry into a 500.
        reportFailureAfterWrite(request.log, err, {
          event: "enquiry.notification_failed",
          message: "enquiry stored but the in-app notification could not be written",
          fields: { enquiryId: enquiry.id, venueId: anchor.venueId },
          tags: { "enquiry.event": "enquiry.notification_failed", "enquiry.id": enquiry.id, "enquiry.venue": anchor.venueId },
        });
      }

      // The venue's own acknowledgement to the organiser. Until this existed a
      // guest got a 201 and silence. Idempotent per enquiry, so a retried POST
      // or a replayed webhook cannot thank the same person twice, and at most
      // one a day to one address (oneAcknowledgementADay). One that hit the
      // trap is recorded as held back and never handed to the provider.
      // Like the notice above, it is not what the request is for: the enquiry
      // is kept, so an acknowledgement that cannot be prepared is logged, never
      // answered as a failed enquiry the guest would send again.
      if (!accessRequest && !pricingEnquiry) {
        try {
          const acknowledgement = await enquiryAcknowledgement({
            venueName,
            roomName,
            // Greeted by only when it reads as a name; never the address it goes to.
            organiserName: parsed.data.name ?? null,
            eventType: offeredOccasionLabel(parsed.data.eventType),
            eventDate: parsed.data.eventDate ?? null,
            guestCount: parsed.data.guestCount ?? null,
            replyToEmail: resolveEmailReplyTo(),
          });
          sendEmailAsync({ to: parsed.data.email, ...acknowledgement }, {
            db,
            idempotencyKey: `${ACKNOWLEDGEMENT_KEY}${enquiry.id}`,
            logger: request.log,
            limit: trapped === null ? oneAcknowledgementADay(parsed.data.email) : heldBack(oneAcknowledgementADay(parsed.data.email)),
          });
        } catch (err) {
          // Answered 201, so the error normaliser never sees it: reported and
          // logged here, as a template that fails acknowledges no guest at all.
          reportFailureAfterWrite(request.log, err, {
            event: "enquiry.acknowledgement_failed",
            message: "enquiry stored but its acknowledgement could not be prepared",
            fields: { enquiryId: enquiry.id, venueId: anchor.venueId },
            tags: { "enquiry.event": "enquiry.acknowledgement_failed", "enquiry.id": enquiry.id, "enquiry.venue": anchor.venueId },
          });
        }
      }

      // ENQUIRY_EMAIL_ROLES at this venue, one email per inbox. An enquiry that
      // hit the trap is emailed to nobody; the in-app notice above has it. The
      // emails are not what the request is for either: should they fail, the
      // enquiry is kept, the notice above stands, and the failure is logged.
      if (trapped === null) {
        try {
          const venueRecipients = await db.select({ id: users.id, email: users.email })
            .from(users)
            .where(and(eq(users.venueId, anchor.venueId), inArray(users.role, [...ENQUIRY_EMAIL_ROLES])));
          const seenInboxes = new Set<string>();
          const announced = venueRecipients.filter((user) => {
            const inbox = user.email.trim().toLowerCase();
            if (seenInboxes.has(inbox)) return false;
            seenInboxes.add(inbox);
            return true;
          });

          // A venue with none of those users is the silent-revenue-leak case: the
          // enquiry is stored, this loop runs zero times, and the guest still gets a
          // 201 saying the events team has it. Fall back to a configured address so a
          // lead can never reach nobody, and log loudly when there is no one at all.
          // One address serves every venue here, so it is told that the venue has an
          // enquiry nobody is emailed about, and never whose or what it says.
          const fallbackRaw = process.env["ENQUIRY_FALLBACK_EMAIL"] ?? "";
          const fallback = fallbackRaw.trim();
          const recipients: readonly { id: string; email: string }[] =
            announced.length > 0
              ? announced
              : fallback !== ""
                ? [{ id: "fallback", email: fallback }]
                : [];

          if (recipients.length === 0) {
            request.log.error(
              { enquiryId: enquiry.id, venueId: anchor.venueId },
              "enquiry stored but NOT announced: venue has no sales, manager or hallkeeper user and ENQUIRY_FALLBACK_EMAIL is unset",
            );
          }

          for (const hk of recipients) {
            const frontendUrl = process.env["FRONTEND_URL"] ?? "http://localhost:5173";
            const emailData = announced.length === 0 ? await enquiryNobodyIsToldOf({ venueName, dashboardUrl: `${frontendUrl}/dashboard` }) : await newEnquiryNotification({
              roomName,
              source,
              eventType: eventTypeWords,
              contactName: displayName,
              contactEmail: parsed.data.email,
              contactPhone: parsed.data.phone ?? null,
              eventDate: parsed.data.eventDate ?? null,
              guestCount: parsed.data.guestCount ?? null,
              message: parsed.data.message ?? null,
              enquiryUrl: enquiryDeskUrl(frontendUrl, enquiry.id),
              layoutSent: anchor.configurationId !== null,
            });
            // Idempotency key scoped to (enquiry, recipient) so a webhook replay
            // or retry of the POST doesn't double-notify any one hallkeeper.
            sendEmailAsync({ to: hk.email, ...emailData }, {
              db,
              idempotencyKey: `enquiry-new:${enquiry.id}:${hk.id}`,
              logger: request.log,
            });
          }
        } catch (err) {
          reportFailureAfterWrite(request.log, err, {
            event: "enquiry.team_email_failed",
            message: "enquiry stored but the team's email could not be prepared",
            fields: { enquiryId: enquiry.id, venueId: anchor.venueId },
            tags: { "enquiry.event": "enquiry.team_email_failed", "enquiry.id": enquiry.id, "enquiry.venue": anchor.venueId },
          });
        }
      }
    });

    return reply.status(201).header("idempotency-replay", String(replay)).send({
      data: {
        enquiryId: enquiry.id,
        message: "Your enquiry has been sent to the events team",
        ...(stored.plan === null ? {} : { plan: stored.plan }),
      },
    });
  });
}
