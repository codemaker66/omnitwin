import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";

// ---------------------------------------------------------------------------
// Configuration route tests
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
const adminToken = (): string => signToken({ id: "u1", email: "admin@test.com", role: "admin", venueId: VENUE_ID });
const clientToken = (): string => signToken({ id: "u3", email: "client@test.com", role: "client", venueId: null });

// ---------------------------------------------------------------------------
// GET /configurations
// ---------------------------------------------------------------------------

describe("GET /configurations", () => {
  it("returns 401 without auth", async () => {
    const res = await server.inject({ method: "GET", url: "/configurations" });
    expect(res.statusCode).toBe(401);
  });

  it("accepts auth and attempts DB query", async () => {
    const res = await server.inject({
      method: "GET",
      url: "/configurations",
      headers: { authorization: `Bearer ${adminToken()}` },
    });
    // Should not be 401/403 — will be 500 (mock DB)
    expect(res.statusCode).not.toBe(401);
    expect(res.statusCode).not.toBe(403);
  });
});

// ---------------------------------------------------------------------------
// GET /configurations/:id
// ---------------------------------------------------------------------------

describe("GET /configurations/:id", () => {
  it("returns 401 without auth", async () => {
    const res = await server.inject({
      method: "GET",
      url: "/configurations/00000000-0000-4000-8000-000000000001",
    });
    expect(res.statusCode).toBe(401);
  });

  it("returns 400 for invalid UUID", async () => {
    const res = await server.inject({
      method: "GET",
      url: "/configurations/bad-id",
      headers: { authorization: `Bearer ${adminToken()}` },
    });
    expect(res.statusCode).toBe(400);
  });
});

// ---------------------------------------------------------------------------
// POST /configurations
// ---------------------------------------------------------------------------

