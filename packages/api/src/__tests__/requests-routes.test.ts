import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";

// The wire-level gates that hold BEFORE any database work: who may knock, and
// what shapes are refused at the door. The gates that need real rows — venue
// tenancy against a loaded row, audience immutability, the idempotency replay
// — live in requests-postgres.test.ts against a disposable cluster.

process.env["DATABASE_URL"] = "postgresql://mock:mock@localhost/mock";
process.env["JWT_SECRET"] = "test-jwt-secret-that-is-at-least-32-characters-long";

const { buildServer } = await import("../index.js");

let server: FastifyInstance;

const VENUE_ID = "00000000-0000-4000-8000-000000009001";
const ROOM_ID = "00000000-0000-4000-8000-000000009002";
const REQUEST_ID = "00000000-0000-4000-8000-000000009003";
const KEY = "00000000-0000-4000-8000-000000009004";
const OTHER_KEY = "00000000-0000-4000-8000-000000009005";

function token(role: string, venueId: string | null = VENUE_ID): string {
  return JSON.stringify({
    id: "00000000-0000-4000-8000-000000009010",
    email: "lane9@test.invalid",
    name: "Lane Nine",
    role,
    venueId,
  });
}

function auth(role = "hallkeeper", venueId: string | null = VENUE_ID): Record<string, string> {
  return { authorization: `Bearer ${token(role, venueId)}` };
}

beforeAll(async () => { server = await buildServer(); });
afterAll(async () => { await server.close(); });

