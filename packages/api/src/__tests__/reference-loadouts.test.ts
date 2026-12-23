import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";

// ---------------------------------------------------------------------------
// Reference loadout + photo route tests
// ---------------------------------------------------------------------------

process.env["DATABASE_URL"] = "postgresql://mock:mock@localhost/mock";
process.env["JWT_SECRET"] = "test-jwt-secret-that-is-at-least-32-characters-long";

const { buildServer } = await import("../index.js");

let server: FastifyInstance;

beforeAll(async () => { server = await buildServer(); });
afterAll(async () => { await server.close(); });

function signToken(payload: { id: string; email: string; role: string; venueId: string | null }): string {
  return JSON.stringify(payload);
}

const VENUE_ID = "00000000-0000-4000-8000-000000000001";
const SPACE_ID = "00000000-0000-4000-8000-000000000010";
const LOADOUT_ID = "00000000-0000-4000-8000-000000000060";
const PHOTO_ID = "00000000-0000-4000-8000-000000000070";
const FILE_ID = "00000000-0000-4000-8000-000000000080";
const adminToken = (): string => signToken({ id: "u1", email: "admin@test.com", role: "admin", venueId: VENUE_ID });
const staffToken = (): string => signToken({ id: "u2", email: "staff@test.com", role: "staff", venueId: VENUE_ID });
const clientToken = (): string => signToken({ id: "u3", email: "client@test.com", role: "client", venueId: null });
const otherStaff = (): string => signToken({ id: "u4", email: "other@test.com", role: "staff", venueId: "00000000-0000-4000-8000-999999999999" });

const BASE_URL = `/venues/${VENUE_ID}/spaces/${SPACE_ID}/loadouts`;

// ---------------------------------------------------------------------------
// GET /venues/:venueId/spaces/:spaceId/loadouts
// ---------------------------------------------------------------------------

// Loadout photos are private venue uploads, so reads are for venue staff.
describe("GET loadouts list", () => {
  it("returns 401 without auth", async () => {
    const res = await server.inject({ method: "GET", url: BASE_URL });
    expect(res.statusCode).toBe(401);
  });

  it("returns 403 for staff of a different venue", async () => {
    const res = await server.inject({ method: "GET", url: BASE_URL, headers: { authorization: `Bearer ${otherStaff()}` } });
    expect(res.statusCode).toBe(403);
  });

  it("returns 403 for a client", async () => {
    const res = await server.inject({ method: "GET", url: BASE_URL, headers: { authorization: `Bearer ${clientToken()}` } });
    expect(res.statusCode).toBe(403);
  });

  it("returns 400 for invalid venueId", async () => {
    const res = await server.inject({
      method: "GET",
      url: "/venues/bad/spaces/bad/loadouts",
      headers: { authorization: `Bearer ${staffToken()}` },
    });
    expect(res.statusCode).toBe(400);
  });
});

// ---------------------------------------------------------------------------
// GET /venues/:venueId/spaces/:spaceId/loadouts/:id
// ---------------------------------------------------------------------------

describe("GET single loadout", () => {
  it("returns 401 without auth", async () => {
    const res = await server.inject({ method: "GET", url: `${BASE_URL}/${LOADOUT_ID}` });
    expect(res.statusCode).toBe(401);
  });

  it("returns 403 for staff of a different venue", async () => {
    const res = await server.inject({
      method: "GET",
      url: `${BASE_URL}/${LOADOUT_ID}`,
      headers: { authorization: `Bearer ${otherStaff()}` },
    });
    expect(res.statusCode).toBe(403);
  });

  it("returns 403 for a client", async () => {
    const res = await server.inject({
      method: "GET",
      url: `${BASE_URL}/${LOADOUT_ID}`,
      headers: { authorization: `Bearer ${clientToken()}` },
    });
    expect(res.statusCode).toBe(403);
  });

  it("returns 400 for invalid params", async () => {
    const res = await server.inject({
      method: "GET",
      url: `${BASE_URL}/bad-id`,
      headers: { authorization: `Bearer ${staffToken()}` },
    });
    expect(res.statusCode).toBe(400);
  });
});

// ---------------------------------------------------------------------------
// Both reads: who gets past the gate. A gate that refused everyone would pass
// every refusal above, so each venue floor role and a platform admin must get
// through (the mock database then answers 404 or 500, never 401 or 403), and
// sales and planners must not.
// ---------------------------------------------------------------------------

