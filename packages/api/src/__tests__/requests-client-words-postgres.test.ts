import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { and, asc, eq, like } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  NotificationSchema, RequestsWaitingSchema, STAFF_AUDIENCE_ROLES, VenueRequestSchema, dayBoardRequestPath, type MarkReceipt, type VenueRequest,
} from "@omnitwin/types";
import * as schema from "../db/schema.js";
import { subscribe } from "../observability/event-bus.js";
import { messageRoutes, threadRoutes } from "../routes/conversations.js";
import { requestRoutes } from "../routes/requests.js";
import { executeConversationCommand } from "../services/conversation-commands.js";
import { clientConversationSnapshot, markReceiptCore, sendMessageCore, type ConversationDeny, type SendMessageOk } from "../services/conversations.js";
import { pushForReply, pushForRequestReopened } from "../services/push-triggers.js";
import {
  countRequestsWaiting,
  createClientRequestCore,
  createRequestCore,
  listRequestsForVenue,
  readRequest,
  requestsWaiting,
  transitionRequestCore,
  type RequestActor,
  type RequestDeny,
  type TransitionRequestOk,
} from "../services/requests.js";
import { letInTo, takenOff } from "./helpers/let-in.js";

// The phones are told as the house tells them; what they are handed is looked at as well.
vi.mock("../services/push-triggers.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../services/push-triggers.js")>();
  return { ...real, pushForRequestReopened: vi.fn(real.pushForRequestReopened) };
});

// What a client writes about a request is heard (T-1117), on real rows: the
// words they reopen one with are a message of theirs; what they write under one
// that nobody at the venue has in hand rings, waits and is shown until somebody
// there has opened it; and the venue is told when they can no longer read what
// it answers.
process.env["NODE_ENV"] = "test";
const target = process.env["VENVIEWER_REQUESTS_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.protocol !== "postgresql:"
    || parsed.hostname !== "127.0.0.1"
    || parsed.pathname !== "/venviewer_lane9_test"
    || parsed.search !== ""
    || parsed.hash !== "") {
    throw new Error("Request tests require the explicit disposable database venviewer_lane9_test on 127.0.0.1");
  }
}

type Deny = RequestDeny | ConversationDeny;

function granted<T extends { readonly ok: boolean }>(result: T | Deny): Exclude<T, Deny> {
  if (!result.ok) throw new Error(`expected success, got ${"code" in result ? result.code : "a refusal"}`);
  return result as Exclude<T, Deny>;
}

const PLAIN = "Reopened by Morag.";
const READ: MarkReceipt = { mark: "read" };

