import { drizzle } from "drizzle-orm/node-postgres";
import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../db/client.js";
import * as schema from "../db/schema.js";
import { hallkeeperDaySheetRoutes } from "../routes/hallkeeper-day-sheet.js";

// ---------------------------------------------------------------------------
// Who may have a venue day's PDF, and what is refused before anything is read.
// The database here throws at any read, so an answer that is not a 500 was
// given without one. The day itself, against real rows, is proven in
// hallkeeper-day-postgres.test.ts.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";

const VENUE = "00000000-0000-4000-8000-0000000000a1";
const OTHER_VENUE = "00000000-0000-4000-8000-0000000000a2";
const PERSON = "00000000-0000-4000-8000-0000000000b1";
const DAY = `/hallkeeper/venues/${VENUE}/days/2026-10-24/sheet`;

function bearer(role: string, venueId: string | null, platformRole?: string): { authorization: string } {
  return { authorization: `Bearer ${JSON.stringify({ id: PERSON, email: `${PERSON}@gate.invalid`, role, venueId, ...(platformRole === undefined ? {} : { platformRole }) })}` };
}

/** Every read throws; or, given `rows`, answers them. */
function stubDb(rows?: readonly unknown[]): Database {
  const chain = { from: () => chain, leftJoin: () => chain, where: () => chain, limit: () => Promise.resolve(rows) };
  const select = () => {
    if (rows === undefined) throw new Error("the gate must answer before reading");
    return chain;
  };
  return Object.assign(drizzle.mock({ schema }), { select });
}

async function serverOn(db: Database): Promise<FastifyInstance> {
  const server = Fastify();
  await server.register(hallkeeperDaySheetRoutes, { db, prefix: "/hallkeeper" });
  await server.ready();
  return server;
}

describe("GET /hallkeeper/venues/:venueId/days/:date/sheet: the gate", () => {
  let server: FastifyInstance;
  beforeAll(async () => { server = await serverOn(stubDb()); });
  afterAll(async () => { await server.close(); });

  it("refuses a signed-out request, and sends no PDF", async () => {
    const response = await server.inject({ method: "GET", url: DAY });
    expect(response.statusCode).toBe(401);
    expect(response.headers["content-type"]).toContain("application/json");
    expect(response.json()).toMatchObject({ code: "UNAUTHORIZED" });
  });

  it.each([
    ["another venue's hallkeeper", bearer("hallkeeper", OTHER_VENUE)],
    ["another venue's manager", bearer("manager", OTHER_VENUE)],
    ["another venue's administrator", bearer("admin", OTHER_VENUE)],
    ["a hallkeeper of no venue", bearer("hallkeeper", null)],
    ["a client", bearer("client", null)],
    ["a planner", bearer("planner", null)],
    ["this venue's sales desk", bearer("sales", VENUE)],
    ["a caterer", bearer("caterer", VENUE)],
  ])("refuses %s before reading anything", async (_who, headers) => {
    const response = await server.inject({ method: "GET", url: DAY, headers });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: "Insufficient permissions", code: "FORBIDDEN" });
    expect(response.headers["cache-control"]).toBe("private, no-store");
  });

  it.each([
    ["a venue id that is not a UUID", "/hallkeeper/venues/nope/days/2026-10-24/sheet"],
    ["an impossible day", `/hallkeeper/venues/${VENUE}/days/2026-02-30/sheet`],
    ["a day in another shape", `/hallkeeper/venues/${VENUE}/days/24-10-2026/sheet`],
  ])("answers 400 for %s before reading anything", async (_case, url) => {
    const response = await server.inject({ method: "GET", url, headers: bearer("hallkeeper", VENUE) });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: "Invalid venue or day", code: "VALIDATION_ERROR" });
  });

  it("answers 404 with a code of its own to a platform admin for a venue that does not exist", async () => {
    const empty = await serverOn(stubDb([]));
    try {
      const response = await empty.inject({ method: "GET", url: DAY, headers: bearer("admin", null, "admin") });
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual({ error: "Venue not found", code: "VENUE_NOT_FOUND" });
    } finally {
      await empty.close();
    }
  });
});
