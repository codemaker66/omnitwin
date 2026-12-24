import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { eq, and, asc, isNotNull, isNull, sql } from "drizzle-orm";
import { floorPlanOutlineFault, floorPlanOutlineFaultWords, MAX_DIMENSION_METRES, SpaceSlugSchema, type FloorPlanPoint, polygonBoundingBox } from "@omnitwin/types";
import { spaces, venues, referenceLoadouts } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { authenticate } from "../middleware/auth.js";
import { PG_UNIQUE_VIOLATION, pgErrorCode } from "../services/booking-mutations.js";
import { canAdministerVenue } from "../utils/query.js";
import { changedSinceShown } from "../utils/shown-values.js";
import { bookedAhead, bookedAheadWords } from "../services/booked-ahead.js";
import { PUBLIC_SPACE_COLUMNS } from "./venues.js";

/** A venue's rooms in one order everywhere they are listed: the order the
 *  venue set, then by name, then by id, so two rooms with the same sort
 *  order never swap between reads (the planner opens the first). */
export const ROOM_ORDER = [asc(spaces.sortOrder), asc(spaces.name), asc(spaces.id)] as const;

// ---------------------------------------------------------------------------
// Zod schemas
//
// The polygon `floorPlanOutline` is the sole authoritative shape of a space
// on the request side. DB columns `widthM` / `lengthM` are denormalised
// bounding-box values, recomputed from the polygon on every write. Clients
// do not supply width/length — they come back on the response only (derived
// for readers that want the bbox without iterating the polygon).
//
// POST requires `floorPlanOutline`. PATCH allows omitting it (no shape
// change) or supplying a new one; `widthM` / `lengthM` are not accepted.
// ---------------------------------------------------------------------------

const VenueIdParam = z.object({ venueId: z.uuid() });
const SpaceIdParam = z.object({ venueId: z.uuid(), id: z.uuid() });

const PointBody = z.object({ x: z.number(), y: z.number() });

const FloorPlanOutlineBody = z
  .array(PointBody)
  .min(3)
  // A layout is frozen for the hallkeeper only in a room of these sizes
  // (SpaceDimensionsSchema): said here, not when the first one is approved.
  .refine((outline) => {
    if (outline.length < 3) return true;
    const { widthM, lengthM } = polygonBoundingBox(outline);
    return widthM > 0 && lengthM > 0 && widthM <= MAX_DIMENSION_METRES && lengthM <= MAX_DIMENSION_METRES;
  }, `The room must be more than 0 and at most ${String(MAX_DIMENSION_METRES)} metres wide and long`)
  // Furniture is placed inside it, so it has to have an inside.
  .superRefine((outline, context) => {
    const fault = floorPlanOutlineFault(outline);
    if (fault !== null) context.addIssue({ code: "custom", message: floorPlanOutlineFaultWords(fault) });
  });

const CreateSpaceBody = z.object({
  name: z.string().trim().min(1).max(200),
  slug: z.string().trim().pipe(SpaceSlugSchema),
  description: z.string().max(2000).default(""),
  heightM: z.number().positive().max(50),
  floorPlanOutline: FloorPlanOutlineBody,
  meshUrl: z.url().nullable().optional(),
  thumbnailUrl: z.url().nullable().optional(),
  sortOrder: z.number().int().nonnegative().default(0),
});

const UpdateSpaceBody = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(2000).optional(),
  heightM: z.number().positive().max(50).optional(),
  floorPlanOutline: FloorPlanOutlineBody.optional(),
  meshUrl: z.url().nullable().optional(),
  thumbnailUrl: z.url().nullable().optional(),
  sortOrder: z.number().int().nonnegative().optional(),
  // What the form was showing for the fields it changes (utils/shown-values.ts).
  // Any value: what is stored may be older than today's rules for a new one.
  expected: z.object({
    name: z.string().optional(),
    heightM: z.number().optional(),
    floorPlanOutline: z.array(PointBody).optional(),
  }).optional(),
});

// ---------------------------------------------------------------------------
// Shape resolution — returns the canonical { outline, widthM, lengthM } for
// a request. `null` shape means "no dimension change" (only valid on PATCH).
// ---------------------------------------------------------------------------

interface ResolvedShape {
  readonly outline: readonly FloorPlanPoint[];
  readonly widthM: number;
  readonly lengthM: number;
}