describe.skipIf(target === undefined)("a client's words about a request, on migrated PostgreSQL", { timeout: 60_000 }, () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let server: FastifyInstance;

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    pool = new Pool({ connectionString: target, application_name: `t1117_words_${randomUUID()}`, max: 8, options: "-c statement_timeout=10000 -c lock_timeout=8000" });
    const name = (await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name;
    expect(name).toBe("venviewer_lane9_test");
    await migrate(drizzle(pool), { migrationsFolder: resolve(import.meta.dirname, "../../drizzle") });
    db = drizzle(pool, { schema });
    server = Fastify();
    await server.register(threadRoutes, { db, prefix: "/threads" });
    await server.register(messageRoutes, { db, prefix: "/messages" });
    await server.register(requestRoutes, { db, prefix: "/requests" });
  }, 120_000);

  afterAll(async () => { await server.close(); await pool.end(); });

  interface Fixture {
    readonly venueId: string;
    readonly roomId: string;
    readonly eventId: string;
    readonly bookingId: string;
    readonly admin: RequestActor;
    readonly staff: RequestActor;
    readonly hallkeeper: RequestActor;
    readonly second: RequestActor;
    readonly client: RequestActor;
    readonly partner: RequestActor;
  }

  async function fixture(): Promise<Fixture> {
    const [venueId, roomId, eventId, bookingId] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const outline = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
    await db.insert(schema.venues).values({ id: venueId, name: "TEST ONLY client's words", slug: venueId, address: "Disposable fixture" });
    await db.insert(schema.spaces).values({ id: roomId, venueId, name: "Grand Hall", slug: "grand-hall", widthM: "21", lengthM: "10", heightM: "7", floorPlanOutline: outline });
    const person = async (role: string, name: string, at: string | null): Promise<RequestActor> => {
      const id = randomUUID();
      await db.insert(schema.users).values({ id, venueId: at, name, email: `${id}@words.invalid`, role });
      return { id, name, role, venueId: at, platformRole: "none" };
    };
    const admin = await person("admin", "Sam", venueId);
    const people = {
      admin, staff: await person("staff", "Fiona", venueId), hallkeeper: await person("hallkeeper", "Elaine", venueId),
      second: await person("hallkeeper", "Graham", venueId), client: await person("client", "Morag", null), partner: await person("client", "Ruaridh", null),
    };
    await db.insert(schema.events).values({ id: eventId, venueId, name: "Fixture event", createdBy: admin.id });
    await db.insert(schema.bookings).values({
      id: bookingId, venueId, spaceId: roomId, eventId, kind: "ink", title: "Fixture booking", createdBy: admin.id,
      startsAt: new Date("2030-01-10T10:00:00.000Z"), endsAt: new Date("2030-01-10T12:00:00.000Z"),
    });
    // Let in by the venue, and without a floor plan: nothing about them is read from one.
    for (const client of [people.client, people.partner]) await letInTo(db, eventId, client.id);
    return { venueId, roomId, eventId, bookingId, ...people };
  }

  const ask = async (f: Fixture, urgency: "now" | "soon" = "soon"): Promise<VenueRequest> => granted(await createClientRequestCore(db, f.client, f.eventId, {
    bookingId: f.bookingId, kind: "chairs", quantity: 10, urgency, detail: "For the top table.", idempotencyKey: randomUUID(),
  })).request;
  const step = async (who: RequestActor, id: string, to: Parameters<typeof transitionRequestCore>[3]): Promise<TransitionRequestOk> => granted(await transitionRequestCore(db, who, id, to));
  const write = async (who: RequestActor, request: VenueRequest, body: string): Promise<SendMessageOk> =>
    granted(await sendMessageCore(db, who, request.threadId ?? "", { body, idempotencyKey: randomUUID() }));
  const finished = async (f: Fixture): Promise<VenueRequest> => {
    const request = await ask(f);
    return (await step(f.hallkeeper, request.id, { to: "resolved", outcome: "done", note: "Along the east wall." })).request;
  };
  const open = async (f: Fixture, who: RequestActor = f.staff): Promise<readonly VenueRequest[]> => {
    const list = await listRequestsForVenue(db, who, f.venueId, { status: "open", limit: 50 });
    if ("ok" in list) throw new Error(list.code);
    return list;
  };
  const bells = async (f: Fixture) => db.select().from(schema.eventPlanNotifications)
    .where(and(eq(schema.eventPlanNotifications.venueId, f.venueId), like(schema.eventPlanNotifications.title, "A client wrote:%")));
  const threadOf = async (f: Fixture) => {
    const snapshot = await clientConversationSnapshot(db, f.client, f.eventId, 0);
    if ("ok" in snapshot) throw new Error(snapshot.code);
    return snapshot.messages.map((message) => ({ kind: message.kind, by: message.authorName, body: message.body }));
  };
  const waits = async (...who: readonly RequestActor[]): Promise<readonly unknown[]> => Promise.all(who.map((one) => countRequestsWaiting(db, one)));
  /** The desks, phones and walls of these people, with alerts switched on. */
  const alertsOn = async (f: Fixture, kind: "phone" | "wall", ...who: readonly RequestActor[]): Promise<void> => {
    for (const one of who) await db.insert(schema.pushSubscriptions).values({ userId: one.id, venueId: f.venueId, endpoint: `https://push.example.test/${f.venueId}/${kind}/${one.name}`, p256dh: "k", auth: "a", deviceKind: kind });
  };
  const listening = () => {
    const rang: { readonly at: string; readonly title: string; readonly body: string }[] = [];
    const send = (device: { readonly endpoint: string }, payload: string): Promise<{ readonly statusCode: number }> => {
      const said = JSON.parse(payload) as { readonly title: string; readonly body: string };
      rang.push({ at: device.endpoint.split("/").slice(-2).join("/"), title: said.title, body: said.body });
      return Promise.resolve({ statusCode: 201 });
    };
    return { rang, deps: { send } };
  };

  // --- Reopened with words -----------------------------------------------------

  it("keeps what a client writes as they reopen a request as a message of theirs, and says of the step only who took it", async () => {
    const f = await fixture();
    const request = await finished(f);
    const moved = await step(f.client, request.id, { to: "reopened", note: "Two are broken." });
    expect(await threadOf(f)).toEqual([
      expect.objectContaining({ kind: "request", by: "Morag" }),
      expect.objectContaining({ kind: "system", body: "Done: Along the east wall." }),
      { kind: "system", by: "Venviewer", body: PLAIN },
      { kind: "text", by: "Morag", body: "Two are broken." },
    ]);
    expect(moved.said).toMatchObject({ message: { kind: "text", authorUserId: f.client.id, authorRole: "client", body: "Two are broken." }, thread: { requestId: request.id, messageCount: 4 } });
    // The inbox says it whole, and the step's own record still has the words.
    const [news] = await db.select().from(schema.eventPlanNotifications).where(and(eq(schema.eventPlanNotifications.venueId, f.venueId), like(schema.eventPlanNotifications.title, "Asked for again%")));
    expect(news?.body).toBe("Reopened by Morag: Two are broken.");
    const history = await db.select().from(schema.requestStatusHistory).where(eq(schema.requestStatusHistory.requestId, request.id));
    expect(history.find((row) => row.toState === "reopened")?.note).toBe("Two are broken.");
  });

  it("writes no message for a reopening without words, nor for one that is refused", async () => {
    const f = await fixture();
    const request = await finished(f);
    expect((await step(f.client, request.id, { to: "reopened" })).said).toBeNull();
    expect((await threadOf(f)).at(-1)).toEqual({ kind: "system", by: "Venviewer", body: PLAIN });
    const before = (await threadOf(f)).length;
    expect(await transitionRequestCore(db, f.client, request.id, { to: "reopened", note: "Once more.", expectedState: "resolved" })).toMatchObject({ ok: false, code: "REQUEST_STATE_CONFLICT" });
    expect(await threadOf(f)).toHaveLength(before);
  });

  it("keeps a step's words under the key the step was sent under, once however often it is sent", async () => {
    const f = await fixture();
    const request = await finished(f);
    const command = { kind: "request.reopen" as const, commandId: randomUUID(), requestId: request.id, payload: { note: "Two are broken." } };
    const first = await executeConversationCommand(db, f.staff, f.venueId, command);
    expect(first.changed).toMatchObject({ kind: "request.updated", said: { message: { body: "Two are broken.", authorName: "Fiona" } } });
    expect((await executeConversationCommand(db, f.staff, f.venueId, command)).changed).toBeNull();
    const kept = await db.select().from(schema.messages).where(and(eq(schema.messages.threadId, request.threadId ?? ""), eq(schema.messages.body, "Two are broken.")));
    expect(kept.map((row) => row.idempotencyKey)).toEqual([command.commandId]);
  });

  it("tells every device who asked again and for what, and none of them in which words", async () => {
    const f = await fixture();
    await alertsOn(f, "phone", f.hallkeeper, f.staff);
    await alertsOn(f, "wall", f.second);
    const request = await finished(f);
    const { rang, deps } = listening();
    const { request: again } = await step(f.client, request.id, { to: "reopened", note: "Two are broken." });
    await pushForRequestReopened(db, again, f.client, deps);
    await pushForRequestReopened(db, again, f.client, deps);
    const title = "Asked for again: Chairs × 10 · Grand Hall";
    expect([...rang].sort((a, b) => a.at.localeCompare(b.at))).toEqual([
      { at: "phone/Elaine", title, body: "Morag reopened this, Grand Hall." },
      { at: "phone/Fiona", title, body: "Morag reopened this, Grand Hall." },
      { at: "wall/Graham", title, body: "Morag reopened this, Grand Hall." },
    ]);
  });

  // --- Written under one that nobody has in hand ---------------------------------

  it("rings, waits and says what a client wrote under a finished request, until somebody at the venue has opened it, and takes no step", async () => {
    const f = await fixture();
    const request = await finished(f);
    expect(await waits(f.staff, f.hallkeeper)).toEqual([0, 0]);
    expect(await open(f)).toEqual([]);
    expect(await requestsWaiting(db, f.staff)).toEqual({ count: 0, wrote: null });

    const sent = await write(f.client, request, "There are only six there.");
    const rows = await bells(f);
    expect(rows.map((row) => row.audienceRole).sort()).toEqual([...STAFF_AUDIENCE_ROLES].sort());
    expect(new Set(rows.map((row) => [row.title, row.body, row.actionPath, row.severity, row.eventId, row.recipientUserId].join(" | ")))).toEqual(new Set([
      ["A client wrote: Chairs × 10 · Grand Hall", "Morag wrote after this was finished: There are only six there.", dayBoardRequestPath(request.id), "attention", f.eventId, null].join(" | "),
    ]));
    expect(sent.unheard?.notificationIds).toHaveLength(rows.length);
    const wrote = { by: "Morag", words: "There are only six there.", count: 1, at: sent.message.createdAt };
    expect(await open(f)).toEqual([expect.objectContaining({ id: request.id, state: "resolved", outcome: "done", clientWrote: { messageId: sent.message.id, ...wrote } })]);
    expect(await readRequest(db, f.staff, request.id)).toMatchObject({ state: "resolved", clientWrote: { messageId: sent.message.id } });
    expect(await readRequest(db, f.client, request.id)).not.toHaveProperty("clientWrote");
    expect(await waits(f.staff, f.hallkeeper, f.admin)).toEqual([1, 1, 1]);
    expect(await requestsWaiting(db, f.staff)).toEqual({ count: 1, wrote: { requestId: request.id, about: "Chairs × 10 · Grand Hall", finished: true, ...wrote } });

    const opened = granted(await markReceiptCore(db, f.second, sent.message.id, READ));
    expect(opened.heard).toMatchObject({ id: request.id, venueId: f.venueId, state: "resolved" });
    expect(await waits(f.staff, f.hallkeeper)).toEqual([0, 0]);
    expect(await open(f)).toEqual([]);
    // Opened a second time, it was heard already.
    expect(granted(await markReceiptCore(db, f.staff, sent.message.id, READ)).heard).toBeNull();
    // What they write after that is news again, at once.
    await write(f.client, request, "Still six.");
    expect(await bells(f)).toHaveLength(2 * rows.length);
    expect((await open(f))[0]?.clientWrote?.words).toBe("Still six.");
  });

  it("rings once for five messages in a minute, shows all five, and is heard with the last of them", async () => {
    const f = await fixture();
    const request = await finished(f);
    const sent: SendMessageOk[] = [];
    for (const word of ["One", "Two", "Three", "Four", "Five"]) sent.push(await write(f.client, request, word));
    expect(sent.map((one) => one.unheard?.notificationIds.length)).toEqual([STAFF_AUDIENCE_ROLES.length, 0, 0, 0, 0]);
    expect(await bells(f)).toHaveLength(STAFF_AUDIENCE_ROLES.length);
    expect((await open(f))[0]?.clientWrote).toEqual({ messageId: sent[4]?.message.id, by: "Morag", words: "One\nTwo\nThree\nFour\nFive", count: 5, at: sent[0]?.message.createdAt });
    // The first of them read is not the last.
    expect(granted(await markReceiptCore(db, f.staff, sent[0]?.message.id ?? "", READ)).heard).toBeNull();
    expect((await open(f))[0]?.clientWrote?.count).toBe(4);
    expect(granted(await markReceiptCore(db, f.staff, sent[4]?.message.id ?? "", READ)).heard).not.toBeNull();
    expect(await waits(f.staff)).toEqual([0]);

    // Ten minutes on with nobody having opened the first, the next one rings.
    await write(f.client, request, "Six");
    await db.update(schema.eventPlanNotifications).set({ createdAt: new Date(Date.now() - 11 * 60_000) }).where(eq(schema.eventPlanNotifications.venueId, f.venueId));
    expect((await write(f.client, request, "Seven")).unheard?.notificationIds).toHaveLength(STAFF_AUDIENCE_ROLES.length);
  });

  it("rings once for words that are sent again because their answer was lost", async () => {
    const f = await fixture();
    const request = await finished(f);
    const said = { body: "There are only six there.", idempotencyKey: randomUUID() };
    const first = granted(await sendMessageCore(db, f.client, request.threadId ?? "", said));
    const again = granted(await sendMessageCore(db, f.client, request.threadId ?? "", said));
    expect([first.replay, again.replay, again.message.id]).toEqual([false, true, first.message.id]);
    expect([first.unheard?.notificationIds.length, again.unheard]).toEqual([STAFF_AUDIENCE_ROLES.length, null]);
    expect(await bells(f)).toHaveLength(STAFF_AUDIENCE_ROLES.length);
    expect((await open(f))[0]?.clientWrote).toMatchObject({ words: "There are only six there.", count: 1 });
  });

  it("rings again for one request, whatever has just rung for another that is called the same", async () => {
    const f = await fixture();
    const [one, other] = [await finished(f), await finished(f)];
    await write(f.client, one, "There are only six there.");
    // Ten minutes on with nobody having opened it, and the other rings now.
    await db.update(schema.eventPlanNotifications).set({ createdAt: new Date(Date.now() - 11 * 60_000) })
      .where(eq(schema.eventPlanNotifications.actionPath, dayBoardRequestPath(one.id)));
    await write(f.client, other, "And none by the stage.");
    expect(new Set((await bells(f)).map((bell) => bell.title)).size).toBe(1);
    expect((await write(f.client, one, "Is anybody coming?")).unheard?.notificationIds).toHaveLength(STAFF_AUDIENCE_ROLES.length);
  });

  it("quotes the beginning of a message longer than a notice may be, so that every inbox and every list can still be read", async () => {
    const f = await fixture();
    const request = await finished(f);
    // As long as a message may be, and its last letter is two units long.
    const body = `${"The chairs by the window are broken. ".repeat(60).slice(0, 1_996)} 🪑`;
    const sent = await write(f.client, request, body);
    expect(sent.message.body).toBe(body);
    const rows = await bells(f);
    for (const { id, changeId, eventId, venueId, audienceRole, recipientUserId, title, body: said, severity, actionPath, createdAt } of rows) {
      const notice = NotificationSchema.parse({ id, changeId, eventId, venueId, audienceRole, recipientUserId, title, body: said, severity, actionPath, createdAt: createdAt.toISOString(), readAt: null });
      expect(notice.body).toMatch(/^Morag wrote after this was finished: The chairs by the window are broken\. .+…$/u);
      expect(notice.body).toHaveLength(1_000);
    }
    expect(rows).toHaveLength(STAFF_AUDIENCE_ROLES.length);
    const words = VenueRequestSchema.parse((await open(f))[0]).clientWrote?.words ?? "";
    expect(words).toHaveLength(600);
    expect(words.endsWith("…")).toBe(true);
    expect(RequestsWaitingSchema.parse(await requestsWaiting(db, f.staff)).wrote?.words).toBe(words);
  });

  it("leaves to whoever has it what a client writes under an open request, and rings once that person has left the team", async () => {
    const f = await fixture();
    const request = await ask(f);
    await write(f.client, request, "By six, please.");
    await step(f.hallkeeper, request.id, { to: "accepted" });
    const known = await write(f.client, request, "Before the speeches.");
    expect(known.unheard).toBeNull();
    expect(await bells(f)).toEqual([]);
    expect(await waits(f.staff)).toEqual([0]);

    await db.update(schema.users).set({ venueId: null, role: "client" }).where(eq(schema.users.id, f.hallkeeper.id));
    // Nobody had opened those before they left, so they are unheard.
    expect((await open(f))[0]).toMatchObject({ state: "accepted", clientWrote: { count: 2 } });
    const asked = await write(f.client, request, "Is somebody on this?");
    expect(asked.unheard?.notificationIds).toHaveLength(STAFF_AUDIENCE_ROLES.length);
    expect((await bells(f))[0]?.body).toBe("Morag wrote, and Elaine is no longer on the team: Is somebody on this?");
    expect(await waits(f.staff, f.admin)).toEqual([1, 1]);
    expect(await requestsWaiting(db, f.staff)).toMatchObject({ wrote: { requestId: request.id, finished: false } });
  });

  it("counts a relief who is still on the team as somebody who has it, and one who has left as nobody", async () => {
    const f = await fixture();
    const request = await ask(f);
    await step(f.hallkeeper, request.id, { to: "accepted" });
    await step(f.hallkeeper, request.id, { to: "handed-over", toUserId: f.second.id });
    await db.update(schema.users).set({ venueId: null }).where(eq(schema.users.id, f.hallkeeper.id));
    expect((await write(f.client, request, "Hello?")).unheard).toBeNull();
    await db.update(schema.users).set({ role: "sales" }).where(eq(schema.users.id, f.second.id));
    expect((await write(f.client, request, "Hello again?")).unheard?.notificationIds).toHaveLength(STAFF_AUDIENCE_ROLES.length);
  });

  it("takes as opened only what somebody of the venue read or answered: not a screen it reached, nor another client of the event, nor somebody from outside", async () => {
    const f = await fixture();
    const request = await finished(f);
    const { message } = await write(f.client, request, "There are only six there.");
    await db.insert(schema.messageReceipts).values({ messageId: message.id, recipientUserId: f.staff.id });
    expect(granted(await markReceiptCore(db, f.partner, message.id, READ)).heard).toBeNull();
    const outside = randomUUID();
    await db.insert(schema.users).values({ id: outside, venueId: null, name: "The platform", email: `${outside}@words.invalid`, role: "staff", platformRole: "admin" });
    granted(await markReceiptCore(db, { id: outside, name: "The platform", role: "staff", venueId: null, platformRole: "admin" }, message.id, READ));
    expect(await waits(f.staff)).toEqual([1]);
    // The other client writing says nothing of the venue either.
    await write(f.partner, request, "We counted twice.");
    expect((await open(f))[0]?.clientWrote).toMatchObject({ by: "Morag, Ruaridh", count: 2 });
    // An answer does, and so does one who read it and has left the team since.
    await write(f.second, request, "Four more on their way.");
    expect(await waits(f.staff)).toEqual([0]);
    const more = await write(f.client, request, "Thank you.");
    expect(await waits(f.staff)).toEqual([1]);
    granted(await markReceiptCore(db, f.second, more.message.id, READ));
    await db.update(schema.users).set({ venueId: null, role: "client" }).where(eq(schema.users.id, f.second.id));
    expect(await waits(f.staff)).toEqual([0]);
  });

  it("takes no client of the event for the venue once they are off its page, nor once an erasure has taken away what let them in", async () => {
    const f = await fixture();
    const request = await finished(f);
    await write(f.partner, request, "We counted twice.");
    const { message } = await write(f.client, request, "There are only six there.");
    granted(await markReceiptCore(db, f.partner, message.id, READ));
    await takenOff(db, f.eventId, f.partner.id);
    expect(await waits(f.staff)).toEqual([1]);
    // What let them in is gone altogether; that they wrote here as a client is what is left to go by.
    await db.delete(schema.eventParticipants).where(eq(schema.eventParticipants.userId, f.partner.id));
    expect(await waits(f.staff)).toEqual([1]);
    expect((await open(f))[0]?.clientWrote).toMatchObject({ by: "Ruaridh, Morag", count: 2 });
  });

  it("lets what was written before a request was finished lie, and what the venue writes itself", async () => {
    const f = await fixture();
    const request = await ask(f);
    await step(f.hallkeeper, request.id, { to: "accepted" });
    await write(f.client, request, "Before the speeches.");
    await step(f.hallkeeper, request.id, { to: "resolved", outcome: "done" });
    expect(await open(f)).toEqual([]);
    expect((await write(f.staff, request, "They are along the wall.")).unheard).toBeNull();
    expect(await waits(f.staff)).toEqual([0]);
    expect(await bells(f)).toEqual([]);
  });

  it("keeps one venue's words, and one reader's audience, from another", async () => {
    const [f, other] = [await fixture(), await fixture()];
    const request = await finished(f);
    await write(f.client, request, "There are only six there.");
    // Each reader has a request of their own waiting, so that it is never the number that keeps the words from them.
    const theirs = await ask(other);
    expect(await requestsWaiting(db, other.staff)).toEqual({ count: 1, wrote: null });
    expect((await open(other)).map((one) => one.id)).toEqual([theirs.id]);
    await db.update(schema.requests).set({ audienceRoles: ["admin", "staff"] }).where(eq(schema.requests.id, request.id));
    const forAll = await ask(f);
    expect(await requestsWaiting(db, f.hallkeeper)).toEqual({ count: 1, wrote: null });
    expect((await open(f, f.hallkeeper)).map((one) => one.id)).toEqual([forAll.id]);
    expect(await requestsWaiting(db, { ...f.staff, role: "sales" })).toMatchObject({ ok: false, status: 403 });
  });

  it("rings on the phones of everyone it was asked of, once, and never on a wall", async () => {
    const f = await fixture();
    await alertsOn(f, "phone", f.admin, f.staff, f.hallkeeper);
    await alertsOn(f, "wall", f.second);
    const request = await finished(f);
    const { rang, deps } = listening();
    const say = async (words: string): Promise<void> => {
      const { message, thread, unheard } = await write(f.client, request, words);
      await pushForReply(db, { requestId: request.id, messageId: message.id, authorUserId: f.client.id, authorName: "Morag", body: words, thread, unheard }, deps);
    };
    await say("There are only six there.");
    // Whoever finished it is told as they were before, and not twice.
    const title = "A client wrote: Chairs × 10 · Grand Hall";
    expect([...rang].sort((a, b) => a.at.localeCompare(b.at))).toEqual([
      { at: "phone/Elaine", title: "Morag replied", body: "Chairs × 10 · Grand Hall" },
      { at: "phone/Fiona", title, body: "Morag wrote after this was finished." },
      { at: "phone/Sam", title, body: "Morag wrote after this was finished." },
    ]);
    // The words themselves are in the inbox and on the first screen.
    expect((await bells(f)).map((bell) => bell.body)).toContain("Morag wrote after this was finished: There are only six there.");
    expect(await requestsWaiting(db, f.staff)).toMatchObject({ wrote: { words: "There are only six there." } });
    await say("Hello?");
    expect(rang.slice(3).map((ring) => ring.at)).toEqual(["phone/Elaine"]);
  });

  it("tells every board when a client writes under a finished request, when somebody opens it, and when one is reopened with words", async () => {
    const f = await fixture();
    const request = await finished(f);
    const heard: string[] = [];
    const stops = [
      subscribe("request.changed", { name: `t1117-a-${randomUUID()}`, handle: (news) => { if (news.venueId === f.venueId) heard.push(`${news.kind} ${news.state}`); } }),
      subscribe("notification.created", { name: `t1117-b-${randomUUID()}`, handle: (news) => { if (news.venueId === f.venueId) heard.push(`${news.title} ${String(news.notificationIds.length)}`); } }),
      subscribe("conversation.changed", { name: `t1117-c-${randomUUID()}`, handle: (news) => { if (news.venueId === f.venueId) heard.push(`message on ${news.requestId === request.id ? "it" : "another"}`); } }),
    ];
    const call = async (who: RequestActor, method: "POST" | "PATCH", url: string, payload: object): Promise<{ readonly data: { readonly id: string } }> => {
      const answer = await server.inject({ method, url, payload, headers: { authorization: `Bearer ${JSON.stringify({ ...who, email: `${who.id}@words.invalid` })}` } });
      expect(answer.statusCode, answer.body).toBeLessThan(300);
      // The bus runs its subscribers after the reply; let it.
      await new Promise((settle) => { setTimeout(settle, 50); });
      return answer.json<{ data: { id: string } }>();
    };
    try {
      const sent = await call(f.client, "POST", `/threads/${request.threadId ?? ""}/messages`, { body: "There are only six there.", idempotencyKey: randomUUID() });
      expect(heard.splice(0)).toEqual(["message on it", "request.updated resolved", `A client wrote about a request in Grand Hall ${String(STAFF_AUDIENCE_ROLES.length)}`]);
      await call(f.staff, "POST", `/messages/${sent.data.id}/receipt`, READ);
      expect(heard.splice(0)).toEqual(["request.updated resolved"]);
      await call(f.second, "POST", `/messages/${sent.data.id}/receipt`, READ);
      expect(heard.splice(0)).toEqual([]);
      await call(f.client, "PATCH", `/requests/${request.id}`, { to: "reopened", note: "Two are broken.", expectedState: "resolved" });
      expect(heard.splice(0)).toEqual(["request.updated reopened", `A request was reopened in Grand Hall ${String(STAFF_AUDIENCE_ROLES.length)}`, "message on it"]);
      // The phones are told of it once, and handed none of the words.
      const told = vi.mocked(pushForRequestReopened).mock.calls.filter(([, one]) => one.id === request.id);
      expect(told.map(([, , by]) => by.name)).toEqual(["Morag"]);
      expect(told.map((handed: readonly unknown[]) => handed.filter((one) => typeof one === "string"))).toEqual([[]]);
    } finally {
      for (const stop of stops) stop();
    }
  });

  // --- Whether they can read the answer ----------------------------------------

  it("says on the venue's list whether the client who asked can still open their event", async () => {
    const f = await fixture();
    const theirs = await ask(f);
    const phoned = granted(await createRequestCore(db, f.staff, f.venueId, { bookingId: f.bookingId, roomId: f.roomId, kind: "refreshments", urgency: "soon", forClientUserId: f.partner.id, idempotencyKey: randomUUID() })).request;
    const floors = granted(await createRequestCore(db, f.staff, f.venueId, { bookingId: f.bookingId, eventId: f.eventId, roomId: f.roomId, kind: "cleaning", urgency: "soon", idempotencyKey: randomUUID() })).request;
    const reads = async (): Promise<ReadonlyMap<string, boolean | undefined>> => new Map((await open(f)).map((request) => [request.id, request.clientCanRead]));
    expect(await reads()).toEqual(new Map([[floors.id, undefined], [phoned.id, true], [theirs.id, true]]));
    // The office takes the client off the event; the other one stays on it.
    await takenOff(db, f.eventId, f.client.id);
    expect(await reads()).toEqual(new Map([[floors.id, undefined], [phoned.id, true], [theirs.id, false]]));
    const kept = await db.select({ id: schema.requests.id }).from(schema.requests).where(eq(schema.requests.venueId, f.venueId)).orderBy(asc(schema.requests.createdAt));
    expect(kept).toHaveLength(3);
  });
});
