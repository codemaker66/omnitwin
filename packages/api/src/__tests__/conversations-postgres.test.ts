import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LAYOUT_STYLES } from "@omnitwin/types";
import * as schema from "../db/schema.js";
import {
  clientConversationSnapshot,
  conversationCursorLockKey,
  listMessagesCore,
  listThreadsCore,
  markReceiptCore,
  openThreadCore,
  postSystemMessage,
  sendClientMessageCore,
  sendMessageCore,
  type ConversationActor,
  type ConversationDeny,
} from "../services/conversations.js";
import { requireEventAccessTestDatabaseUrl } from "../scripts/run-event-access-postgres-tests.js";
import { maySeeEvent } from "../services/event-participation.js";
import { letInTo, takenOff } from "./helpers/let-in.js";

// Goal 19 S1 — the gates only real rows can prove: a thread opened once per
// slot per audience, the audience held on every read and write, the client
// admitted while they are let in to the event and shut out the instant they
// are taken off it, one message
// under a replayed key, cursors that only go forward, and receipts that are
// facts rather than ticks.
//
// Never loads .env and never falls back to DATABASE_URL. The target must be an
// explicitly named disposable database of the event-access gate
// (scripts/run-event-access-postgres-tests.ts).
process.env["NODE_ENV"] = "test";
const target = process.env["VENVIEWER_EVENT_ACCESS_TEST_DATABASE_URL"];
if (target !== undefined) requireEventAccessTestDatabaseUrl(target);

function isDeny(result: unknown): result is ConversationDeny {
  return typeof result === "object" && result !== null && "ok" in result && (result as { readonly ok: unknown }).ok === false;
}

function granted<T>(result: T | ConversationDeny): Exclude<T, ConversationDeny> {
  if (isDeny(result)) throw new Error(`expected success, got ${result.code}: ${result.error}`);
  return result as Exclude<T, ConversationDeny>;
}

function refused(result: unknown): ConversationDeny {
  if (!isDeny(result)) throw new Error("expected a refusal");
  return result;
}