function resolveShape(
  body: { readonly floorPlanOutline?: readonly FloorPlanPoint[] },
): { readonly shape: ResolvedShape | null } {
  if (body.floorPlanOutline === undefined) {
    return { shape: null };
  }
  const outline = body.floorPlanOutline;
  const bbox = polygonBoundingBox(outline);
  return {
    shape: { outline, widthM: bbox.widthM, lengthM: bbox.lengthM },
  };
}

/** The same corners in the same order. */
function sameOutline(stored: unknown, other: readonly FloorPlanPoint[] | undefined): boolean {
  const outline = z.array(PointBody).safeParse(stored);
  return outline.success && other !== undefined && outline.data.length === other.length
    && outline.data.every((point, index) => point.x === other[index]?.x && point.y === other[index].y);
}

/** A height is stored to the centimetre (numeric(6, 2)). */
function sameHeight(stored: string, metres: number | undefined): boolean {
  return metres !== undefined && Math.abs(Number(stored) - metres) < 0.005;
}

// ---------------------------------------------------------------------------
// Plugin
// ---------------------------------------------------------------------------

export async function spaceRoutes(
  server: FastifyInstance,
  opts: { db: Database },
): Promise<void> {
  const { db } = opts;

  // GET /venues/:venueId/spaces — public
  server.get("/", async (request, reply) => {
    const params = VenueIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid venue ID", code: "VALIDATION_ERROR" });
    }

    // Verify venue is active — prevents leaking child data for soft-deleted venues
    const [venue] = await db.select({ id: venues.id }).from(venues)
      .where(and(eq(venues.id, params.data.venueId), isNull(venues.deletedAt)))
      .limit(1);
    if (venue === undefined) {
      return reply.status(404).send({ error: "Venue not found", code: "NOT_FOUND" });
    }

    // Public: name the columns (see PUBLIC_SPACE_COLUMNS) instead of selecting
    // the whole row. Ordering by sortOrder does not need it selected.
    const rows = await db.select(PUBLIC_SPACE_COLUMNS)
      .from(spaces)
      .where(and(eq(spaces.venueId, params.data.venueId), isNull(spaces.deletedAt)))
      .orderBy(...ROOM_ORDER);

    return { data: rows };
  });

  // GET /venues/:venueId/spaces/:id — public
  server.get("/:id", async (request, reply) => {
    const params = SpaceIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid params", code: "VALIDATION_ERROR" });
    }

    // Verify venue is active
    const [venue] = await db.select({ id: venues.id }).from(venues)
      .where(and(eq(venues.id, params.data.venueId), isNull(venues.deletedAt)))
      .limit(1);
    if (venue === undefined) {
      return reply.status(404).send({ error: "Venue not found", code: "NOT_FOUND" });
    }

    const [space] = await db.select(PUBLIC_SPACE_COLUMNS)
      .from(spaces)
      .where(and(
        eq(spaces.id, params.data.id),
        eq(spaces.venueId, params.data.venueId),
        isNull(spaces.deletedAt),
      ))
      .limit(1);

    if (space === undefined) {
      return reply.status(404).send({ error: "Space not found", code: "NOT_FOUND" });
    }

    // Count active reference loadouts for this space
    const [countResult] = await db.select({ count: sql<number>`count(*)::int` })
      .from(referenceLoadouts)
      .where(and(eq(referenceLoadouts.spaceId, space.id), isNull(referenceLoadouts.deletedAt)));

    const loadoutCount = countResult?.count ?? 0;

    return { data: { ...space, loadoutCount } };
  });

  // POST /venues/:venueId/spaces — the venue's administration (canAdministerVenue:
  // its admin, manager or staff, or a platform admin), not its hallkeepers
  // (goal 18 decision 6b)
  server.post("/", { preHandler: [authenticate] }, async (request, reply) => {
    const params = VenueIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid venue ID", code: "VALIDATION_ERROR" });
    }

    if (!canAdministerVenue(request.user, params.data.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    const parsed = CreateSpaceBody.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }

    // The polygon is required on create (enforced by CreateSpaceBody).
    // Derive width/length from the bbox — that's what the DB stores.
    const { shape } = resolveShape(parsed.data);
    // `CreateSpaceBody.floorPlanOutline` is non-optional, so shape is
    // always defined here; the narrowing keeps the compiler honest.
    if (shape === null) {
      return reply.status(400).send({
        error: "floorPlanOutline is required.",
        code: "VALIDATION_ERROR",
      });
    }

    // Verify venue exists
    const [venue] = await db.select({ id: venues.id }).from(venues)
      .where(and(eq(venues.id, params.data.venueId), isNull(venues.deletedAt)))
      .limit(1);
    if (venue === undefined) {
      return reply.status(404).send({ error: "Venue not found", code: "NOT_FOUND" });
    }

    // A room's address (its slug) is the venue's for good: a deleted room
    // keeps its own, so it can be restored with its layouts and bookings.
    const slugTaken = async (): Promise<FastifyReply> => {
      const [holder] = await db.select({ id: spaces.id, name: spaces.name, deletedAt: spaces.deletedAt }).from(spaces)
        .where(and(eq(spaces.venueId, params.data.venueId), eq(spaces.slug, parsed.data.slug)))
        .limit(1);
      return holder?.deletedAt !== null && holder?.deletedAt !== undefined
        ? reply.status(409).send({
          error: `"${holder.name}" was deleted and still has this room's address. Restore it, or give the new room another name.`,
          code: "SLUG_EXISTS",
          details: { deletedSpaceId: holder.id, deletedSpaceName: holder.name },
        })
        : reply.status(409).send({ error: "This venue already has a room with this address. Give the new room another name.", code: "SLUG_EXISTS" });
    };

    try {
      const [space] = await db.insert(spaces).values({
        venueId: params.data.venueId,
        name: parsed.data.name,
        slug: parsed.data.slug,
        description: parsed.data.description,
        widthM: String(shape.widthM),
        lengthM: String(shape.lengthM),
        heightM: String(parsed.data.heightM),
        floorPlanOutline: shape.outline,
        meshUrl: parsed.data.meshUrl ?? null,
        thumbnailUrl: parsed.data.thumbnailUrl ?? null,
        sortOrder: parsed.data.sortOrder,
      }).returning();
      return reply.status(201).send({ data: space });
    } catch (error) {
      // The only unique key a new room can collide on is (venue, slug).
      if (pgErrorCode(error) === PG_UNIQUE_VIOLATION) return slugTaken();
      throw error;
    }
  });

  // PATCH /venues/:venueId/spaces/:id — the venue's administration (canAdministerVenue)
  server.patch("/:id", { preHandler: [authenticate] }, async (request, reply) => {
    const params = SpaceIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid params", code: "VALIDATION_ERROR" });
    }

    if (!canAdministerVenue(request.user, params.data.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    // Validate the request body and resolve the shape BEFORE the DB lookup.
    // A malformed payload is a 400 regardless of whether the target row
    // exists, so we don't waste a query on it.
    const parsed = UpdateSpaceBody.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }

    // PATCH may omit the polygon (no shape change) or supply a new one.
    const { shape } = resolveShape(parsed.data);

    const updateData: Record<string, unknown> = { updatedAt: new Date() };
    if (parsed.data.name !== undefined) updateData["name"] = parsed.data.name;
    if (parsed.data.description !== undefined) updateData["description"] = parsed.data.description;
    if (parsed.data.heightM !== undefined) updateData["heightM"] = String(parsed.data.heightM);
    if (shape !== null) {
      updateData["floorPlanOutline"] = shape.outline;
      updateData["widthM"] = String(shape.widthM);
      updateData["lengthM"] = String(shape.lengthM);
    }
    if (parsed.data.meshUrl !== undefined) updateData["meshUrl"] = parsed.data.meshUrl;
    if (parsed.data.thumbnailUrl !== undefined) updateData["thumbnailUrl"] = parsed.data.thumbnailUrl;
    if (parsed.data.sortOrder !== undefined) updateData["sortOrder"] = parsed.data.sortOrder;

    const { expected, ...changes } = parsed.data;
    const outcome = await db.transaction(async (tx) => {
      // Verify space exists AND belongs to the URL venue (prevents cross-venue updates)
      const [stored] = await tx.select(PUBLIC_SPACE_COLUMNS).from(spaces)
        .where(and(eq(spaces.id, params.data.id), eq(spaces.venueId, params.data.venueId), isNull(spaces.deletedAt)))
        .limit(1)
        .for("no key update");
      if (stored === undefined) return { kind: "not_found" as const };
      const changed = changedSinceShown([
        {
          field: "name", told: changes.name !== undefined && expected?.name !== undefined,
          storedAsShown: stored.name === expected?.name, storedAsSent: stored.name === changes.name,
        },
        {
          field: "heightM", told: changes.heightM !== undefined && expected?.heightM !== undefined,
          storedAsShown: sameHeight(stored.heightM, expected?.heightM), storedAsSent: sameHeight(stored.heightM, changes.heightM),
        },
        {
          field: "floorPlanOutline", told: changes.floorPlanOutline !== undefined && expected?.floorPlanOutline !== undefined,
          storedAsShown: sameOutline(stored.floorPlanOutline, expected?.floorPlanOutline),
          storedAsSent: sameOutline(stored.floorPlanOutline, changes.floorPlanOutline),
        },
      ]);
      if (changed.length > 0) {
        return {
          kind: "changed" as const,
          details: { changed, name: stored.name, heightM: stored.heightM, floorPlanOutline: stored.floorPlanOutline },
        };
      }
      const [updated] = await tx.update(spaces)
        .set(updateData)
        .where(eq(spaces.id, params.data.id))
        .returning();
      return { kind: "saved" as const, updated };
    });

    if (outcome.kind === "not_found") return reply.status(404).send({ error: "Space not found", code: "NOT_FOUND" });
    if (outcome.kind === "changed") {
      return reply.status(409).send({
        error: "This room's details changed after you opened them. Nothing of yours has been saved.",
        code: "SPACE_CHANGED",
        details: outcome.details,
      });
    }
    return { data: outcome.updated };
  });

  // DELETE /venues/:venueId/spaces/:id — the venue's administration (canAdministerVenue), soft delete
  server.delete("/:id", { preHandler: [authenticate] }, async (request, reply) => {
    const params = SpaceIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid params", code: "VALIDATION_ERROR" });
    }

    if (!canAdministerVenue(request.user, params.data.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    // Deleting a room takes it off the Diary, with every booking in it. A
    // room still booked ahead is refused, and says what holds it
    // (services/booked-ahead.ts). The check and the delete share one
    // transaction under the room's row lock.
    const outcome = await db.transaction(async (tx) => {
      const [space] = await tx.select({ id: spaces.id, name: spaces.name }).from(spaces)
        .where(and(eq(spaces.id, params.data.id), eq(spaces.venueId, params.data.venueId), isNull(spaces.deletedAt)))
        .limit(1)
        .for("update");
      if (space === undefined) return { kind: "not_found" as const };
      const now = new Date();
      const ahead = await bookedAhead(tx, { spaceId: space.id }, now);
      if (ahead.bookings > 0 || ahead.phases > 0) return { kind: "booked" as const, name: space.name, ahead };
      await tx.update(spaces).set({ deletedAt: now, updatedAt: now }).where(eq(spaces.id, space.id));
      return { kind: "deleted" as const };
    });

    if (outcome.kind === "not_found") return reply.status(404).send({ error: "Space not found", code: "NOT_FOUND" });
    if (outcome.kind === "booked") {
      return reply.status(409).send({
        error: `${outcome.name} has ${bookedAheadWords(outcome.ahead)} still to come. Release or move them on the Diary before deleting the room.`,
        code: "ROOM_HAS_BOOKINGS",
        details: { bookings: outcome.ahead.bookings, phases: outcome.ahead.phases },
      });
    }
    return reply.status(204).send();
  });

  // POST /venues/:venueId/spaces/:id/restore — the venue's administrators.
  // A deleted room comes back as it was, with its layouts, loadouts and the
  // bookings it had; its address was never given to another room.
  server.post("/:id/restore", { preHandler: [authenticate] }, async (request, reply) => {
    const params = SpaceIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid params", code: "VALIDATION_ERROR" });
    }
    if (!canAdministerVenue(request.user, params.data.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
    const [restored] = await db.update(spaces)
      .set({ deletedAt: null, updatedAt: new Date() })
      .where(and(eq(spaces.id, params.data.id), eq(spaces.venueId, params.data.venueId), isNotNull(spaces.deletedAt)))
      .returning(PUBLIC_SPACE_COLUMNS);
    if (restored === undefined) {
      return reply.status(404).send({ error: "No deleted room with that id at this venue", code: "NOT_FOUND" });
    }
    return { data: restored };
  });
}