describe("POST /configurations", () => {
  const validBody = {
    spaceId: SPACE_ID,
    venueId: VENUE_ID,
    name: "Wedding Layout",
    layoutStyle: "ceremony",
  };

  it("returns 401 without auth", async () => {
    const res = await server.inject({
      method: "POST",
      url: "/configurations",
      payload: validBody,
    });
    expect(res.statusCode).toBe(401);
  });

  it("returns 400 for missing name", async () => {
    const res = await server.inject({
      method: "POST",
      url: "/configurations",
      headers: { authorization: `Bearer ${adminToken()}` },
      payload: { spaceId: SPACE_ID, venueId: VENUE_ID, layoutStyle: "ceremony" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("returns 400 for invalid layoutStyle", async () => {
    const res = await server.inject({
      method: "POST",
      url: "/configurations",
      headers: { authorization: `Bearer ${adminToken()}` },
      payload: { ...validBody, layoutStyle: "invalid-style" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("passes validation for authenticated user (fails at DB)", async () => {
    const res = await server.inject({
      method: "POST",
      url: "/configurations",
      headers: { authorization: `Bearer ${clientToken()}` },
      payload: validBody,
    });
    // Client can create configs — passes auth and validation
    expect(res.statusCode).not.toBe(400);
    expect(res.statusCode).not.toBe(401);
  });

  it("validates all 8 layout styles", async () => {
    // Source-of-truth values from `@omnitwin/types/LayoutStyleSchema`. Punch
    // list #13: this fixture previously hard-coded camelCase variants
    // (`dinnerRounds`, `dinnerBanquet`) which silently disagreed with the
    // shared types package and broke the solver at runtime.
    const styles = ["ceremony", "dinner-rounds", "dinner-banquet", "theatre", "boardroom", "cabaret", "cocktail", "custom"];
    for (const style of styles) {
      const res = await server.inject({
        method: "POST",
        url: "/configurations",
        headers: { authorization: `Bearer ${adminToken()}` },
        payload: { ...validBody, layoutStyle: style },
      });
      expect(res.statusCode).not.toBe(400);
    }
  });
});

// ---------------------------------------------------------------------------
// PATCH /configurations/:id
// ---------------------------------------------------------------------------

describe("PATCH /configurations/:id", () => {
  it("returns 401 without auth", async () => {
    const res = await server.inject({
      method: "PATCH",
      url: "/configurations/00000000-0000-4000-8000-000000000001",
      payload: { name: "Updated" },
    });
    expect(res.statusCode).toBe(401);
  });

  it("returns 400 for invalid state value", async () => {
    const res = await server.inject({
      method: "PATCH",
      url: "/configurations/00000000-0000-4000-8000-000000000001",
      headers: { authorization: `Bearer ${adminToken()}` },
      payload: { state: "archived" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("accepts valid state transition (draft/published)", async () => {
    const res = await server.inject({
      method: "PATCH",
      url: "/configurations/00000000-0000-4000-8000-000000000001",
      headers: { authorization: `Bearer ${adminToken()}` },
      payload: { state: "published" },
    });
    expect(res.statusCode).not.toBe(400);
  });

  it("accepts a well-formed instructions metadata block", async () => {
    const res = await server.inject({
      method: "PATCH",
      url: "/configurations/00000000-0000-4000-8000-000000000001",
      headers: { authorization: `Bearer ${adminToken()}` },
      payload: {
        metadata: {
          instructions: {
            specialInstructions: "Fire exits must remain clear.",
            dayOfContact: { name: "Sarah", role: "Planner", phone: "+44 7700 900000", email: "sarah@example.com" },
            phaseDeadlines: [{ phase: "furniture", deadline: "2026-06-15T14:30:00.000Z", reason: "" }],
            accessNotes: "Service entrance at south door.",
          },
        },
        // As the sheet sends it: what it opened with goes beside what it saves (T-935).
        instructionsBase: { specialInstructions: "Fire exits must remain clear." },
      },
    });
    // Validation must pass — 403/404 are acceptable (fake UUID), 400 is not.
    expect(res.statusCode).not.toBe(400);
  });

  it("rejects a malformed instructions block (non-ISO deadline)", async () => {
    const res = await server.inject({
      method: "PATCH",
      url: "/configurations/00000000-0000-4000-8000-000000000001",
      headers: { authorization: `Bearer ${adminToken()}` },
      payload: {
        metadata: {
          instructions: {
            phaseDeadlines: [{ phase: "furniture", deadline: "not-an-iso-string", reason: "" }],
          },
        },
      },
    });
    expect(res.statusCode).toBe(400);
  });

  /** One pinch the venue has reviewed, as the planner writes it with the layout. */
  const reviewedPinch = {
    id: "gangway:zMin:group-1+wall:zMin",
    widthM: 0.95,
    guidance: { thresholdM: 1.1, source: "Scottish Government, Practical fire safety guidance for existing non-residential premises, ch. 7" },
    gangway: "the window wall",
    location: { kind: "segment", from: { x: -1, z: -5.25 }, to: { x: 1, z: -5.25 } },
    pieceIds: ["p-1"],
    sides: ["the window wall", "Table 4's chairs"],
    status: "approved",
    reviewer: "Hallkeeper",
    decidedAt: "2026-10-26T09:00:00.000Z",
  } as const;

  it("accepts a layout's gangway review with its metadata", async () => {
    const res = await server.inject({
      method: "PATCH",
      url: "/configurations/00000000-0000-4000-8000-000000000001",
      headers: { authorization: `Bearer ${adminToken()}` },
      payload: { metadata: { gangwayReview: { items: [reviewedPinch] } } },
    });
    expect(res.statusCode).not.toBe(400);
  });

  it("rejects a malformed gangway review (an unknown status)", async () => {
    const res = await server.inject({
      method: "PATCH",
      url: "/configurations/00000000-0000-4000-8000-000000000001",
      headers: { authorization: `Bearer ${adminToken()}` },
      payload: { metadata: { gangwayReview: { items: [{ ...reviewedPinch, status: "maybe" }] } } },
    });
    expect(res.statusCode).toBe(400);
    // Refused for the status, not the id: the rest of the pinch is the one the test above accepts.
    const body = res.json<{ code: string; details?: readonly { path: readonly (string | number)[] }[] }>();
    expect(body.code).toBe("VALIDATION_ERROR");
    expect(body.details?.map((issue) => issue.path.join("."))).toContain("metadata.gangwayReview.items.0.status");
  });

  it("accepts the planner's event kind, or null for a skipped question (T-674)", async () => {
    for (const eventKind of ["wedding", "corporate", "other", null]) {
      const res = await server.inject({
        method: "PATCH",
        url: "/configurations/00000000-0000-4000-8000-000000000001",
        headers: { authorization: `Bearer ${adminToken()}` },
        payload: { metadata: { eventKind } },
      });
      // Validation must pass: 403/404 are acceptable (fake UUID), 400 is not.
      expect(res.statusCode).not.toBe(400);
    }
  });

  it("rejects an event kind the planner does not know (T-674)", async () => {
    const res = await server.inject({
      method: "PATCH",
      url: "/configurations/00000000-0000-4000-8000-000000000001",
      headers: { authorization: `Bearer ${adminToken()}` },
      payload: { metadata: { eventKind: "gala" } },
    });
    expect(res.statusCode).toBe(400);
  });

  it("accepts null metadata to clear instructions", async () => {
    const res = await server.inject({
      method: "PATCH",
      url: "/configurations/00000000-0000-4000-8000-000000000001",
      headers: { authorization: `Bearer ${adminToken()}` },
      payload: { metadata: null },
    });
    expect(res.statusCode).not.toBe(400);
  });
});

// ---------------------------------------------------------------------------
// DELETE /configurations/:id
// ---------------------------------------------------------------------------

describe("DELETE /configurations/:id", () => {
  it("returns 401 without auth", async () => {
    const res = await server.inject({
      method: "DELETE",
      url: "/configurations/00000000-0000-4000-8000-000000000001",
    });
    expect(res.statusCode).toBe(401);
  });
});
