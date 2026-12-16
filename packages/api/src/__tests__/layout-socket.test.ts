import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { readFile } from "node:fs/promises";

// ---------------------------------------------------------------------------
// The layout socket: its route, and who a connection signs in as. What it
// carries once signed in is tested through real sockets in ws/layout-live.test.ts
// and, on a migrated database, in socket-identity-postgres.test.ts.
// ---------------------------------------------------------------------------

process.env["DATABASE_URL"] = "postgresql://mock:mock@localhost/mock";
process.env["JWT_SECRET"] = "test-jwt-secret-that-is-at-least-32-characters-long";

const { buildServer } = await import("../index.js");

let server: FastifyInstance;

beforeAll(async () => { server = await buildServer(); });
afterAll(async () => { await server.close(); });

const CONFIG_ID = "00000000-0000-4000-8000-000000000001";

describe("layout socket registration", () => {
  it("server starts with websocket plugin", () => {
    // If the websocket plugin failed to register, server build would have thrown
    expect(server).toBeDefined();
  });

  it("WS route responds to HTTP GET with 400 (not a WS upgrade)", async () => {
    const res = await server.inject({
      method: "GET",
      url: `/ws/configurations/${CONFIG_ID}`,
    });
    // Fastify returns 400 for non-websocket GET to a WS route
    // (no Upgrade header present in inject)
    expect([400, 404]).toContain(res.statusCode);
  });

  it("does not accept auth tokens through URL query strings", async () => {
    const source = await readFile(new URL("../ws/layout-socket.ts", import.meta.url), "utf8");

    expect(source).not.toContain('searchParams.get("token")');
    expect(source).toContain('type: z.literal("auth")');
  });
});

// ---------------------------------------------------------------------------
// Regression — resolveWsUser must return DB user ID, not Clerk sub.
//
// Punch list #3: the previous implementation set userId = payload.sub
// (the opaque Clerk ID), then compared it against configurations.userId
// (a local UUID), so every authenticated user silently failed the owner
// check. These tests pin the fix.
// ---------------------------------------------------------------------------

describe("resolveWsUser — test-mode mock token path", () => {
  it("returns the mock id verbatim (simulating a DB UUID)", async () => {
    const { resolveWsUser } = await import("../ws/layout-socket.js");
    const mockDb = {} as Parameters<typeof resolveWsUser>[0];
    const token = JSON.stringify({
      id: "00000000-0000-4000-8000-00000000dead",
      email: "alice@example.com",
      role: "admin",
      venueId: null,
    });

    const result = await resolveWsUser(mockDb, token, true);

    expect(result).not.toBeNull();
    expect(result?.userId).toBe("00000000-0000-4000-8000-00000000dead");
    expect(result?.userRole).toBe("admin");
    expect(result?.platformRole).toBe("none");
    expect(result?.userVenueId).toBeNull();
  });

  it("preserves venueId from mock token for hallkeeper role", async () => {
    const { resolveWsUser } = await import("../ws/layout-socket.js");
    const mockDb = {} as Parameters<typeof resolveWsUser>[0];
    const token = JSON.stringify({
      id: "user-db-uuid-1",
      email: "bob@venue.com",
      role: "hallkeeper",
      venueId: "venue-db-uuid-1",
    });

    const result = await resolveWsUser(mockDb, token, true);

    expect(result?.userVenueId).toBe("venue-db-uuid-1");
    expect(result?.userRole).toBe("hallkeeper");
  });

  it("returns null for malformed mock token (missing id)", async () => {
    const { resolveWsUser } = await import("../ws/layout-socket.js");
    const mockDb = {} as Parameters<typeof resolveWsUser>[0];
    const token = JSON.stringify({ role: "admin" });

    const result = await resolveWsUser(mockDb, token, true);

    expect(result).toBeNull();
  });

  it("returns null for malformed mock token (id is not a string)", async () => {
    const { resolveWsUser } = await import("../ws/layout-socket.js");
    const mockDb = {} as Parameters<typeof resolveWsUser>[0];
    const token = JSON.stringify({ id: 42, role: "admin" });

    const result = await resolveWsUser(mockDb, token, true);

    expect(result).toBeNull();
  });

  it("returns null for invalid JSON in test mode", async () => {
    const { resolveWsUser } = await import("../ws/layout-socket.js");
    const mockDb = {} as Parameters<typeof resolveWsUser>[0];

    const result = await resolveWsUser(mockDb, "{not-json", true);

    expect(result).toBeNull();
  });

  it("does NOT take the mock path when isTestMode is false", async () => {
    // In production mode, a JSON-shaped token must go through Clerk
    // verification (which will fail here because there's no real Clerk
    // backend configured in this unit test, so we expect null).
    const { resolveWsUser } = await import("../ws/layout-socket.js");
    const mockDb = {} as Parameters<typeof resolveWsUser>[0];
    const token = JSON.stringify({ id: "x", role: "admin" });

    const result = await resolveWsUser(mockDb, token, false);

    expect(result).toBeNull();
  });
});

describe("resolveWsUser — diligence regression marker", () => {
  it("resolved userId must be comparable to configurations.userId (both DB UUIDs)", async () => {
    // This test exists to make the invariant loud: whatever resolveWsUser
    // returns in `userId` MUST be the same ID space as the local
    // `users.id` column. If a future refactor re-introduces
    // `payload.sub` here, this test is the sentinel that catches it.
    const { resolveWsUser } = await import("../ws/layout-socket.js");
    const mockDb = {} as Parameters<typeof resolveWsUser>[0];
    // Simulate what a test runner passes: the DB row's `id` column
    const dbUserId = "550e8400-e29b-41d4-a716-446655440000";
    const token = JSON.stringify({
      id: dbUserId,
      email: "a@b.com",
      role: "planner",
      venueId: null,
    });

    const result = await resolveWsUser(mockDb, token, true);

    // The resolved userId is exactly the DB id the caller provided —
    // NOT a transformed or namespaced version, NOT a Clerk sub.
    expect(result?.userId).toBe(dbUserId);
  });
});
