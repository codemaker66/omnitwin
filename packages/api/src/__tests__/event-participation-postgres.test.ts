import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance, type LightMyRequestResponse } from "fastify";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool, type PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ClientHomeSchema, EventParticipantSchema, EventParticipantsSchema, LAYOUT_STYLES, LET_IN_AN_HOUR, TakenUpSchema, type EventParticipant } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import * as schema from "../db/schema.js";
import { setAuthDb, type JwtUser } from "../middleware/auth.js";
import { clientEventScheduleRoutes } from "../routes/client-event-schedule.js";
import { clientHomeRoutes } from "../routes/client-home.js";
import { eventInvitationRoutes, eventParticipationRoutes } from "../routes/event-participation.js";
import { eventPlanLifecycleRoutes, notificationRoutes } from "../routes/event-plan-lifecycle.js";
import { requireEventAccessTestDatabaseUrl } from "../scripts/run-event-access-postgres-tests.js";
import { endWithAccount } from "../services/event-participation.js";
import { currentClaims, sessionKeys, sessionToken } from "./helpers/clerk-session-token.js";
import { letInTo } from "./helpers/let-in.js";

// ---------------------------------------------------------------------------
// Letting a client in to an event's own page, on a migrated database: the
// office's three doors (who is let in, let somebody in, take them off) and the
// person's own one (take up what my address was let in to), through the routes
// themselves. What every other door makes of the row is
// client-doors-postgres.test.ts.
//
// Everybody signs in with a token that is really signed, so whether an address
// is proven is judged by the code that judges it in use; the sign-in service
// itself is stood in for, and says that nobody has proven an address who does
// not say so in their token. Never reads DATABASE_URL or an env file; writes
// only under identifiers of its own.
// ---------------------------------------------------------------------------

vi.mock("@clerk/backend", async (importOriginal) => ({
  ...await importOriginal<typeof import("@clerk/backend")>(),
  createClerkClient: () => ({
    users: {
      getUser: (id: string) => Promise.resolve({
        id, primaryEmailAddressId: "address", emailAddresses: [{ id: "address", emailAddress: `${id}@example.test`, verification: { status: "unverified" } }],
      }),
    },
  }),
}));

const target = process.env["VENVIEWER_EVENT_ACCESS_TEST_DATABASE_URL"];
if (target !== undefined) requireEventAccessTestDatabaseUrl(target);

const NO_EVENT = { error: "Event not found", code: "NOT_FOUND" };
/** What is said of a letter where no email can be sent. */
const NO_LETTER = { state: "not_sent", sentAt: null, why: "not_set_up", canSendAgain: false };

interface Person extends JwtUser { readonly clerkId: string }

