import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";

process.env["DATABASE_URL"] = "postgresql://mock:mock@localhost/mock";
process.env["JWT_SECRET"] = "test-jwt-secret-that-is-at-least-32-characters-long";

const { buildServer } = await import("../index.js");

// ---------------------------------------------------------------------------
// Booking write surface (T-487/488/491) — auth + validation boundary through
// the real server. What its writes do is proven on PostgreSQL:
// booking-mutations-postgres, booking-event-bind-postgres,
// hold-options-postgres and event-spine-writers-postgres.
// ---------------------------------------------------------------------------

let server: FastifyInstance;

const VENUE_ID = "00000000-0000-4000-8000-000000000001";
const OTHER_VENUE_ID = "00000000-0000-4000-8000-000000000002";
const BOOKING_ID = "00000000-0000-4000-8000-000000000003";
const OWNER_ID = "00000000-0000-4000-8000-000000000099";

function signToken(payload: {
  id: string;
  email: string;
  role: string;
  venueId: string | null;
}): string {
  return JSON.stringify(payload);
}

const staffToken = (venueId: string = VENUE_ID): string =>
  signToken({ id: OWNER_ID, email: "staff@test.com", role: "staff", venueId });

const hallkeeperToken = (): string =>
  signToken({ id: OWNER_ID, email: "keeper@test.com", role: "hallkeeper", venueId: VENUE_ID });

function validHoldPayload(): Record<string, unknown> {
  return {
    venueId: VENUE_ID,
    spaceId: "00000000-0000-4000-8000-000000000010",
    kind: "hold",
    title: "MacLeod wedding",
    startsAt: "2026-09-19T17:00:00.000Z",
    endsAt: "2026-09-19T23:30:00.000Z",
    rank: 1,
    decisionAt: "2026-08-01T12:00:00.000Z",
    ownerUserId: OWNER_ID,
    nextAction: "Call Fiona MacLeod to confirm the decision date.",
    nextActionDueAt: "2026-07-25T09:00:00.000Z",
  };
}

beforeAll(async () => {
  server = await buildServer();
});
afterAll(async () => {
  await server.close();
});