describe.skipIf(target === undefined)("conversations on migrated PostgreSQL", () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    pool = new Pool({
      connectionString: target,
      application_name: `s1_conversations_${randomUUID()}`,
      max: 8,
      options: "-c statement_timeout=10000 -c lock_timeout=8000",
    });
    const name = (await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name;
    expect(name).toBe(new URL(target).pathname.slice(1));
    await migrate(drizzle(pool), { migrationsFolder: resolve(import.meta.dirname, "../../drizzle") });
    db = drizzle(pool, { schema });
  }, 120_000);

  afterAll(async () => { await pool.end(); });

  interface Fixture {
    readonly venueId: string;
    readonly otherVenueId: string;
    readonly roomId: string;
    readonly eventId: string;
    readonly bookingId: string;
    readonly planId: string;
    readonly admin: ConversationActor;
    readonly staff: ConversationActor;
    readonly hallkeeper: ConversationActor;
    readonly client: ConversationActor;
    readonly stranger: ConversationActor;
    readonly outsider: ConversationActor;
  }

  async function fixture(): Promise<Fixture> {
    const venueId = randomUUID();
    const otherVenueId = randomUUID();
    const roomId = randomUUID();
    const eventId = randomUUID();
    const bookingId = randomUUID();
    const configurationId = randomUUID();
    const outline = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];

    for (const id of [venueId, otherVenueId]) {
      await db.insert(schema.venues).values({ id, name: "TEST ONLY s1 conversations", slug: id, address: "Disposable fixture" });
    }
    await db.insert(schema.spaces).values({
      id: roomId, venueId, name: "Grand Hall", slug: "grand-hall", widthM: "21", lengthM: "10", heightM: "7", floorPlanOutline: outline,
    });

    const people = {
      admin: { id: randomUUID(), role: "admin", venueId, name: "The administrator" },
      staff: { id: randomUUID(), role: "staff", venueId, name: "Fiona" },
      hallkeeper: { id: randomUUID(), role: "hallkeeper", venueId, name: "Elaine" },
      client: { id: randomUUID(), role: "client", venueId: null, name: "Morag" },
      stranger: { id: randomUUID(), role: "client", venueId: null, name: "Somebody Else" },
      outsider: { id: randomUUID(), role: "admin", venueId: otherVenueId, name: "Someone from elsewhere" },
    } as const;
    for (const person of Object.values(people)) {
      await db.insert(schema.users).values({
        id: person.id, venueId: person.venueId, name: person.name, email: `${person.id}@s1.invalid`, role: person.role,
      });
    }

    await db.insert(schema.events).values({ id: eventId, venueId, name: "Fixture event", createdBy: people.admin.id });
    await db.insert(schema.bookings).values({
      id: bookingId, venueId, spaceId: roomId, eventId, kind: "ink", title: "Fixture booking", createdBy: people.admin.id,
      startsAt: new Date("2030-01-10T10:00:00.000Z"), endsAt: new Date("2030-01-10T12:00:00.000Z"),
    });
    // A plan of the client's own that serves the event, and the client let in to it.
    await db.insert(schema.configurations).values({
      id: configurationId, spaceId: roomId, venueId, userId: people.client.id, name: "The client's plan", layoutStyle: LAYOUT_STYLES[0],
    });
    await db.insert(schema.eventConfigurationLinks).values({ eventId, configurationId, linkType: "source_configuration" });
    await letInTo(db, eventId, people.client.id);

    const actor = (person: { readonly id: string; readonly role: string; readonly venueId: string | null; readonly name: string }): ConversationActor => ({
      id: person.id, name: person.name, role: person.role, venueId: person.venueId, platformRole: "none",
    });
    return {
      venueId, otherVenueId, roomId, eventId, bookingId, planId: configurationId,
      admin: actor(people.admin), staff: actor(people.staff), hallkeeper: actor(people.hallkeeper),
      client: actor(people.client), stranger: actor(people.stranger), outsider: actor(people.outsider),
    };
  }

  const send = (body: string, idempotencyKey = randomUUID()) => ({ body, idempotencyKey });

  /** Who a message is recorded as delivered to, and when, as the table holds
   *  it: a page shows an author only what other people did, to the millisecond. */
  async function receiptRows(messageId: string): Promise<readonly { readonly recipient: string; readonly delivered: string }[]> {
    const { rows } = await pool.query<{ recipient: string; delivered: string }>(
      "SELECT recipient_user_id AS recipient, delivered_at::text AS delivered FROM message_receipts WHERE message_id = $1", [messageId]);
    return rows;
  }

  it("opens the slot's conversation once, however many times it is asked for", async () => {
    const f = await fixture();
    const first = granted(await openThreadCore(db, f.admin, f.venueId, { audience: "staff-private", subject: "booking", bookingId: f.bookingId }));
    const second = granted(await openThreadCore(db, f.hallkeeper, f.venueId, { audience: "staff-private", subject: "booking", bookingId: f.bookingId }));
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.thread.id).toBe(first.thread.id);
    // The booking's event rides along, so the client's event page finds it.
    expect(first.thread.eventId).toBe(f.eventId);
    expect(first.thread.messageCount).toBe(0);
  });

  it("keeps a hallkeeper from opening a client-facing thread by hand, and lets the office", async () => {
    const f = await fixture();
    expect(refused(await openThreadCore(db, f.hallkeeper, f.venueId, { audience: "client-facing", subject: "booking", bookingId: f.bookingId })).status).toBe(403);
    const opened = granted(await openThreadCore(db, f.staff, f.venueId, { audience: "client-facing", subject: "booking", bookingId: f.bookingId }));
    expect(opened.thread.audience).toBe("client-facing");
  });

  it("makes a second thread for the other audience rather than widening the first", async () => {
    const f = await fixture();
    const priv = granted(await openThreadCore(db, f.staff, f.venueId, { audience: "staff-private", subject: "booking", bookingId: f.bookingId }));
    const pub = granted(await openThreadCore(db, f.staff, f.venueId, { audience: "client-facing", subject: "booking", bookingId: f.bookingId }));
    expect(pub.thread.id).not.toBe(priv.thread.id);
    expect(priv.thread.audience).toBe("staff-private");
    expect(pub.thread.audience).toBe("client-facing");

    // Listing filters by the stored audience: the hallkeeper sees the floor's
    // thread and not the client's booking thread; the office sees both.
    const seenByHallkeeper = granted(await listThreadsCore(db, f.hallkeeper, f.venueId, { bookingId: f.bookingId }));
    expect(seenByHallkeeper.map((thread) => thread.id)).toEqual([priv.thread.id]);
    const seenByAdmin = granted(await listThreadsCore(db, f.admin, f.venueId, { bookingId: f.bookingId }));
    expect(seenByAdmin.map((thread) => thread.id).sort()).toEqual([priv.thread.id, pub.thread.id].sort());
    expect(refused(await listThreadsCore(db, f.outsider, f.venueId, { bookingId: f.bookingId })).status).toBe(403);
  });

  // Goal 19 D2 row 6, confirmed for S4: the floor's thread is the floor's.
  // canManageVenue admits a hallkeeper to the venue's thread routes, so the
  // gate is not changed here; this holds the row as behaviour, not prose.
  it("lets a hallkeeper open, read and write the floor's thread, and never the client's booking thread (D2 row 6)", async () => {
    const f = await fixture();
    const opened = granted(await openThreadCore(db, f.hallkeeper, f.venueId, { audience: "staff-private", subject: "booking", bookingId: f.bookingId }));
    expect(opened.created).toBe(true);
    const sent = granted(await sendMessageCore(db, f.hallkeeper, opened.thread.id, send("Chairs are out; doors at six.")));
    expect(sent.message.authorRole).toBe("hallkeeper");
    expect(granted(await listMessagesCore(db, f.hallkeeper, opened.thread.id, { after: 0, limit: 50 })).messages.map((m) => m.body))
      .toEqual(["Chairs are out; doors at six."]);
    expect(granted(await listThreadsCore(db, f.hallkeeper, f.venueId, { bookingId: f.bookingId })).map((thread) => thread.id)).toEqual([opened.thread.id]);

    const clientFacing = granted(await openThreadCore(db, f.staff, f.venueId, { audience: "client-facing", subject: "booking", bookingId: f.bookingId })).thread;
    expect(refused(await listMessagesCore(db, f.hallkeeper, clientFacing.id, { after: 0, limit: 50 })).status).toBe(403);
    expect(refused(await sendMessageCore(db, f.hallkeeper, clientFacing.id, send("hello?"))).status).toBe(403);
    // Listing is filtered by the stored audience: the client's thread never appears.
    expect(granted(await listThreadsCore(db, f.hallkeeper, f.venueId, { bookingId: f.bookingId })).map((thread) => thread.id)).toEqual([opened.thread.id]);
  });

  it("sends a message once under a replayed key, even when two phones race", async () => {
    const f = await fixture();
    const thread = granted(await openThreadCore(db, f.staff, f.venueId, { audience: "staff-private", subject: "booking", bookingId: f.bookingId })).thread;
    const key = randomUUID();
    const first = granted(await sendMessageCore(db, f.staff, thread.id, send("Doors at six", key)));
    const again = granted(await sendMessageCore(db, f.staff, thread.id, send("Doors at six", key)));
    expect(first.replay).toBe(false);
    expect(again.replay).toBe(true);
    expect(again.message.id).toBe(first.message.id);

    const raced = randomUUID();
    const [a, b] = await Promise.all([
      sendMessageCore(db, f.staff, thread.id, send("Chairs are out", raced)),
      sendMessageCore(db, f.hallkeeper, thread.id, send("Chairs are out", raced)),
    ]);
    expect(granted(a).message.id).toBe(granted(b).message.id);
    const rows = await db.select().from(schema.messages).where(eq(schema.messages.threadId, thread.id));
    expect(rows).toHaveLength(2);
    const [counted] = await db.select().from(schema.threads).where(eq(schema.threads.id, thread.id));
    expect(counted?.messageCount).toBe(2);
    expect(counted?.lastCursor).toBe(Math.max(...rows.map((row) => row.cursor)));
  });

  it("takes one thread's cursors in the order its messages commit, so reading on never skips one", async () => {
    const f = await fixture();
    const thread = granted(await openThreadCore(db, f.staff, f.venueId, { audience: "staff-private", subject: "booking", bookingId: f.bookingId })).thread;
    // An earlier send holds the venue's message lock on its own connection
    // while a later one arrives; the earlier one's message is written after
    // the later one has started, and commits first.
    const earlier = await pool.connect();
    try {
      await earlier.query("BEGIN");
      await earlier.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [conversationCursorLockKey(f.venueId)]);
      const later = sendMessageCore(db, f.hallkeeper, thread.id, send("Chairs out by five."));
      // The later send waits for the venue's message lock.
      for (let tries = 0; ; tries += 1) {
        const waiting = await pool.query<{ waiting: string }>(
          "SELECT count(*) AS waiting FROM pg_stat_activity WHERE datname = current_database() AND application_name = current_setting('application_name') AND wait_event_type = 'Lock'",
        );
        if (Number(waiting.rows[0]?.waiting ?? 0) > 0) break;
        if (tries > 200) throw new Error("the later send never waited for the venue's message lock");
        await new Promise((resolve) => { setTimeout(resolve, 10); });
      }
      const first = await postSystemMessage(drizzle(earlier, { schema }), thread.id, "Doors at six.");
      await earlier.query("COMMIT");
      const second = granted(await later).message;
      if (first === null) throw new Error("the earlier message was not written");
      // Commit order and cursor order agree: whoever read after the first
      // commit and reads on from its cursor still gets the second message.
      expect(second.cursor).toBeGreaterThan(first.cursor);
      const onwards = granted(await listMessagesCore(db, f.admin, thread.id, { after: first.cursor, limit: 50 }));
      expect(onwards.messages.map((message) => message.body)).toEqual(["Chairs out by five."]);
      const [counted] = await db.select().from(schema.threads).where(eq(schema.threads.id, thread.id));
      expect(counted?.lastCursor).toBe(second.cursor);
    } finally {
      await earlier.query("ROLLBACK").catch(() => undefined);
      earlier.release();
    }
  });

  it("hands back only what is newer than the cursor, in order", async () => {
    const f = await fixture();
    const thread = granted(await openThreadCore(db, f.staff, f.venueId, { audience: "staff-private", subject: "booking", bookingId: f.bookingId })).thread;
    const one = granted(await sendMessageCore(db, f.staff, thread.id, send("one"))).message;
    const two = granted(await sendMessageCore(db, f.staff, thread.id, send("two"))).message;
    const three = granted(await sendMessageCore(db, f.hallkeeper, thread.id, send("three"))).message;
    expect(one.cursor).toBeLessThan(two.cursor);
    expect(two.cursor).toBeLessThan(three.cursor);

    const page = granted(await listMessagesCore(db, f.admin, thread.id, { after: one.cursor, limit: 50 }));
    expect(page.messages.map((message) => message.body)).toEqual(["two", "three"]);
    expect(page.cursor).toBe(three.cursor);
    const nothing = granted(await listMessagesCore(db, f.admin, thread.id, { after: three.cursor, limit: 50 }));
    expect(nothing.messages).toEqual([]);
    expect(nothing.cursor).toBe(three.cursor);
  });

  it("admits the event's client to the client-facing thread and never to the staff-private one", async () => {
    const f = await fixture();
    const priv = granted(await openThreadCore(db, f.staff, f.venueId, { audience: "staff-private", subject: "booking", bookingId: f.bookingId })).thread;
    const pub = granted(await openThreadCore(db, f.staff, f.venueId, { audience: "client-facing", subject: "booking", bookingId: f.bookingId })).thread;
    await sendMessageCore(db, f.staff, priv.id, send("Private: the client is late paying"));
    await sendMessageCore(db, f.staff, pub.id, send("We have you from ten"));

    expect(granted(await listMessagesCore(db, f.client, pub.id, { after: 0, limit: 50 })).messages.map((m) => m.body)).toEqual(["We have you from ten"]);
    expect(refused(await listMessagesCore(db, f.client, priv.id, { after: 0, limit: 50 })).status).toBe(403);
    expect(refused(await sendMessageCore(db, f.client, priv.id, send("hello?"))).status).toBe(403);
    expect(refused(await listMessagesCore(db, f.stranger, pub.id, { after: 0, limit: 50 })).status).toBe(403);
    expect(refused(await listMessagesCore(db, f.outsider, pub.id, { after: 0, limit: 50 })).status).toBe(403);
    expect(refused(await listMessagesCore(db, f.outsider, priv.id, { after: 0, limit: 50 })).status).toBe(403);
    // A hallkeeper reaches a client's words only through a request.
    expect(refused(await listMessagesCore(db, f.hallkeeper, pub.id, { after: 0, limit: 50 })).status).toBe(403);
    expect(granted(await listMessagesCore(db, f.hallkeeper, priv.id, { after: 0, limit: 50 })).messages).toHaveLength(1);
  });

  it("closes the client's reads and writes the instant they are taken off the event, though their plan still serves it", async () => {
    const f = await fixture();
    const pub = granted(await openThreadCore(db, f.staff, f.venueId, { audience: "client-facing", subject: "booking", bookingId: f.bookingId })).thread;
    granted(await sendMessageCore(db, f.client, pub.id, send("Can we have the Saloon too?")));
    expect(await maySeeEvent(db, f.client.id, f.eventId)).toBe(true);

    await takenOff(db, f.eventId, f.client.id);

    expect(await maySeeEvent(db, f.client.id, f.eventId)).toBe(false);
    expect(refused(await sendMessageCore(db, f.client, pub.id, send("Hello?"))).status).toBe(403);
    expect(refused(await listMessagesCore(db, f.client, pub.id, { after: 0, limit: 50 })).status).toBe(403);
    expect(refused(await clientConversationSnapshot(db, f.client, f.eventId, 0)).status).toBe(403);
    expect(refused(await sendClientMessageCore(db, f.client, f.eventId, send("Hello?"))).status).toBe(403);
  });

  it("keeps the client's door open when their plan goes: the plan never opened it", async () => {
    // DELETE /configurations/:id soft-deletes a plan. Who may see the event is
    // on the event's own list, and only taking them off it closes the door.
    const f = await fixture();
    const pub = granted(await openThreadCore(db, f.staff, f.venueId, { audience: "client-facing", subject: "booking", bookingId: f.bookingId })).thread;
    granted(await sendMessageCore(db, f.client, pub.id, send("Ten more chairs, please.")));

    await db.update(schema.configurations).set({ deletedAt: new Date() }).where(eq(schema.configurations.id, f.planId));

    expect(await maySeeEvent(db, f.client.id, f.eventId)).toBe(true);
    granted(await sendClientMessageCore(db, f.client, f.eventId, send("Still there?")));
    expect(granted(await clientConversationSnapshot(db, f.client, f.eventId, 0)).messages.map((message) => message.body))
      .toEqual(["Ten more chairs, please.", "Still there?"]);
  });

  it("answers a client the same of somebody else's event as of one that is not there, and tells the office which it is", async () => {
    const f = await fixture();
    const nowhere = randomUUID();
    for (const eventId of [f.eventId, nowhere]) {
      expect(refused(await clientConversationSnapshot(db, f.stranger, eventId, 0))).toEqual(refused(await clientConversationSnapshot(db, f.stranger, randomUUID(), 0)));
      expect(refused(await sendClientMessageCore(db, f.stranger, eventId, send("Hello?"))).status).toBe(403);
    }
    expect(refused(await clientConversationSnapshot(db, f.staff, nowhere, 0)).status).toBe(404);
  });

  it("records delivered, read and acknowledged as facts, never ahead of time", async () => {
    const f = await fixture();
    const pub = granted(await openThreadCore(db, f.staff, f.venueId, { audience: "client-facing", subject: "booking", bookingId: f.bookingId })).thread;
    const sent = granted(await sendMessageCore(db, f.staff, pub.id, send("Doors open at seven")));
    expect(sent.message.receipts).toEqual([]);

    // Nobody has fetched it: the author sees no tick.
    const unseen = granted(await listMessagesCore(db, f.staff, pub.id, { after: 0, limit: 50 }));
    expect(unseen.messages[0]?.receipts).toEqual([]);

    // The client's screen is sent it. Whether the answer arrived nobody can
    // tell yet, so the author still sees no tick.
    const fetched = granted(await listMessagesCore(db, f.client, pub.id, { after: 0, limit: 50 }));
    expect(fetched.messages.map((message) => message.id)).toEqual([sent.message.id]);
    expect(granted(await listMessagesCore(db, f.staff, pub.id, { after: 0, limit: 50 })).messages[0]?.receipts).toEqual([]);

    // It asks for what comes after it, so it has it: delivered, not read.
    expect(granted(await listMessagesCore(db, f.client, pub.id, { after: fetched.cursor, limit: 50 })).messages).toEqual([]);
    const delivered = granted(await listMessagesCore(db, f.staff, pub.id, { after: 0, limit: 50 })).messages[0]?.receipts ?? [];
    expect(delivered).toHaveLength(1);
    expect(delivered[0]?.recipientName).toBe("Morag");
    expect(delivered[0]?.deliveredAt).not.toBeNull();
    expect(delivered[0]?.readAt).toBeNull();
    expect(delivered[0]?.acknowledgedAt).toBeNull();

    // The client's screen says read; then the client presses.
    const read = granted(await markReceiptCore(db, f.client, sent.message.id, { mark: "read" }));
    expect(read.receipt.readAt).not.toBeNull();
    const acknowledged = granted(await markReceiptCore(db, f.client, sent.message.id, { mark: "acknowledged" }));
    expect(acknowledged.receipt.acknowledgedAt).not.toBeNull();
    // The first instant stands.
    expect(acknowledged.receipt.readAt).toBe(read.receipt.readAt);

    const final = granted(await listMessagesCore(db, f.staff, pub.id, { after: 0, limit: 50 })).messages[0]?.receipts ?? [];
    expect(final[0]?.readAt).toBe(read.receipt.readAt);
    expect(final[0]?.acknowledgedAt).toBe(acknowledged.receipt.acknowledgedAt);

    // The author cannot tick their own message.
    expect(refused(await markReceiptCore(db, f.staff, sent.message.id, { mark: "read" })).code).toBe("OWN_MESSAGE");
  });

  it("says nothing of a message whose answer was lost, and keeps the first instant of one that arrived", async () => {
    const f = await fixture();
    const pub = granted(await openThreadCore(db, f.staff, f.venueId, { audience: "client-facing", subject: "booking", bookingId: f.bookingId })).thread;
    const one = granted(await sendMessageCore(db, f.staff, pub.id, send("Doors open at seven"))).message;
    granted(await listMessagesCore(db, f.client, pub.id, { after: 0, limit: 50 }));
    granted(await listMessagesCore(db, f.client, pub.id, { after: one.cursor, limit: 50 }));
    const first = await receiptRows(one.id);
    expect(first.map((row) => row.recipient)).toEqual([f.client.id]);

    // The answer is lost on the way, so the screen asks from the same place again.
    const two = granted(await sendMessageCore(db, f.staff, pub.id, send("The lift is out"))).message;
    for (let tries = 0; tries < 2; tries += 1) {
      const lost = granted(await listMessagesCore(db, f.client, pub.id, { after: one.cursor, limit: 50 }));
      expect(lost.messages.map((message) => message.id)).toEqual([two.id]);
    }
    expect(await receiptRows(two.id)).toEqual([]);
    expect(await receiptRows(one.id)).toEqual(first);

    granted(await listMessagesCore(db, f.client, pub.id, { after: two.cursor, limit: 50 }));
    expect((await receiptRows(two.id)).map((row) => row.recipient)).toEqual([f.client.id]);
    expect(await receiptRows(one.id)).toEqual(first);
  });

  it("records a conversation's messages only, and never the asker's own", async () => {
    const f = await fixture();
    const floor = granted(await openThreadCore(db, f.staff, f.venueId, { audience: "staff-private", subject: "booking", bookingId: f.bookingId })).thread;
    const pub = granted(await openThreadCore(db, f.staff, f.venueId, { audience: "client-facing", subject: "booking", bookingId: f.bookingId })).thread;
    const note = granted(await sendMessageCore(db, f.staff, floor.id, send("Private: the client is late paying"))).message;
    const said = granted(await sendMessageCore(db, f.staff, pub.id, send("We have you from ten"))).message;
    const step = await db.transaction((tx) => postSystemMessage(tx, pub.id, "Fiona has this"));
    if (step === null) throw new Error("the system's message was not written");

    // A cursor counts the whole venue's messages, so this one is past the
    // floor's note as well, which the administrator has not been shown.
    granted(await listMessagesCore(db, f.admin, pub.id, { after: step.cursor, limit: 50 }));
    expect(await receiptRows(note.id)).toEqual([]);
    expect((await receiptRows(said.id)).map((row) => row.recipient)).toEqual([f.admin.id]);
    // What the system wrote is nobody's own, so it is received like the rest.
    expect((await receiptRows(step.id)).map((row) => row.recipient)).toEqual([f.admin.id]);

    granted(await listMessagesCore(db, f.staff, floor.id, { after: note.cursor, limit: 50 }));
    expect(await receiptRows(note.id)).toEqual([]);
  });

  it("looks at the newest of a long conversation, so a new message is never left out behind the old", async () => {
    const f = await fixture();
    const floor = granted(await openThreadCore(db, f.staff, f.venueId, { audience: "staff-private", subject: "booking", bookingId: f.bookingId })).thread;
    const written = await db.insert(schema.messages).values(Array.from({ length: 201 }, (_, index) => ({
      threadId: floor.id, venueId: f.venueId, kind: "text" as const, authorUserId: f.staff.id, authorName: f.staff.name, authorRole: f.staff.role, body: `Note ${String(index)}`,
    }))).returning({ id: schema.messages.id, cursor: schema.messages.cursor });
    const [oldest, ...rest] = written.sort((left, right) => left.cursor - right.cursor);
    const newest = rest.at(-1);
    if (oldest === undefined || newest === undefined) throw new Error("the conversation was not written");

    granted(await listMessagesCore(db, f.admin, floor.id, { after: newest.cursor, limit: 50 }));
    expect((await receiptRows(newest.id)).map((row) => row.recipient)).toEqual([f.admin.id]);
    // Two hundred is the most a page holds, so all of the newest page is
    // recorded; a screen that read its way here asked past the oldest before.
    const [first] = rest;
    if (first === undefined) throw new Error("the conversation was not written");
    expect((await receiptRows(first.id)).map((row) => row.recipient)).toEqual([f.admin.id]);
    expect(await receiptRows(oldest.id)).toEqual([]);
  });

  it("names who has read a message in the order they read it, whoever had it first", async () => {
    const f = await fixture();
    const floor = granted(await openThreadCore(db, f.staff, f.venueId, { audience: "staff-private", subject: "booking", bookingId: f.bookingId })).thread;
    const sent = granted(await sendMessageCore(db, f.staff, floor.id, send("Chairs are out.")));
    const names = async (): Promise<readonly string[]> =>
      (granted(await listMessagesCore(db, f.staff, floor.id, { after: 0, limit: 50 })).messages[0]?.receipts ?? []).map((receipt) => receipt.recipientName);

    granted(await listMessagesCore(db, f.hallkeeper, floor.id, { after: sent.message.cursor, limit: 50 }));
    granted(await listMessagesCore(db, f.admin, floor.id, { after: sent.message.cursor, limit: 50 }));
    expect(await names()).toEqual(["Elaine", "The administrator"]);

    granted(await markReceiptCore(db, f.admin, sent.message.id, { mark: "read" }));
    expect(await names()).toEqual(["The administrator", "Elaine"]);
    granted(await markReceiptCore(db, f.hallkeeper, sent.message.id, { mark: "acknowledged" }));
    expect(await names()).toEqual(["The administrator", "Elaine"]);
  });

  it("gives the client one snapshot of the event's client-facing threads from a cursor, with the server's clock", async () => {
    const f = await fixture();
    const pub = granted(await openThreadCore(db, f.staff, f.venueId, { audience: "client-facing", subject: "booking", bookingId: f.bookingId })).thread;
    granted(await sendMessageCore(db, f.staff, pub.id, send("We have you from ten")));
    const asked = granted(await sendClientMessageCore(db, f.client, f.eventId, send("Could we come at nine to set up?")));
    expect(asked.thread.subject).toBe("event");
    const askedAgain = granted(await sendClientMessageCore(db, f.client, f.eventId, send("And park round the back?")));
    expect(askedAgain.thread.id).toBe(asked.thread.id);

    const before = Date.now();
    const snapshot = granted(await clientConversationSnapshot(db, f.client, f.eventId, 0));
    expect(snapshot.threads.map((thread) => thread.subject).sort()).toEqual(["booking", "event"]);
    expect(snapshot.messages.map((message) => message.body)).toEqual([
      "We have you from ten", "Could we come at nine to set up?", "And park round the back?",
    ]);
    expect(snapshot.cursor).toBe(askedAgain.message.cursor);
    expect(snapshot.serverNowMs).toBeGreaterThanOrEqual(before);
    expect(snapshot.serverNowMs).toBeLessThanOrEqual(Date.now());

    const later = granted(await clientConversationSnapshot(db, f.client, f.eventId, snapshot.cursor));
    expect(later.messages).toEqual([]);
    expect(later.cursor).toBe(snapshot.cursor);
  });

  it("tells the office that the client has a message once the client's page asks for the next, and never of a floor's note", async () => {
    const f = await fixture();
    const floor = granted(await openThreadCore(db, f.staff, f.venueId, { audience: "staff-private", subject: "booking", bookingId: f.bookingId })).thread;
    const pub = granted(await openThreadCore(db, f.staff, f.venueId, { audience: "client-facing", subject: "booking", bookingId: f.bookingId })).thread;
    const note = granted(await sendMessageCore(db, f.staff, floor.id, send("Private: the client is late paying"))).message;
    // Another client's event at the same venue, with a conversation of its own.
    const otherEventId = randomUUID();
    await db.insert(schema.events).values({ id: otherEventId, venueId: f.venueId, name: "Another client's event", createdBy: f.admin.id });
    const others = granted(await openThreadCore(db, f.staff, f.venueId, { audience: "client-facing", subject: "event", eventId: otherEventId })).thread;
    const toOthers = granted(await sendMessageCore(db, f.staff, others.id, send("Your piper is booked"))).message;
    const said = granted(await sendMessageCore(db, f.staff, pub.id, send("We have you from ten"))).message;

    // Sent, which is not yet arrived.
    const snapshot = granted(await clientConversationSnapshot(db, f.client, f.eventId, 0));
    expect(snapshot.messages.map((message) => message.id)).toEqual([said.id]);
    expect(await receiptRows(said.id)).toEqual([]);

    // The page asks on from the cursor it was given, which is past the floor's
    // note and the other client's message too: those it was never shown.
    expect(granted(await clientConversationSnapshot(db, f.client, f.eventId, snapshot.cursor)).messages).toEqual([]);
    const seenByOffice = granted(await listMessagesCore(db, f.staff, pub.id, { after: 0, limit: 50 })).messages[0]?.receipts ?? [];
    expect(seenByOffice.map((receipt) => [receipt.recipientName, receipt.readAt])).toEqual([["Morag", null]]);
    expect(note.cursor).toBeLessThan(snapshot.cursor);
    expect(await receiptRows(note.id)).toEqual([]);
    expect(toOthers.cursor).toBeLessThan(snapshot.cursor);
    expect(await receiptRows(toOthers.id)).toEqual([]);
  });

  /** Sessions of this test's own pool waiting on one of these lock kinds:
   *  other suites on the same database never count. */
  async function ownLockWaits(kinds: readonly string[]): Promise<number> {
    const { rows } = await pool.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name = current_setting('application_name') AND wait_event_type = 'Lock' AND wait_event = ANY($1::text[])",
      [[...kinds]]);
    return rows[0]?.n ?? 0;
  }

  it("never hands out a cursor that a message committing later can pass, across the event's threads (supplier-requests-5)", async () => {
    const f = await fixture();
    const booking = granted(await openThreadCore(db, f.staff, f.venueId, { audience: "client-facing", subject: "booking", bookingId: f.bookingId })).thread;
    granted(await sendMessageCore(db, f.staff, booking.id, send("We have you from ten")));
    granted(await sendClientMessageCore(db, f.client, f.eventId, send("Could we come at nine?")));
    const start = granted(await clientConversationSnapshot(db, f.client, f.eventId, 0));
    expect(start.messages).toHaveLength(2);

    // A: a step recorded on the booking's thread takes its cursor and has not
    // yet committed (a request's transaction, say).
    let release = (): void => undefined;
    const gate = new Promise<void>((done) => { release = done; });
    let takenCursor = (_cursor: number): void => undefined;
    const taken = new Promise<number>((done) => { takenCursor = done; });
    const held = db.transaction(async (tx) => {
      const step = await postSystemMessage(tx, booking.id, "Fiona has this");
      takenCursor(step?.cursor ?? -1);
      await gate;
    });
    const c1 = await taken;
    expect(c1).toBeGreaterThan(start.cursor);

    // B: the office answers on the event's own thread meanwhile.
    let bSettled = false;
    const answered = sendClientMessageCore(db, f.staff, f.eventId, send("Nine is fine.")).finally(() => { bSettled = true; });
    // Either B waits for A (the fix), or B has committed with a cursor past A's.
    for (let tries = 0; !bSettled && (await ownLockWaits(["advisory"])) === 0; tries += 1) {
      if (tries > 500) throw new Error("the second send neither waited nor finished");
      await new Promise((done) => setTimeout(done, 10));
    }

    // While A is open, no read hands out a cursor at or past A's.
    const meanwhile = granted(await clientConversationSnapshot(db, f.client, f.eventId, start.cursor));
    expect(meanwhile.cursor).toBeLessThan(c1);

    release();
    await held;
    const b = granted(await answered);
    expect(b.message.cursor).toBeGreaterThan(c1);

    // Reading on from what was handed out finds both, in the order they committed.
    const after = granted(await clientConversationSnapshot(db, f.client, f.eventId, meanwhile.cursor));
    expect(after.messages.map((message) => [message.body, message.cursor])).toEqual([
      ["Fiona has this", c1], ["Nine is fine.", b.message.cursor],
    ]);
    const [thread] = await db.select({ lastCursor: schema.threads.lastCursor }).from(schema.threads).where(eq(schema.threads.id, booking.id));
    expect(thread?.lastCursor).toBe(c1);
  });

  it("never lets a later commit pass a message that has drawn its cursor and stalled (supplier-requests-5)", async () => {
    const f = await fixture();
    const booking = granted(await openThreadCore(db, f.staff, f.venueId, { audience: "client-facing", subject: "booking", bookingId: f.bookingId })).thread;
    granted(await sendClientMessageCore(db, f.client, f.eventId, send("Could we come at nine?")));
    const start = granted(await clientConversationSnapshot(db, f.client, f.eventId, 0));

    // A's insert draws its cursor and then waits at its foreign-key check on
    // the thread's row, which a second connection holds. Only a lock taken
    // before the cursor is drawn makes the office's answer wait behind it.
    const holder = await pool.connect();
    let released = false;
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT id FROM threads WHERE id = $1 FOR UPDATE", [booking.id]);
      const a = db.transaction(async (tx) => postSystemMessage(tx, booking.id, "Fiona has this"));
      for (let tries = 0; (await ownLockWaits(["transactionid", "tuple"])) === 0; tries += 1) {
        if (tries > 300) throw new Error("the first message never stalled");
        await new Promise((done) => setTimeout(done, 10));
      }
      let bSettled = false;
      const b = sendClientMessageCore(db, f.staff, f.eventId, send("Nine is fine.")).finally(() => { bSettled = true; });
      for (let tries = 0; !bSettled && (await ownLockWaits(["advisory"])) === 0; tries += 1) {
        if (tries > 300) throw new Error("the second send neither waited nor finished");
        await new Promise((done) => setTimeout(done, 10));
      }
      const meanwhile = granted(await clientConversationSnapshot(db, f.client, f.eventId, start.cursor));
      await holder.query("ROLLBACK");
      released = true;
      await a;
      granted(await b);
      const after = granted(await clientConversationSnapshot(db, f.client, f.eventId, meanwhile.cursor));
      expect([...meanwhile.messages, ...after.messages].map((message) => message.body).sort()).toEqual(["Fiona has this", "Nine is fine."]);
    } finally {
      if (!released) await holder.query("ROLLBACK").catch(() => undefined);
      holder.release();
    }
  });

  /** `db`, with `between` run once the first read of the threads table has
   *  answered and before the snapshot's next statement: the gap between two
   *  of its reads, held open. */
  function pausedAfterThreadsRead(base: typeof db, between: () => Promise<void>): typeof db {
    let paused = false;
    return new Proxy(base, {
      get(target, prop, receiver) {
        const value: unknown = Reflect.get(target, prop, receiver);
        if (typeof value !== "function") return value;
        const method = (value as (...args: unknown[]) => unknown).bind(target);
        if (prop !== "select") return method;
        return (...args: unknown[]) => {
          const builder = method(...args) as { from: (table: unknown, ...rest: unknown[]) => unknown };
          const from = builder.from.bind(builder);
          builder.from = (table: unknown, ...rest: unknown[]) => {
            const query = from(table, ...rest) as { then: (ok: (rows: unknown) => unknown, bad: (error: unknown) => unknown) => Promise<unknown> };
            if (table !== schema.threads) return query;
            const answer = query.then.bind(query);
            query.then = (ok, bad) => answer(async (rows) => {
              if (!paused) { paused = true; await between(); }
              return rows;
            }, (error) => { throw error; }).then(ok, bad);
            return query;
          };
          return builder;
        };
      },
    });
  }

  it("never loses a message on a thread opened while the client's snapshot is being read (supplier-requests-5)", async () => {
    const f = await fixture();
    granted(await sendClientMessageCore(db, f.client, f.eventId, send("Could we come at nine?")));
    const start = granted(await clientConversationSnapshot(db, f.client, f.eventId, 0));
    // The office opens the booking's client-facing thread and writes in it,
    // then answers on the event's own thread: three commits, in that order.
    const between = async (): Promise<void> => {
      const opened = granted(await openThreadCore(db, f.staff, f.venueId, { audience: "client-facing", subject: "booking", bookingId: f.bookingId })).thread;
      granted(await sendMessageCore(db, f.staff, opened.id, send("We have you from ten")));
      granted(await sendClientMessageCore(db, f.staff, f.eventId, send("Nine is fine.")));
    };
    const first = granted(await clientConversationSnapshot(pausedAfterThreadsRead(db, between), f.client, f.eventId, start.cursor));
    const next = granted(await clientConversationSnapshot(db, f.client, f.eventId, first.cursor));
    expect([...first.messages, ...next.messages].map((message) => message.body).sort()).toEqual(["Nine is fine.", "We have you from ten"]);
  });

  it("keeps a staff-private thread out of the client's snapshot entirely", async () => {
    const f = await fixture();
    const priv = granted(await openThreadCore(db, f.staff, f.venueId, { audience: "staff-private", subject: "booking", bookingId: f.bookingId })).thread;
    granted(await sendMessageCore(db, f.staff, priv.id, send("Private note about the deposit")));
    const snapshot = granted(await clientConversationSnapshot(db, f.client, f.eventId, 0));
    expect(snapshot.threads.every((thread) => thread.audience === "client-facing")).toBe(true);
    expect(snapshot.messages.some((message) => message.body.includes("deposit"))).toBe(false);
  });
});
