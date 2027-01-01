import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance, type LightMyRequestResponse } from "fastify";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool, type PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ClientHomeSchema, EventParticipantSchema, TakenUpSchema } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import * as schema from "../db/schema.js";
import { getUserByClerkId, setAuthDb } from "../middleware/auth.js";
import { clientEventScheduleRoutes } from "../routes/client-event-schedule.js";
import { clientHomeRoutes } from "../routes/client-home.js";
import { clientConversationRoutes } from "../routes/conversations.js";
import { eventInvitationRoutes, eventParticipationRoutes } from "../routes/event-participation.js";
import { venueTeamRoutes } from "../routes/venue-team.js";
import { databasePersistence } from "../routes/webhooks.js";
import { requireEventAccessTestDatabaseUrl } from "../scripts/run-event-access-postgres-tests.js";
import { resolveWsUser } from "../ws/layout-socket.js";
import { currentClaims, sessionKeys, sessionToken } from "./helpers/clerk-session-token.js";

// ---------------------------------------------------------------------------
// The first sign-in of somebody a venue has let in to an event and who has no
// account here: it makes them a client's, and nobody else's sign-in makes
// anything. From the colleague's press to the open page, on a migrated
// database and through the routes themselves.
//
// Everybody signs in with a token that is really signed. What the sign-in
// service would say of somebody whose token holds no address is what a case
// writes into `atTheService`; of anybody else it says that nothing is proven.
//
// What the older ways in give (an account on record, a pending invitation, an
// approved domain) is onboarding-postgres.test.ts; that they come first is
// here. Taking the row up is event-participation-postgres.test.ts. Never reads
// DATABASE_URL or an env file; writes only under identifiers of its own.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
delete process.env["RESEND_API_KEY"];

interface Known { readonly email: string; readonly status?: string; readonly banned?: boolean; readonly locked?: boolean }
const atTheService = vi.hoisted(() => new Map<string, unknown>());

vi.mock("@clerk/backend", async (importOriginal) => ({
  ...await importOriginal<typeof import("@clerk/backend")>(),
  createClerkClient: () => ({
    users: {
      getUser: (id: string) => {
        const known = (atTheService.get(id) ?? { email: `${id}@example.test`, status: "unverified" }) as Known;
        return Promise.resolve({
          id, banned: known.banned ?? false, locked: known.locked ?? false, primaryEmailAddressId: "address",
          emailAddresses: [{ id: "address", emailAddress: known.email, verification: { status: known.status ?? "verified" } }],
        });
      },
    },
  }),
}));

const target = process.env["VENVIEWER_EVENT_ACCESS_TEST_DATABASE_URL"];
if (target !== undefined) requireEventAccessTestDatabaseUrl(target);

const INVITATION_REQUIRED = [403, { error: "Invitation required", code: "INVITATION_REQUIRED" }];
const NO_EVENT = [404, { error: "Event not found", code: "NOT_FOUND" }];
const NO_PAGE = [404, { error: "Event schedule not found", code: "NOT_FOUND" }];

/** Somebody as the sign-in service knows them. An account here is another matter. */
interface Person { readonly clerkId: string; readonly email: string }

