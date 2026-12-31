import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { eq, and, asc, inArray, isNull, notInArray, or, sql } from "drizzle-orm";
import { NON_BOOKING_ENQUIRY_TYPES, ROTA_DEFAULT_TIME_ZONE } from "@omnitwin/types";
import {
  users, configurations, enquiries, guestLeads,
} from "../db/schema.js";
import type { Database } from "../db/client.js";
import { outerColumn } from "../utils/outer-column.js";
import { authenticate, isPlatformAdmin } from "../middleware/auth.js";
import { canManageCommercial, canManageVenue, canReadClients } from "../utils/query.js";
import {
  contactProfile, leadGivenToVenue, OUTER_GUEST_LEAD, searchClients, type GuestLeadColumns,
} from "../services/client-search.js";
import { onePerHuman, PERSON_KINDS, readPersonFile, venuesOf } from "../services/client-file.js";
import { outsideTestVenues } from "../services/test-venue.js";
import { readVenueZone } from "../services/venue-operating-settings.js";

// ---------------------------------------------------------------------------
// Zod schemas
// ---------------------------------------------------------------------------

const SearchQuery = z.object({ q: z.string().trim().min(2).max(200) });
const UserIdParam = z.object({ userId: z.uuid() });
const LeadIdParam = z.object({ leadId: z.uuid() });
const ContactIdParam = z.object({ contactId: z.uuid() });
const PersonFileParams = z.object({ kind: z.enum(PERSON_KINDS), id: z.uuid() });
const PersonFileQuery = z.object({ venueId: z.uuid().optional() });

/** The enquiries that are still live: new, in review, or approved. */
const LIVE_ENQUIRY_STATES = ["submitted", "under_review", "approved"] as const;

/** The enquiries that ask to book: not a request for access to the workspace,
 *  nor a venue asking about Venviewer itself. One that names no occasion asks
 *  to book (isBookingEnquiry, @omnitwin/types). */
const ASKS_TO_BOOK = or(isNull(enquiries.eventType), notInArray(sql`btrim(${enquiries.eventType})`, [...NON_BOOKING_ENQUIRY_TYPES]));

/** A lead row under the alias `gl`, for the subquery below. */
const ALIASED_GUEST_LEAD: GuestLeadColumns = {
  email: sql`gl.email`,
  name: sql`gl.name`,
  phone: sql`gl.phone`,
  firstEnquiryId: sql`gl.first_enquiry_id`,
  createdAt: sql`gl.created_at`,
  updatedAt: sql`gl.updated_at`,
};

/** An enquiry as the Clients desk lists it: who, what, when, and the guest's
 *  lead, so a guest opens on their own profile. The lead is the one given to
 *  the enquiry's own venue, never another venue's (leadGivenToVenue). */
const enquiryClientColumns = {
  id: enquiries.id,
  state: enquiries.state,
  name: enquiries.name,
  email: enquiries.email,
  guestEmail: enquiries.guestEmail,
  guestPhone: enquiries.guestPhone,
  guestName: enquiries.guestName,
  userId: enquiries.userId,
  leadId: sql<string | null>`(SELECT gl.id FROM guest_leads gl WHERE gl.email = ${outerColumn(enquiries.guestEmail)}
    AND ${leadGivenToVenue(ALIASED_GUEST_LEAD, outerColumn(enquiries.venueId))} LIMIT 1)`,
  eventType: enquiries.eventType,
  preferredDate: enquiries.preferredDate,
  createdAt: enquiries.createdAt,
};

// ---------------------------------------------------------------------------
// Plugin — client search and profiles for hallkeepers
// ---------------------------------------------------------------------------

