import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import type { Database } from "../db/client.js";
import { ConnectionWaitRefusal } from "../db/connection-wait.js";

const { reported } = vi.hoisted(() => ({ reported: vi.fn() }));
vi.mock("../observability/sentry.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../observability/sentry.js")>(),
  captureBackgroundError: reported,
}));

process.env["DATABASE_URL"] = "postgresql://mock:mock@localhost/mock";
process.env["JWT_SECRET"] = "test-jwt-secret-that-is-at-least-32-characters-long";

const { buildServer } = await import("../index.js");
const { bookingRoutes } = await import("../routes/bookings.js");

// ---------------------------------------------------------------------------
// REST command idempotency (T-538) — the boundary of the keyed path.
//
// A booking mutation carrying an `Idempotency-Key` header (a client-minted
// uuid commandId) runs THROUGH executeDiaryCommand — the same envelope
// dispatch, ledger write, savepoint law, and replay authorization the
// /ws/diary transport uses. These tests exercise everything reachable
// without a live database: header validation, the venue-scope requirement,
// and the command gate. Ledger/replay semantics are pinned by the
// diary-commands unit suite; the no-duplicate resend is proven live by the
// diary e2e. Keyless requests are pinned byte-identical by the main
// bookings-routes suite.
// ---------------------------------------------------------------------------

let server: FastifyInstance;

const VENUE_ID = "00000000-0000-4000-8000-000000000001";
const OTHER_VENUE_ID = "00000000-0000-4000-8000-000000000002";
const BOOKING_ID = "00000000-0000-4000-8000-000000000003";
const OWNER_ID = "00000000-0000-4000-8000-000000000099";
const COMMAND_ID = "00000000-0000-4000-8000-00000000c0de";

function signToken(payload: {
  id: string;
  email: string;
  role: string;
  venueId: string | null;
}): string {
  return JSON.stringify(payload);
}

const staffToken = (venueId: string | null = VENUE_ID): string =>
  signToken({ id: OWNER_ID, email: "staff@test.com", role: "staff", venueId });

const hallkeeperToken = (): string =>
  signToken({ id: OWNER_ID, email: "keeper@test.com", role: "hallkeeper", venueId: VENUE_ID });