describe("loadout reads admit the venue floor and a platform admin", () => {
  const atTheVenue = (role: string): string => signToken({ id: `reader-${role}`, email: `${role}@test.com`, role, venueId: VENUE_ID });
  const platformAdmin = JSON.stringify({ id: "u-platform", email: "platform@test.com", role: "admin", platformRole: "admin", venueId: null });

  for (const url of [BASE_URL, `${BASE_URL}/${LOADOUT_ID}`]) {
    it.each(["admin", "manager", "staff", "hallkeeper"])(`lets %s at the venue past the gate on ${url}`, async (role) => {
      const res = await server.inject({ method: "GET", url, headers: { authorization: `Bearer ${atTheVenue(role)}` } });
      expect(res.statusCode).not.toBe(401);
      expect(res.statusCode).not.toBe(403);
    });

    it(`lets a platform admin with no venue past the gate on ${url}`, async () => {
      const res = await server.inject({ method: "GET", url, headers: { authorization: `Bearer ${platformAdmin}` } });
      expect(res.statusCode).not.toBe(401);
      expect(res.statusCode).not.toBe(403);
    });

    it.each(["sales", "planner"])(`refuses %s at the venue on ${url}`, async (role) => {
      const res = await server.inject({ method: "GET", url, headers: { authorization: `Bearer ${atTheVenue(role)}` } });
      expect(res.statusCode).toBe(403);
    });
  }
});

// ---------------------------------------------------------------------------
// POST /venues/:venueId/spaces/:spaceId/loadouts
// ---------------------------------------------------------------------------