describe.skipIf(target === undefined)("a first sign-in by somebody a venue has let in", { timeout: 60_000 }, () => {
  const applicationName = `client_first_sign_in_${randomUUID()}`;
  const keys = sessionKeys();
  const venueIds: string[] = [];
  let pool: Pool;
  let watcher: Pool;
  let db: Database;
  let server: FastifyInstance;

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit disposable target required");
    vi.stubEnv("VENVIEWER_APPROVED_AUTH_DOMAINS", "");
    vi.stubEnv("CLERK_SECRET_KEY", "sk_test_dummy");
    vi.stubEnv("CLERK_JWT_KEY", keys.publicPem);
    pool = new Pool({ connectionString: target, application_name: applicationName, max: 6, options: "-c statement_timeout=20000 -c lock_timeout=15000" });
    watcher = new Pool({ connectionString: target, application_name: `${applicationName}_watcher`, max: 3 });
    db = drizzle(pool, { schema });
    setAuthDb(db);
    server = Fastify();
    await server.register(eventParticipationRoutes, { db, prefix: "/events" });
    await server.register(eventInvitationRoutes, { db, prefix: "/me/event-invitations" });
    await server.register(clientEventScheduleRoutes, { db, prefix: "/events" });
    await server.register(clientConversationRoutes, { db, prefix: "/events" });
    await server.register(clientHomeRoutes, { db, prefix: "/client-home" });
    await server.register(venueTeamRoutes, { db, prefix: "/venues/:venueId/team" });
    await server.ready();
  }, 60_000);

  afterAll(async () => {
    await server?.close();
    // The gate's suites share this database, and one of them reads every venue's notices.
    if (venueIds.length > 0) await db.delete(schema.eventPlanNotifications).where(inArray(schema.eventPlanNotifications.venueId, venueIds));
    await watcher?.end();
    await pool?.end();
    vi.unstubAllEnvs();
  });

  /** Somebody nobody here has heard of. */
  function newcomer(name = "morag"): Person {
    const mark = randomUUID().slice(0, 8);
    return { clerkId: `user_${randomUUID().replaceAll("-", "")}`, email: `${name}.${mark}@example.test` };
  }

  /** An account on record; with `clerkId` null, one that nobody has signed in to. */
  async function account(role: string, venueId: string | null, values: { readonly email?: string; readonly clerkId?: string | null } = {}): Promise<Person & { readonly id: string }> {
    const id = randomUUID();
    const clerkId = `user_${id.replaceAll("-", "")}`;
    const email = values.email ?? `${id}@example.test`;
    await db.insert(schema.users).values({ id, email, name: "TEST ONLY account", role, venueId, clerkId: values.clerkId === undefined ? clerkId : values.clerkId });
    return { id, clerkId, email };
  }

  async function venue() {
    const venueId = randomUUID();
    const roomId = randomUUID();
    venueIds.push(venueId);
    await db.insert(schema.venues).values({ id: venueId, name: "TEST ONLY venue", slug: venueId, address: "Disposable fixture", timezone: "Europe/London" });
    await db.insert(schema.spaces).values({ id: roomId, venueId, name: "Grand Hall", slug: "grand-hall", widthM: "21", lengthM: "10", heightM: "7", floorPlanOutline: [] });
    const admin = await account("admin", venueId);
    return { venueId, roomId, admin, ...await event(venueId, roomId, admin.id) };
  }

  /** An event with its room booked, so that something can be asked of the venue. */
  async function event(venueId: string, roomId: string, createdBy: string, startsAt = new Date("2027-06-12T17:00:00.000Z")): Promise<{ readonly eventId: string; readonly bookingId: string }> {
    const eventId = randomUUID();
    const bookingId = randomUUID();
    const endsAt = new Date(startsAt.getTime() + 5 * 3_600_000);
    await db.insert(schema.events).values({ id: eventId, venueId, name: "TEST ONLY dinner", status: "in_planning", startsAt, endsAt });
    await db.insert(schema.bookings).values({ id: bookingId, venueId, spaceId: roomId, eventId, kind: "ink", title: "TEST ONLY dinner", createdBy, startsAt, endsAt });
    return { eventId, bookingId };
  }

  const signedIn = (who: Person, claims: Readonly<Record<string, unknown>> = {}): { authorization: string } =>
    ({ authorization: `Bearer ${sessionToken(keys.privatePem, currentClaims({ sub: who.clerkId, email: who.email, ...claims }))}` });
  const ask = (method: "GET" | "POST", url: string, who: Person, payload?: Record<string, unknown>, claims?: Readonly<Record<string, unknown>>): Promise<LightMyRequestResponse> =>
    server.inject({ method, url, headers: signedIn(who, claims), ...(payload === undefined ? {} : { payload }) });
  const answered = (response: LightMyRequestResponse): readonly [number, unknown] => [response.statusCode, response.json<unknown>()];
  /** A client's first page: any request would do. */
  const comes = (who: Person, claims?: Readonly<Record<string, unknown>>): Promise<LightMyRequestResponse> => ask("GET", "/client-home", who, undefined, claims);
  const press = (eventId: string, colleague: Person, body: Record<string, unknown>) => ask("POST", `/events/${eventId}/participants`, colleague, body);
  const takeOff = (eventId: string, participantId: string, colleague: Person) => ask("POST", `/events/${eventId}/participants/${participantId}/removal`, colleague);

  async function letIn(eventId: string, colleague: Person, body: Record<string, unknown>): Promise<string> {
    const answer = await press(eventId, colleague, body);
    expect(answer.statusCode, answer.body).toBe(201);
    return EventParticipantSchema.parse(answer.json<{ data: unknown }>().data).id;
  }
  async function takenUp(who: Person): Promise<unknown> {
    const answer = await ask("POST", "/me/event-invitations/take-up", who);
    expect(answer.statusCode, answer.body).toBe(200);
    return TakenUpSchema.parse(answer.json<{ data: unknown }>().data);
  }

  const accounts = (email: string) => db.select({ clerkId: schema.users.clerkId, email: schema.users.email, name: schema.users.name,
    role: schema.users.role, platformRole: schema.users.platformRole, venueId: schema.users.venueId }).from(schema.users).where(eq(schema.users.email, email));
  const rowsOf = (email: string) => db.select({ eventId: schema.eventParticipants.eventId, userId: schema.eventParticipants.userId, removedAt: schema.eventParticipants.removedAt })
    .from(schema.eventParticipants).where(eq(schema.eventParticipants.email, email));
  const aClient = (who: Person, name: string) => ({ clerkId: who.clerkId, email: who.email, name, role: "client", platformRole: "none", venueId: null });

  /** Turned away as anybody unknown is, with one look at the database and no account kept. */
  async function turnedAway(who: Person, why: string): Promise<void> {
    const asked: string[] = [];
    const counted = drizzle(pool, { schema, logger: { logQuery: (statement) => { asked.push(statement); } } });
    expect(await getUserByClerkId(counted, who.clerkId, who.email), why).toBeNull();
    expect(asked, why).toHaveLength(1);
    expect(answered(await comes(who)), why).toEqual(INVITATION_REQUIRED);
    expect(await accounts(who.email), why).toEqual([]);
  }

  // ---- From the colleague's press to the open page --------------------------

  it("opens the event to an address nobody here knew, once it signs in and takes the event up", async () => {
    const v = await venue();
    const other = await event(v.venueId, v.roomId, v.admin.id, new Date("2027-06-13T17:00:00.000Z"));
    const morag = newcomer();
    expect(answered(await comes(morag))).toEqual(INVITATION_REQUIRED);

    await letIn(v.eventId, v.admin, { email: morag.email, name: "Morag Test", part: "planner" });
    const first = await comes(morag);
    expect(first.statusCode, first.body).toBe(200);
    // Whatever part the venue gave them at the event: a client's account, at no venue, named as the venue wrote them.
    expect(await accounts(morag.email)).toEqual([aClient(morag, "Morag Test")]);
    // Signing in takes nothing up: the page asks for that.
    expect(ClientHomeSchema.parse(first.json<{ data: unknown }>().data).events).toEqual([]);
    expect(await rowsOf(morag.email)).toEqual([{ eventId: v.eventId, userId: null, removedAt: null }]);
    expect(answered(await ask("GET", `/events/${v.eventId}/client-schedule`, morag))).toEqual(NO_PAGE);

    expect(await takenUp(morag)).toEqual({ takenUp: 1, worksForAVenue: false });
    expect((await ask("GET", `/events/${v.eventId}/client-schedule`, morag)).statusCode).toBe(200);
    expect(ClientHomeSchema.parse((await comes(morag)).json<{ data: unknown }>().data).events.map((shown) => shown.id)).toEqual([v.eventId]);
    const wanted = (bookingId: string) => ({ bookingId, kind: "chairs", quantity: 2, urgency: "routine", idempotencyKey: randomUUID() });
    const request = await ask("POST", `/events/${v.eventId}/requests`, morag, wanted(v.bookingId));
    expect(request.statusCode, request.body).toBe(201);
    // Another event of the same venue is as one that is not there.
    expect(answered(await ask("GET", `/events/${other.eventId}/client-schedule`, morag))).toEqual(NO_PAGE);
    const [elsewhere, nowhere] = [await ask("POST", `/events/${other.eventId}/requests`, morag, wanted(other.bookingId)),
      await ask("POST", `/events/${randomUUID()}/requests`, morag, wanted(randomUUID()))];
    expect(elsewhere.statusCode).toBe(403);
    expect(answered(elsewhere)).toEqual(answered(nowhere));
    expect(await accounts(morag.email)).toHaveLength(1);
  });

  it("makes the same account for a live line and at the sign-in service's own notice", async () => {
    const v = await venue();
    const [onALine, byNotice] = [newcomer("ewan"), newcomer("isla")];
    for (const who of [onALine, byNotice]) await letIn(v.eventId, v.admin, { email: who.email });
    const token = signedIn(onALine).authorization.slice("Bearer ".length);
    expect(await resolveWsUser(db, token, false)).toMatchObject({ clerkId: onALine.clerkId, userRole: "client", platformRole: "none", userVenueId: null });
    expect(await databasePersistence(db).resolveCreatedUser(byNotice.clerkId, byNotice.email)).not.toBeNull();
    for (const who of [onALine, byNotice]) expect(await accounts(who.email)).toEqual([aClient(who, who.email.slice(0, who.email.indexOf("@")))]);
  });

  it("calls them by the last name a venue wrote with the address, and by the address where that reads as none", async () => {
    const v = await venue();
    const morag = newcomer();
    const names: readonly (string | undefined)[] = ["Morag Tset", "Morag Test", "0141 496 0000", undefined];
    for (const [index, name] of names.entries()) {
      const { eventId } = await event(v.venueId, v.roomId, v.admin.id, new Date(Date.UTC(2027, 8, 1 + index, 17)));
      const id = await letIn(eventId, v.admin, { email: morag.email, ...(name === undefined ? {} : { name }) });
      await db.update(schema.eventParticipants).set({ addedAt: new Date(Date.UTC(2026, 11, 1 + index)) }).where(eq(schema.eventParticipants.id, id));
    }
    expect((await comes(morag)).statusCode).toBe(200);
    expect(await accounts(morag.email)).toEqual([aClient(morag, "Morag Test")]);

    const linked = newcomer("link");
    await letIn(v.eventId, v.admin, { email: linked.email, name: "see th-deposit.example" });
    expect((await comes(linked)).statusCode).toBe(200);
    expect(await accounts(linked.email)).toEqual([aClient(linked, linked.email.slice(0, linked.email.indexOf("@")))]);
  });

  it.each(["cancelled", "lost"])("still makes the account where the event was %s since: it opens to whoever was let in", async (status) => {
    const v = await venue();
    const morag = newcomer();
    await letIn(v.eventId, v.admin, { email: morag.email });
    await db.update(schema.events).set({ status }).where(eq(schema.events.id, v.eventId));
    expect((await comes(morag)).statusCode).toBe(200);
    expect(await takenUp(morag)).toEqual({ takenUp: 1, worksForAVenue: false });
    expect((await ask("GET", `/events/${v.eventId}/client-schedule`, morag)).statusCode).toBe(200);
  });

  // ---- Who is still turned away ---------------------------------------------

  it("turns away an address that nobody has proven, an account that is banned or locked, and one that was deleted", async () => {
    const v = await venue();
    const morag = newcomer();
    await letIn(v.eventId, v.admin, { email: morag.email });
    const unproven = [403, { error: "Email address must be verified before access is granted", code: "EMAIL_UNVERIFIED" }];
    expect(answered(await comes(morag, { email_verified: false }))).toEqual(unproven);
    // A token that holds no address: the service is asked for it.
    const states: readonly Omit<Known, "email">[] = [{ status: "unverified" }, { banned: true }, { locked: true }];
    for (const state of states) {
      const as: Person = { ...morag, clerkId: newcomer().clerkId };
      atTheService.set(as.clerkId, { email: morag.email, ...state });
      expect(answered(await comes(as, { email: undefined, email_verified: undefined })), JSON.stringify(state)).toEqual(unproven);
    }
    expect(await accounts(morag.email)).toEqual([]);

    const deleted: Person = { ...morag, clerkId: newcomer().clerkId };
    await db.insert(schema.generalAuditLog).values({ action: "clerk.user_deleted", targetType: "clerk_user", targetId: deleted.clerkId, summary: "Sign-in account deleted" });
    expect(answered(await comes(deleted))).toEqual(INVITATION_REQUIRED);
    expect(await accounts(morag.email)).toEqual([]);

    // The same address, proven and in good standing, is asked for in the same way and comes in.
    const proven: Person = { ...morag, clerkId: newcomer().clerkId };
    atTheService.set(proven.clerkId, { email: morag.email });
    expect((await comes(proven, { email: undefined, email_verified: undefined })).statusCode).toBe(200);
    expect(await accounts(morag.email)).toHaveLength(1);
  });

  it("is the same person in whatever letters the address was written, and nobody whose address only looks like it", async () => {
    const v = await venue();
    const morag = newcomer("Morag");
    await letIn(v.eventId, v.admin, { email: `  ${morag.email.toUpperCase()} ` });
    const written = morag.email.toLowerCase();
    const likeIt = [written.replace(".", ""), written.replace("@", "+hall@"), written.replace("@example.test", "@venue.test"), written.replace("morag", "m_rag"), `x${written}`];
    for (const email of likeIt) await turnedAway({ ...newcomer(), email }, email);
    expect((await comes(morag)).statusCode).toBe(200);
    expect(await accounts(written)).toEqual([aClient({ ...morag, email: written }, written.slice(0, written.indexOf("@")))]);
    expect(await takenUp(morag)).toEqual({ takenUp: 1, worksForAVenue: false });
  });

  it("turns away somebody taken off before they came, whose event somebody else took up, or whose event or venue is gone", async () => {
    const v = await venue();
    const [off, taken, noEvent, noVenue] = [newcomer("off"), newcomer("taken"), newcomer("event"), newcomer("venue")];
    await takeOff(v.eventId, await letIn(v.eventId, v.admin, { email: off.email }), v.admin);
    await turnedAway(off, "taken off");

    const id = await letIn(v.eventId, v.admin, { email: taken.email });
    const somebody = await account("client", null);
    await db.update(schema.eventParticipants).set({ userId: somebody.id, takenUpAt: new Date() }).where(eq(schema.eventParticipants.id, id));
    await turnedAway(taken, "taken up by somebody else");

    const gone = await event(v.venueId, v.roomId, v.admin.id, new Date("2027-06-14T17:00:00.000Z"));
    await letIn(gone.eventId, v.admin, { email: noEvent.email });
    await db.update(schema.events).set({ deletedAt: new Date() }).where(eq(schema.events.id, gone.eventId));
    await turnedAway(noEvent, "the event is deleted");

    const closed = await venue();
    await letIn(closed.eventId, closed.admin, { email: noVenue.email });
    await db.update(schema.venues).set({ deletedAt: new Date() }).where(eq(schema.venues.id, closed.venueId));
    await turnedAway(noVenue, "the venue is deleted");
  });

  // ---- The older ways in come first -----------------------------------------

  it("joins the venue's team on its invitation, as before, and a work account takes up no event", async () => {
    const v = await venue();
    const other = await venue();
    const ross = newcomer("ross");
    await letIn(other.eventId, other.admin, { email: ross.email, name: "Ross Test" });
    expect((await ask("POST", `/venues/${v.venueId}/team/invitations`, v.admin, { email: ross.email, role: "hallkeeper" })).statusCode).toBe(201);
    expect((await comes(ross)).statusCode).not.toBe(403);
    const joined = [{ ...aClient(ross, ross.email.slice(0, ross.email.indexOf("@"))), role: "hallkeeper", venueId: v.venueId }];
    expect(await accounts(ross.email)).toEqual(joined);
    expect(await takenUp(ross)).toEqual({ takenUp: 0, worksForAVenue: true });
    expect(await accounts(ross.email)).toEqual(joined);
    expect(await rowsOf(ross.email)).toEqual([{ eventId: other.eventId, userId: null, removedAt: null }]);
  });

  it("gives an approved domain's person what the domain gives", async () => {
    const v = await venue();
    const ailsa = newcomer("ailsa");
    await letIn(v.eventId, v.admin, { email: ailsa.email, name: "Ailsa Test" });
    vi.stubEnv("VENVIEWER_APPROVED_AUTH_DOMAINS", "example.test");
    vi.stubEnv("VENVIEWER_APPROVED_AUTH_DOMAIN_ROLE", "staff");
    vi.stubEnv("VENVIEWER_APPROVED_AUTH_DOMAIN_VENUE_ID", v.venueId);
    try {
      expect(await getUserByClerkId(db, ailsa.clerkId, ailsa.email)).toMatchObject({ role: "staff", venueId: v.venueId });
    } finally {
      vi.stubEnv("VENVIEWER_APPROVED_AUTH_DOMAINS", "");
    }
  });

  it("links an account on record that nobody has signed in to, and changes neither its role nor its venue", async () => {
    const v = await venue();
    for (const [role, venueId] of [["planner", null], ["staff", v.venueId], ["client", null]] as const) {
      const who = newcomer(role);
      await account(role, venueId, { email: who.email, clerkId: null });
      await letIn(v.eventId, v.admin, { email: who.email, name: "Somebody Else" });
      expect((await comes(who)).statusCode).not.toBe(403);
      expect(await accounts(who.email), role).toEqual([{ clerkId: who.clerkId, email: who.email, name: "TEST ONLY account", role, platformRole: "none", venueId }]);
    }
  });

  it("gives nobody the account of somebody else who has the address", async () => {
    const v = await venue();
    const owner = await account("client", null);
    await letIn(v.eventId, v.admin, { email: owner.email });
    expect(answered(await comes({ ...newcomer(), email: owner.email }))).toEqual(INVITATION_REQUIRED);
    expect(await accounts(owner.email)).toEqual([{ clerkId: owner.clerkId, email: owner.email, name: "TEST ONLY account", role: "client", platformRole: "none", venueId: null }]);
  });

  it("answers somebody who has an account with one look, while an event waits for them", async () => {
    const v = await venue();
    const people = [await account("client", null), await account("staff", v.venueId)];
    for (const who of people) {
      await letIn(v.eventId, v.admin, { email: who.email });
      const asked: string[] = [];
      const counted = drizzle(pool, { schema, logger: { logQuery: (statement) => { asked.push(statement); } } });
      expect(await getUserByClerkId(counted, who.clerkId, who.email)).toMatchObject({ id: who.id });
      expect(asked).toHaveLength(1);
    }
  });

  // ---- Two at once ----------------------------------------------------------
  // Each is held from a second connection and seen waiting for the very one it
  // should wait for, so nothing here depends on who is faster.

  /** The one of this suite's connections that waits for `pid`, once it does. `press` must still be under way. */
  async function waitsFor(pid: number, press: Promise<unknown>): Promise<number> {
    let over = false;
    void press.finally(() => { over = true; }).catch(() => undefined);
    for (let attempt = 0; ; attempt += 1) {
      const { rows } = await watcher.query<{ pid: number }>("SELECT pid FROM pg_stat_activity WHERE application_name = $1 AND $2 = ANY (pg_blocking_pids(pid))", [applicationName, pid]);
      const [found] = rows;
      if (found !== undefined) return found.pid;
      if (over || attempt >= 400) throw new Error("it never waited for the one before it");
      await new Promise((resolve) => { setTimeout(resolve, 25); });
    }
  }

  /** While `write` stands uncommitted on a connection of its own. */
  async function while_<T>(write: (holder: PoolClient) => Promise<unknown>, run: (pid: number, release: () => Promise<unknown>) => Promise<T>): Promise<T> {
    const holder = await watcher.connect();
    try {
      await holder.query("BEGIN");
      const pid = (await holder.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]?.pid;
      if (pid === undefined) throw new Error("the holder has no process");
      await write(holder);
      return await run(pid, () => holder.query("COMMIT"));
    } finally {
      await holder.query("ROLLBACK");
      holder.release();
    }
  }

  const holdTheEvent = (eventId: string) => (holder: PoolClient) => holder.query("SELECT id FROM events WHERE id = $1 FOR NO KEY UPDATE", [eventId]);
  /** The lock that a sign-in takes second, after its address's own. */
  const holdTheSignIn = (who: Person) => (holder: PoolClient) => holder.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`clerk-account:${who.clerkId}`]);

  it("makes one account of two first sign-ins at once", async () => {
    const v = await venue();
    const morag = newcomer();
    await letIn(v.eventId, v.admin, { email: morag.email, name: "Morag Test" });
    const [one, other] = await while_(holdTheSignIn(morag), async (pid, release) => {
      const first = comes(morag);
      const firstPid = await waitsFor(pid, first);
      const second = comes(morag);
      await waitsFor(firstPid, second);
      await release();
      return Promise.all([first, second]);
    });
    expect([one.statusCode, other.statusCode]).toEqual([200, 200]);
    expect(await accounts(morag.email)).toEqual([aClient(morag, "Morag Test")]);
  });

  it("taken off first, a sign-in that comes meanwhile waits for it and is turned away", async () => {
    const v = await venue();
    const morag = newcomer();
    const id = await letIn(v.eventId, v.admin, { email: morag.email });
    const [removal, signIn] = await while_(holdTheEvent(v.eventId), async (pid, release) => {
      const removing = takeOff(v.eventId, id, v.admin);
      const removingPid = await waitsFor(pid, removing);
      const coming = comes(morag);
      await waitsFor(removingPid, coming);
      await release();
      return Promise.all([removing, coming]);
    });
    expect(removal.statusCode, removal.body).toBe(200);
    expect(answered(signIn)).toEqual(INVITATION_REQUIRED);
    expect(await accounts(morag.email)).toEqual([]);
  });

  it("signed in first, a removal that comes meanwhile waits for the account, and then holds", async () => {
    const v = await venue();
    const morag = newcomer();
    const id = await letIn(v.eventId, v.admin, { email: morag.email });
    const [signIn, removal] = await while_(holdTheSignIn(morag), async (pid, release) => {
      const coming = comes(morag);
      const comingPid = await waitsFor(pid, coming);
      const removing = takeOff(v.eventId, id, v.admin);
      await waitsFor(comingPid, removing);
      await release();
      return Promise.all([coming, removing]);
    });
    expect([signIn.statusCode, removal.statusCode]).toEqual([200, 200]);
    // The account stays, as anybody's does who is taken off an event: it opens nothing.
    expect(await accounts(morag.email)).toHaveLength(1);
    expect(await takenUp(morag)).toEqual({ takenUp: 0, worksForAVenue: false });
    expect(answered(await ask("GET", `/events/${v.eventId}/client-schedule`, morag))).toEqual(NO_PAGE);
  });

  it("waits for whatever is deleting the row, as an erasure and the 24-month pass do, and finds it gone", async () => {
    const v = await venue();
    const morag = newcomer();
    const id = await letIn(v.eventId, v.admin, { email: morag.email });
    const signIn = await while_((holder) => holder.query("DELETE FROM event_participants WHERE id = $1", [id]), async (pid, release) => {
      const coming = comes(morag);
      await waitsFor(pid, coming);
      await release();
      return coming;
    });
    expect(answered(signIn)).toEqual(INVITATION_REQUIRED);
    expect(await accounts(morag.email)).toEqual([]);
  });

  it("lets an address in to an event and invites it to the team at once, in either order, and neither waits in a circle", async () => {
    const v = await venue();
    const invite = (who: Person) => ask("POST", `/venues/${v.venueId}/team/invitations`, v.admin, { email: who.email, role: "staff" });
    const first = newcomer("first");
    const eventFirst = await while_(holdTheEvent(v.eventId), async (pid, release) => {
      const letting = press(v.eventId, v.admin, { email: first.email });
      const lettingPid = await waitsFor(pid, letting);
      const inviting = invite(first);
      await waitsFor(lettingPid, inviting);
      await release();
      return Promise.all([letting, inviting]);
    });
    expect(eventFirst.map((answer) => answer.statusCode)).toEqual([201, 201]);

    // An account on record, held: the invitation has the address's lock and waits for the account.
    const second = await account("client", null);
    const teamFirst = await while_((holder) => holder.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [second.id]), async (pid, release) => {
      const inviting = invite(second);
      const invitingPid = await waitsFor(pid, inviting);
      const letting = press(v.eventId, v.admin, { email: second.email });
      await waitsFor(invitingPid, letting);
      await release();
      return Promise.all([inviting, letting]);
    });
    expect(teamFirst.map((answer) => answer.statusCode)).toEqual([201, 201]);
  });

  it("nobody without a say at the venue holds up an address", async () => {
    const v = await venue();
    const other = await venue();
    const morag = newcomer();
    const id = await letIn(v.eventId, v.admin, { email: morag.email });
    const answers = await while_((holder) => holder.query("SELECT pg_advisory_xact_lock(hashtext($1))", [morag.email]), async () => [
      await press(v.eventId, other.admin, { email: morag.email }), await takeOff(v.eventId, id, other.admin),
    ]);
    expect(answers.map(answered)).toEqual([NO_EVENT, NO_EVENT]);
  });
});
