import { randomUUID } from "node:crypto";
import Fastify, { type FastifyBaseLogger, type FastifyInstance, type LightMyRequestResponse } from "fastify";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool, type PoolClient } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EventParticipantSchema, EventParticipantsSchema, eventInvitationLetter,
  type EventClientsForOffice, type EventParticipant,
} from "@omnitwin/types";
import type { Database } from "../db/client.js";
import * as schema from "../db/schema.js";
import { lockAuthEmail, setAuthDb, type JwtUser } from "../middleware/auth.js";
import { eventInvitationRoutes, eventParticipationRoutes } from "../routes/event-participation.js";
import { requireEventAccessTestDatabaseUrl } from "../scripts/run-event-access-postgres-tests.js";
import { __resetResendClientForTests, sendEmail } from "../services/email.js";
import { invitationKey, sendInvitation } from "../services/event-invitations.js";
import { endWithAccount } from "../services/event-participation.js";
import { currentClaims, sessionKeys, sessionToken } from "./helpers/clerk-session-token.js";

// ---------------------------------------------------------------------------
// The one letter that tells a client their event's page is open to them, on a
// migrated database: it goes after the row and never before it, once however
// often it is asked for, to nobody who was taken off and about no event that
// was called off; and what the office reads of it is what is known.
//
// Real routes and real sign-ins, a stand-in for the email provider alone: it
// answers as the provider does, keys included, and nothing leaves the process.
// Never reads DATABASE_URL or an env file; writes only under identifiers of its
// own.
// ---------------------------------------------------------------------------

interface ProviderMessage { readonly from: string; readonly to: string; readonly subject: string; readonly html: string; readonly replyTo?: string }
interface Arrived extends ProviderMessage { readonly key: string | null }
type ProviderAnswer = { readonly data: { readonly id: string } | null; readonly error: { readonly name: string; readonly statusCode: number; readonly message: string } | null };
type ProviderSend = (message: ProviderMessage, options?: { readonly idempotencyKey?: string }) => Promise<ProviderAnswer>;

const provider = vi.hoisted(() => ({ send: vi.fn<ProviderSend>() }));
vi.mock("resend", () => ({
  Resend: class {
    readonly emails = { send: provider.send };
  },
}));

/** What this suite's clients have been sent. */
const inbox: Arrived[] = [];
/** The keys the provider has taken an email under, with the words it took. */
const taken = new Map<string, { readonly id: string; readonly html: string }>();

const takes: ProviderSend = (message, options) => {
  const key = options?.idempotencyKey ?? null;
  const before = key === null ? undefined : taken.get(key);
  if (before !== undefined) {
    return Promise.resolve(before.html === message.html
      ? { data: { id: before.id }, error: null }
      : { data: null, error: { name: "invalid_idempotent_request", statusCode: 409, message: "TEST ONLY: the key came back with other contents" } });
  }
  const id = `test-only-${randomUUID()}`;
  if (key !== null) taken.set(key, { id, html: message.html });
  inbox.push({ ...message, key });
  return Promise.resolve({ data: { id }, error: null });
};
const refusesTheAddress: ProviderSend = () =>
  Promise.resolve({ data: null, error: { name: "validation_error", statusCode: 422, message: "TEST ONLY: Invalid `to` field" } });
/** It takes the email, and the line drops before its answer comes. */
const takesUnheard: ProviderSend = async (message, options) => {
  await takes(message, options);
  throw new Error("TEST ONLY: the connection closed");
};

/** Every line the routes log, as it was logged. */
const logged: unknown[][] = [];
function record(...args: unknown[]): void { logged.push(args); }
const capturedLog: FastifyBaseLogger = {
  level: "info",
  fatal: record, error: record, warn: record, info: record, debug: record, trace: record, silent: record,
  child: () => capturedLog,
};

const target = process.env["VENVIEWER_EVENT_ACCESS_TEST_DATABASE_URL"];
if (target !== undefined) requireEventAccessTestDatabaseUrl(target);

const VENUE = "TEST ONLY hall";
const EVENT = "TEST ONLY dinner";
const NO_EVENT = [404, { error: "Event not found", code: "NOT_FOUND" }];
const SENT = { state: "sent", why: null, canSendAgain: false };

interface Person extends JwtUser { readonly clerkId: string }