describe("booking routes — auth and validation boundary", () => {
  it("returns 401 without auth on every surface", async () => {
    const surfaces = [
      { method: "POST" as const, url: "/bookings", payload: validHoldPayload() },
      { method: "GET" as const, url: `/bookings/${BOOKING_ID}` },
      { method: "PATCH" as const, url: `/bookings/${BOOKING_ID}`, payload: { title: "X" } },
      {
        method: "POST" as const,
        url: `/bookings/${BOOKING_ID}/transition`,
        payload: { toState: "ink" },
      },
    ];
    for (const surface of surfaces) {
      const res = await server.inject(surface);
      expect(res.statusCode, `${surface.method} ${surface.url}`).toBe(401);
    }
  });

  it("rejects an unknown kind", async () => {
    const res = await server.inject({
      method: "POST",
      url: "/bookings",
      headers: { authorization: `Bearer ${staffToken()}` },
      payload: { ...validHoldPayload(), kind: "pencilled" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("rejects a hold missing its hygiene fields, naming each", async () => {
    const payload = validHoldPayload();
    delete payload["decisionAt"];
    delete payload["nextAction"];
    const res = await server.inject({
      method: "POST",
      url: "/bookings",
      headers: { authorization: `Bearer ${staffToken()}` },
      payload,
    });
    expect(res.statusCode).toBe(400);
    const body = JSON.parse(res.body) as { code: string; details: { path: unknown[] }[] };
    expect(body.code).toBe("VALIDATION_ERROR");
    const paths = body.details.flatMap((issue) => issue.path);
    expect(paths).toContain("decisionAt");
    expect(paths).toContain("nextAction");
  });

  it("rejects a rank on a non-hold", async () => {
    const res = await server.inject({
      method: "POST",
      url: "/bookings",
      headers: { authorization: `Bearer ${staffToken()}` },
      payload: { ...validHoldPayload(), kind: "ink", rank: 1 },
    });
    expect(res.statusCode).toBe(400);
  });

  it("rejects an inverted time window", async () => {
    const res = await server.inject({
      method: "POST",
      url: "/bookings",
      headers: { authorization: `Bearer ${staffToken()}` },
      payload: {
        ...validHoldPayload(),
        startsAt: "2026-09-19T23:30:00.000Z",
        endsAt: "2026-09-19T17:00:00.000Z",
      },
    });
    expect(res.statusCode).toBe(400);
  });

  it("refuses hallkeeper writes — the diary is staff/admin territory (review P1)", async () => {
    const created = await server.inject({
      method: "POST",
      url: "/bookings",
      headers: { authorization: `Bearer ${hallkeeperToken()}` },
      payload: validHoldPayload(),
    });
    expect(created.statusCode).toBe(403);
    expect((JSON.parse(created.body) as { code: string }).code).toBe("FORBIDDEN");

    const patched = await server.inject({
      method: "PATCH",
      url: `/bookings/${BOOKING_ID}`,
      headers: { authorization: `Bearer ${hallkeeperToken()}` },
      payload: { title: "Renamed" },
    });
    expect(patched.statusCode).toBe(403);
  });

  it("keeps hallkeeper reads open (read-facing ops role)", async () => {
    const res = await server.inject({
      method: "GET",
      url: `/bookings/${BOOKING_ID}`,
      headers: { authorization: `Bearer ${hallkeeperToken()}` },
    });
    expect(res.statusCode).not.toBe(401);
    expect(res.statusCode).not.toBe(403);
  });

  it("refuses cross-venue creation before touching booking data", async () => {
    const res = await server.inject({
      method: "POST",
      url: "/bookings",
      headers: { authorization: `Bearer ${staffToken(OTHER_VENUE_ID)}` },
      payload: validHoldPayload(),
    });
    expect(res.statusCode).toBe(403);
    expect((JSON.parse(res.body) as { code: string }).code).toBe("FORBIDDEN");
  });

  it("rejects lifecycle vocabulary outside the state list on transition", async () => {
    const res = await server.inject({
      method: "POST",
      url: `/bookings/${BOOKING_ID}/transition`,
      headers: { authorization: `Bearer ${staffToken()}` },
      payload: { toState: "confirmed" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("rejects kind/status edits through PATCH", async () => {
    const res = await server.inject({
      method: "PATCH",
      url: `/bookings/${BOOKING_ID}`,
      headers: { authorization: `Bearer ${staffToken()}` },
      payload: { kind: "ink" },
    });
    expect(res.statusCode).toBe(400);
  });
});

describe("enquiry→hold conversion (T-496)", () => {
  it("returns 401 without auth", async () => {
    const res = await server.inject({
      method: "POST",
      url: "/bookings/from-enquiry",
      payload: { enquiryId: BOOKING_ID },
    });
    expect(res.statusCode).toBe(401);
  });

  it("requires the full hygiene quartet at the schema boundary", async () => {
    const res = await server.inject({
      method: "POST",
      url: "/bookings/from-enquiry",
      headers: { authorization: `Bearer ${staffToken()}` },
      payload: {
        enquiryId: "00000000-0000-4000-8000-0000000000e1",
        startsAt: "2026-09-19T17:00:00.000Z",
        endsAt: "2026-09-19T23:30:00.000Z",
        // no decisionAt / ownerUserId / nextAction / nextActionDueAt
      },
    });
    expect(res.statusCode).toBe(400);
    const body = JSON.parse(res.body) as { code: string; details: { path: unknown[] }[] };
    expect(body.code).toBe("VALIDATION_ERROR");
    const paths = body.details.flatMap((issue) => issue.path);
    expect(paths).toContain("decisionAt");
    expect(paths).toContain("nextAction");
  });
});

describe("booking mutation cores — source contract (extracted T-537, invariants unchanged)", () => {
  it("carries no unsupported claim language", async () => {
    for (const file of ["src/routes/bookings.ts", "src/services/booking-mutations.ts"]) {
      const source = await readFile(resolve(file), "utf-8");
      expect(source).not.toContain("certified safe");
      expect(source).not.toContain("fire approved");
      expect(source).not.toContain("legally compliant");
    }
  });
});

describe("booking → event link (bookings.event_id, the bind)", () => {
  it("rejects a malformed eventId at the schema boundary", async () => {
    const res = await server.inject({
      method: "POST",
      url: "/bookings",
      headers: { authorization: `Bearer ${staffToken()}` },
      payload: { ...validHoldPayload(), eventId: "not-a-uuid" },
    });
    expect(res.statusCode).toBe(400);
    const body = JSON.parse(res.body) as { code: string; details: { path: unknown[] }[] };
    expect(body.code).toBe("VALIDATION_ERROR");
    expect(body.details.flatMap((issue) => issue.path)).toContain("eventId");
  });
});

describe("a hold's title from an enquiry with a blank name (blank-enquiry-name)", () => {
  it("names the hold after the enquiry's email when its stored name is blank", async () => {
    const { enquiryTitleName } = await import("../routes/bookings.js");
    const guestPhone = "07700 900123";
    expect(enquiryTitleName({ name: "", email: "ada@example.com", guestPhone })).toBe("ada@example.com");
    expect(enquiryTitleName({ name: "   ", email: "ada@example.com", guestPhone })).toBe("ada@example.com");
    expect(enquiryTitleName({ name: " Ada Lovelace ", email: "ada@example.com", guestPhone })).toBe("Ada Lovelace");
    // A caller who gave no email (T-1024): the number they rang from.
    expect(enquiryTitleName({ name: "", email: null, guestPhone })).toBe("07700 900123");
    expect(enquiryTitleName({ name: "Ada Lovelace", email: null, guestPhone })).toBe("Ada Lovelace");
  });
});
