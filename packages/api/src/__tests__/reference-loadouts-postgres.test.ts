import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ReferenceLoadoutRowSchema } from "@omnitwin/types";
import * as schema from "../db/schema.js";
import { validateEnv } from "../env.js";
import { referenceLoadoutRoutes } from "../routes/reference-loadouts.js";
import { referencePhotoRoutes } from "../routes/reference-photos.js";

// ---------------------------------------------------------------------------
// The reference loadouts list on the migrated platform database. Its photo
// count and cover photo are correlated subqueries; an unqualified "id" inside
// them resolves to the subquery's own tables (reference_photos, files), which
// made every list request fail with "column reference id is ambiguous" in
// production (Sentry VENVIEWER-API-1) and counted the wrong rows. The list is
// read by the venue's staff, and counts only photos uploaded into the
// loadout's own scope (T-668; reference-loadouts-private-postgres.test.ts
// covers the refusals and the signing).
// ---------------------------------------------------------------------------

// The create and rename below authenticate with the test-mode bearer.
process.env["NODE_ENV"] = "test";
const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1" || parsed.port !== "55477"
    || parsed.pathname !== "/venviewer_platform_test" || parsed.search || parsed.hash) {
    throw new Error("Reference loadout tests require the explicit disposable platform database");
  }
}

const OUTLINE = [{ x: -10, y: -5 }, { x: 10, y: -5 }, { x: 10, y: 5 }, { x: -10, y: 5 }];
// The private-upload connection the routes sign with; nothing is fetched.
const ENV = validateEnv({
  DATABASE_URL: "postgresql://unused/unused",
  R2_ACCOUNT_ID: "publicaccount",
  R2_ACCESS_KEY_ID: "PUBLICACCESSKEY",
  R2_SECRET_ACCESS_KEY: "public-secret",
  R2_BUCKET_NAME: "omnitwin-uploads-test",
  R2_PUBLIC_URL: "https://pub-public-test.r2.dev",
  PRIVATE_UPLOADS_R2_ACCOUNT_ID: "privateaccount",
  PRIVATE_UPLOADS_R2_ACCESS_KEY_ID: "PRIVATEACCESSKEY",
  PRIVATE_UPLOADS_R2_SECRET_ACCESS_KEY: "private-secret",
  PRIVATE_UPLOADS_R2_BUCKET: "omnitwin-private-uploads-test",
});

interface ListedLoadout { readonly name: string; readonly photoCount: number; readonly coverFileKey: string | null }

