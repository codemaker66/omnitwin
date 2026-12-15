import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "../db/client.js";
import * as schema from "../db/schema.js";
import { configurationRoutes } from "../routes/configurations.js";
import { placedObjectRoutes } from "../routes/placed-objects.js";
import { publicConfigRoutes } from "../routes/public-configs.js";

// The batch the planner sends (written by the step before), stored through the
// real routes in the job's own PostgreSQL: once by a signed-in planner, once
// by the browser that made a guest plan. What each route answers, and what
// each read then gives back, is written for the step after, which holds it
// against what was sent.

vi.mock("../services/email.js", () => ({ sendEmailAsync: vi.fn() }));

const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
const out = process.env["LAB_OUT"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1" || parsed.port !== "55477"
    || parsed.pathname !== "/venviewer_platform_test") {
    throw new Error("This probe runs only against the job's own disposable database");
  }
}

interface Sent { readonly batch: readonly { readonly assetDefinitionId: string }[] }

describe.skipIf(target === undefined || out === undefined)("a planner's batch stored in PostgreSQL and read back", () => {
  let pool: Pool;
  let db: Database;
  let server: FastifyInstance;
  const venueId = randomUUID();
  const spaceId = randomUUID();
  const ownerId = randomUUID();
  const sent = JSON.parse(readFileSync(`${out ?? "."}/notes/roundtrip-sent.json`, "utf8")) as Sent;

  const signedIn = { authorization: `Bearer ${JSON.stringify({ id: ownerId, email: `roundtrip-owner-${ownerId}`,
    role: "planner", platformRole: "none", venueId: null })}` };

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    pool = new Pool({ connectionString: target, application_name: `roundtrip_${randomUUID()}`, max: 4 });
    db = drizzle(pool, { schema });
    await db.insert(schema.venues).values({ id: venueId, name: "TEST ONLY roundtrip venue", slug: venueId, address: "Disposable fixture" });
    await db.insert(schema.spaces).values({ id: spaceId, venueId, name: "Room", slug: "room", widthM: "60", lengthM: "60", heightM: "6",
      floorPlanOutline: [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 60 }, { x: 0, y: 60 }] });
    await db.insert(schema.users).values({ id: ownerId, name: "TEST ONLY roundtrip owner", email: `roundtrip-owner-${ownerId}`, role: "planner" });
    const assets = [...new Set(sent.batch.map((entry) => entry.assetDefinitionId))];
    await db.insert(schema.assetDefinitions)
      .values(assets.map((id) => ({ id, name: "TEST ONLY roundtrip piece", category: "table", widthM: "0.5", depthM: "0.5", heightM: "0.75" })))
      .onConflictDoNothing();
    server = Fastify();
    await server.register(configurationRoutes, { db, prefix: "/configurations" });
    await server.register(placedObjectRoutes, { db, prefix: "/configurations/:configId/objects" });
    await server.register(publicConfigRoutes, { db, prefix: "/public" });
    await server.ready();
  }, 60_000);

  afterAll(async () => {
    await server?.close();
    await pool?.end();
  });

  it("answers and reads back every piece, through the signed-in routes and a guest plan's", async () => {
    const configId = randomUUID();
    await db.insert(schema.configurations).values({ id: configId, spaceId, venueId, name: "TEST ONLY roundtrip layout",
      layoutStyle: "dinner-banquet", userId: ownerId, isPublicPreview: false });
    const saved = await server.inject({ method: "POST", url: `/configurations/${configId}/objects/batch`, headers: signedIn,
      payload: { expectedRevision: 1, objects: sent.batch } });
    expect(saved.statusCode, saved.body.slice(0, 400)).toBe(200);
    const read = await server.inject({ method: "GET", url: `/configurations/${configId}`, headers: signedIn });
    expect(read.statusCode, read.body.slice(0, 400)).toBe(200);

    const made = await server.inject({ method: "POST", url: "/public/configurations", payload: { spaceId, name: "TEST ONLY roundtrip guest plan" } });
    expect(made.statusCode, made.body.slice(0, 400)).toBe(201);
    const plan = made.json<{ data: { id: string; revision: number; claimSecret: string } }>().data;
    const asMaker = { "x-plan-claim-secret": plan.claimSecret };
    const guestSaved = await server.inject({ method: "POST", url: `/public/configurations/${plan.id}/objects/batch`, headers: asMaker,
      payload: { expectedRevision: plan.revision, objects: sent.batch, notesIncluded: true } });
    expect(guestSaved.statusCode, guestSaved.body.slice(0, 400)).toBe(200);
    const guestRead = await server.inject({ method: "GET", url: `/public/configurations/${plan.id}`, headers: asMaker });
    expect(guestRead.statusCode, guestRead.body.slice(0, 400)).toBe(200);

    const objects = (body: string): unknown => (JSON.parse(body) as { data: { objects: unknown } }).data.objects;
    writeFileSync(`${out ?? "."}/notes/roundtrip-stored.json`, JSON.stringify({
      signedIn: { answer: objects(saved.body), read: objects(read.body) },
      guest: { answer: objects(guestSaved.body), read: objects(guestRead.body) },
    }));
  }, 120_000);
});