describe.skipIf(target === undefined)("the letter that opens a client's event to them", { timeout: 60_000 }, () => {
  const applicationName = `event_invitations_${randomUUID()}`;
  const keys = sessionKeys();
  let pool: Pool;
  let watcher: Pool;
  let db: Database;
  let server: FastifyInstance;

  function sendingAs(from: string, key = "re_test_only_not_a_key"): void {
    vi.stubEnv("RESEND_API_KEY", key);
    vi.stubEnv("EMAIL_FROM", from);
    __resetResendClientForTests();
  }

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit disposable target required");
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("VENVIEWER_APPROVED_AUTH_DOMAINS", "");
    vi.stubEnv("CLERK_SECRET_KEY", "sk_test_dummy");
    vi.stubEnv("CLERK_JWT_KEY", keys.publicPem);
    vi.stubEnv("FRONTEND_URL", "https://plans.example.test/");
    vi.stubEnv("EMAIL_REPLY_TO", "answers@example.test");
    pool = new Pool({ connectionString: target, application_name: applicationName, max: 8, options: "-c statement_timeout=20000 -c lock_timeout=15000" });
    watcher = new Pool({ connectionString: target, application_name: `${applicationName}_watcher`, max: 3 });
    db = drizzle(pool, { schema });
    setAuthDb(db);
    server = Fastify();
    server.addHook("onRequest", (request, _reply, done) => { request.log = capturedLog; done(); });
    await server.register(eventParticipationRoutes, { db, prefix: "/events" });
    await server.register(eventInvitationRoutes, { db, prefix: "/me/event-invitations" });
    await server.ready();
  }, 60_000);

  beforeEach(() => {
    inbox.length = 0;
    taken.clear();
    logged.length = 0;
    provider.send.mockReset();
    provider.send.mockImplementation(takes);
    sendingAs("Test Hall <events@example.test>");
  });

  afterAll(async () => {
    await server?.close();
    await watcher?.end();
    await pool?.end();
    vi.unstubAllEnvs();
    __resetResendClientForTests();
  });

  async function person(role: string, venueId: string | null = null, name = `Test ${role}`): Promise<Person> {
    const id = randomUUID();
    const row = { id, email: `${id}@example.test`, name, role, venueId, platformRole: "none" as const };
    const clerkId = `user_${id.replaceAll("-", "")}`;
    await db.insert(schema.users).values({ ...row, clerkId });
    return { ...row, clerkId };
  }

  async function venue(values: Partial<typeof schema.venues.$inferInsert> = {}) {
    const venueId = randomUUID();
    await db.insert(schema.venues).values({ id: venueId, name: VENUE, slug: venueId, address: "Disposable fixture", timezone: "Europe/London", ...values });
    return { venueId, staff: await person("staff", venueId, "Fiona Test"), eventId: await event(venueId) };
  }

  async function event(venueId: string, values: Partial<typeof schema.events.$inferInsert> = {}): Promise<string> {
    const id = randomUUID();
    // Half past midnight at the venue, and the day before by the server's own clock.
    await db.insert(schema.events).values({ id, venueId, name: EVENT, status: "in_planning", startsAt: new Date("2027-06-11T23:30:00.000Z"), ...values });
    return id;
  }

  const ask = (method: "GET" | "POST", url: string, who: Person, payload?: Record<string, unknown>): Promise<LightMyRequestResponse> => server.inject({
    method, url, headers: { authorization: `Bearer ${sessionToken(keys.privatePem, currentClaims({ sub: who.clerkId, email: who.email }))}` },
    ...(payload === undefined ? {} : { payload }),
  });
  const letIn = (eventId: string, who: Person, body: Record<string, unknown>) => ask("POST", `/events/${eventId}/participants`, who, body);
  const writeAgain = (eventId: string, id: string, who: Person) => ask("POST", `/events/${eventId}/participants/${id}/letter`, who);
  const takeOff = (eventId: string, id: string, who: Person) => ask("POST", `/events/${eventId}/participants/${id}/removal`, who);
  const participant = (response: LightMyRequestResponse): EventParticipant => {
    expect([200, 201], response.body).toContain(response.statusCode);
    return EventParticipantSchema.parse(response.json<{ data: unknown }>().data);
  };
  const answered = (response: LightMyRequestResponse): readonly [number, unknown] => [response.statusCode, response.json<unknown>()];
  const code = (response: LightMyRequestResponse): readonly [number, string] => [response.statusCode, response.json<{ code: string }>().code];

  async function read(eventId: string, who: Person): Promise<EventClientsForOffice> {
    const response = await ask("GET", `/events/${eventId}/participants`, who);
    expect(response.statusCode, response.body).toBe(200);
    const clients = EventParticipantsSchema.parse(response.json<{ data: unknown }>().data);
    if (!clients.mayChange) throw new Error("the office reads the whole list");
    return clients;
  }

  const rowsOf = (eventId: string) => db.select().from(schema.eventParticipants).where(eq(schema.eventParticipants.eventId, eventId));
  const receiptsOf = (...ids: readonly string[]) => db.select().from(schema.emailSends).where(inArray(schema.emailSends.idempotencyKey, ids.map(invitationKey)));

  /** A press that waits for another writer: the writer's change is there first, and commits once the press is seen waiting for it. */
  async function beside<T>(write: (holder: PoolClient) => Promise<unknown>, press: () => Promise<T>): Promise<T> {
    const holder = await watcher.connect();
    try {
      await holder.query("BEGIN");
      const pid = (await holder.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]?.pid;
      await write(holder);
      let settled = false;
      const pressed = press().finally(() => { settled = true; });
      for (let attempt = 0; ; attempt += 1) {
        const { rows } = await watcher.query("SELECT pid FROM pg_stat_activity WHERE application_name = $1 AND $2 = ANY (pg_blocking_pids(pid))", [applicationName, pid]);
        if (rows.length > 0) break;
        if (settled || attempt >= 400) throw new Error("the press never waited for the other writer");
        await new Promise((resolve) => { setTimeout(resolve, 25); });
      }
      await holder.query("COMMIT");
      return await pressed;
    } finally {
      await holder.query("ROLLBACK");
      holder.release();
    }
  }

  // ---- It goes, once -------------------------------------------------------

  it("goes to whoever was let in, in the words the desk showed, and the office reads that it went", async () => {
    const v = await venue();
    const before = await read(v.eventId, v.staff);
    expect(before).toMatchObject({
      goingAhead: true, participants: [], pageUrl: `https://plans.example.test/events/${v.eventId}`,
      letter: { venueName: VENUE, eventName: EVENT, day: "2027-06-12", signedBy: "Fiona Test" },
      sending: { refusal: null, answersTo: "answers@example.test", testVenue: false },
    });
    const answer = await letIn(v.eventId, v.staff, { email: "Ada@Client.Example", name: "Ada Client", shown: { eventName: EVENT, day: "2027-06-12" } });
    expect(answer.statusCode).toBe(201);
    const added = participant(answer);
    expect(added.letter).toMatchObject(SENT);
    expect(Math.abs(Date.parse(added.letter?.sentAt ?? "") - Date.now())).toBeLessThan(60_000);

    const letter = eventInvitationLetter({ ...before.letter, name: "Ada Client", email: "ada@client.example" });
    expect(inbox).toHaveLength(1);
    expect(inbox[0]).toMatchObject({
      to: "ada@client.example", from: "Test Hall <events@example.test>", replyTo: "answers@example.test", subject: letter.subject, key: `event-invitation:${added.id}`,
    });
    for (const words of ["Dear Ada,", "on Saturday 12 June 2027", "Fiona Test", `href="${before.pageUrl}"`]) expect(inbox[0]?.html).toContain(words);
    expect((await read(v.eventId, v.staff)).participants).toEqual([added]);
    // The log knows the row and the event, and neither the person nor a word of the letter.
    expect(JSON.stringify(logged)).not.toMatch(/ada@|Ada Client|TEST ONLY dinner/iu);
  });

  it("is handed over only once the row stands for everybody to see", async () => {
    const v = await venue();
    const seen: number[] = [];
    provider.send.mockImplementation(async (message, options) => {
      const { rows } = await watcher.query("SELECT id FROM event_participants WHERE event_id = $1 AND removed_at IS NULL", [v.eventId]);
      seen.push(rows.length);
      return takes(message, options);
    });
    await letIn(v.eventId, v.staff, { email: "ada@client.example" });
    expect(seen).toEqual([1]);
  });

  it("the same press twice, one after the other or at once, is one row and one letter", async () => {
    const v = await venue();
    const press = { email: "ada@client.example", name: "Ada Client" };
    await letIn(v.eventId, v.staff, press);
    expect(participant(await letIn(v.eventId, v.staff, press)).letter).toMatchObject(SENT);
    const second = await event(v.venueId);
    const both = await Promise.all([letIn(second, v.staff, press), letIn(second, v.staff, press)]);
    expect(both.map((answer) => answer.statusCode).sort()).toEqual([200, 201]);
    expect([(await rowsOf(v.eventId)).length, (await rowsOf(second)).length]).toEqual([1, 1]);
    expect(inbox).toHaveLength(2);
  });

  it("two colleagues who let the same person in at once send one letter, signed by whose row stands", async () => {
    const v = await venue();
    const colleague = await person("manager", v.venueId, "Isla Test");
    await Promise.all([v.staff, colleague].map((who) => letIn(v.eventId, who, { email: "ada@client.example" })));
    const [row, ...more] = (await read(v.eventId, v.staff)).participants;
    expect(more).toEqual([]);
    expect(inbox).toHaveLength(1);
    expect(inbox[0]?.html).toContain(row?.addedByName);
    // Sent again by the other, had it been needed, it would be the same letter: whoever let them in signs it.
    expect(row?.letter).toMatchObject(SENT);
  });

  // ---- It did not go, or nobody can tell -----------------------------------

  it("refused by their address, it says so, and goes when it is sent again and not before", async () => {
    const v = await venue();
    provider.send.mockImplementation(refusesTheAddress);
    const added = participant(await letIn(v.eventId, v.staff, { email: "ada@client.example" }));
    expect(added.letter).toEqual({ state: "not_sent", sentAt: null, why: "address_refused", canSendAgain: true });
    provider.send.mockImplementation(takes);
    expect((await read(v.eventId, v.staff)).participants[0]?.letter?.state).toBe("not_sent");
    expect(inbox).toEqual([]);
    expect(participant(await writeAgain(v.eventId, added.id, v.staff)).letter).toMatchObject(SENT);
    // Once it has gone, the press sends nothing more and says what is so.
    expect(participant(await writeAgain(v.eventId, added.id, v.staff)).letter).toMatchObject(SENT);
    expect(inbox).toHaveLength(1);
  });

  it("taken by the provider without a word, nobody can tell; sent again it is still one letter in their inbox", async () => {
    const v = await venue();
    provider.send.mockImplementation(takesUnheard);
    const added = participant(await letIn(v.eventId, v.staff, { email: "ada@client.example" }));
    expect(added.letter).toMatchObject({ state: "unknown", canSendAgain: true });
    provider.send.mockImplementation(takes);
    expect(participant(await writeAgain(v.eventId, added.id, v.staff)).letter).toMatchObject(SENT);
    expect(inbox).toHaveLength(1);
  });

  it("sent again in other words after a try nobody heard, it is known that the first one went, and when", async () => {
    const v = await venue();
    provider.send.mockImplementation(takesUnheard);
    const added = participant(await letIn(v.eventId, v.staff, { email: "ada@client.example", name: "Ada Cleint" }));
    expect(added.letter).toMatchObject({ state: "unknown", canSendAgain: true });
    await pool.query("UPDATE email_sends SET first_tried_at = now() - interval '2 hours' WHERE idempotency_key = $1", [invitationKey(added.id)]);
    provider.send.mockImplementation(takes);
    // The event has another name by now, so the letter would have other words: the provider says that its key has been used.
    await db.update(schema.events).set({ name: "TEST ONLY supper" }).where(eq(schema.events.id, v.eventId));
    const { letter } = participant(await writeAgain(v.eventId, added.id, v.staff));
    expect(letter).toMatchObject(SENT);
    expect(Math.abs(Date.parse(letter?.sentAt ?? "") - (Date.now() - 2 * 3_600_000))).toBeLessThan(60_000);
    expect(inbox.map((one) => one.subject)).toEqual([`Your event at ${VENUE}: ${EVENT}`]);
  });

  it("an email whose address can change between two tries stays one that nobody can tell of, for the same answer", async () => {
    const key = `enquiry-approved:${randomUUID()}`;
    const send = (to: string) => sendEmail({ to, subject: "TEST ONLY", html: `<p>For ${to}</p>` },
      { db, idempotencyKey: key, logger: capturedLog, once: { stillThere: () => Promise.resolve(true), whenSent: () => Promise.resolve() } });
    provider.send.mockImplementation(takesUnheard);
    expect(await send("ada@cleint.example")).toBe(false);
    provider.send.mockImplementation(takes);
    expect(await send("ada@client.example")).toBe(false);
    const [row] = await db.select().from(schema.emailSends).where(eq(schema.emailSends.idempotencyKey, key));
    expect(row).toMatchObject({ status: "pending", sentAt: null });
    expect(row?.lastError).toContain("invalid_idempotent_request");
  });

  it("is not sent again once the provider has forgotten its key: that could make two", async () => {
    const v = await venue();
    provider.send.mockImplementation(takesUnheard);
    const { id } = participant(await letIn(v.eventId, v.staff, { email: "ada@client.example" }));
    await pool.query("UPDATE email_sends SET first_tried_at = now() - interval '24 hours' WHERE idempotency_key = $1", [invitationKey(id)]);
    taken.clear();
    provider.send.mockImplementation(takes);
    expect(participant(await writeAgain(v.eventId, id, v.staff)).letter).toMatchObject({ state: "unknown", canSendAgain: false });
    expect(inbox).toHaveLength(1);
  });

  it("where they cannot be read back once it has gone, it is on its way: never an error, nor a letter that did not go", async () => {
    const v = await venue();
    provider.send.mockImplementation(refusesTheAddress);
    const added = participant(await letIn(v.eventId, v.staff, { email: "ada@client.example" }));
    expect(added.letter).toMatchObject({ state: "not_sent" });
    provider.send.mockImplementation(takes);
    const answer = await sendInvitation(db, capturedLog, v.eventId, added, () => Promise.reject(new Error("TEST ONLY: no connection came free")));
    expect(answer).toEqual({ ...added, letter: { state: "going", sentAt: null, why: null, canSendAgain: false } });
    expect(inbox).toHaveLength(1);
    expect((await read(v.eventId, v.staff)).participants[0]?.letter).toMatchObject(SENT);
  });

  it("a row whose letter nobody began is on its way for a moment, and after that did not go", async () => {
    const v = await venue();
    // The process stopped between the row and its letter.
    const [row] = await db.insert(schema.eventParticipants).values({ eventId: v.eventId, venueId: v.venueId, email: "ada@client.example", part: "client", addedBy: v.staff.id })
      .returning({ id: schema.eventParticipants.id });
    const id = row?.id ?? "";
    expect((await read(v.eventId, v.staff)).participants[0]?.letter).toMatchObject({ state: "going", canSendAgain: false });
    await pool.query("UPDATE event_participants SET added_at = now() - interval '5 minutes' WHERE id = $1", [id]);
    expect((await read(v.eventId, v.staff)).participants[0]?.letter).toEqual({ state: "not_sent", sentAt: null, why: null, canSendAgain: true });
    expect(participant(await writeAgain(v.eventId, id, v.staff)).letter).toMatchObject(SENT);
    expect(inbox).toHaveLength(1);
  });

  it.each([
    ["sending is not set up", "EMAIL_NOT_SET_UP", "Test Hall <events@example.test>", ""],
    ["the venue has no address of its own to send from", "NO_SENDER_OF_ITS_OWN", "", "re_test_only_not_a_key"],
  ] as const)("where %s, they are let in all the same and no letter goes", async (_what, refusal, from, key) => {
    const v = await venue();
    sendingAs(from, key);
    expect((await read(v.eventId, v.staff)).sending.refusal).toBe(refusal);
    const added = participant(await letIn(v.eventId, v.staff, { email: "ada@client.example" }));
    expect(added.letter).toEqual({ state: "not_sent", sentAt: null, why: "not_set_up", canSendAgain: false });
    expect(code(await writeAgain(v.eventId, added.id, v.staff))).toEqual([422, refusal]);
    expect(provider.send).not.toHaveBeenCalled();
    expect(await receiptsOf(added.id)).toEqual([]);
    // Set up since, it can go.
    sendingAs("Test Hall <events@example.test>");
    await pool.query("UPDATE event_participants SET added_at = now() - interval '5 minutes' WHERE id = $1", [added.id]);
    expect((await read(v.eventId, v.staff)).participants[0]?.letter).toMatchObject({ state: "not_sent", canSendAgain: true });
  });

  it("a test venue's goes to its own address, and the office is told so beforehand", async () => {
    const v = await venue({ testMailTo: "checks@example.test" });
    expect((await read(v.eventId, v.staff)).sending.testVenue).toBe(true);
    await letIn(v.eventId, v.staff, { email: "ada@client.example" });
    expect(inbox.map((letter) => letter.to)).toEqual(["checks@example.test"]);
  });

  // ---- What changed meanwhile ----------------------------------------------

  it("an event called off since the form was opened lets nobody in and sends nothing", async () => {
    const v = await venue();
    const first = participant(await letIn(v.eventId, v.staff, { email: "bea@client.example" }));
    provider.send.mockImplementation(refusesTheAddress);
    const waiting = participant(await letIn(v.eventId, v.staff, { email: "cal@client.example" }));
    provider.send.mockImplementation(takes);
    inbox.length = 0;
    const { letter } = await read(v.eventId, v.staff);
    await db.update(schema.events).set({ status: "cancelled" }).where(eq(schema.events.id, v.eventId));
    expect(code(await letIn(v.eventId, v.staff, { email: "ada@client.example", shown: { eventName: letter.eventName, day: letter.day } }))).toEqual([409, "EVENT_ENDED"]);
    expect(code(await writeAgain(v.eventId, waiting.id, v.staff))).toEqual([409, "EVENT_ENDED"]);
    const after = await read(v.eventId, v.staff);
    expect(after.goingAhead).toBe(false);
    expect(after.participants.map((row) => row.letter?.canSendAgain)).toEqual([false, false]);
    expect((await takeOff(v.eventId, first.id, v.staff)).statusCode).toBe(200);
    expect(inbox).toEqual([]);
  });

  it.each([
    ["called by another name", { name: "TEST ONLY supper" }],
    ["moved to another day", { startsAt: new Date("2027-06-13T18:00:00.000Z") }],
    ["left without a day", { startsAt: null }],
  ])("an event %s since the letter was shown lets nobody in until it is read again", async (_what, change) => {
    const v = await venue();
    const { letter: { eventName, day } } = await read(v.eventId, v.staff);
    await db.update(schema.events).set(change).where(eq(schema.events.id, v.eventId));
    expect(code(await letIn(v.eventId, v.staff, { email: "ada@client.example", shown: { eventName, day } }))).toEqual([409, "EVENT_CHANGED"]);
    expect(await rowsOf(v.eventId)).toEqual([]);
    const now = (await read(v.eventId, v.staff)).letter;
    expect((await letIn(v.eventId, v.staff, { email: "ada@client.example", shown: { eventName: now.eventName, day: now.day } })).statusCode).toBe(201);
    expect(inbox).toHaveLength(1);
  });

  it("taken off, or the event called off, before the letter begins: none goes", async () => {
    const v = await venue();
    provider.send.mockImplementation(refusesTheAddress);
    const one = participant(await letIn(v.eventId, v.staff, { email: "ada@client.example" }));
    const second = await event(v.venueId);
    const two = participant(await letIn(second, v.staff, { email: "ada@client.example" }));
    provider.send.mockReset();
    provider.send.mockImplementation(takes);
    const removed = await beside((holder) => holder.query("UPDATE event_participants SET removed_at = now(), removed_by = $1 WHERE id = $2", [v.staff.id, one.id]),
      () => writeAgain(v.eventId, one.id, v.staff));
    expect(participant(removed)).toMatchObject({ letter: null });
    const off = await beside((holder) => holder.query("UPDATE events SET status = 'lost' WHERE id = $1", [second]), () => writeAgain(second, two.id, v.staff));
    expect(participant(off).letter).toMatchObject({ state: "not_sent", canSendAgain: false });
    expect(provider.send).not.toHaveBeenCalled();
    expect(code(await writeAgain(v.eventId, one.id, v.staff))).toEqual([409, "PARTICIPANT_REMOVED"]);
  });

  it("taken off while the letter is with the provider, they are off, and no second one follows", async () => {
    const v = await venue();
    let handedOver: () => void = () => undefined;
    const reached = new Promise<void>((resolve) => { handedOver = resolve; });
    let answer: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { answer = resolve; });
    provider.send.mockImplementation(async (message, options) => { handedOver(); await held; return takes(message, options); });
    const pressed = letIn(v.eventId, v.staff, { email: "ada@client.example" });
    await reached;
    const [row] = await rowsOf(v.eventId);
    expect((await read(v.eventId, v.staff)).participants[0]?.letter).toMatchObject({ state: "going", canSendAgain: false });
    expect((await takeOff(v.eventId, row?.id ?? "", v.staff)).statusCode).toBe(200);
    answer();
    expect(participant(await pressed)).toMatchObject({ letter: null });
    expect((await read(v.eventId, v.staff)).participants[0]?.removedAt).not.toBeNull();
    // Let in anew they are somebody new to the list, and get that row's own letter.
    await letIn(v.eventId, v.staff, { email: "ada@client.example" });
    expect(new Set(inbox.map((letter) => letter.key)).size).toBe(2);
  });

  it("somebody who has come needs no letter: none is offered and none goes", async () => {
    const v = await venue();
    const client = await person("client");
    provider.send.mockImplementation(refusesTheAddress);
    const { id } = participant(await letIn(v.eventId, v.staff, { email: client.email }));
    expect((await ask("POST", "/me/event-invitations/take-up", client)).statusCode).toBe(200);
    provider.send.mockImplementation(takes);
    expect(participant(await writeAgain(v.eventId, id, v.staff))).toMatchObject({ takenUp: true, letter: { canSendAgain: false } });
    expect(participant(await letIn(v.eventId, v.staff, { email: client.email }))).toMatchObject({ id, takenUp: true });
    expect(inbox).toEqual([]);
  });

  // ---- An address put right ------------------------------------------------

  it("puts an address right in one step: the wrong one is off as the right one is in, and each had its own letter", async () => {
    const v = await venue();
    const wrong = participant(await letIn(v.eventId, v.staff, { email: "ada@cleint.example", name: "Ada Client" }));
    const right = participant(await letIn(v.eventId, v.staff, { email: "ada@client.example", name: "Ada Client", insteadOf: wrong.id }));
    const { participants } = await read(v.eventId, v.staff);
    expect(participants.map((row) => [row.id, row.removedAt === null, row.removedByName])).toEqual([[right.id, true, null], [wrong.id, false, "Fiona Test"]]);
    expect(inbox.map((letter) => letter.to)).toEqual(["ada@cleint.example", "ada@client.example"]);
    // Pressed again, and put right to the address that stands: nothing changes.
    await letIn(v.eventId, v.staff, { email: "ada@client.example", insteadOf: wrong.id });
    await letIn(v.eventId, v.staff, { email: "ada@client.example", insteadOf: right.id });
    expect((await read(v.eventId, v.staff)).participants).toEqual(participants);
    expect(inbox).toHaveLength(2);
  });

  it("a name put right sends no letter, whether theirs has gone or not; one that goes afterwards greets them by it", async () => {
    const v = await venue();
    const ada = participant(await letIn(v.eventId, v.staff, { email: "ada@client.example", name: "Aad Client" }));
    provider.send.mockImplementation(refusesTheAddress);
    const bea = participant(await letIn(v.eventId, v.staff, { email: "bea@client.example", name: "Bae Partner" }));
    provider.send.mockReset();
    provider.send.mockImplementation(takes);
    const right = async (row: EventParticipant, body: Record<string, unknown>): Promise<EventParticipant> => participant(await letIn(v.eventId, v.staff, { email: row.email, ...body }));
    expect(await right(ada, { name: "Ada Client", insteadOf: ada.id })).toEqual({ ...ada, name: "Ada Client" });
    expect(await right(bea, { name: "Bea Partner", insteadOf: bea.id })).toEqual({ ...bea, name: "Bea Partner" });
    // Pressed again with nothing changed, and given where somebody else is let in.
    expect(await right(bea, { name: "Bea Partner", insteadOf: bea.id })).toEqual({ ...bea, name: "Bea Partner" });
    expect(await right(bea, { name: "Bea Friend" })).toEqual({ ...bea, name: "Bea Friend" });
    expect(provider.send).not.toHaveBeenCalled();
    expect(participant(await writeAgain(v.eventId, bea.id, v.staff)).letter).toMatchObject(SENT);
    expect(inbox.map((letter) => letter.html.includes("Dear Bea,"))).toEqual([false, true]);
  });

  it("changes nothing where somebody has come in by the address meanwhile, or where the row is another event's", async () => {
    const v = await venue();
    const client = await person("client");
    const { id } = participant(await letIn(v.eventId, v.staff, { email: client.email }));
    await ask("POST", "/me/event-invitations/take-up", client);
    expect(code(await letIn(v.eventId, v.staff, { email: "ada@client.example", insteadOf: id }))).toEqual([409, "ALREADY_TAKEN_UP"]);
    expect(await rowsOf(v.eventId)).toHaveLength(1);
    const second = await event(v.venueId);
    await letIn(second, v.staff, { email: "ada@client.example", insteadOf: id });
    expect((await read(v.eventId, v.staff)).participants[0]?.removedAt).toBeNull();
  });

  it("two addresses put right for each other at once wait for one another, never in a circle", async () => {
    const v = await venue();
    const [ada, bea] = [participant(await letIn(v.eventId, v.staff, { email: "ada@client.example" })), participant(await letIn(v.eventId, v.staff, { email: "bea@client.example" }))];
    const both = await Promise.all([
      letIn(v.eventId, v.staff, { email: "bea@client.example", insteadOf: ada.id }),
      letIn(v.eventId, v.staff, { email: "ada@client.example", insteadOf: bea.id }),
    ]);
    for (const answer of both) expect([200, 201], answer.body).toContain(answer.statusCode);
    expect((await read(v.eventId, v.staff)).participants.filter((row) => row.removedAt === null)).toHaveLength(1);
  });

  it.each([
    ["the one it puts right", "bea@client.example", "ada@client.example"],
    ["the one it lets in", "ada@client.example", "bea@client.example"],
  ])("of two addresses it waits for the first by the alphabet, here %s, and only then for the other", async (_which, address, mistaken) => {
    const v = await venue();
    const { id } = participant(await letIn(v.eventId, v.staff, { email: mistaken }));
    const holders = [await watcher.connect(), await watcher.connect()] as const;
    /** Which of the two addresses the press is waiting for. */
    const waitsFor = async (pids: readonly number[]): Promise<number> => {
      for (let attempt = 0; attempt < 400; attempt += 1) {
        const { rows } = await watcher.query<{ by: number[] }>("SELECT pg_blocking_pids(pid) AS by FROM pg_stat_activity WHERE application_name = $1 AND cardinality(pg_blocking_pids(pid)) > 0", [applicationName]);
        const by = rows.flatMap((row) => row.by).map((pid) => pids.indexOf(pid)).filter((at) => at >= 0);
        if (by[0] !== undefined) return by[0];
        await new Promise((resolve) => { setTimeout(resolve, 25); });
      }
      throw new Error("the press waited for neither address");
    };
    try {
      const pids: number[] = [];
      for (const [at, email] of ["ada@client.example", "bea@client.example"].entries()) {
        const holder = holders[at];
        if (holder === undefined) throw new Error("two addresses have two holders");
        await holder.query("BEGIN");
        pids.push((await holder.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]?.pid ?? 0);
        await lockAuthEmail(drizzle(holder, { schema }), email);
      }
      const pressed = letIn(v.eventId, v.staff, { email: address, insteadOf: id });
      expect(await waitsFor(pids)).toBe(0);
      await holders[0].query("COMMIT");
      expect(await waitsFor(pids.map((pid, at) => at === 0 ? 0 : pid))).toBe(1);
      await holders[1].query("COMMIT");
      expect((await pressed).statusCode).toBe(201);
    } finally {
      for (const holder of holders) {
        await holder.query("ROLLBACK");
        holder.release();
      }
    }
  });

  // ---- Who may, and who is offered -----------------------------------------

  it("another venue's colleague, and one who lets nobody in, send nothing", async () => {
    const [v, other] = [await venue(), await venue()];
    provider.send.mockImplementation(refusesTheAddress);
    const { id } = participant(await letIn(v.eventId, v.staff, { email: "ada@client.example" }));
    provider.send.mockReset();
    for (const who of [other.staff, await person("client"), await person("sales", v.venueId)]) expect(answered(await writeAgain(v.eventId, id, who)), who.role).toEqual(NO_EVENT);
    expect(code(await writeAgain(v.eventId, id, await person("hallkeeper", v.venueId)))).toEqual([403, "FORBIDDEN"]);
    expect(code(await writeAgain(other.eventId, id, other.staff))).toEqual([404, "PARTICIPANT_NOT_FOUND"]);
    expect(provider.send).not.toHaveBeenCalled();
  });

  it("offers the client of the proposal, the deal and the enquiry, each address once and the surest first, and nobody of another venue's", async () => {
    const [v, other] = [await venue(), await venue()];
    const contact = async (venueId: string, name: string, email: string | null, phone: string | null = null): Promise<string> => {
      const id = randomUUID();
      await db.insert(schema.contacts).values({ id, venueId, name, email, phone });
      return id;
    };
    const deal = async (venueId: string, primaryContactId: string, eventId: string | null = null): Promise<string> => {
      const id = randomUUID();
      await db.insert(schema.opportunities).values({ id, venueId, primaryContactId, title: "TEST ONLY deal", eventId });
      return id;
    };
    const spaceId = randomUUID();
    await db.insert(schema.spaces).values({ id: spaceId, venueId: v.venueId, name: "Grand Hall", slug: "grand-hall", widthM: "21", lengthM: "10", heightM: "7", floorPlanOutline: [] });
    const enquiry = (name: string, email: string | null, state = "submitted") => db.insert(schema.enquiries)
      .values({ venueId: v.venueId, spaceId, eventId: v.eventId, name, email, guestPhone: "0141 496 0000", state });
    // The one she is known by to three records, written three ways.
    const ada = await deal(v.venueId, await contact(v.venueId, "Ada Client", "Ada@Client.example"), v.eventId);
    // One that has gone out has its moment and its version.
    const proposed = (venueId: string) => ({ venueId, title: "TEST ONLY proposal", currentVersion: 1, sentVersion: 1, sentAt: new Date() });
    const elsewhere = await deal(other.venueId, await contact(other.venueId, "Not Theirs", "not@theirs.example"));
    await db.insert(schema.proposals).values([
      { ...proposed(v.venueId), opportunityId: await deal(v.venueId, await contact(v.venueId, "Bea Partner", "bea@client.example")), eventId: v.eventId, status: "sent" },
      { ...proposed(v.venueId), opportunityId: ada, eventId: v.eventId, status: "accepted" },
      { ...proposed(other.venueId), opportunityId: elsewhere, eventId: other.eventId, status: "accepted" },
    ]);
    // The database holds a proposal's and an enquiry's event to their own venue, and an event's deal to none.
    await db.update(schema.events).set({ opportunityId: elsewhere }).where(eq(schema.events.id, v.eventId));
    await enquiry("Ada", " ada@client.example ");
    await enquiry("0141 496 0000", "cal@client.example");
    await enquiry("dee@client.example", "dee@client.example");
    await enquiry("Never Sent", "never@client.example", "draft");
    await enquiry("Only Rang", null);

    const offered = (await read(v.eventId, v.staff)).candidates;
    expect(offered.slice(0, 2)).toEqual([
      { email: "ada@client.example", name: "Ada Client", from: "accepted_proposal" },
      { email: "bea@client.example", name: "Bea Partner", from: "proposal" },
    ]);
    expect([...offered.slice(2)].sort((a, b) => a.email.localeCompare(b.email))).toEqual([
      { email: "cal@client.example", name: null, from: "enquiry" },
      { email: "dee@client.example", name: null, from: "enquiry" },
    ]);
    // Let in, she is offered no more; taken off, she is again.
    const { id } = participant(await letIn(v.eventId, v.staff, { email: "ada@client.example" }));
    expect((await read(v.eventId, v.staff)).candidates.map((one) => one.email)).not.toContain("ada@client.example");
    await takeOff(v.eventId, id, v.staff);
    expect((await read(v.eventId, v.staff)).candidates[0]?.email).toBe("ada@client.example");
  });

  it("looks at the event's own deal, at a proposal that hangs on a deal alone and for a name in every record, and at nothing that was deleted", async () => {
    const v = await venue();
    const contact = async (name: string, email: string): Promise<string> => {
      const id = randomUUID();
      await db.insert(schema.contacts).values({ id, venueId: v.venueId, name, email });
      return id;
    };
    const deal = async (name: string, email: string, values: Partial<typeof schema.opportunities.$inferInsert> = {}): Promise<string> => {
      const id = randomUUID();
      await db.insert(schema.opportunities).values({ id, venueId: v.venueId, primaryContactId: await contact(name, email), title: "TEST ONLY deal", ...values });
      return id;
    };
    const proposed = { venueId: v.venueId, title: "TEST ONLY proposal", currentVersion: 1, sentVersion: 1, sentAt: new Date(), status: "sent" } as const;
    const gone = new Date();
    // The event names its deal; the deal does not name the event.
    await db.update(schema.events).set({ opportunityId: await deal("Olive Own", "olive@example.test") }).where(eq(schema.events.id, v.eventId));
    // This deal names the event, and its proposal names the deal alone.
    await db.insert(schema.proposals).values({ ...proposed, opportunityId: await deal("Pat Planner", "pat@example.test", { eventId: v.eventId }) });
    // A proposal of the event itself: its deal knows her by her address alone, and the enquiry has her name.
    await db.insert(schema.proposals).values({ ...proposed, opportunityId: await deal("nan@example.test", "nan@example.test"), eventId: v.eventId });
    const spaceId = randomUUID();
    await db.insert(schema.spaces).values({ id: spaceId, venueId: v.venueId, name: "Grand Hall", slug: "grand-hall", widthM: "21", lengthM: "10", heightM: "7", floorPlanOutline: [] });
    await db.insert(schema.enquiries).values({ venueId: v.venueId, spaceId, eventId: v.eventId, name: "Nan Named", email: "nan@example.test", state: "submitted" });
    // Deleted since: a deal of the event, on which a proposal still hangs, and a proposal of the event.
    const before = randomUUID();
    await db.insert(schema.enquiries).values({ id: before, venueId: v.venueId, spaceId, name: "Gone Deal", email: "gone.deal@example.test", state: "submitted" });
    await db.insert(schema.proposals).values({ ...proposed, opportunityId: await deal("Gone Deal", "gone.deal@example.test", { eventId: v.eventId, deletedAt: gone }), enquiryId: before });
    await db.insert(schema.proposals).values({ ...proposed, opportunityId: await deal("Gone Proposal", "gone.proposal@example.test"), eventId: v.eventId, deletedAt: gone });

    const offered = (await read(v.eventId, v.staff)).candidates;
    expect([...offered].sort((a, b) => a.email.localeCompare(b.email))).toEqual([
      { email: "nan@example.test", name: "Nan Named", from: "proposal" },
      { email: "olive@example.test", name: "Olive Own", from: "deal" },
      { email: "pat@example.test", name: "Pat Planner", from: "proposal" },
    ]);
  });

  // ---- It goes with the person ---------------------------------------------

  it("what is kept of the letter goes with the account, and nobody else's does", async () => {
    const v = await venue();
    const client = await person("client");
    const theirs = participant(await letIn(v.eventId, v.staff, { email: client.email }));
    const other = participant(await letIn(v.eventId, v.staff, { email: "bea@client.example" }));
    await ask("POST", "/me/event-invitations/take-up", client);
    expect(await receiptsOf(theirs.id, other.id)).toHaveLength(2);
    await db.transaction((tx) => endWithAccount(tx, client.id, client.email, new Date()));
    expect((await receiptsOf(theirs.id, other.id)).map((row) => row.idempotencyKey)).toEqual([invitationKey(other.id)]);
  });
});