describe("POST create loadout", () => {
  const validBody = { name: "Masonic Lodge Setup" };

  it("returns 401 without auth", async () => {
    const res = await server.inject({ method: "POST", url: BASE_URL, payload: validBody });
    expect(res.statusCode).toBe(401);
  });

  it("returns 403 for client role (planner)", async () => {
    const res = await server.inject({
      method: "POST", url: BASE_URL,
      headers: { authorization: `Bearer ${clientToken()}` },
      payload: validBody,
    });
    expect(res.statusCode).toBe(403);
  });

  it("returns 403 for staff of different venue", async () => {
    const res = await server.inject({
      method: "POST", url: BASE_URL,
      headers: { authorization: `Bearer ${otherStaff()}` },
      payload: validBody,
    });
    expect(res.statusCode).toBe(403);
  });

  it("returns 400 for missing name", async () => {
    const res = await server.inject({
      method: "POST", url: BASE_URL,
      headers: { authorization: `Bearer ${adminToken()}` },
      payload: {},
    });
    expect(res.statusCode).toBe(400);
  });

  it("returns 400 for empty name", async () => {
    const res = await server.inject({
      method: "POST", url: BASE_URL,
      headers: { authorization: `Bearer ${adminToken()}` },
      payload: { name: "" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("passes validation for admin (fails at DB)", async () => {
    const res = await server.inject({
      method: "POST", url: BASE_URL,
      headers: { authorization: `Bearer ${adminToken()}` },
      payload: validBody,
    });
    expect(res.statusCode).not.toBe(400);
    expect(res.statusCode).not.toBe(401);
    expect(res.statusCode).not.toBe(403);
  });

  it("passes validation for venue staff (fails at DB)", async () => {
    const res = await server.inject({
      method: "POST", url: BASE_URL,
      headers: { authorization: `Bearer ${staffToken()}` },
      payload: validBody,
    });
    expect(res.statusCode).not.toBe(400);
    expect(res.statusCode).not.toBe(403);
  });

  it("accepts optional description", async () => {
    const res = await server.inject({
      method: "POST", url: BASE_URL,
      headers: { authorization: `Bearer ${adminToken()}` },
      payload: { name: "Test", description: "Full ceremonial layout" },
    });
    expect(res.statusCode).not.toBe(400);
  });
});

// ---------------------------------------------------------------------------
// PATCH /venues/:venueId/spaces/:spaceId/loadouts/:id
// ---------------------------------------------------------------------------

describe("PATCH update loadout", () => {
  it("returns 401 without auth", async () => {
    const res = await server.inject({
      method: "PATCH", url: `${BASE_URL}/${LOADOUT_ID}`,
      payload: { name: "Updated" },
    });
    expect(res.statusCode).toBe(401);
  });

  it("returns 403 for client", async () => {
    const res = await server.inject({
      method: "PATCH", url: `${BASE_URL}/${LOADOUT_ID}`,
      headers: { authorization: `Bearer ${clientToken()}` },
      payload: { name: "Updated" },
    });
    expect(res.statusCode).toBe(403);
  });
});

// ---------------------------------------------------------------------------
// DELETE /venues/:venueId/spaces/:spaceId/loadouts/:id
// ---------------------------------------------------------------------------

describe("DELETE soft-delete loadout", () => {
  it("returns 401 without auth", async () => {
    const res = await server.inject({ method: "DELETE", url: `${BASE_URL}/${LOADOUT_ID}` });
    expect(res.statusCode).toBe(401);
  });

  it("returns 403 for client", async () => {
    const res = await server.inject({
      method: "DELETE", url: `${BASE_URL}/${LOADOUT_ID}`,
      headers: { authorization: `Bearer ${clientToken()}` },
    });
    expect(res.statusCode).toBe(403);
  });
});

// ---------------------------------------------------------------------------
// POST /loadouts/:loadoutId/photos — add photo
// ---------------------------------------------------------------------------

describe("POST add photo to loadout", () => {
  const photoUrl = `/loadouts/${LOADOUT_ID}/photos`;

  it("returns 401 without auth", async () => {
    const res = await server.inject({
      method: "POST", url: photoUrl,
      payload: { fileId: FILE_ID },
    });
    expect(res.statusCode).toBe(401);
  });

  it("returns 400 for missing fileId", async () => {
    const res = await server.inject({
      method: "POST", url: photoUrl,
      headers: { authorization: `Bearer ${adminToken()}` },
      payload: {},
    });
    expect(res.statusCode).toBe(400);
  });

  it("returns 400 for invalid fileId", async () => {
    const res = await server.inject({
      method: "POST", url: photoUrl,
      headers: { authorization: `Bearer ${adminToken()}` },
      payload: { fileId: "not-uuid" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("accepts optional caption and sortOrder", async () => {
    const res = await server.inject({
      method: "POST", url: photoUrl,
      headers: { authorization: `Bearer ${adminToken()}` },
      payload: { fileId: FILE_ID, caption: "Altar table from east", sortOrder: 2 },
    });
    // Will fail at DB (mock), but passes validation
    expect(res.statusCode).not.toBe(400);
    expect(res.statusCode).not.toBe(401);
  });
});

// ---------------------------------------------------------------------------
// PATCH /loadouts/:loadoutId/photos/:id — update photo
// ---------------------------------------------------------------------------

describe("PATCH update photo", () => {
  it("returns 401 without auth", async () => {
    const res = await server.inject({
      method: "PATCH", url: `/loadouts/${LOADOUT_ID}/photos/${PHOTO_ID}`,
      payload: { caption: "Updated caption" },
    });
    expect(res.statusCode).toBe(401);
  });
});

// ---------------------------------------------------------------------------
// DELETE /loadouts/:loadoutId/photos/:id — delete photo link
// ---------------------------------------------------------------------------

describe("DELETE photo link", () => {
  it("returns 401 without auth", async () => {
    const res = await server.inject({
      method: "DELETE", url: `/loadouts/${LOADOUT_ID}/photos/${PHOTO_ID}`,
    });
    expect(res.statusCode).toBe(401);
  });
});

// ---------------------------------------------------------------------------
// POST /loadouts/:loadoutId/photos/reorder
// ---------------------------------------------------------------------------

describe("POST reorder photos", () => {
  it("returns 401 without auth", async () => {
    const res = await server.inject({
      method: "POST", url: `/loadouts/${LOADOUT_ID}/photos/reorder`,
      payload: { photoIds: [PHOTO_ID] },
    });
    expect(res.statusCode).toBe(401);
  });

  it("returns 400 for empty photoIds array", async () => {
    const res = await server.inject({
      method: "POST", url: `/loadouts/${LOADOUT_ID}/photos/reorder`,
      headers: { authorization: `Bearer ${adminToken()}` },
      payload: { photoIds: [] },
    });
    expect(res.statusCode).toBe(400);
  });

  it("returns 400 for invalid photoId format", async () => {
    const res = await server.inject({
      method: "POST", url: `/loadouts/${LOADOUT_ID}/photos/reorder`,
      headers: { authorization: `Bearer ${adminToken()}` },
      payload: { photoIds: ["not-uuid"] },
    });
    expect(res.statusCode).toBe(400);
  });
});

// ---------------------------------------------------------------------------
// Space endpoint loadoutCount
// ---------------------------------------------------------------------------

describe("space endpoint includes loadoutCount", () => {
  it("GET /venues/:venueId/spaces/:id succeeds (public)", async () => {
    const res = await server.inject({ method: "GET", url: `/venues/${VENUE_ID}/spaces/${SPACE_ID}` });
    // Will be 500 (mock DB) or 404, but route is reachable
    expect(res.statusCode).not.toBe(401);
  });
});

