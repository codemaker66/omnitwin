import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { and, asc, eq, getTableColumns, isNull, sql } from "drizzle-orm";
import { UpdateVenueOperatingSettingsSchema } from "@omnitwin/types";
import { venues, spaces } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { authenticate, authorizePlatformAdmin, isPlatformAdmin } from "../middleware/auth.js";
import { PaginationQuerySchema, paginate } from "../utils/pagination.js";
import { canAdministerVenue, canManageVenue } from "../utils/query.js";
import { changedSinceShown } from "../utils/shown-values.js";
import { bookedAhead, bookedAheadWords } from "../services/booked-ahead.js";
import { readOperatingSettings, writeOperatingSettings } from "../services/venue-operating-settings.js";
import { PG_UNIQUE_VIOLATION, pgErrorCode } from "../services/booking-mutations.js";

// ---------------------------------------------------------------------------
// Zod schemas
// ---------------------------------------------------------------------------

// Strict: a field this does not know is refused, never dropped. A test venue
// asked for with the mark misspelt must not be made as a real one, listed to
// everyone and mailing real people.
const CreateVenueBody = z.strictObject({
  name: z.string().trim().min(1).max(200),
  slug: z.string().trim().min(1).max(100).regex(/^[a-z0-9-]+$/),
  address: z.string().trim().min(1).max(500),
  logoUrl: z.url().nullable().optional(),
  brandColour: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(),
  // Given, this makes a test venue, and is the one address its email goes to
  // (services/test-venue.ts).
  testMailTo: z.email().max(254).nullable().optional(),
});

const UpdateVenueBody = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  address: z.string().trim().min(1).max(500).optional(),
  logoUrl: z.url().nullable().optional(),
  brandColour: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(),
  // Refused whatever it holds, null included: the mark is given when the venue
  // is made and never changes. Said aloud, not dropped, so nobody believes a
  // venue was marked, or unmarked, when it was not.
  testMailTo: z.never({ error: "Whether a venue is a test venue is decided when it is made" }).optional(),
  // What the form was showing for the fields it changes (utils/shown-values.ts).
  // Any text: what is stored may be older than today's rules for a new value.
  expected: z.object({
    name: z.string().optional(),
    address: z.string().optional(),
    logoUrl: z.string().nullable().optional(),
    brandColour: z.string().nullable().optional(),
  }).optional(),
});

/** What the venue's own form shows and changes. */
const VENUE_FORM_FIELDS = ["name", "address", "logoUrl", "brandColour"] as const;

const IdParam = z.object({ id: z.uuid() });

// ---------------------------------------------------------------------------
// Public projections
//
// GET /venues and GET /venues/:id answer anyone, signed in or not, and so do
// GET /venues/:venueId/spaces and GET /venues/:venueId/spaces/:id (routes/
// spaces.ts, which reuses PUBLIC_SPACE_COLUMNS). They name the columns a
// member of the public may see instead of selecting the whole row, so a column
// added to `venues` or `spaces` later stays private until someone adds it here
// on purpose. Never list subscriptionStatus, planTier, deletedAt or anything
// else about billing, plans or deletion, nor testMailTo: it is a person's
// address, and only a platform admin is ever shown it.
//
// What each column is for (the fields the web client and tools read):
//   venues: id, name, slug, address, logoUrl, brandColour (the venue picker,
//   dashboard and planner), timezone (hallkeeper clocks), latitude and
//   longitude (venue:verify-site checks the stored location against the
//   agreed site; the venue's address is already public).
//   spaces: id, venueId, name, slug, widthM, lengthM, heightM and
//   floorPlanOutline (the room list, planner and editor, on the venue route's
//   nested spaces and on both space routes).
// ---------------------------------------------------------------------------

export const PUBLIC_VENUE_COLUMNS = {
  id: venues.id,
  name: venues.name,
  slug: venues.slug,
  address: venues.address,
  logoUrl: venues.logoUrl,
  brandColour: venues.brandColour,
  timezone: venues.timezone,
  latitude: venues.latitude,
  longitude: venues.longitude,
} as const;

export const PUBLIC_SPACE_COLUMNS = {
  id: spaces.id,
  venueId: spaces.venueId,
  name: spaces.name,
  slug: spaces.slug,
  widthM: spaces.widthM,
  lengthM: spaces.lengthM,
  heightM: spaces.heightM,
  floorPlanOutline: spaces.floorPlanOutline,
} as const;