describe("requests API — the door", () => {
  it("refuses an unsigned request to make one", async () => {
    const res = await server.inject({
      method: "POST",
      url: `/venues/${VENUE_ID}/requests`,
      payload: { roomId: ROOM_ID, kind: "refreshments", urgency: "now", idempotencyKey: KEY },
    });
    expect(res.statusCode).toBe(401);
  });

  it("refuses an unsigned read of the venue's requests", async () => {
    const res = await server.inject({ method: "GET", url: `/venues/${VENUE_ID}/requests` });
    expect(res.statusCode).toBe(401);
  });

  it("refuses an unsigned move", async () => {
    const res = await server.inject({
      method: "PATCH",
      url: `/requests/${REQUEST_ID}`,
      payload: { to: "acknowledged" },
    });
    expect(res.statusCode).toBe(401);
  });

  it("turns away a signed-in person from another venue before any database work", async () => {
    const res = await server.inject({
      method: "POST",
      url: `/venues/${VENUE_ID}/requests`,
      headers: auth("hallkeeper", "00000000-0000-4000-8000-0000000099ff"),
      payload: { roomId: ROOM_ID, kind: "refreshments", urgency: "now", idempotencyKey: KEY },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json<{ readonly code: string }>().code).toBe("FORBIDDEN");
  });

  it("turns away a client, who is not on the staff floor", async () => {
    const res = await server.inject({
      method: "POST",
      url: `/venues/${VENUE_ID}/requests`,
      headers: auth("client"),
      payload: { roomId: ROOM_ID, kind: "refreshments", urgency: "now", idempotencyKey: KEY },
    });
    expect(res.statusCode).toBe(403);
  });

  it("refuses a kind the product does not have", async () => {
    const res = await server.inject({
      method: "POST",
      url: `/venues/${VENUE_ID}/requests`,
      headers: auth(),
      payload: { roomId: ROOM_ID, kind: "fireworks", urgency: "now", idempotencyKey: KEY },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json<{ readonly code: string }>().code).toBe("VALIDATION_ERROR");
  });

  it("refuses an urgency the product does not have", async () => {
    const res = await server.inject({
      method: "POST",
      url: `/venues/${VENUE_ID}/requests`,
      headers: auth(),
      payload: { roomId: ROOM_ID, kind: "refreshments", urgency: "immediately", idempotencyKey: KEY },
    });
    expect(res.statusCode).toBe(400);
  });

  it("refuses a press with no idempotency key at all", async () => {
    const res = await server.inject({
      method: "POST",
      url: `/venues/${VENUE_ID}/requests`,
      headers: auth(),
      payload: { roomId: ROOM_ID, kind: "refreshments", urgency: "now" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("refuses a body that tries to choose its own audience", async () => {
    const res = await server.inject({
      method: "POST",
      url: `/venues/${VENUE_ID}/requests`,
      headers: auth(),
      payload: {
        roomId: ROOM_ID,
        kind: "refreshments",
        urgency: "now",
        idempotencyKey: KEY,
        audienceRoles: ["admin"],
      },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json<{ readonly code: string }>().code).toBe("VALIDATION_ERROR");
  });

  it("refuses a body and header that disagree about the idempotency key", async () => {
    const res = await server.inject({
      method: "POST",
      url: `/venues/${VENUE_ID}/requests`,
      headers: { ...auth(), "idempotency-key": OTHER_KEY },
      payload: { roomId: ROOM_ID, kind: "refreshments", urgency: "now", idempotencyKey: KEY },
    });
    expect(res.statusCode).toBe(400);
  });

  it("refuses an idempotency key that is not a uuid", async () => {
    const res = await server.inject({
      method: "POST",
      url: `/venues/${VENUE_ID}/requests`,
      headers: { ...auth(), "idempotency-key": "tablet-press-1" },
      payload: { roomId: ROOM_ID, kind: "refreshments", urgency: "now" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("refuses a resolution with no outcome", async () => {
    const res = await server.inject({
      method: "PATCH",
      url: `/requests/${REQUEST_ID}`,
      headers: auth(),
      payload: { to: "resolved" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("refuses a step that is not on the ladder", async () => {
    const res = await server.inject({
      method: "PATCH",
      url: `/requests/${REQUEST_ID}`,
      headers: auth(),
      payload: { to: "sent" },
    });
    expect(res.statusCode).toBe(400);
  });

  // L9: the offline queue replays a step with the key it was pressed with.
  it("refuses a keyed step whose key is not a uuid", async () => {
    const res = await server.inject({
      method: "PATCH",
      url: `/requests/${REQUEST_ID}`,
      headers: { ...auth(), "idempotency-key": "not-a-uuid" },
      payload: { to: "acknowledged" },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json<{ readonly code: string }>().code).toBe("VALIDATION_ERROR");
  });

  it("refuses a keyed step from a session with no venue before any database work", async () => {
    const res = await server.inject({
      method: "PATCH",
      url: `/requests/${REQUEST_ID}`,
      headers: { ...auth("hallkeeper", null), "idempotency-key": KEY },
      payload: { to: "acknowledged" },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json<{ readonly code: string }>().code).toBe("IDEMPOTENCY_REQUIRES_VENUE");
  });

  it("refuses an unsigned keyed step", async () => {
    const res = await server.inject({
      method: "PATCH",
      url: `/requests/${REQUEST_ID}`,
      headers: { "idempotency-key": KEY },
      payload: { to: "accepted" },
    });
    expect(res.statusCode).toBe(401);
  });

  it("refuses a list query it does not understand", async () => {
    const res = await server.inject({
      method: "GET",
      url: `/venues/${VENUE_ID}/requests?status=everything`,
      headers: auth(),
    });
    expect(res.statusCode).toBe(400);
  });

  it("refuses a request id that is not a uuid", async () => {
    const res = await server.inject({
      method: "GET",
      url: "/requests/not-a-uuid",
      headers: auth(),
    });
    expect(res.statusCode).toBe(400);
  });

  it("tells how many requests wait to nobody who may not answer them, before any database work", async () => {
    const read = async (headers?: Record<string, string>): Promise<number> =>
      (await server.inject({ method: "GET", url: "/requests/waiting", ...(headers === undefined ? {} : { headers }) })).statusCode;
    expect(await read()).toBe(401);
    // Sales has the first screen the number is for, and may not answer a request.
    expect(await read(auth("sales"))).toBe(403);
    expect(await read(auth("client", null))).toBe(403);
    expect(await read(auth("staff", null))).toBe(403);
  });

  it("names a booking's clients to nobody who may not answer requests at that venue, before any database work", async () => {
    const read = async (query: string, headers?: Record<string, string>): Promise<number> =>
      (await server.inject({ method: "GET", url: `/venues/${VENUE_ID}/requests/clients${query}`, ...(headers === undefined ? {} : { headers }) })).statusCode;
    const booking = `?bookingId=${KEY}`;
    expect(await read(booking)).toBe(401);
    expect(await read(booking, auth("client", null))).toBe(403);
    expect(await read(booking, auth("sales"))).toBe(403);
    expect(await read(booking, auth("staff", null))).toBe(403);
    expect(await read("", auth("hallkeeper"))).toBe(400);
  });

  it("lets nobody but a venue administrator run the escalation pass", async () => {
    const res = await server.inject({
      method: "POST",
      url: `/venues/${VENUE_ID}/requests/escalation-pass`,
      headers: auth("hallkeeper"),
    });
    expect(res.statusCode).toBe(403);
  });

  // Goal 19 S7: a shift's open requests pass to one named relief.
  it("refuses an unsigned shift handover, a client's, and a malformed body before any database work", async () => {
    const unsigned = await server.inject({ method: "POST", url: `/venues/${VENUE_ID}/requests/handover`, payload: { toUserId: KEY } });
    expect(unsigned.statusCode).toBe(401);
    const client = await server.inject({ method: "POST", url: `/venues/${VENUE_ID}/requests/handover`, headers: auth("client", null), payload: { toUserId: KEY } });
    expect(client.statusCode).toBe(403);
    const elsewhere = await server.inject({
      method: "POST", url: `/venues/${VENUE_ID}/requests/handover`, headers: auth("hallkeeper", "00000000-0000-4000-8000-0000000099ff"), payload: { toUserId: KEY },
    });
    expect(elsewhere.statusCode).toBe(403);
    const malformed = await server.inject({ method: "POST", url: `/venues/${VENUE_ID}/requests/handover`, headers: auth(), payload: { toUserId: "callum" } });
    expect(malformed.statusCode).toBe(400);
    const extra = await server.inject({ method: "POST", url: `/venues/${VENUE_ID}/requests/handover`, headers: auth(), payload: { toUserId: KEY, note: "x" } });
    expect(extra.statusCode).toBe(400);
  });

  // Goal 19 S4: the handover picker asks who on the floor may take a request.
  it("refuses an unsigned read of the venue's handlers", async () => {
    const res = await server.inject({ method: "GET", url: `/venues/${VENUE_ID}/handlers` });
    expect(res.statusCode).toBe(401);
  });

  it("shows the handlers only to the floor, never to a client or another venue", async () => {
    const client = await server.inject({ method: "GET", url: `/venues/${VENUE_ID}/handlers`, headers: auth("client", null) });
    expect(client.statusCode).toBe(403);
    const elsewhere = await server.inject({
      method: "GET", url: `/venues/${VENUE_ID}/handlers`, headers: auth("hallkeeper", "00000000-0000-4000-8000-0000000099ff"),
    });
    expect(elsewhere.statusCode).toBe(403);
    const sales = await server.inject({ method: "GET", url: `/venues/${VENUE_ID}/handlers`, headers: auth("sales") });
    expect(sales.statusCode).toBe(403);
  });

  it("refuses a handlers list for a venue id that is not a uuid", async () => {
    const res = await server.inject({ method: "GET", url: "/venues/not-a-uuid/handlers", headers: auth() });
    expect(res.statusCode).toBe(400);
  });
});