function validHoldPayload(venueId: string = VENUE_ID): Record<string, unknown> {
  return {
    venueId,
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

describe("Idempotency-Key boundary (T-538)", () => {
  it("rejects a malformed key with 400 VALIDATION_ERROR on every mutation surface", async () => {
    const surfaces = [
      { method: "POST" as const, url: "/bookings", payload: validHoldPayload() },
      { method: "PATCH" as const, url: `/bookings/${BOOKING_ID}`, payload: { title: "X" } },
      {
        method: "POST" as const,
        url: `/bookings/${BOOKING_ID}/transition`,
        payload: { toState: "released" },
      },
    ];
    for (const surface of surfaces) {
      const res = await server.inject({
        ...surface,
        headers: {
          authorization: `Bearer ${staffToken()}`,
          "idempotency-key": "not-a-uuid",
        },
      });
      expect(res.statusCode, `${surface.method} ${surface.url}`).toBe(400);
      const body = JSON.parse(res.body) as { code: string; details?: unknown };
      expect(body.code).toBe("VALIDATION_ERROR");
      expect(JSON.stringify(body.details ?? "")).toContain("idempotency-key");
    }
  });

  it("requires a venue-scoped session — a venue-less actor cannot use the keyed path", async () => {
    // Mirrors the ws door ("the diary is a venue surface"): the ledger
    // records the actor's venue, so a venue-less session has no scope to
    // record. Keyless requests from the same actor are untouched.
    const res = await server.inject({
      method: "PATCH",
      url: `/bookings/${BOOKING_ID}`,
      headers: {
        authorization: `Bearer ${staffToken(null)}`,
        "idempotency-key": COMMAND_ID,
      },
      payload: { title: "Renamed" },
    });
    expect(res.statusCode).toBe(400);
    const body = JSON.parse(res.body) as { code: string };
    expect(body.code).toBe("IDEMPOTENCY_REQUIRES_VENUE");
  });

  it("fronts the command gate: a hallkeeper's keyed transition is denied before any work", async () => {
    const res = await server.inject({
      method: "POST",
      url: `/bookings/${BOOKING_ID}/transition`,
      headers: {
        authorization: `Bearer ${hallkeeperToken()}`,
        "idempotency-key": COMMAND_ID,
      },
      payload: { toState: "released" },
    });
    expect(res.statusCode).toBe(403);
    const body = JSON.parse(res.body) as { code: string };
    expect(body.code).toBe("FORBIDDEN");
  });

  it("scopes a keyed create to the actor's own venue (VENUE_SCOPE_MISMATCH)", async () => {
    // The ws transport scopes creates to the connection's venue; the REST
    // keyed path scopes to the actor's venue — same rule, same code.
    const res = await server.inject({
      method: "POST",
      url: "/bookings",
      headers: {
        authorization: `Bearer ${staffToken()}`,
        "idempotency-key": COMMAND_ID,
      },
      payload: validHoldPayload(OTHER_VENUE_ID),
    });
    expect(res.statusCode).toBe(403);
    const body = JSON.parse(res.body) as { code: string };
    expect(body.code).toBe("VENUE_SCOPE_MISMATCH");
  });

  // Answered calmly, a write that broke reached neither the error handler nor
  // its report: a hold from an enquiry could fail all day and nobody was told.
  async function askOfABrokenDatabase(broken: Error, method: "PATCH" | "POST", url: string, payload: Record<string, unknown>): Promise<readonly string[]> {
    reported.mockClear();
    const lines: string[] = [];
    const app = Fastify({ logger: { level: "error", stream: { write: (line: string) => { lines.push(line); } } } });
    const found = { from: () => ({ where: () => ({ limit: () => Promise.resolve([{ venueId: VENUE_ID }]) }) }) };
    const db = Object.assign({} as Database, { select: () => found, transaction: () => Promise.reject(broken) });
    await app.register(bookingRoutes, { db, prefix: "/bookings" });
    const res = await app.inject({ method, url, payload, headers: { authorization: `Bearer ${staffToken()}`, "idempotency-key": COMMAND_ID } });
    await app.close();
    expect(res.statusCode).toBe(500);
    expect(res.json<{ code: string }>().code).toBe("COMMAND_FAILED");
    return lines;
  }
  const ENQUIRY_HOLD = {
    enquiryId: "00000000-0000-4000-8000-0000000000e1", spaceId: "00000000-0000-4000-8000-000000000010", ownerUserId: OWNER_ID, rank: 1,
    startsAt: "2026-09-19T17:00:00.000Z", endsAt: "2026-09-19T23:30:00.000Z", decisionAt: "2026-08-01T12:00:00.000Z",
    nextAction: "Call Fiona MacLeod.", nextActionDueAt: "2026-07-25T09:00:00.000Z",
  };

  it.each([
    ["a hold made from an enquiry", "POST", "/bookings/from-enquiry", ENQUIRY_HOLD, "enquiry.convert"],
    ["a change to a booking", "PATCH", `/bookings/${BOOKING_ID}`, { title: "MacLeod ceilidh" }, "booking.update"],
  ] as const)("tells of %s that broke on the server: one line in the log and one report, by its ids", async (_what, method, url, payload, kind) => {
    const broken = new Error("TEST ONLY: the database went away");
    const lines = await askOfABrokenDatabase(broken, method, url, payload);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? "")).toMatchObject({
      event: "diary.command_failed", commandId: COMMAND_ID, kind, venueId: VENUE_ID, err: { message: broken.message },
    });
    // Whose booking it was is not for a log.
    expect(lines[0]).not.toContain("MacLeod");
    expect(reported).toHaveBeenCalledExactlyOnceWith(broken, { "diary.event": "diary.command_failed", "diary.command": kind });
  });

  it("leaves a connection the pool refused to the pool's own line", async () => {
    const lines = await askOfABrokenDatabase(new ConnectionWaitRefusal("DB_POOL_FULL", 10_000), "POST", "/bookings/from-enquiry", ENQUIRY_HOLD);
    expect(lines).toEqual([]);
    expect(reported).not.toHaveBeenCalled();
  });

  it("source contract: the keyed branch dispatches the SAME envelope path as /ws/diary", async () => {
    const source = await readFile(resolve("src/routes/bookings.ts"), "utf-8");
    // The keyed path runs executeDiaryCommand with the real deps — one
    // dialect, two transports, ONE ledger.
    expect(source).toContain("executeDiaryCommand(");
    expect(source).toContain("realDiaryCommandDeps(");
    expect(source).toContain("IDEMPOTENCY_REQUIRES_VENUE");
    // The reply advertises replay so operators can see dedupes.
    expect(source).toContain("idempotency-replay");
    // Broadcast only for fresh commits — replays publish nothing.
    expect(source).toContain("execution.changed");
  });

  it("source contract: a read carries no idempotency surface", async () => {
    const source = await readFile(resolve("src/routes/bookings.ts"), "utf-8");
    const getRoute = source.slice(source.indexOf('server.get("/:id"'), source.indexOf('server.patch("/:id"'));
    expect(getRoute).not.toContain("idempotency");
  });
});