describe.skipIf(target === undefined)("letting a client in to an event", { timeout: 60_000 }, () => {
  const applicationName = `event_participation_${randomUUID()}`;
  const keys = sessionKeys();
  let pool: Pool;
  let watcher: Pool;
  let db: Database;
  let server: FastifyInstance;

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit disposable target required");
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("VENVIEWER_APPROVED_AUTH_DOMAINS", "");
    vi.stubEnv("CLERK_SECRET_KEY", "sk_test_dummy");
    vi.stubEnv("CLERK_JWT_KEY", keys.publicPem);
    // No letter goes from this suite: what becomes of one is event-invitations-postgres.test.ts.
    vi.stubEnv("RESEND_API_KEY", "");
    pool = new Pool({ connectionString: target, application_name: applicationName, max: 6, options: "-c statement_timeout=20000 -c lock_timeout=15000" });
    watcher = new Pool({ connectionString: target, application_name: `${applicationName}_watcher`, max: 3 });
    db = drizzle(pool, { schema });
    setAuthDb(db);
    server = Fastify();
    await server.register(eventParticipationRoutes, { db, prefix: "/events" });
    await server.register(eventInvitationRoutes, { db, prefix: "/me/event-invitations" });
    await server.register(clientEventScheduleRoutes, { db, prefix: "/events" });
    await server.register(clientHomeRoutes, { db, prefix: "/client-home" });
    await server.register(eventPlanLifecycleRoutes, { db, prefix: "/events" });
    await server.register(notificationRoutes, { db, prefix: "/notifications" });
    await server.ready();
  }, 60_000);

  afterAll(async () => {
    await server?.close();
    await watcher?.end();
    await pool?.end();
    vi.unstubAllEnvs();
  });

  async function person(role: string, venueId: string | null = null, values: Partial<Pick<JwtUser, "email" | "name" | "platformRole">> = {}): Promise<Person> {
    const id = randomUUID();
    const clerkId = `user_${id.replaceAll("-", "")}`;
    const row = { id, email: values.email ?? `${id}@example.test`, name: values.name ?? `Test ${role}`, role, venueId, platformRole: values.platformRole ?? "none" };
    await db.insert(schema.users).values({ ...row, clerkId });
    return { ...row, clerkId };
  }

  /** A venue with its room, its people and one event in planning. */
  async function venue() {
    const venueId = randomUUID();
    const roomId = randomUUID();
    await db.insert(schema.venues).values({ id: venueId, name: "TEST ONLY venue", slug: venueId, address: "Disposable fixture", timezone: "Europe/London" });
    await db.insert(schema.spaces).values({ id: roomId, venueId, name: "Grand Hall", slug: "grand-hall", widthM: "21", lengthM: "10", heightM: "7", floorPlanOutline: [] });
    const staff = await person("staff", venueId, { name: "Fiona Test" });
    const hallkeeper = await person("hallkeeper", venueId);
    return { venueId, roomId, staff, hallkeeper, eventId: await event(venueId) };
  }

  async function event(venueId: string, status = "in_planning", name = "TEST ONLY dinner"): Promise<string> {
    const id = randomUUID();
    await db.insert(schema.events).values({ id, venueId, name, status });
    return id;
  }

  /** Their sign-in as it arrives: their address in the token, proven unless a case says otherwise. */
  function signedIn(who: Person, claims: Readonly<Record<string, unknown>> = {}): { authorization: string } {
    return { authorization: `Bearer ${sessionToken(keys.privatePem, currentClaims({ sub: who.clerkId, email: who.email, ...claims }))}` };
  }

  const ask = (method: "GET" | "POST", url: string, who: Person, payload?: Record<string, unknown>): Promise<LightMyRequestResponse> =>
    server.inject({ method, url, headers: signedIn(who), ...(payload === undefined ? {} : { payload }) });
  const letIn = (eventId: string, who: Person, body: Record<string, unknown>) => ask("POST", `/events/${eventId}/participants`, who, body);
  const takeOff = (eventId: string, participantId: string, who: Person) => ask("POST", `/events/${eventId}/participants/${participantId}/removal`, who);
  const takeUp = (who: Person) => ask("POST", "/me/event-invitations/take-up", who);
  const opens = async (eventId: string, who: Person): Promise<number> => (await ask("GET", `/events/${eventId}/client-schedule`, who)).statusCode;
  const answered = (response: LightMyRequestResponse): readonly [number, unknown] => [response.statusCode, response.json<unknown>()];
  const participant = (response: LightMyRequestResponse): EventParticipant => EventParticipantSchema.parse(response.json<{ data: unknown }>().data);
  const takenUp = (response: LightMyRequestResponse): unknown => TakenUpSchema.parse(response.json<{ data: unknown }>().data);

  async function list(eventId: string, who: Person): Promise<readonly EventParticipant[]> {
    const response = await ask("GET", `/events/${eventId}/participants`, who);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    const parsed = EventParticipantsSchema.parse(response.json<{ data: unknown }>().data);
    expect(parsed.eventId).toBe(eventId);
    if (!parsed.mayChange) throw new Error("the office reads the whole list");
    return parsed.participants;
  }

  const rowsOf = (eventId: string) => db.select().from(schema.eventParticipants).where(eq(schema.eventParticipants.eventId, eventId));

  /** Lets them in by their address and has them take it up; the row's id. */
  async function inside(eventId: string, colleague: Person, who: Person): Promise<string> {
    const { id } = participant(await letIn(eventId, colleague, { email: who.email }));
    expect(takenUp(await takeUp(who))).toEqual({ takenUp: 1, worksForAVenue: false });
    return id;
  }

  // ---- The office ----------------------------------------------------------

  it("a colleague lets somebody in by their address, and the row says who did it, when, and that nobody has taken it up", async () => {
    const v = await venue();
    const before = Date.now();
    const answer = await letIn(v.eventId, v.staff, { email: "  Morag.Test@Example.TEST ", name: "  Morag Test ", part: "planner" });
    expect(answer.statusCode, answer.body).toBe(201);
    expect(answer.headers["cache-control"]).toBe("private, no-store");
    const added = participant(answer);
    expect(added).toEqual({
      id: added.id, email: "morag.test@example.test", name: "Morag Test", part: "planner", takenUp: false, takenUpAt: null,
      addedAt: added.addedAt, addedByName: "Fiona Test", removedAt: null, removedByName: null, letter: NO_LETTER,
    });
    expect(Math.abs(Date.parse(added.addedAt ?? "") - before)).toBeLessThan(60_000);
    expect(await list(v.eventId, v.staff)).toEqual([added]);
    // Left out, the part is a client's and the name is not made up.
    expect(participant(await letIn(v.eventId, v.staff, { email: "ewan@example.test" }))).toMatchObject({ name: null, part: "client" });
  });

  it("the venue is told the same whether or not an account has the address", async () => {
    const v = await venue();
    const known = await person("client");
    const answers = [await letIn(v.eventId, v.staff, { email: known.email }), await letIn(v.eventId, v.staff, { email: "nobody@example.test" })];
    const shape = (answer: LightMyRequestResponse) => ({ status: answer.statusCode, row: { ...participant(answer), id: "", email: "", addedAt: "" } });
    expect(answers.map(shape)[0]).toEqual(answers.map(shape)[1]);
    expect(await opens(v.eventId, known)).toBe(404);
  });

  it("the same address again changes nothing, and is answered with the row that stands", async () => {
    const v = await venue();
    const first = await letIn(v.eventId, v.staff, { email: "morag@example.test", name: "Morag Test" });
    expect(first.statusCode).toBe(201);
    // Asked with no name, or with none given, it is no word against the one it has.
    for (const body of [{ name: "Morag Test", part: "planner" }, {}, { name: null }]) {
      const again = await letIn(v.eventId, v.staff, { email: "MORAG@example.test", ...body });
      expect(again.statusCode).toBe(200);
      expect(participant(again)).toEqual(participant(first));
    }
    expect(await rowsOf(v.eventId)).toHaveLength(1);
  });

  it("a name put right is kept on the row that stands, given anew or taken away, and is no line in the event's record", async () => {
    const v = await venue();
    const first = participant(await letIn(v.eventId, v.staff, { email: "morag@example.test", name: "Morga Test" }));
    const named = async (body: Record<string, unknown>): Promise<string | null> => {
      const answer = await letIn(v.eventId, v.staff, { email: "morag@example.test", ...body });
      expect(answer.statusCode, answer.body).toBe(200);
      expect(participant(answer)).toEqual({ ...first, name: participant(answer).name });
      expect(await list(v.eventId, v.staff)).toEqual([participant(answer)]);
      return participant(answer).name;
    };
    expect(await named({ name: "Morag Test", insteadOf: first.id })).toBe("Morag Test");
    // As "let somebody else in" gives it, for an address that is on the list.
    expect(await named({ name: "Morag Reid" })).toBe("Morag Reid");
    // Emptied on their own form, they have none.
    expect(await named({ name: null, insteadOf: first.id })).toBeNull();
    expect(await db.select({ title: schema.eventPlanChanges.title }).from(schema.eventPlanChanges).where(eq(schema.eventPlanChanges.eventId, v.eventId)))
      .toEqual([{ title: "Client let in to the event's page" }]);
  });

  it("somebody who has come keeps the name they were let in by", async () => {
    const v = await venue();
    const client = await person("client");
    const { id } = participant(await letIn(v.eventId, v.staff, { email: client.email, name: "Morag Test" }));
    await takeUp(client);
    for (const body of [{ name: "Somebody else" }, { name: "Somebody else", insteadOf: id }]) {
      const answer = await letIn(v.eventId, v.staff, { email: client.email, ...body });
      expect(answer.statusCode).toBe(200);
      expect(participant(answer)).toMatchObject({ id, name: "Morag Test", takenUp: true });
    }
    expect((await rowsOf(v.eventId)).map((row) => row.name)).toEqual(["Morag Test"]);
  });

  it("put right to an address on the list already, the wrong one goes and the event's record says so; the other keeps its name unless one was typed", async () => {
    const v = await venue();
    const wrong = participant(await letIn(v.eventId, v.staff, { email: "morag@exmaple.test", name: "Morag" }));
    const right = participant(await letIn(v.eventId, v.staff, { email: "morag@example.test", name: "Morag Test" }));
    // The form came with the wrong row's own name in it, and nobody touched that.
    const answer = await letIn(v.eventId, v.staff, { email: "morag@example.test", name: "Morag", insteadOf: wrong.id });
    expect([answer.statusCode, participant(answer)]).toEqual([200, right]);
    const third = participant(await letIn(v.eventId, v.staff, { email: "morag@exampel.test", name: "Morag" }));
    expect(participant(await letIn(v.eventId, v.staff, { email: "morag@example.test", name: "Morag Reid", insteadOf: third.id }))).toEqual({ ...right, name: "Morag Reid" });
    expect((await list(v.eventId, v.staff)).filter((row) => row.removedAt === null).map((row) => row.id)).toEqual([right.id]);
    const lines = await db.select({ title: schema.eventPlanChanges.title }).from(schema.eventPlanChanges).where(eq(schema.eventPlanChanges.eventId, v.eventId));
    const [added, off] = ["Client let in to the event's page", "Client taken off the event's page"];
    expect(lines.map((line) => line.title).sort()).toEqual([added, added, added, off, off]);
  });

  /** As many as are asked for, let in to the event a moment ago. */
  async function letInLately(v: { readonly venueId: string; readonly staff: Person }, eventId: string, many: number, values: Partial<typeof schema.eventParticipants.$inferInsert> = {}): Promise<void> {
    await db.insert(schema.eventParticipants).values(Array.from({ length: many }, (_, at) => (
      { eventId, venueId: v.venueId, email: `${values.origin ?? "guest"}-${String(at)}@example.test`, part: "client" as const, addedBy: v.staff.id, ...values })));
  }
  const TOO_MANY = [429, {
    error: "60 people were let in to events here in the last hour, which is as many as can be at once. Try again in an hour. Nobody was let in now.", code: "TOO_MANY_LET_IN",
  }];

  it("a venue lets in sixty people in an hour and no more, whichever of its events they are for, and those taken off again count", async () => {
    const v = await venue();
    const other = await venue();
    const second = await event(v.venueId);
    // Those who saw the event before the list was kept were let in by nobody, and written to by nobody.
    await letInLately(v, v.eventId, 5, { origin: "migration", addedBy: null });
    await letInLately(v, v.eventId, LET_IN_AN_HOUR - 2);
    const gone = participant(await letIn(second, v.staff, { email: "ewan@example.test" }));
    await takeOff(second, gone.id, v.staff);
    const wrong = participant(await letIn(second, v.staff, { email: "morag@exmaple.test", name: "Morag Test" }));

    expect(answered(await letIn(second, v.staff, { email: "isla@example.test" }))).toEqual(TOO_MANY);
    // Both or neither: whose address was to be put right is in as before.
    expect(answered(await letIn(second, v.staff, { email: "morag@example.test", insteadOf: wrong.id }))).toEqual(TOO_MANY);
    expect((await list(second, v.staff)).map((row) => [row.id, row.removedAt === null])).toEqual([[wrong.id, true], [gone.id, false]]);
    // Whoever is in already is answered as ever, their name is put right, and another venue lets in whom it likes.
    expect(participant(await letIn(second, v.staff, { email: "morag@exmaple.test", name: "Morag Reid" }))).toMatchObject({ id: wrong.id, name: "Morag Reid" });
    expect((await letIn(other.eventId, other.staff, { email: "isla@example.test" })).statusCode).toBe(201);

    // An hour on, for one of them: there is room for one.
    await db.update(schema.eventParticipants).set({ addedAt: sql`now() - interval '61 minutes'` }).where(eq(schema.eventParticipants.id, gone.id));
    expect((await letIn(second, v.staff, { email: "morag@example.test", insteadOf: wrong.id })).statusCode).toBe(201);
    expect(answered(await letIn(second, v.staff, { email: "isla@example.test" }))).toEqual(TOO_MANY);
  });

  it("another venue's people, a client, a caterer and nobody at all are told that there is no such event", async () => {
    const v = await venue();
    const other = await venue();
    const { id } = participant(await letIn(v.eventId, v.staff, { email: "morag@example.test" }));
    const outsiders = [other.staff, await person("admin", other.venueId), await person("client"), await person("planner"), await person("caterer", v.venueId), await person("sales", v.venueId)];
    for (const who of outsiders) {
      for (const eventId of [v.eventId, randomUUID()]) {
        expect(answered(await ask("GET", `/events/${eventId}/participants`, who)), who.role).toEqual([404, NO_EVENT]);
        expect(answered(await letIn(eventId, who, { email: "ewan@example.test" })), who.role).toEqual([404, NO_EVENT]);
        expect(answered(await takeOff(eventId, id, who)), who.role).toEqual([404, NO_EVENT]);
      }
    }
    expect((await server.inject({ method: "GET", url: `/events/${v.eventId}/participants` })).statusCode).toBe(401);
    const deleted = await event(v.venueId);
    await db.update(schema.events).set({ deletedAt: new Date() }).where(eq(schema.events.id, deleted));
    expect(answered(await letIn(deleted, v.staff, { email: "ewan@example.test" }))).toEqual([404, NO_EVENT]);
    expect((await list(v.eventId, v.staff)).map((row) => row.email)).toEqual(["morag@example.test"]);
  });

  it("a colleague who sees the event without changing events reads who can open it by name alone, and may change nothing", async () => {
    const v = await venue();
    const client = await person("client");
    const gone = participant(await letIn(v.eventId, v.staff, { email: "ewan@example.test", name: "Ewan Test" }));
    await takeOff(v.eventId, gone.id, v.staff);
    const { id } = participant(await letIn(v.eventId, v.staff, { email: client.email, name: "Morag Test" }));
    const nameless = participant(await letIn(v.eventId, v.staff, { email: "isla@example.test" }));
    // Somebody wrote their address down for a name.
    const byAddress = participant(await letIn(v.eventId, v.staff, { email: "rhona@example.test", name: "Rhona (rhona@example.test)" }));
    await takeUp(client);
    const read = await ask("GET", `/events/${v.eventId}/participants`, v.hallkeeper);
    expect(read.headers["cache-control"]).toBe("private, no-store");
    expect(answered(read)).toEqual([200, { data: {
      mayChange: false, eventId: v.eventId, people: [
        { id, name: "Morag Test", takenUp: true }, { id: nameless.id, name: null, takenUp: false }, { id: byAddress.id, name: null, takenUp: false },
      ],
    } }]);
    expect(read.body).not.toContain("@");
  });

  it("a colleague who sees the event without changing events is refused a change as that, and a platform administrator is not", async () => {
    const v = await venue();
    const { id } = participant(await letIn(v.eventId, v.staff, { email: "morag@example.test" }));
    const refusal = [403, { error: "Your role does not let clients in to an event.", code: "FORBIDDEN" }];
    expect(answered(await letIn(v.eventId, v.hallkeeper, { email: "ewan@example.test" }))).toEqual(refusal);
    expect(answered(await takeOff(v.eventId, id, v.hallkeeper))).toEqual(refusal);
    const platform = await person("admin", null, { platformRole: "admin" });
    expect((await letIn(v.eventId, platform, { email: "ewan@example.test" })).statusCode).toBe(201);
    expect(await list(v.eventId, platform)).toHaveLength(2);
  });

  it("an address that is none, a part there is not and a word too many are refused, and nothing is written", async () => {
    const v = await venue();
    for (const body of [{}, { email: "morag" }, { email: `${"m".repeat(250)}@example.test` }, { email: "morag@example.test", part: "staff" },
      { email: "morag@example.test", name: " " }, { email: "morag@example.test", userId: randomUUID() }]) {
      const answer = await letIn(v.eventId, v.staff, body);
      expect([answer.statusCode, answer.json<{ code: string }>().code], JSON.stringify(body)).toEqual([400, "VALIDATION_ERROR"]);
    }
    expect((await letIn("not-an-id", v.staff, { email: "morag@example.test" })).statusCode).toBe(400);
    expect((await takeOff(v.eventId, "not-an-id", v.staff)).statusCode).toBe(400);
    expect(await rowsOf(v.eventId)).toEqual([]);
  });

  it.each(["cancelled", "lost"])("nobody new is let in to an event that is %s; who was there already still stands", async (status) => {
    const v = await venue();
    const first = participant(await letIn(v.eventId, v.staff, { email: "morag@example.test" }));
    await db.update(schema.events).set({ status }).where(eq(schema.events.id, v.eventId));
    expect(answered(await letIn(v.eventId, v.staff, { email: "ewan@example.test" })))
      .toEqual([409, { error: "This event is not going ahead, so nobody was let in to it.", code: "EVENT_ENDED" }]);
    const again = await letIn(v.eventId, v.staff, { email: "morag@example.test" });
    expect(again.statusCode).toBe(200);
    expect(participant(again)).toEqual(first);
    // They can still be taken off.
    expect((await takeOff(v.eventId, first.id, v.staff)).statusCode).toBe(200);
  });

  it("taken off, a client is refused from the next question on; pressed twice it is answered with the first", async () => {
    const v = await venue();
    const client = await person("client");
    const id = await inside(v.eventId, v.staff, client);
    // Named under another event of the same venue, their row is not that event's: they stay.
    const missing = [404, { error: "That person is not on this event's list.", code: "PARTICIPANT_NOT_FOUND" }];
    const second = await event(v.venueId);
    expect(answered(await takeOff(second, id, v.staff))).toEqual(missing);
    expect(await opens(v.eventId, client)).toBe(200);

    const admin = await person("admin", v.venueId, { name: "Isla Test" });
    const taken = await takeOff(v.eventId, id, admin);
    expect(taken.statusCode, taken.body).toBe(200);
    const row = participant(taken);
    expect(row).toMatchObject({ id, takenUp: true, removedByName: "Isla Test" });
    expect(row.removedAt).not.toBeNull();
    expect(await opens(v.eventId, client)).toBe(404);
    expect(ClientHomeSchema.parse((await ask("GET", "/client-home", client)).json<{ data: unknown }>().data).events).toEqual([]);
    // Their address stands on no list any more: nothing is left to take up.
    expect(takenUp(await takeUp(client))).toEqual({ takenUp: 0, worksForAVenue: false });

    const again = await takeOff(v.eventId, id, v.staff);
    expect(again.statusCode).toBe(200);
    expect(participant(again)).toEqual(row);
    expect(answered(await takeOff(v.eventId, randomUUID(), v.staff))).toEqual(missing);
  });

  it("let in anew, they get a new row, and the old one stays as what happened", async () => {
    const v = await venue();
    const client = await person("client");
    const first = await inside(v.eventId, v.staff, client);
    await takeOff(v.eventId, first, v.staff);
    const again = await letIn(v.eventId, v.staff, { email: client.email });
    expect(again.statusCode).toBe(201);
    const second = participant(again).id;
    expect(second).not.toBe(first);
    expect(await opens(v.eventId, client)).toBe(404);
    expect(takenUp(await takeUp(client))).toEqual({ takenUp: 1, worksForAVenue: false });
    expect(await opens(v.eventId, client)).toBe(200);
    // Those who may see it first, then those who no longer may.
    expect((await list(v.eventId, v.staff)).map((row) => [row.id, row.removedAt === null])).toEqual([[second, true], [first, false]]);
  });

  it("the event's record says that somebody was let in and taken off, names nobody, and rings no bell", async () => {
    const v = await venue();
    const admin = await person("admin", v.venueId);
    const { id } = participant(await letIn(v.eventId, v.staff, { email: "morag@example.test", name: "Morag Test" }));
    await letIn(v.eventId, v.staff, { email: "morag@example.test" });
    await takeOff(v.eventId, id, v.staff);
    await takeOff(v.eventId, id, v.staff);
    const feed = await ask("GET", `/events/${v.eventId}/change-feed`, admin);
    expect(feed.statusCode, feed.body).toBe(200);
    // One line for each thing that happened; a press that changed nothing is none.
    expect(feed.json<{ data: readonly { title: string }[] }>().data.map((line) => line.title).sort())
      .toEqual(["Client let in to the event's page", "Client taken off the event's page"]);
    expect(feed.body).not.toMatch(/morag/iu);
    for (const who of [admin, v.staff, v.hallkeeper]) {
      const bell = await ask("GET", "/notifications?status=all&limit=100", who);
      expect(bell.json<{ data: readonly unknown[] }>().data, who.role).toEqual([]);
    }
  });

  it("a colleague whose name is longer than the record keeps lets people in and takes them off like anybody", async () => {
    const v = await venue();
    const long = await person("staff", v.venueId, { name: "Fiona ".repeat(33).trim() });
    expect(long.name.length).toBeGreaterThan(160);
    const added = await letIn(v.eventId, long, { email: "guest@example.test" });
    expect(added.statusCode, added.body).toBeLessThan(300);
    const off = await takeOff(v.eventId, participant(added).id, long);
    expect(off.statusCode, off.body).toBe(200);
    const labels = await db.select({ label: schema.eventPlanChanges.actorLabel }).from(schema.eventPlanChanges).where(eq(schema.eventPlanChanges.eventId, v.eventId));
    expect(labels).toEqual([{ label: long.name.slice(0, 160).trim() }, { label: long.name.slice(0, 160).trim() }]);
  });

  it("whoever saw the event before the list was kept stands on it with no moment and no colleague", async () => {
    const v = await venue();
    const client = await person("client");
    const id = await letInTo(db, v.eventId, client.id);
    await db.update(schema.eventParticipants).set({ origin: "migration" }).where(eq(schema.eventParticipants.id, id));
    expect(await list(v.eventId, v.staff)).toEqual([{ id, email: client.email, name: null, part: "client", takenUp: true, takenUpAt: null, addedAt: null, addedByName: null, removedAt: null, removedByName: null, letter: null }]);
    expect(await opens(v.eventId, client)).toBe(200);
  });

  // ---- The person ----------------------------------------------------------

  it("the account that has the address takes the row up, in whatever letters it was written, and then reads the event", async () => {
    const v = await venue();
    const client = await person("client", null, { email: `Morag.${randomUUID()}@Example.TEST` });
    const second = await event(v.venueId, "in_planning", "TEST ONLY second dinner");
    await letIn(v.eventId, v.staff, { email: client.email.toUpperCase() });
    await letIn(second, v.staff, { email: client.email });
    expect([await opens(v.eventId, client), await opens(second, client)]).toEqual([404, 404]);

    const answer = await takeUp(client);
    expect(answer.statusCode, answer.body).toBe(200);
    expect(answer.headers["cache-control"]).toBe("private, no-store");
    expect(takenUp(answer)).toEqual({ takenUp: 2, worksForAVenue: false });
    expect([await opens(v.eventId, client), await opens(second, client)]).toEqual([200, 200]);
    // Asked again, as every page does, there is nothing left to take up and nothing changes.
    const before = await rowsOf(v.eventId);
    expect(takenUp(await takeUp(client))).toEqual({ takenUp: 0, worksForAVenue: false });
    expect(await rowsOf(v.eventId)).toEqual(before);
    expect((await list(v.eventId, v.staff))[0]).toMatchObject({ takenUp: true });
    const home = ClientHomeSchema.parse((await ask("GET", "/client-home", client)).json<{ data: unknown }>().data);
    expect(home.events.map((shown) => [shown.id, shown.layoutCount]).sort()).toEqual([[v.eventId, 0], [second, 0]].sort());
  });

  it("nobody else's sign-in takes it up", async () => {
    const v = await venue();
    const client = await person("client");
    const other = await person("client");
    await letIn(v.eventId, v.staff, { email: client.email });
    expect(takenUp(await takeUp(other))).toEqual({ takenUp: 0, worksForAVenue: false });
    expect(await opens(v.eventId, other)).toBe(404);
    expect((await rowsOf(v.eventId)).map((row) => row.userId)).toEqual([null]);
  });

  it("an address that the sign-in service has not proven takes up nothing: the sign-in itself is refused", async () => {
    const v = await venue();
    const client = await person("client");
    await letIn(v.eventId, v.staff, { email: client.email });
    const asked = (claims: Readonly<Record<string, unknown>>) =>
      server.inject({ method: "POST", url: "/me/event-invitations/take-up", headers: signedIn(client, claims) });
    for (const claims of [{ email_verified: false }, { email_verified: undefined }]) {
      const answer = await asked(claims);
      expect([answer.statusCode, answer.json<{ code: string }>().code], JSON.stringify(claims)).toEqual([403, "EMAIL_UNVERIFIED"]);
      expect((await rowsOf(v.eventId)).map((row) => row.userId)).toEqual([null]);
    }
    expect(takenUp(await asked({}))).toEqual({ takenUp: 1, worksForAVenue: false });
  });

  it("somebody taken off before they came takes up nothing", async () => {
    const v = await venue();
    const client = await person("client");
    const { id } = participant(await letIn(v.eventId, v.staff, { email: client.email }));
    await takeOff(v.eventId, id, v.staff);
    expect(takenUp(await takeUp(client))).toEqual({ takenUp: 0, worksForAVenue: false });
    expect(await opens(v.eventId, client)).toBe(404);
    expect((await rowsOf(v.eventId)).map((row) => row.userId)).toEqual([null]);
  });

  it("an account that works for a venue, this one or another, or for the platform, takes up nothing and is told why", async () => {
    const v = await venue();
    const other = await venue();
    const people = [await person("staff", v.venueId), await person("hallkeeper", other.venueId), await person("sales", other.venueId),
      await person("caterer", other.venueId), await person("client", null, { platformRole: "operator" })];
    for (const who of people) {
      await letIn(v.eventId, v.staff, { email: who.email });
      expect(takenUp(await takeUp(who)), who.role).toEqual({ takenUp: 0, worksForAVenue: true });
    }
    expect((await rowsOf(v.eventId)).every((row) => row.userId === null)).toBe(true);
  });

  it("one account has one live row for an event: under a new address the new row takes the old one's place", async () => {
    const v = await venue();
    const client = await person("client");
    const first = await inside(v.eventId, v.staff, client);
    // They change their address with the sign-in service; what they had stays theirs.
    const address = `new-${randomUUID()}@example.test`;
    await db.update(schema.users).set({ email: address }).where(eq(schema.users.id, client.id));
    const moved: Person = { ...client, email: address };
    expect(await opens(v.eventId, moved)).toBe(200);
    const second = participant(await letIn(v.eventId, v.staff, { email: address })).id;
    expect(takenUp(await takeUp(moved))).toEqual({ takenUp: 1, worksForAVenue: false });
    expect(await opens(v.eventId, moved)).toBe(200);
    const listed = await list(v.eventId, v.staff);
    expect(listed.map((row) => [row.id, row.removedAt === null])).toEqual([[second, true], [first, false]]);
    // No colleague took the old one off, so none is named.
    expect(listed[1]?.removedByName).toBeNull();
    // Taken off once, they are off: no other row of theirs keeps the door open.
    await takeOff(v.eventId, second, v.staff);
    expect(await opens(v.eventId, moved)).toBe(404);
  });

  it("a row lets in a client only: once the account works for a venue it opens nothing, and as a client again it does", async () => {
    const v = await venue();
    const other = await venue();
    const client = await person("client");
    await inside(v.eventId, v.staff, client);
    await db.update(schema.users).set({ role: "staff", venueId: other.venueId }).where(eq(schema.users.id, client.id));
    expect(await opens(v.eventId, client)).toBe(404);
    await db.update(schema.users).set({ role: "client", venueId: null }).where(eq(schema.users.id, client.id));
    expect(await opens(v.eventId, client)).toBe(200);
  });

  it("an event that is gone, and every event of a venue that is, leaves their list and opens nothing", async () => {
    const v = await venue();
    const second = await event(v.venueId);
    const client = await person("client");
    await inside(v.eventId, v.staff, client);
    await inside(second, v.staff, client);
    const listed = async (): Promise<readonly string[]> =>
      ClientHomeSchema.parse((await ask("GET", "/client-home", client)).json<{ data: unknown }>().data).events.map((shown) => shown.id).sort();
    expect(await listed()).toEqual([v.eventId, second].sort());
    await db.update(schema.events).set({ deletedAt: new Date() }).where(eq(schema.events.id, second));
    expect(await listed()).toEqual([v.eventId]);
    expect([await opens(v.eventId, client), await opens(second, client)]).toEqual([200, 404]);
    await db.update(schema.venues).set({ deletedAt: new Date() }).where(eq(schema.venues.id, v.venueId));
    expect(await listed()).toEqual([]);
    expect(await opens(v.eventId, client)).toBe(404);
  });

  it("no plan of theirs lets anybody in, and no plan is needed", async () => {
    const v = await venue();
    const owner = await person("client");
    const planId = randomUUID();
    await db.insert(schema.configurations).values({ id: planId, venueId: v.venueId, spaceId: v.roomId, userId: owner.id, name: "TEST ONLY plan", layoutStyle: LAYOUT_STYLES[0] });
    await db.insert(schema.eventConfigurationLinks).values({ eventId: v.eventId, configurationId: planId, linkType: "source_configuration" });
    expect(takenUp(await takeUp(owner))).toEqual({ takenUp: 0, worksForAVenue: false });
    expect(await opens(v.eventId, owner)).toBe(404);
    const invited = await person("client");
    await inside(v.eventId, v.staff, invited);
    expect(await opens(v.eventId, invited)).toBe(200);
  });

  // ---- Two at once ---------------------------------------------------------
  // Each is held from a second connection and seen waiting for that one, so
  // nothing here depends on who is faster.

  /** Runs `press` while somebody else's transaction has written and not yet committed; the press is seen waiting for it. */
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

  const holdTheEvent = (eventId: string) => (holder: PoolClient) => holder.query("SELECT id FROM events WHERE id = $1 FOR NO KEY UPDATE", [eventId]);

  it("two colleagues let the same person in at once: one row, and both are answered with it", async () => {
    const v = await venue();
    const email = "morag@example.test";
    const answer = await beside(async (holder) => {
      await holdTheEvent(v.eventId)(holder);
      await holder.query("INSERT INTO event_participants (event_id, venue_id, email, part, added_by) VALUES ($1, $2, $3, 'client', $4)", [v.eventId, v.venueId, email, v.staff.id]);
    }, () => letIn(v.eventId, v.staff, { email }));
    expect(answer.statusCode, answer.body).toBe(200);
    expect(await rowsOf(v.eventId)).toHaveLength(1);
  });

  it("two people let in at once to two events, where the hour has room for one: one is, and the other press is told", async () => {
    const v = await venue();
    const second = await event(v.venueId);
    await letInLately(v, v.eventId, LET_IN_AN_HOUR - 1);
    const holder = await watcher.connect();
    try {
      // While nobody can write to the list, both presses come as far as they can: each has counted, or waits for the one that is counting.
      await holder.query("BEGIN");
      await holder.query("LOCK TABLE event_participants IN SHARE MODE");
      const both = [letIn(v.eventId, v.staff, { email: "morag@example.test" }), letIn(second, v.staff, { email: "ewan@example.test" })];
      for (let attempt = 0; ; attempt += 1) {
        const { rows } = await watcher.query("SELECT pid FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'", [applicationName]);
        if (rows.length === both.length) break;
        if (attempt >= 400) throw new Error("the two presses never waited");
        await new Promise((resolve) => { setTimeout(resolve, 25); });
      }
      await holder.query("COMMIT");
      expect((await Promise.all(both)).map((answer) => answer.statusCode).sort()).toEqual([201, 429]);
    } finally {
      await holder.query("ROLLBACK");
      holder.release();
    }
    expect((await rowsOf(v.eventId)).length + (await rowsOf(second)).length).toBe(LET_IN_AN_HOUR);
  });

  it("an event cancelled while a colleague presses lets nobody in", async () => {
    const v = await venue();
    const answer = await beside((holder) => holder.query("UPDATE events SET status = 'cancelled' WHERE id = $1", [v.eventId]), () => letIn(v.eventId, v.staff, { email: "morag@example.test" }));
    expect([answer.statusCode, answer.json<{ code: string }>().code]).toEqual([409, "EVENT_ENDED"]);
    expect(await rowsOf(v.eventId)).toEqual([]);
  });

  it("a colleague taken off the team while the press waits changes nothing any more", async () => {
    const v = await venue();
    const answer = await beside(async (holder) => {
      await holdTheEvent(v.eventId)(holder);
      await holder.query("UPDATE users SET role = 'client', venue_id = NULL WHERE id = $1", [v.staff.id]);
    }, () => letIn(v.eventId, v.staff, { email: "morag@example.test" }));
    expect(answered(answer)).toEqual([404, NO_EVENT]);
    expect(await rowsOf(v.eventId)).toEqual([]);
  });

  it("two pages of one person take up at once: the second waits, and finds nothing left", async () => {
    const v = await venue();
    const client = await person("client");
    const { id } = participant(await letIn(v.eventId, v.staff, { email: client.email }));
    const answer = await beside((holder) => holder.query("UPDATE event_participants SET user_id = $1, taken_up_at = now() WHERE id = $2", [client.id, id]), () => takeUp(client));
    expect(takenUp(answer)).toEqual({ takenUp: 0, worksForAVenue: false });
    expect(await opens(v.eventId, client)).toBe(200);
  });

  it("taken off while they take it up, they are off", async () => {
    const v = await venue();
    const client = await person("client");
    const { id } = participant(await letIn(v.eventId, v.staff, { email: client.email }));
    const answer = await beside((holder) => holder.query("UPDATE event_participants SET removed_at = now(), removed_by = $1 WHERE id = $2", [v.staff.id, id]), () => takeUp(client));
    expect(takenUp(answer)).toEqual({ takenUp: 0, worksForAVenue: false });
    expect(await opens(v.eventId, client)).toBe(404);
  });

  it("an account that a venue takes on while it takes up is seen as it is afterwards", async () => {
    const v = await venue();
    const other = await venue();
    const client = await person("client");
    await letIn(v.eventId, v.staff, { email: client.email });
    const answer = await beside((holder) => holder.query("UPDATE users SET role = 'staff', venue_id = $1 WHERE id = $2", [other.venueId, client.id]), () => takeUp(client));
    expect(takenUp(answer)).toEqual({ takenUp: 0, worksForAVenue: true });
    expect((await rowsOf(v.eventId)).map((row) => row.userId)).toEqual([null]);
  });

  it("an account takes its person first and then its rows in the order of their ids, as an account that leaves does, so neither waits in a circle", async () => {
    const v = await venue();
    const client = await person("client");
    const ids: string[] = [];
    for (let each = 0; each < 3; each += 1) ids.push(participant(await letIn(await event(v.venueId), v.staff, { email: client.email })).id);
    const [first, , last] = ids.sort();
    if (first === undefined || last === undefined) throw new Error("three rows were expected");

    // Held at the last row, the taking up has the first one and its person already.
    const held = async (press: () => Promise<unknown>): Promise<readonly string[]> => {
      const seen: string[] = [];
      const holder = await watcher.connect();
      try {
        await holder.query("BEGIN");
        const pid = (await holder.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]?.pid;
        await holder.query("SELECT id FROM event_participants WHERE id = $1 FOR UPDATE", [last]);
        const pressed = press();
        for (let attempt = 0; ; attempt += 1) {
          const { rows } = await watcher.query("SELECT pid FROM pg_stat_activity WHERE application_name = $1 AND $2 = ANY (pg_blocking_pids(pid))", [applicationName, pid]);
          if (rows.length > 0) break;
          if (attempt >= 400) throw new Error("the press never waited for the last row");
          await new Promise((resolve) => { setTimeout(resolve, 25); });
        }
        const free = async (text: string, id: string): Promise<boolean> => ((await watcher.query(`${text} SKIP LOCKED`, [id])).rowCount ?? 0) > 0;
        if (!await free("SELECT id FROM event_participants WHERE id = $1 FOR UPDATE", first)) seen.push("the first row");
        if (!await free("SELECT id FROM users WHERE id = $1 FOR NO KEY UPDATE", client.id)) seen.push("the person");
        await holder.query("COMMIT");
        await pressed;
      } finally {
        await holder.query("ROLLBACK");
        holder.release();
      }
      return seen;
    };
    expect(await held(() => takeUp(client))).toEqual(["the first row", "the person"]);
    // The account that leaves holds its person before it calls this (routes/webhooks.ts, services/venue-team-removal.ts).
    const leave = () => db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM users WHERE id = ${client.id} FOR UPDATE`);
      return endWithAccount(tx, client.id, client.email, new Date());
    });
    expect(await held(leave)).toEqual(["the first row", "the person"]);
    expect(await db.select({ id: schema.eventParticipants.id }).from(schema.eventParticipants)
      .where(sql`${schema.eventParticipants.userId} = ${client.id} AND ${schema.eventParticipants.removedAt} IS NULL`)).toEqual([]);
  });
});