describe.skipIf(target === undefined)("reference loadouts list through the real route and PostgreSQL", () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let server: FastifyInstance;

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    pool = new Pool({ connectionString: target, application_name: `reference_loadouts_${randomUUID()}` });
    expect((await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name).toBe("venviewer_platform_test");
    db = drizzle(pool, { schema });
    server = Fastify();
    await server.register(referenceLoadoutRoutes, { db, env: ENV, prefix: "/venues/:venueId/spaces/:spaceId/loadouts" });
    await server.register(referencePhotoRoutes, { db, prefix: "/loadouts/:loadoutId/photos" });
    await server.ready();
  });

  afterAll(async () => {
    if (server !== undefined) await server.close();
    if (pool !== undefined) await pool.end();
  });

  async function seedRoom(): Promise<{ venueId: string; spaceId: string; otherSpaceId: string; userId: string }> {
    const venueId = randomUUID();
    const spaceId = randomUUID();
    const otherSpaceId = randomUUID();
    const userId = randomUUID();
    await db.insert(schema.venues).values({ id: venueId, name: "TEST ONLY loadouts", slug: `loadouts-${venueId}`, address: "Disposable fixture" });
    await db.insert(schema.spaces).values([spaceId, otherSpaceId].map((id, index) => ({
      id, venueId, name: `Room ${String(index)}`, slug: `room-${id}`, widthM: "20", lengthM: "10", heightM: "6",
      floorPlanOutline: OUTLINE, sortOrder: index,
    })));
    await db.insert(schema.users).values({ id: userId, email: `${userId}@loadouts.invalid`, name: "Fixture", role: "staff", venueId });
    return { venueId, spaceId, otherSpaceId, userId };
  }

  function staffHeaders(userId: string, venueId: string): { authorization: string } {
    return { authorization: `Bearer ${JSON.stringify({ id: userId, email: `${userId}@loadouts.invalid`, name: "Fixture", role: "staff", venueId })}` };
  }

  async function addPhoto(venueId: string, loadoutId: string, userId: string, sortOrder: number): Promise<string> {
    const fileKey = `private/venues/${venueId}/loadouts/${loadoutId}/${randomUUID()}.jpg`;
    const [file] = await db.insert(schema.files).values({
      fileKey, filename: "setup.jpg", contentType: "image/jpeg", context: "loadout", contextId: loadoutId, uploadedBy: userId,
    }).returning({ id: schema.files.id });
    if (file === undefined) throw new Error("File fixture was not inserted");
    await db.insert(schema.referencePhotos).values({ loadoutId, fileId: file.id, sortOrder });
    return fileKey;
  }

  it("answers a create and a rename with the row the web's own schema reads (dash-ops-4)", async () => {
    const { venueId, spaceId, userId } = await seedRoom();
    const headers = { authorization: `Bearer ${JSON.stringify({ id: userId, email: `${userId}@loadouts.invalid`, name: "Fixture", role: "staff", venueId })}` };
    const created = await server.inject({ method: "POST", url: `/venues/${venueId}/spaces/${spaceId}/loadouts`, headers, payload: { name: "Wedding reset" } });
    expect(created.statusCode, created.body).toBe(201);
    const row = ReferenceLoadoutRowSchema.parse(created.json<{ data: unknown }>().data);
    expect(row).toMatchObject({ spaceId, venueId, name: "Wedding reset", description: null });

    const renamed = await server.inject({ method: "PATCH", url: `/venues/${venueId}/spaces/${spaceId}/loadouts/${row.id}`, headers, payload: { name: "Dinner reset" } });
    expect(renamed.statusCode, renamed.body).toBe(200);
    expect(ReferenceLoadoutRowSchema.parse(renamed.json<{ data: unknown }>().data)).toMatchObject({ id: row.id, name: "Dinner reset" });
  });

  // The page makes the id: an answer that was lost is asked for again with the same press.
  it("answers the same press again with the loadout it made, once, also when both arrive at once", async () => {
    const { venueId, spaceId, otherSpaceId, userId } = await seedRoom();
    const headers = staffHeaders(userId, venueId);
    const send = (id: string, room = spaceId, venue = { id: venueId, headers }, name = "Wedding reset") =>
      server.inject({ method: "POST", url: `/venues/${venue.id}/spaces/${room}/loadouts`, headers: venue.headers, payload: { id, name, description: "Top table by the door" } });
    const id = randomUUID();
    const both = await Promise.all([send(id), send(id)]);
    expect(both.map(({ statusCode }) => statusCode).sort()).toEqual([200, 201]);
    for (const answer of both) expect(ReferenceLoadoutRowSchema.parse(answer.json<{ data: unknown }>().data)).toMatchObject({ id, name: "Wedding reset", description: "Top table by the door" });

    // As it stands now, when a colleague has changed it since.
    expect((await server.inject({ method: "PATCH", url: `/venues/${venueId}/spaces/${spaceId}/loadouts/${id}`, headers, payload: { description: "Top table by the windows" } })).statusCode).toBe(200);
    const again = await send(id);
    expect(again.statusCode, again.body).toBe(200);
    expect(again.json<{ data: { description: string } }>().data.description).toBe("Top table by the windows");
    expect(await db.select({ id: schema.referenceLoadouts.id }).from(schema.referenceLoadouts).where(eq(schema.referenceLoadouts.venueId, venueId))).toEqual([{ id }]);

    // Another room's, and another venue's, is refused and says nothing of the one there is.
    const elsewhere = await seedRoom();
    const refused = [await send(id, otherSpaceId), await send(id, elsewhere.spaceId, { id: elsewhere.venueId, headers: staffHeaders(elsewhere.userId, elsewhere.venueId) })];
    for (const answer of refused) {
      expect(answer.statusCode).toBe(409);
      expect(answer.json()).toEqual({ error: "This loadout could not be made. Try again.", code: "LOADOUT_ID_TAKEN" });
    }

    // Deleted since: it does not come back without a word.
    expect((await server.inject({ method: "DELETE", url: `/venues/${venueId}/spaces/${spaceId}/loadouts/${id}`, headers })).statusCode).toBeLessThan(300);
    const gone = await send(id);
    expect(gone.statusCode).toBe(409);
    expect(gone.json()).toEqual({ error: "This loadout was made, and has been deleted since. Create makes it again.", code: "LOADOUT_DELETED" });
  });

  it("refuses an id that is not one before anything is made", async () => {
    const { venueId, spaceId, userId } = await seedRoom();
    for (const id of ["wedding-reset", ""]) {
      const answer = await server.inject({
        method: "POST", url: `/venues/${venueId}/spaces/${spaceId}/loadouts`, headers: staffHeaders(userId, venueId), payload: { id, name: "Wedding reset" },
      });
      expect(answer.statusCode, answer.body).toBe(400);
      expect(answer.json<{ code: string }>().code).toBe("VALIDATION_ERROR");
    }
    expect(await db.select({ id: schema.referenceLoadouts.id }).from(schema.referenceLoadouts).where(eq(schema.referenceLoadouts.venueId, venueId))).toEqual([]);
  });

  it("lists each loadout in the room with its own photo count and first photo as cover", async () => {
    const { venueId, spaceId, otherSpaceId, userId } = await seedRoom();
    const loadout = (name: string, minutes: number, space = spaceId, deletedAt: Date | null = null) => ({
      id: randomUUID(), venueId, spaceId: space, name, createdBy: userId, deletedAt,
      createdAt: new Date(Date.UTC(2026, 9, 26, 9, minutes)),
    });
    const dinner = loadout("Dinner rounds", 0);
    const theatre = loadout("Theatre", 1);
    const elsewhere = loadout("Other room", 2, otherSpaceId);
    const removed = loadout("Removed", 3, spaceId, new Date());
    await db.insert(schema.referenceLoadouts).values([dinner, theatre, elsewhere, removed]);
    await addPhoto(venueId, dinner.id, userId, 1);
    const cover = await addPhoto(venueId, dinner.id, userId, 0);
    await addPhoto(venueId, elsewhere.id, userId, 0);

    const url = `/venues/${venueId}/spaces/${spaceId}/loadouts`;
    // Loadout photos are private venue uploads: an anonymous read gets no key.
    const anonymous = await server.inject({ method: "GET", url });
    expect(anonymous.statusCode).toBe(401);
    expect(anonymous.body).not.toContain(cover);

    const response = await server.inject({ method: "GET", url, headers: staffHeaders(userId, venueId) });

    expect(response.statusCode).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    const listed = response.json<{ data: ListedLoadout[] }>().data
      .map(({ name, photoCount, coverFileKey }) => ({ name, photoCount, coverFileKey }));
    expect(listed).toEqual([
      { name: "Dinner rounds", photoCount: 2, coverFileKey: cover },
      { name: "Theatre", photoCount: 0, coverFileKey: null },
    ]);
  });

  // Release audit, contract-a-2. Every photo write answered with the bare
  // reference_photos row, which has no file key, name or type. The web reads a
  // photo with those (it draws the picture from the key), so each successful
  // link, caption and reorder was reported as a failure, and a retry linked the
  // same photo twice.
  it("gives photos added at once a place each, and one cover", async () => {
    const { venueId, spaceId, userId } = await seedRoom();
    const loadoutId = randomUUID();
    await db.insert(schema.referenceLoadouts).values({ id: loadoutId, venueId, spaceId, name: "TEST ONLY photos at once", createdBy: userId });
    const added = await Promise.all(Array.from({ length: 6 }, async (_, n) => {
      const [file] = await db.insert(schema.files).values({
        fileKey: `private/venues/${venueId}/loadouts/${loadoutId}/${randomUUID()}.jpg`, filename: `photo-${String(n)}.jpg`, contentType: "image/jpeg", context: "loadout", contextId: loadoutId, uploadedBy: userId,
      }).returning({ id: schema.files.id });
      if (file === undefined) throw new Error("File fixture was not inserted");
      return file.id;
    }));
    // Someone else holds the loadout until all six are waiting for it, so they overlap.
    const holder = await pool.connect();
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT id FROM reference_loadouts WHERE id = $1 FOR UPDATE", [loadoutId]);
      const answers = added.map((fileId) => server.inject({ method: "POST", url: `/loadouts/${loadoutId}/photos`, headers: staffHeaders(userId, venueId), payload: { fileId } }));
      await new Promise((resolve) => { setTimeout(resolve, 300); });
      await holder.query("COMMIT");
      expect((await Promise.all(answers)).map((answer) => answer.statusCode)).toEqual([201, 201, 201, 201, 201, 201]);
    } finally {
      holder.release();
    }
    const places = (await pool.query<{ sort_order: number }>("SELECT sort_order FROM reference_photos WHERE loadout_id = $1 ORDER BY sort_order", [loadoutId])).rows.map((row) => row.sort_order);
    expect(places).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it("shows the earlier first, in the list and in the loadout, where two photos already share a place", async () => {
    const { venueId, spaceId, userId } = await seedRoom();
    const loadoutId = randomUUID();
    await db.insert(schema.referenceLoadouts).values({ id: loadoutId, venueId, spaceId, name: "TEST ONLY shared place", createdBy: userId });
    const keys = [await addPhoto(venueId, loadoutId, userId, 0), await addPhoto(venueId, loadoutId, userId, 0)];
    // The one linked second is dated first.
    await pool.query("UPDATE reference_photos SET created_at = now() - interval '1 hour' WHERE file_id = (SELECT id FROM files WHERE file_key = $1)", [keys[1]]);
    const listed = await server.inject({ method: "GET", url: `/venues/${venueId}/spaces/${spaceId}/loadouts`, headers: staffHeaders(userId, venueId) });
    expect(listed.json<{ data: ListedLoadout[] }>().data[0]?.coverFileKey).toBe(keys[1]);
    const detail = await server.inject({ method: "GET", url: `/venues/${venueId}/spaces/${spaceId}/loadouts/${loadoutId}`, headers: staffHeaders(userId, venueId) });
    expect(detail.json<{ data: { photos: { fileKey: string }[] } }>().data.photos.map((photo) => photo.fileKey)).toEqual([keys[1], keys[0]]);
  });

  // The web says "Done" beside a photo once it is on the loadout, and sends the same upload again when the answer never
  // came. Every upload is a file of its own, so the same file twice is always the same press answered late.
  it("answers an upload sent again with the photo it already is, once on the loadout, also when both are sent at once", async () => {
    const { venueId, spaceId, userId } = await seedRoom();
    const loadoutId = randomUUID();
    await db.insert(schema.referenceLoadouts).values({ id: loadoutId, venueId, spaceId, name: "TEST ONLY photo sent again", createdBy: userId });
    const uploaded = async (filename: string): Promise<string> => {
      const [file] = await db.insert(schema.files).values({
        fileKey: `private/venues/${venueId}/loadouts/${loadoutId}/${randomUUID()}.jpg`, filename, contentType: "image/jpeg", context: "loadout", contextId: loadoutId, uploadedBy: userId,
      }).returning({ id: schema.files.id });
      if (file === undefined) throw new Error("File fixture was not inserted");
      return file.id;
    };
    const [door, stage] = [await uploaded("door.jpg"), await uploaded("stage.jpg")];
    const add = (fileId: string) => server.inject({ method: "POST", url: `/loadouts/${loadoutId}/photos`, headers: staffHeaders(userId, venueId), payload: { fileId } });
    const standing = async (): Promise<string[]> => (await pool.query<{ file_id: string }>("SELECT file_id FROM reference_photos WHERE loadout_id = $1 ORDER BY sort_order", [loadoutId])).rows.map((one) => one.file_id);

    const first = await add(door);
    expect(first.statusCode, first.body).toBe(201);
    const captioned = await server.inject({ method: "PATCH", url: `/loadouts/${loadoutId}/photos/${first.json<{ data: { id: string } }>().data.id}`, headers: staffHeaders(userId, venueId), payload: { caption: "From the door" } });
    expect(captioned.statusCode, captioned.body).toBe(200);
    const again = await add(door);
    expect(again.statusCode, again.body).toBe(200);
    // The photo as it stands now, the caption given it since included.
    expect(again.json<{ data: unknown }>().data).toEqual(captioned.json<{ data: unknown }>().data);
    expect(await standing()).toEqual([door]);

    const both = await Promise.all([add(stage), add(stage)]);
    expect(both.map((one) => one.statusCode).sort()).toEqual([200, 201]);
    expect(new Set(both.map((one) => one.json<{ data: { id: string } }>().data.id)).size).toBe(1);
    expect(await standing()).toEqual([door, stage]);

    // Taken off and given again, it is added again.
    const taken = await server.inject({ method: "DELETE", url: `/loadouts/${loadoutId}/photos/${first.json<{ data: { id: string } }>().data.id}`, headers: staffHeaders(userId, venueId) });
    expect(taken.statusCode, taken.body).toBeLessThan(300);
    expect((await add(door)).statusCode).toBe(201);
    expect(await standing()).toEqual([stage, door]);
  });

  it("answers each photo write with the photo as the detail read gives it, its file's key, name and type included (contract-a-2)", async () => {
    const { venueId, spaceId, userId } = await seedRoom();
    const headers = { authorization: `Bearer ${JSON.stringify({ id: userId, email: `${userId}@loadouts.invalid`, name: "Fixture", role: "staff", venueId })}` };
    const loadoutId = randomUUID();
    await db.insert(schema.referenceLoadouts).values({ id: loadoutId, venueId, spaceId, name: "TEST ONLY photo contract", createdBy: userId });
    /** A photo as the browser's upload leaves it: a files row in this loadout's scope, not yet linked. */
    const uploaded = async (filename: string): Promise<{ id: string; fileKey: string }> => {
      const fileKey = `private/venues/${venueId}/loadouts/${loadoutId}/${randomUUID()}.jpg`;
      const [file] = await db.insert(schema.files).values({
        fileKey, filename, contentType: "image/jpeg", context: "loadout", contextId: loadoutId, uploadedBy: userId,
      }).returning({ id: schema.files.id });
      if (file === undefined) throw new Error("File fixture was not inserted");
      return { id: file.id, fileKey };
    };
    const wide = await uploaded("wide.jpg");
    const close = await uploaded("close.jpg");
    const asRead = (file: { id: string; fileKey: string }, filename: string, caption: string | null, sortOrder: number): Record<string, unknown> =>
      ({ id: expect.any(String) as unknown, fileId: file.id, caption, sortOrder, fileKey: file.fileKey, filename, contentType: "image/jpeg" });

    const linked = await server.inject({ method: "POST", url: `/loadouts/${loadoutId}/photos`, headers, payload: { fileId: wide.id, caption: "From the door" } });
    expect(linked.statusCode, linked.body).toBe(201);
    const first = linked.json<{ data: { id: string } }>().data;
    expect(first).toEqual(asRead(wide, "wide.jpg", "From the door", 0));

    const second = await server.inject({ method: "POST", url: `/loadouts/${loadoutId}/photos`, headers, payload: { fileId: close.id } });
    expect(second.statusCode, second.body).toBe(201);
    const secondPhoto = second.json<{ data: { id: string } }>().data;
    expect(secondPhoto).toEqual(asRead(close, "close.jpg", null, 1));

    const captioned = await server.inject({ method: "PATCH", url: `/loadouts/${loadoutId}/photos/${first.id}`, headers, payload: { caption: "From the stage" } });
    expect(captioned.statusCode, captioned.body).toBe(200);
    expect(captioned.json<{ data: unknown }>().data).toEqual({ ...asRead(wide, "wide.jpg", "From the stage", 0), id: first.id });

    const reordered = await server.inject({ method: "POST", url: `/loadouts/${loadoutId}/photos/reorder`, headers, payload: { photoIds: [secondPhoto.id, first.id] } });
    expect(reordered.statusCode, reordered.body).toBe(200);
    const inOrder = reordered.json<{ data: unknown[] }>().data;
    expect(inOrder).toEqual([
      { ...asRead(close, "close.jpg", null, 0), id: secondPhoto.id },
      { ...asRead(wide, "wide.jpg", "From the stage", 1), id: first.id },
    ]);

    // Exactly what opening the loadout then reads, with each photo's
    // five-minute signed read URL beside it (T-668).
    const detail = await server.inject({ method: "GET", url: `/venues/${venueId}/spaces/${spaceId}/loadouts/${loadoutId}`, headers });
    expect(detail.statusCode, detail.body).toBe(200);
    expect(detail.headers["cache-control"]).toBe("private, no-store");
    expect(detail.json<{ data: { photos: unknown[] } }>().data.photos).toEqual([
      { ...asRead(close, "close.jpg", null, 0), id: secondPhoto.id, readUrl: expect.stringContaining(close.fileKey) as unknown },
      { ...asRead(wide, "wide.jpg", "From the stage", 1), id: first.id, readUrl: expect.stringContaining(wide.fileKey) as unknown },
    ]);
  });
});