/** The venue as PATCH answers it. The venue's own administrators read that
 *  answer, so a test venue's address never leaves the database for it. */
const { testMailTo: _testMailTo, ...COLUMNS_FOR_THE_VENUE } = getTableColumns(venues);

// ---------------------------------------------------------------------------
// Plugin
// ---------------------------------------------------------------------------

export async function venueRoutes(
  server: FastifyInstance,
  opts: { db: Database },
): Promise<void> {
  const { db } = opts;

  // GET /venues — public, paginated. A test venue is in neither the rows nor
  // the count, whoever asks: every venue picker, the platform's own included,
  // is filled from here. It is opened by its id, below.
  server.get("/", async (request, reply) => {
    const pq = PaginationQuerySchema.safeParse(request.query);
    if (!pq.success) {
      return reply.status(400).send({ error: "Invalid pagination", code: "VALIDATION_ERROR", details: pq.error.issues });
    }

    const listed = and(isNull(venues.deletedAt), isNull(venues.testMailTo));
    const [countResult] = await db.select({ count: sql<number>`count(*)::int` })
      .from(venues)
      .where(listed);

    const total = countResult?.count ?? 0;

    const rows = await db.select(PUBLIC_VENUE_COLUMNS)
      .from(venues)
      .where(listed)
      .limit(pq.data.limit)
      .offset(pq.data.offset)
      // The id settles two venues made at one moment, so that no venue is on
      // two pages of the list, or on none.
      .orderBy(asc(venues.createdAt), asc(venues.id));

    return paginate(rows, total, pq.data);
  });

  // GET /venues/:id — public, with spaces
  server.get("/:id", async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    }

    // A deleted venue is filtered in the query so its row never leaves the
    // database, and the public projection has no deletedAt to inspect.
    const [venue] = await db.select(PUBLIC_VENUE_COLUMNS)
      .from(venues)
      .where(and(eq(venues.id, params.data.id), isNull(venues.deletedAt)))
      .limit(1);

    if (venue === undefined) {
      return reply.status(404).send({ error: "Venue not found", code: "NOT_FOUND" });
    }

    // The rooms in the venue's own order: the planner opens the first.
    const venueSpaces = await db.select(PUBLIC_SPACE_COLUMNS)
      .from(spaces)
      .where(and(eq(spaces.venueId, venue.id), isNull(spaces.deletedAt)))
      .orderBy(asc(spaces.sortOrder), asc(spaces.name), asc(spaces.id));

    return { data: { ...venue, spaces: venueSpaces } };
  });

  // POST /venues — Venviewer platform admin only
  server.post("/", { preHandler: [authenticate, authorizePlatformAdmin()] }, async (request, reply) => {
    const parsed = CreateVenueBody.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }

    // The slug is unique across every venue, deleted ones included: a deleted
    // venue keeps its slug. The insert's unique key is the guard; the check
    // first only answers the common case without a failed insert.
    const slugExists = (): FastifyReply => reply.status(409).send({ error: "Slug already exists", code: "SLUG_EXISTS" });
    const existing = await db.select({ id: venues.id }).from(venues).where(eq(venues.slug, parsed.data.slug)).limit(1);
    if (existing.length > 0) return slugExists();

    try {
      const [venue] = await db.insert(venues).values({
        name: parsed.data.name,
        slug: parsed.data.slug,
        address: parsed.data.address,
        logoUrl: parsed.data.logoUrl ?? null,
        brandColour: parsed.data.brandColour ?? null,
        testMailTo: parsed.data.testMailTo ?? null,
      }).returning();
      return reply.status(201).send({ data: venue });
    } catch (error) {
      if (pgErrorCode(error) === PG_UNIQUE_VIOLATION) return slugExists();
      throw error;
    }
  });

  // PATCH /venues/:id — admin or hallkeeper of that venue
  server.patch("/:id", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    }
    const parsed = UpdateVenueBody.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }

    const [venue] = await db.select().from(venues).where(eq(venues.id, params.data.id)).limit(1);
    if (venue === undefined || venue.deletedAt !== null) {
      return reply.status(404).send({ error: "Venue not found", code: "NOT_FOUND" });
    }

    if (!canAdministerVenue(request.user, venue.id)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    const { expected, ...changes } = parsed.data;
    const outcome = await db.transaction(async (tx) => {
      const [stored] = await tx.select(PUBLIC_VENUE_COLUMNS).from(venues)
        .where(and(eq(venues.id, params.data.id), isNull(venues.deletedAt)))
        .limit(1)
        .for("no key update");
      if (stored === undefined) return { kind: "not_found" as const };
      const changed = changedSinceShown(VENUE_FORM_FIELDS.filter((field) => changes[field] !== undefined).map((field) => ({
        field,
        told: expected?.[field] !== undefined,
        storedAsShown: stored[field] === expected?.[field],
        storedAsSent: stored[field] === changes[field],
      })));
      if (changed.length > 0) {
        return {
          kind: "changed" as const,
          details: { changed, name: stored.name, address: stored.address, logoUrl: stored.logoUrl, brandColour: stored.brandColour },
        };
      }
      const [updated] = await tx.update(venues)
        .set({ ...changes, updatedAt: new Date() })
        .where(eq(venues.id, params.data.id))
        .returning(COLUMNS_FOR_THE_VENUE);
      return { kind: "saved" as const, updated };
    });

    if (outcome.kind === "not_found") return reply.status(404).send({ error: "Venue not found", code: "NOT_FOUND" });
    if (outcome.kind === "changed") {
      return reply.status(409).send({
        error: "The venue's details changed after you opened them. Nothing of yours has been saved.",
        code: "VENUE_CHANGED",
        details: outcome.details,
      });
    }
    return { data: outcome.updated };
  });

  // GET /venues/:id/operating-settings — anyone who works the venue (goal 19 S7).
  // What the venue runs by: its own row, or the house's settings where it has
  // set nothing. Never null, and reading it writes nothing.
  server.get("/:id/operating-settings", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    }
    if (!canManageVenue(request.user, params.data.id)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
    return { data: await readOperatingSettings(db, params.data.id) };
  });

  // PATCH /venues/:id/operating-settings — the venue's administrator, or a
  // Venviewer operator. Any subset of the fields; the first write fills the
  // rest with the decided defaults.
  server.patch("/:id/operating-settings", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    }
    const parsed = UpdateVenueOperatingSettingsSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }
    const actor = request.user;
    if (!canAdministerVenue(actor, params.data.id) || (actor.role !== "admin" && !isPlatformAdmin(actor))) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
    const [venue] = await db.select({ id: venues.id, deletedAt: venues.deletedAt }).from(venues).where(eq(venues.id, params.data.id)).limit(1);
    if (venue === undefined || venue.deletedAt !== null) {
      return reply.status(404).send({ error: "Venue not found", code: "NOT_FOUND" });
    }
    const result = await writeOperatingSettings(db, params.data.id, parsed.data);
    if (!result.ok) {
      return reply.status(404).send({ error: "That person is not an administrator or manager of this venue", code: result.code });
    }
    return { data: result.settings };
  });

  // DELETE /venues/:id — Venviewer platform admin only, soft delete
  server.delete("/:id", { preHandler: [authenticate, authorizePlatformAdmin()] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    }

    // Deleting a venue closes its Diary, its rooms and its setup to the people
    // who work there. One still booked ahead is refused, by the rule a room is
    // (services/booked-ahead.ts), and says what holds it.
    const outcome = await db.transaction(async (tx) => {
      const [venue] = await tx.select({ id: venues.id, name: venues.name }).from(venues)
        .where(and(eq(venues.id, params.data.id), isNull(venues.deletedAt)))
        .limit(1)
        .for("update");
      if (venue === undefined) return { kind: "not_found" as const };
      const now = new Date();
      const ahead = await bookedAhead(tx, { venueId: venue.id }, now);
      if (ahead.bookings > 0 || ahead.phases > 0) return { kind: "booked" as const, name: venue.name, ahead };
      await tx.update(venues).set({ deletedAt: now, updatedAt: now }).where(eq(venues.id, venue.id));
      return { kind: "deleted" as const };
    });

    if (outcome.kind === "not_found") return reply.status(404).send({ error: "Venue not found", code: "NOT_FOUND" });
    if (outcome.kind === "booked") {
      return reply.status(409).send({
        error: `${outcome.name} has ${bookedAheadWords(outcome.ahead)} still to come. Release them on the Diary before deleting the venue.`,
        code: "VENUE_HAS_BOOKINGS",
        details: { bookings: outcome.ahead.bookings, phases: outcome.ahead.phases },
      });
    }
    return reply.status(204).send();
  });
}