export async function clientRoutes(
  server: FastifyInstance,
  opts: { db: Database },
): Promise<void> {
  const { db } = opts;

  // GET /clients/search?q=... — the venue floor and sales (canReadClients), or
  // a platform admin. Typo tolerant; see services/client-search.ts.
  server.get("/search", { preHandler: [authenticate] }, async (request, reply) => {
    const query = SearchQuery.safeParse(request.query);
    if (!query.success) {
      return reply.status(400).send({ error: "Query must be at least 2 characters", code: "VALIDATION_ERROR" });
    }

    if (!canReadClients(request.user, request.user.venueId ?? "")) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    // A platform admin searches every venue; anyone else, their own. The
    // commercial record (contacts, accounts, deals, proposals) is found only
    // by the roles that work it (services/client-search.ts).
    const venueId = isPlatformAdmin(request.user) ? null : request.user.venueId;
    const commercial = canManageCommercial(request.user, request.user.venueId ?? "");
    const reader = { id: request.user.id, opensEveryLayout: canManageVenue(request.user, request.user.venueId ?? "") };
    // One snapshot for the lists and the grouping, so a merge or an erasure
    // committed meanwhile is seen by both or by neither.
    const { results, people } = await db.transaction(async (tx) => {
      const found = await searchClients(tx, query.data.q, { venueId, commercial, reader });
      // One row for each human: the person, user and lead the records join
      // (services/client-file.ts), beside the lists by kind the desk shows;
      // peopleComplete is false when the links ran past what one search follows.
      return { results: found, people: await onePerHuman(tx, venueId, commercial, found) };
    }, { isolationLevel: "repeatable read", accessMode: "read only" });
    return { data: { ...results, people: people.rows, peopleComplete: people.complete } };
  });

  // GET /clients/file/:kind/:id — one person's whole history at the venue,
  // opened from any record that stands for them (a People Book person, a
  // signed-in user or a guest lead). Each entry only for the roles that read
  // it on its own route; another venue's person is not found. A platform
  // admin names the venue (?venueId=), or reads a person at their own venue;
  // with neither, at the one venue that holds them, and is asked which where
  // more than one does.
  server.get("/file/:kind/:id", { preHandler: [authenticate] }, async (request, reply) => {
    // A client's requests and conversations, as their own reads keep them:
    // never stored by a browser or a shared cache.
    reply.header("Cache-Control", "private, no-store");
    const params = PersonFileParams.safeParse(request.params);
    const query = PersonFileQuery.safeParse(request.query);
    if (!params.success || !query.success) {
      return reply.status(400).send({ error: "Invalid client reference", code: "VALIDATION_ERROR" });
    }
    let venueId = request.user.venueId;
    if (isPlatformAdmin(request.user)) {
      venueId = query.data.venueId ?? venueId;
      if (venueId === null) {
        const [only, another] = await venuesOf(db, params.data);
        if (only === undefined) return reply.status(404).send({ error: "Client not found", code: "NOT_FOUND" });
        if (another !== undefined) {
          return reply.status(400).send({ error: "Name the venue whose record to read", code: "VENUE_REQUIRED" });
        }
        venueId = only;
      }
    }
    if (venueId === null || !canReadClients(request.user, venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
    const answer = await readPersonFile(db, request.user, venueId, params.data);
    if (answer.outcome === "forbidden") {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
    if (answer.outcome === "not-found") {
      return reply.status(404).send({ error: "Client not found", code: "NOT_FOUND" });
    }
    return { data: answer.file };
  });

  // GET /clients/contacts/:contactId/profile — a contact, their organisation,
  // deals and proposals. The commercial record: the commercial roles only.
  server.get("/contacts/:contactId/profile", { preHandler: [authenticate] }, async (request, reply) => {
    const params = ContactIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid contact ID", code: "VALIDATION_ERROR" });
    }
    if (!canManageCommercial(request.user, request.user.venueId ?? "")) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
    const profile = await contactProfile(db, params.data.contactId, isPlatformAdmin(request.user) ? null : request.user.venueId);
    if (profile === null) {
      return reply.status(404).send({ error: "Contact not found", code: "NOT_FOUND" });
    }
    return { data: profile };
  });

  // GET /clients/:userId/profile — full client profile
  server.get("/:userId/profile", { preHandler: [authenticate] }, async (request, reply) => {
    const params = UserIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid user ID", code: "VALIDATION_ERROR" });
    }

    if (!canReadClients(request.user, request.user.venueId ?? "")) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    const profileVenueId = request.user.venueId;
    const profileIsAdmin = isPlatformAdmin(request.user);

    // Non-admin: verify the target user has configs or enquiries at this venue
    // BEFORE returning any PII (prevents IDOR exposure of unrelated users)
    if (!profileIsAdmin) {
      const [hasRelation] = await db.select({ n: sql<number>`1` })
        .from(users)
        .where(and(
          eq(users.id, params.data.userId),
          sql`(
            EXISTS (SELECT 1 FROM configurations WHERE user_id = ${params.data.userId} AND venue_id = ${profileVenueId} AND deleted_at IS NULL)
            OR EXISTS (SELECT 1 FROM enquiries WHERE user_id = ${params.data.userId} AND venue_id = ${profileVenueId})
          )`,
        ))
        .limit(1);
      if (hasRelation === undefined) {
        return reply.status(404).send({ error: "User not found", code: "NOT_FOUND" });
      }
    }

    const [user] = await db.select({
      id: users.id,
      displayName: users.displayName,
      organizationName: users.organizationName,
      email: users.email,
      phone: users.phone,
      name: users.name,
      role: users.role,
      createdAt: users.createdAt,
    })
      .from(users)
      .where(eq(users.id, params.data.userId))
      .limit(1);

    if (user === undefined) {
      return reply.status(404).send({ error: "User not found", code: "NOT_FOUND" });
    }

    const configs = await db.select({
      id: configurations.id,
      name: configurations.name,
      spaceName: sql<string>`(SELECT s.name FROM spaces s WHERE s.id = ${outerColumn(configurations.spaceId)})`,
      objectCount: sql<number>`(SELECT count(*)::int FROM placed_objects po WHERE po.configuration_id = ${outerColumn(configurations.id)})`,
      createdAt: configurations.createdAt,
    })
      .from(configurations)
      .where(and(
        eq(configurations.userId, params.data.userId),
        isNull(configurations.deletedAt),
        profileIsAdmin ? undefined : eq(configurations.venueId, profileVenueId ?? ""),
      ));

    const userEnquiries = await db.select({
      id: enquiries.id,
      state: enquiries.state,
      eventType: enquiries.eventType,
      preferredDate: enquiries.preferredDate,
      spaceName: sql<string>`(SELECT s.name FROM spaces s WHERE s.id = ${outerColumn(enquiries.spaceId)})`,
      // False when the guest named no room: spaceName is then where the
      // enquiry is filed, not what they asked for (migration 0079).
      roomChosen: enquiries.roomChosen,
    })
      .from(enquiries)
      .where(and(
        eq(enquiries.userId, params.data.userId),
        profileIsAdmin ? undefined : eq(enquiries.venueId, profileVenueId ?? ""),
      ));

    return {
      data: {
        user,
        configurations: configs,
        enquiries: userEnquiries,
      },
    };
  });

  // GET /clients/leads/:leadId/profile — guest lead profile
  server.get("/leads/:leadId/profile", { preHandler: [authenticate] }, async (request, reply) => {
    const params = LeadIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid lead ID", code: "VALIDATION_ERROR" });
    }

    if (!canReadClients(request.user, request.user.venueId ?? "")) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    const leadVenueId = request.user.venueId;
    const leadIsAdmin = isPlatformAdmin(request.user);

    // Non-admin: verify this lead's name and phone were given to this venue
    // BEFORE returning any PII. A lead names no venue, so another venue's
    // enquiry under the same email is not enough (leadGivenToVenue). Claimed
    // enquiries still count: `user_id IS NULL` is deliberately not required.
    if (!leadIsAdmin) {
      const [hasRelation] = leadVenueId === null ? [] : await db.select({ n: sql<number>`1` })
        .from(guestLeads)
        .where(and(
          eq(guestLeads.id, params.data.leadId),
          leadGivenToVenue(OUTER_GUEST_LEAD, leadVenueId),
        ))
        .limit(1);
      if (hasRelation === undefined) {
        return reply.status(404).send({ error: "Guest lead not found", code: "NOT_FOUND" });
      }
    }

    const [lead] = await db.select()
      .from(guestLeads)
      .where(eq(guestLeads.id, params.data.leadId))
      .limit(1);

    if (lead === undefined) {
      return reply.status(404).send({ error: "Guest lead not found", code: "NOT_FOUND" });
    }

    // All enquiries this lead has submitted at this venue. We match on
    // `guest_email` alone (not `user_id IS NULL`) so claimed enquiries
    // still appear in the lead's history — the lead profile is about the
    // contact, not the current ownership of the underlying config.
    const leadEnquiries = await db.select({
      id: enquiries.id,
      state: enquiries.state,
      eventType: enquiries.eventType,
      preferredDate: enquiries.preferredDate,
      spaceName: sql<string>`(SELECT s.name FROM spaces s WHERE s.id = ${outerColumn(enquiries.spaceId)})`,
      roomChosen: enquiries.roomChosen,
      createdAt: enquiries.createdAt,
    })
      .from(enquiries)
      .where(and(
        eq(enquiries.guestEmail, lead.email),
        leadIsAdmin ? undefined : eq(enquiries.venueId, leadVenueId ?? ""),
      ));

    return {
      data: {
        lead,
        enquiries: leadEnquiries,
      },
    };
  });

  // GET /clients/recent — the last 20 enquiries that ask to book, with contact
  // info. For a platform admin, every venue's but a test one's, here and in the
  // list below.
  server.get("/recent", { preHandler: [authenticate] }, async (request, reply) => {
    if (!canReadClients(request.user, request.user.venueId ?? "")) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    const venueFilter = isPlatformAdmin(request.user)
      ? outsideTestVenues(enquiries.venueId)
      : eq(enquiries.venueId, request.user.venueId ?? "");

    const recentEnquiries = await db.select(enquiryClientColumns)
      .from(enquiries)
      .where(and(venueFilter, ASKS_TO_BOOK))
      .orderBy(sql`${enquiries.createdAt} DESC`)
      .limit(20);

    return { data: recentEnquiries };
  });

  // GET /clients/upcoming — the clients whose events come next: live enquiries
  // that ask to book, whose date is today or within the year ahead, soonest first.
  server.get("/upcoming", { preHandler: [authenticate] }, async (request, reply) => {
    if (!canReadClients(request.user, request.user.venueId ?? "")) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
    // Today as the venue's own clock has it; the platform's list is of many venues, and is read by its own.
    const timeZone = isPlatformAdmin(request.user) || request.user.venueId === null
      ? ROTA_DEFAULT_TIME_ZONE : await readVenueZone(db, request.user.venueId);
    const today = sql`(now() AT TIME ZONE ${timeZone}::text)::date`;
    const upcoming = await db.select(enquiryClientColumns)
      .from(enquiries)
      .where(and(
        isPlatformAdmin(request.user) ? outsideTestVenues(enquiries.venueId) : eq(enquiries.venueId, request.user.venueId ?? ""),
        inArray(enquiries.state, [...LIVE_ENQUIRY_STATES]),
        ASKS_TO_BOOK,
        sql`${enquiries.preferredDate} >= ${today}`,
        sql`${enquiries.preferredDate} < ${today} + 366`,
      ))
      .orderBy(asc(enquiries.preferredDate), asc(enquiries.createdAt))
      .limit(10);
    return { data: upcoming };
  });
}
