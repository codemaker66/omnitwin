import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import type { FastifyBaseLogger } from "fastify";
import { Pool, type PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { VenueRequest } from "@omnitwin/types";
import { createDbConnection } from "../db/client.js";
import { connectionWaitRefusalIn } from "../db/connection-wait.js";
import * as schema from "../db/schema.js";
import { sendPush, type PushSendOptions, type PushSender, type PushSubscriptionKeys } from "../services/push.js";
import { pushForReply, pushForRequestEscalated, pushForRequestLanded } from "../services/push-triggers.js";

// ---------------------------------------------------------------------------
// Web push on isolated PostgreSQL (goal 19 S7): every send a recorded fact,
// one per device per event, the three triggers addressed as D8 says, and a
// gone subscription disabled rather than retried. The push service is
// injected; no network. Opt-in; never consults DATABASE_URL or .env.
// ---------------------------------------------------------------------------

const testUrl = process.env["VENVIEWER_PUSH_TEST_DATABASE_URL"];
if (testUrl !== undefined) {
  const parsed = new URL(testUrl);
  if (!["postgres:", "postgresql:"].includes(parsed.protocol) || parsed.hostname !== "127.0.0.1"
    || parsed.pathname !== "/venviewer_push_test" || parsed.search !== "" || parsed.hash !== "") {
    throw new Error("Push tests require their explicit isolated loopback database");
  }
}

const VENUE = "79797979-7979-4797-8797-797979797901";
const ROOM = "79797979-7979-4797-8797-797979797902";
const REQUESTER = "79797979-7979-4797-8797-797979797911";
const ADMIN = "79797979-7979-4797-8797-797979797912";
const STAFF = "79797979-7979-4797-8797-797979797913";
const REQUEST = "79797979-7979-4797-8797-797979797921";
/** A client who writes about a request that somebody else raised. */
const WRITER = "79797979-7979-4797-8797-797979797914";
const OTHER_VENUE = "79797979-7979-4797-8797-797979797903";
/** The request's own staff-private thread, which the replies here are written on. */
const THREAD = { venueId: VENUE, audience: "staff-private", subject: "request", eventId: null } as const;

interface Call { readonly endpoint: string; readonly payload: Record<string, unknown>; readonly options: PushSendOptions }

function fakeSender(failing: Record<string, number> = {}): { readonly send: PushSender; readonly calls: Call[] } {
  const calls: Call[] = [];
  const send: PushSender = (subscription: PushSubscriptionKeys, payload: string, options: PushSendOptions) => {
    calls.push({ endpoint: subscription.endpoint, payload: JSON.parse(payload) as Record<string, unknown>, options });
    const statusCode = failing[subscription.endpoint];
    if (statusCode !== undefined) return Promise.reject(Object.assign(new Error("Received unexpected response code"), { statusCode }));
    return Promise.resolve({ statusCode: 201 });
  };
  return { send, calls };
}

function requestFixture(over: Partial<VenueRequest> = {}): VenueRequest {
  const at = "2026-10-17T10:00:00.000Z";
  return {
    id: REQUEST, venueId: VENUE, bookingId: null, eventId: null, roomId: ROOM, roomName: "Grand Hall",
    kind: "refreshments", quantity: 6, urgency: "now", detail: null,
    requestedByUserId: REQUESTER, requestedByName: "Elaine", requestedByRole: "hallkeeper",
    audienceRoles: ["admin", "manager", "staff", "hallkeeper"],
    ownerUserId: null, ownerName: null, state: "sent", outcome: null, outcomeNote: null,
    escalationDueAt: null, escalatedAt: null, acknowledgedAt: null, acceptedAt: null, resolvedAt: null,
    threadId: null, handoverToUserId: null, handoverToName: null, handedOverAt: null, handoverDueAt: null,
    underwayAt: null, reopenedAt: null, createdAt: at, updatedAt: at,
    ...over,
  };
}

describe.skipIf(testUrl === undefined)("web push (0092)", () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  const endpoints = { admin: "https://push.example.test/admin-phone", staff: "https://push.example.test/staff-desk", requester: "https://push.example.test/requester-phone" };

  beforeAll(async () => {
    pool = new Pool({ connectionString: testUrl, application_name: `push_${randomUUID().slice(0, 8)}`, max: 4 });
    await migrate(drizzle(pool), { migrationsFolder: resolve(import.meta.dirname, "../../drizzle") });
    db = drizzle(pool, { schema });
    await pool.query("INSERT INTO venues (id, name, slug, address) VALUES ($1, 'Push venue', 's7-push', 'nowhere') ON CONFLICT (id) DO NOTHING", [VENUE]);
    await pool.query("INSERT INTO venues (id, name, slug, address) VALUES ($1, 'Another push venue', 's7-push-other', 'nowhere') ON CONFLICT (id) DO NOTHING", [OTHER_VENUE]);
    await pool.query(
      "INSERT INTO spaces (id, venue_id, name, slug, width_m, length_m, height_m, floor_plan_outline) VALUES ($1, $2, 'Grand Hall', 'grand-hall', 21, 10, 7, '[]'::jsonb) ON CONFLICT (id) DO NOTHING",
      [ROOM, VENUE],
    );
    for (const [id, role, name] of [[REQUESTER, "hallkeeper", "Elaine"], [ADMIN, "admin", "Isla"], [STAFF, "staff", "Fiona"]] as const) {
      await pool.query(
        "INSERT INTO users (id, clerk_id, email, name, role, venue_id) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (id) DO NOTHING",
        [id, `clerk_${id}`, `${id}@push.test`, name, role, VENUE],
      );
    }
  }, 300_000);

  beforeEach(async () => {
    await pool.query("DELETE FROM push_subscriptions WHERE venue_id = $1", [VENUE]);
    await pool.query("DELETE FROM requests WHERE venue_id = $1", [VENUE]);
    for (const [userId, endpoint, kind] of [[ADMIN, endpoints.admin, "phone"], [STAFF, endpoints.staff, "desk"], [REQUESTER, endpoints.requester, "phone"]] as const) {
      await pool.query(
        "INSERT INTO push_subscriptions (user_id, venue_id, endpoint, p256dh, auth, device_kind) VALUES ($1, $2, $3, 'k', 'a', $4)",
        [userId, VENUE, endpoint, kind],
      );
    }
  });

  afterEach(async () => {
    // The requester is a hallkeeper of the venue again, whatever a case made of them.
    await pool.query("UPDATE users SET venue_id = $2, role = 'hallkeeper' WHERE id = $1", [REQUESTER, VENUE]);
    delete process.env["VAPID_PUBLIC_KEY"];
    delete process.env["VAPID_PRIVATE_KEY"];
    delete process.env["VAPID_SUBJECT"];
  });

  afterAll(async () => {
    await pool.query("DELETE FROM push_subscriptions WHERE venue_id = $1", [VENUE]);
    await pool.query("DELETE FROM requests WHERE venue_id = $1", [VENUE]);
    await pool.query("DELETE FROM users WHERE id IN ($1, $2, $3, $4)", [REQUESTER, ADMIN, STAFF, WRITER]);
    await pool.query("DELETE FROM spaces WHERE id = $1", [ROOM]);
    await pool.query("DELETE FROM venues WHERE id IN ($1, $2)", [VENUE, OTHER_VENUE]);
    await pool.end();
  });

  async function sends(): Promise<readonly { endpoint: string; event: string; status: string; status_code: number | null }[]> {
    const { rows } = await pool.query<{ endpoint: string; event: string; status: string; status_code: number | null }>(
      `SELECT s.endpoint, p.event, p.status, p.status_code FROM push_sends p JOIN push_subscriptions s ON s.id = p.subscription_id
       WHERE s.venue_id = $1 ORDER BY s.endpoint, p.created_at`, [VENUE],
    );
    return rows;
  }

  it("is off without the VAPID keys: nothing sent, nothing recorded", async () => {
    const records = await sendPush(db, { venueId: VENUE, userIds: [ADMIN], event: "request.landed", title: "t", body: "b", url: "/", tag: "x", idempotencyKeyBase: "push:test:off" });
    expect(records).toEqual([]);
    expect(await sends()).toEqual([]);
  });

  it("a request landed tells the audience's devices, never the one who asked, and only once", async () => {
    const sender = fakeSender();
    const first = await pushForRequestLanded(db, requestFixture(), { send: sender.send });
    expect(first.map((record) => [record.userId, record.status]).sort()).toEqual([[ADMIN, "sent"], [STAFF, "sent"]].sort());
    expect(sender.calls.map((call) => call.endpoint).sort()).toEqual([endpoints.admin, endpoints.staff].sort());
    expect(sender.calls[0]?.payload).toEqual({ event: "request.landed", title: "Refreshments × 6 · Grand Hall", body: "Elaine asked, Grand Hall.", url: `/hallkeeper/today?request=${REQUEST}`, tag: `request:${REQUEST}` });
    expect(sender.calls[0]?.options).toEqual({ ttlSeconds: 300, urgency: "normal" });

    const again = await pushForRequestLanded(db, requestFixture(), { send: sender.send });
    expect(again).toEqual([]);
    expect(sender.calls).toHaveLength(2);
    expect((await sends()).map((row) => row.status)).toEqual(["sent", "sent"]);
  });

  it("a request written down for a client tells the audience's devices, never the one who wrote it", async () => {
    const sender = fakeSender();
    const phoned = requestFixture({ id: "79797979-7979-4797-8797-797979797933", requestedByUserId: null, requestedByName: "Ada Example", requestedByRole: "client" });
    const told = await pushForRequestLanded(db, phoned, { send: sender.send }, STAFF);
    expect(told.map((record) => record.userId).sort()).toEqual([ADMIN, REQUESTER].sort());
    expect(sender.calls[0]?.payload["body"]).toBe("Ada Example asked, Grand Hall.");
  });

  it("a gone subscription is disabled and never tried again; a failure is recorded and tried next time", async () => {
    const sender = fakeSender({ [endpoints.staff]: 410, [endpoints.admin]: 503 });
    const records = await pushForRequestEscalated(db, requestFixture(), [ADMIN, STAFF], { send: sender.send });
    expect(records.map((record) => [record.userId, record.status, record.statusCode]).sort()).toEqual([[ADMIN, "failed", 503], [STAFF, "gone", 410]].sort());
    expect(sender.calls.every((call) => call.options.urgency === "high")).toBe(true);
    const [staffRow] = await db.select({ disabledAt: schema.pushSubscriptions.disabledAt }).from(schema.pushSubscriptions).where(eq(schema.pushSubscriptions.endpoint, endpoints.staff));
    expect(staffRow?.disabledAt).not.toBeNull();

    const healthy = fakeSender();
    const next = await pushForRequestEscalated(db, requestFixture({ id: "79797979-7979-4797-8797-797979797922" }), [ADMIN, STAFF], { send: healthy.send });
    expect(next.map((record) => record.userId)).toEqual([ADMIN]);
  });

  async function raiseRequest(): Promise<void> {
    await pool.query(
      `INSERT INTO requests (id, venue_id, room_id, kind, quantity, urgency, requested_by_user_id, requested_by_name, requested_by_role, audience_roles, state, idempotency_key)
       VALUES ($1, $2, $3, 'refreshments', 6, 'now', $4, 'Elaine', 'hallkeeper', '["admin","staff","hallkeeper"]'::jsonb, 'sent', $5)`,
      [REQUEST, VENUE, ROOM, REQUESTER, randomUUID()],
    );
  }

  it("a reply tells the person who raised the request, never the author of the reply", async () => {
    await raiseRequest();
    const sender = fakeSender();
    const told = await pushForReply(db, { requestId: REQUEST, messageId: "m-1", authorUserId: STAFF, authorName: "Fiona", body: "On its way.", thread: THREAD }, { send: sender.send });
    expect(told.map((record) => record.userId)).toEqual([REQUESTER]);
    expect(sender.calls[0]?.payload).toEqual({ event: "request.replied", title: "Fiona replied", body: "On its way.", url: `/hallkeeper/today?request=${REQUEST}`, tag: `request:${REQUEST}:reply` });

    const own = await pushForReply(db, { requestId: REQUEST, messageId: "m-2", authorUserId: REQUESTER, authorName: "Elaine", body: "Thanks.", thread: THREAD }, { send: sender.send });
    expect(own).toEqual([]);
    expect(sender.calls).toHaveLength(1);

    // The requester also signed in on the corridor wall: a reply's words never
    // go there (D11), while a request landing still does.
    await pool.query(
      "INSERT INTO push_subscriptions (user_id, venue_id, endpoint, p256dh, auth, device_kind) VALUES ($1, $2, $3, 'k', 'a', 'wall')",
      [REQUESTER, VENUE, "https://push.example.test/corridor-wall"],
    );
    const again = await pushForReply(db, { requestId: REQUEST, messageId: "m-3", authorUserId: STAFF, authorName: "Fiona", body: "Done.", thread: THREAD }, { send: sender.send });
    expect(again.map((record) => record.userId)).toEqual([REQUESTER]);
    expect(sender.calls.map((call) => call.endpoint)).not.toContain("https://push.example.test/corridor-wall");
  });

  // Whole-repository audit, api-requests-suppliers-rota-1. A reply was pushed
  // to whoever raised the request as they were when they raised it. Moved to
  // another venue, or taken off the floor, their phone still showed
  // "<name> replied" with the first 140 characters of a staff-private
  // message, on a thread that would itself refuse them.
  it.each([
    ["moved to another venue", OTHER_VENUE, "hallkeeper"],
    ["made a client", VENUE, "client"],
  ] as const)("a reply is not pushed to the person who raised the request once they have been %s", async (how, venueNow, roleNow) => {
    await raiseRequest();
    await pool.query("UPDATE users SET venue_id = $2, role = $3 WHERE id = $1", [REQUESTER, venueNow, roleNow]);
    const sender = fakeSender();
    const told = await pushForReply(db, {
      requestId: REQUEST, messageId: `m-left-${how}`, authorUserId: STAFF, authorName: "Fiona",
      body: "Staff only: the client has complained about the last set-up.", thread: THREAD,
    }, { send: sender.send });
    expect(told).toEqual([]);
    expect(sender.calls).toEqual([]);
    expect(await sends()).toEqual([]);
  });

  it("when no database connection comes in time, a delivered push whose record cannot be written is never written down as failed, a device whose claim cannot be written is left untold this time, and the venue's other devices are still told", async () => {
    // The API's own pool, with a short wait: once the first device is told, every connection is taken, so its
    // record and the next device's claim are refused; then they are given back, and the third device is told.
    const connection = createDbConnection(testUrl ?? "", { connectionWaitMs: 300, onConnectionWait: () => undefined });
    const lent: unknown = Reflect.get(connection.db, "$client");
    if (!(lent instanceof Pool)) throw new Error("The factory did not build pg's pool for this address");
    const pool = lent;
    const held: PoolClient[] = [];
    const letGo = (): void => { for (const client of held.splice(0)) client.release(); };
    const events: string[] = [];
    const note = (...args: unknown[]): void => {
      const [fields] = args;
      const event: unknown = typeof fields === "object" && fields !== null ? Reflect.get(fields, "event") : undefined;
      if (typeof event !== "string") return;
      events.push(event);
      if (event === "push.claim_failed") letGo();
    };
    const logger: FastifyBaseLogger = {
      level: "info",
      fatal: note, error: note, warn: note, info: note, debug: note, trace: note, silent: note,
      child: () => logger,
    };
    const told: string[] = [];
    const send: PushSender = async (subscription) => {
      told.push(subscription.endpoint);
      if (told.length === 1) for (let n = 0; n < 10; n += 1) held.push(await pool.connect());
      return { statusCode: 201 };
    };
    try {
      const answered = await sendPush(connection.db, {
        venueId: VENUE, userIds: [ADMIN, STAFF, REQUESTER], event: "request.landed", title: "t", body: "b", url: "/", tag: "x",
        idempotencyKeyBase: "push:test:no-connection",
      }, { send, logger }).then(
        (records) => ({ statuses: records.map((record) => record.status) }),
        (error: unknown) => ({ threw: connectionWaitRefusalIn(error) === null ? "another error" : "a refused connection" }),
      );
      expect(answered).toEqual({ statuses: ["sent", "sent"] });
      expect(told).toHaveLength(2);
      expect(events).toEqual(["push.record_failed", "push.claim_failed"]);
      // The first device's send stands as pending, never failed; the device whose claim was refused has no row; the
      // third was told and recorded.
      const rows = await sends();
      expect(rows.map((row) => row.status).sort()).toEqual(["pending", "sent"]);
      expect(rows.map((row) => row.endpoint).sort()).toEqual([...told].sort());
    } finally {
      letGo();
      await connection.close();
    }
  });

  it("a reply to a request the floor raised on an event leads to the board, not to the client's own page", async () => {
    await raiseRequest();
    const eventId = randomUUID();
    await db.insert(schema.events).values({ id: eventId, venueId: VENUE, name: "Example dinner", createdBy: ADMIN });
    await pool.query("UPDATE requests SET event_id = $2 WHERE id = $1", [REQUEST, eventId]);
    try {
      const sender = fakeSender();
      await pushForReply(db, {
        requestId: REQUEST, messageId: "m-floor-event", authorUserId: STAFF, authorName: "Fiona", body: "On its way.", thread: { ...THREAD, eventId },
      }, { send: sender.send });
      expect(sender.calls.map((call) => call.payload["url"])).toEqual([`/hallkeeper/today?request=${REQUEST}`]);
    } finally {
      await pool.query("DELETE FROM requests WHERE id = $1", [REQUEST]);
      await pool.query("DELETE FROM events WHERE id = $1", [eventId]);
    }
  });

  /** The request, raised by a client on their event and now with somebody. */
  async function clientsRequest(owner: { readonly ownerUserId: string | null; readonly state: string; readonly handoverToUserId?: string }): Promise<void> {
    await pool.query("UPDATE users SET venue_id = NULL, role = 'client' WHERE id = $1", [REQUESTER]);
    await raiseRequest();
    await pool.query(
      "UPDATE requests SET requested_by_role = 'client', owner_user_id = $2, owner_name = $3, handover_to_user_id = $4, state = $5 WHERE id = $1",
      [REQUEST, owner.ownerUserId, owner.ownerUserId === null ? null : "Fiona", owner.handoverToUserId ?? null, owner.state],
    );
  }
  const CLIENTS_WORDS = {
    requestId: REQUEST, authorUserId: REQUESTER, authorName: "Ada Example", body: "Could they be the gilt ones?",
    thread: { ...THREAD, audience: "client-facing" },
  } as const;

  it("a client who writes is told of to whoever has the request, on the board, and nobody else, and never with what they wrote", async () => {
    await clientsRequest({ ownerUserId: STAFF, state: "accepted" });
    await pool.query(
      "INSERT INTO push_subscriptions (user_id, venue_id, endpoint, p256dh, auth, device_kind) VALUES ($1, $2, $3, 'k', 'a', 'wall')",
      [STAFF, VENUE, "https://push.example.test/corridor-wall"],
    );
    const sender = fakeSender();
    const told = await pushForReply(db, { ...CLIENTS_WORDS, messageId: "m-client-1" }, { send: sender.send });
    expect(told.map((record) => record.userId)).toEqual([STAFF]);
    expect(sender.calls.map((call) => call.endpoint)).toEqual([endpoints.staff]);
    expect(sender.calls[0]?.payload).toEqual({
      event: "request.replied", title: "Ada Example replied", body: "Refreshments × 6 · Grand Hall",
      url: `/hallkeeper/today?request=${REQUEST}`, tag: `request:${REQUEST}:reply`,
    });
    // A colleague's words to the client are no news to whoever has the request.
    const colleagues = await pushForReply(db, { ...CLIENTS_WORDS, messageId: "m-colleague-1", authorUserId: ADMIN, authorName: "Sam" }, { send: sender.send });
    expect(colleagues.map((record) => record.userId)).not.toContain(STAFF);
  });

  // Everybody whom a client's words can be told to: whoever has the request, the relief, and who raised it.
  it("no alert carries what a client wrote, whoever it goes to; what a colleague wrote still stands in theirs", async () => {
    await raiseRequest();
    await pool.query("UPDATE requests SET owner_user_id = $2, owner_name = 'Fiona', handover_to_user_id = $3, state = 'handed-over' WHERE id = $1", [REQUEST, STAFF, ADMIN]);
    await pool.query(
      "INSERT INTO users (id, clerk_id, email, name, role, venue_id) VALUES ($1, $2, $3, 'Ada Example', 'client', NULL) ON CONFLICT (id) DO NOTHING",
      [WRITER, `clerk_${WRITER}`, `${WRITER}@example.test`],
    );
    const sender = fakeSender();
    const words = { ...CLIENTS_WORDS, authorUserId: WRITER, messageId: "m-client-6" };
    const told = await pushForReply(db, words, { send: sender.send });
    expect(told.map((record) => record.userId).sort()).toEqual([ADMIN, REQUESTER, STAFF].sort());
    expect(sender.calls.map((call) => call.payload)).toEqual(told.map(() => expect.objectContaining({ title: "Ada Example replied", body: "Refreshments × 6 · Grand Hall" }) as unknown));
    expect(JSON.stringify(sender.calls)).not.toContain("gilt");
    // Nobody can tell from which side a writer with no account writes: their words stay off the alert too.
    const unknown = await pushForReply(db, { ...words, authorUserId: null, messageId: "m-client-7" }, { send: sender.send });
    expect(unknown).not.toEqual([]);
    expect(JSON.stringify(sender.calls)).not.toContain("gilt");
    const colleague = fakeSender();
    await pushForReply(db, { ...words, authorUserId: ADMIN, authorName: "Sam", body: "On its way.", messageId: "m-colleague-2" }, { send: colleague.send });
    expect(colleague.calls.map((call) => (call.payload as { readonly body: string }).body)).toContain("On its way.");
  });

  it("the client's own words tell the relief too while a request is handed over, and still reach whoever finished it", async () => {
    await clientsRequest({ ownerUserId: STAFF, state: "handed-over", handoverToUserId: ADMIN });
    const handed = await pushForReply(db, { ...CLIENTS_WORDS, messageId: "m-client-2" }, { send: fakeSender().send });
    expect(handed.map((record) => record.userId).sort()).toEqual([ADMIN, STAFF].sort());
    await pool.query("UPDATE requests SET state = 'resolved', outcome = 'done', handover_to_user_id = NULL WHERE id = $1", [REQUEST]);
    const finished = await pushForReply(db, { ...CLIENTS_WORDS, messageId: "m-client-3" }, { send: fakeSender().send });
    expect(finished.map((record) => record.userId)).toEqual([STAFF]);
  });

  it("the client's own words tell nobody of a request nobody has, nor somebody who has left the venue", async () => {
    await clientsRequest({ ownerUserId: null, state: "sent" });
    const sender = fakeSender();
    expect(await pushForReply(db, { ...CLIENTS_WORDS, messageId: "m-client-4" }, { send: sender.send })).toEqual([]);
    await pool.query("UPDATE requests SET owner_user_id = $2, owner_name = 'Fiona', state = 'accepted' WHERE id = $1", [REQUEST, STAFF]);
    await pool.query("UPDATE users SET venue_id = $2 WHERE id = $1", [STAFF, OTHER_VENUE]);
    try {
      expect(await pushForReply(db, { ...CLIENTS_WORDS, messageId: "m-client-5" }, { send: sender.send })).toEqual([]);
    } finally {
      await pool.query("UPDATE users SET venue_id = $2 WHERE id = $1", [STAFF, VENUE]);
    }
    expect(sender.calls).toEqual([]);
  });

  it("a reply on a client-facing request thread still tells the hallkeeper who raised it", async () => {
    await raiseRequest();
    const sender = fakeSender();
    const told = await pushForReply(db, {
      requestId: REQUEST, messageId: "m-client-facing", authorUserId: STAFF, authorName: "Fiona", body: "The client says yes.",
      thread: { ...THREAD, audience: "client-facing" },
    }, { send: sender.send });
    expect(told.map((record) => record.userId)).toEqual([REQUESTER]);
  });
});
