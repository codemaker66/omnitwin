import { randomUUID } from "node:crypto";
import websocket from "@fastify/websocket";
import Fastify, { type FastifyInstance } from "fastify";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "../db/client.js";
import * as schema from "../db/schema.js";
import { authenticate, setAuthDb } from "../middleware/auth.js";
import { clearClerkEmailCache, peopleHeld } from "../middleware/clerk-email.js";
import { clearSigningKeys } from "../middleware/clerk-keys.js";
import { LOOK_EVERY_MS, startSignInReady, TEAM_LIMIT } from "../middleware/sign-in-ready.js";
import { databasePersistence, processClerkWebhookEvent } from "../routes/webhooks.js";
import { registerDiaryLive } from "../ws/diary-live.js";
import { registerLayoutSocket, resolveWsUser } from "../ws/layout-socket.js";
import { standInProvider, until, type StandInProvider } from "./helpers/sign-in-provider-stand-in.js";
import { openSocket } from "./helpers/open-socket.js";

// ---------------------------------------------------------------------------
// The whole sign-in check with what it needs kept ready, on the migrated
// disposable platform database: who is asked for ahead of time, what a request
// and the live line then ask of the provider while somebody waits, and what
// follows when a person leaves. The provider is a counting stand-in; the
// tokens are really signed, and the clock is moved by hand.
//
// The accounts live in a temporary table of this suite's one connection, laid
// over the shared one, so that the team is exactly who is written here. Never
// reads DATABASE_URL or an env file.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1" || parsed.port !== "55477"
    || parsed.pathname !== "/venviewer_platform_test" || parsed.search || parsed.hash) {
    throw new Error("Sign-in readiness tests require the explicit disposable platform database");
  }
}

const VENUE = randomUUID();

describe.skipIf(target === undefined)("the sign-in check, with what it needs kept ready", () => {
  let pool: Pool;
  let db: Database;
  let server: FastifyInstance;
  let provider: StandInProvider;
  let stop: () => void = () => undefined;

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    // One connection, kept: a temporary table is seen by the connection that made it.
    pool = new Pool({ connectionString: target, max: 1, idleTimeoutMillis: 0, application_name: `sign_in_ready_${randomUUID()}`,
      options: "-c statement_timeout=15000 -c lock_timeout=12000" });
    expect((await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name)
      .toBe("venviewer_platform_test");
    await pool.query("CREATE TEMPORARY TABLE users (LIKE public.users INCLUDING ALL)");
    db = drizzle(pool, { schema });
    server = Fastify();
    server.get("/me", { preHandler: [authenticate] }, (request) => request.user);
    await server.ready();
  }, 60_000);

  afterAll(async () => {
    await server?.close();
    await pool?.end();
  });

  beforeEach(async () => {
    vi.stubEnv("CLERK_SECRET_KEY", "sk_test_stand_in");
    vi.stubEnv("CLERK_JWT_KEY", "");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await pool.query("TRUNCATE pg_temp.users");
    clearSigningKeys();
    clearClerkEmailCache();
    provider = standInProvider();
    setAuthDb(db);
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  });

  afterEach(() => {
    stop();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  async function person(role: string, platformRole = "none", linked = true): Promise<string> {
    const clerkId = `user_${randomUUID()}`;
    const { email } = provider.person(clerkId);
    await db.insert(schema.users).values({ name: `TEST ONLY ${role}`, email, role, platformRole, venueId: VENUE, clerkId: linked ? clerkId : null });
    return clerkId;
  }

  const asks = async (clerkId: string): Promise<{ status: number; code: unknown; email: unknown }> => {
    const answer = await server.inject({ method: "GET", url: "/me", headers: { authorization: `Bearer ${provider.token(clerkId)}` } });
    const body: Record<string, unknown> = answer.json();
    return { status: answer.statusCode, code: body["code"], email: body["email"] };
  };
  const letIn = (clerkId: string): object => ({ status: 200, email: `${clerkId}@stand-in.test` });

  const looksDone = (looks: number): Promise<void> => until(() => provider.teamAsked.length >= looks, `the team was asked for ${String(looks)} times`);
  async function begin(): Promise<void> {
    stop = startSignInReady({ db, secretKey: "sk_test_stand_in", log: { info: vi.fn(), warn: vi.fn() } });
    await until(() => peopleHeld().length > 0, "the team is known");
  }
  async function halfMinute(): Promise<void> {
    const before = provider.teamAsked.length;
    await vi.advanceTimersByTimeAsync(LOOK_EVERY_MS);
    await looksDone(before + 1);
  }

  it("asks ahead for the venue's team and the platform's, and for no customer and no account without a sign-in", async () => {
    const team = await Promise.all([
      ...["staff", "hallkeeper", "admin", "caterer", "sales", "manager"].map((role) => person(role)),
      person("planner", "admin"),
    ]);
    await Promise.all([person("client"), person("planner"), person("admin", "none", false)]);
    await begin();
    expect([...provider.teamAsked[0] ?? []].sort()).toEqual([...team].sort());
  });

  it("lets twenty people in together with no question to the provider that anybody waits for", async () => {
    const team = await Promise.all(Array.from({ length: 20 }, () => person("staff")));
    await begin();
    provider.asked.length = 0;
    // Were anybody to wait for an answer, none of them would get in.
    const letAnswer = [provider.hold("keys"), provider.hold("one")];
    const answers = await Promise.all(team.map((clerkId) => asks(clerkId)));
    expect(answers).toMatchObject(team.map((clerkId) => letIn(clerkId)));
    expect(provider.asked).not.toContain("keys");
    for (const open of letAnswer) open();
  });

  it("lets the live line in through the same door", async () => {
    const clerkId = await person("hallkeeper");
    await begin();
    // Here already: the page has asked for something before it opens its line.
    expect(await asks(clerkId)).toMatchObject(letIn(clerkId));
    await until(() => provider.asked.includes("one"), "they are asked for");
    provider.asked.length = 0;
    const letAnswer = [provider.hold("keys"), provider.hold("one")];
    expect(await resolveWsUser(db, provider.token(clerkId), false)).toMatchObject({ clerkId, userRole: "hallkeeper" });
    expect(provider.asked).toEqual([]);
    for (const open of letAnswer) open();
  });

  it.each([
    { whose: "the Diary's", path: "/ws/diary", welcome: "hello", refusal: "FORBIDDEN" },
    { whose: "a layout's", path: `/ws/configurations/${randomUUID()}`, welcome: "authenticated", refusal: "UNAUTHORIZED" },
  ])("opens $whose live line on a new answer only: not for somebody banned without a notice who comes back after a pause", async ({ path, welcome, refusal }) => {
    const banned = await person("staff"), stays = await person("staff");
    await begin();
    for (const clerkId of [banned, stays]) expect(await asks(clerkId)).toMatchObject(letIn(clerkId));
    for (let looks = 0; looks < 20; looks += 1) await halfMinute();
    provider.person(banned, { banned: true });

    const lines = Fastify();
    await lines.register(websocket);
    await registerLayoutSocket(lines, db);
    await registerDiaryLive(lines, db);
    await lines.ready();
    /** What the line says to somebody who signs in on it: its welcome, or why not. */
    const opens = async (clerkId: string): Promise<{ readonly type: string; readonly code?: string }> => {
      const socket = await openSocket(lines, path);
      const said: { readonly type: string; readonly code?: string }[] = [];
      socket.on("message", (raw: Buffer) => { said.push(JSON.parse(raw.toString("utf-8")) as { readonly type: string }); });
      socket.send(JSON.stringify({ type: "auth", token: provider.token(clerkId) }));
      const answer = (): { readonly type: string; readonly code?: string } | undefined => said.find((one) => one.type === welcome || one.type === "error");
      await until(() => answer() !== undefined, "the line answers");
      socket.terminate();
      return answer() ?? { type: "nothing" };
    };
    try {
      expect(await opens(banned)).toMatchObject({ type: "error", code: refusal });
      expect(await opens(stays)).toMatchObject({ type: welcome });
    } finally {
      await lines.close();
    }
  }, 30_000);

  it("lets the first person in without a wait after an hour in which nobody came", async () => {
    const clerkId = await person("staff");
    await begin();
    for (let looks = 0; looks < 120; looks += 1) await halfMinute();
    const letAnswer = provider.hold("one");
    expect(await asks(clerkId)).toMatchObject(letIn(clerkId));
    letAnswer();
  }, 30_000);

  it("refuses at the next request a person whose account the provider says is deleted, and holds nothing of them a minute later", async () => {
    const leaver = await person("staff"), stays = await person("staff");
    await begin();
    expect(await asks(leaver)).toMatchObject(letIn(leaver));

    provider.people.delete(leaver);
    await processClerkWebhookEvent({ type: "user.deleted", data: { id: leaver } }, databasePersistence(db));
    expect((await asks(leaver)).status).toBe(403);

    await halfMinute();
    await halfMinute();
    provider.teamAsked.length = 0;
    await halfMinute();
    expect(provider.teamAsked).toEqual([[stays]]);
    // The refusal and the notice run out like everything else.
    for (let looks = 0; looks < 10; looks += 1) await halfMinute();
    expect(peopleHeld()).toEqual([stays]);
  });

  it("asks no more for somebody who was moved off the team without any notice, once a request has followed", async () => {
    const moved = await person("staff"), stays = await person("admin");
    await begin();
    for (let looks = 0; looks < 10; looks += 1) await halfMinute();
    await db.update(schema.users).set({ role: "client" }).where(eq(schema.users.clerkId, moved));
    expect(await asks(stays)).toMatchObject(letIn(stays));
    await halfMinute();
    expect(provider.teamAsked.at(-1)).toEqual([stays]);
  });

  it(`asks ahead for ${String(TEAM_LIMIT)} people at most, and lets the others in by asking as they come`, async () => {
    const team = Array.from({ length: TEAM_LIMIT + 2 }, () => `user_${randomUUID()}`);
    for (const clerkId of team) provider.person(clerkId);
    await db.insert(schema.users).values(team.map((clerkId) => ({ name: "TEST ONLY staff", email: `${clerkId}@stand-in.test`, role: "staff", clerkId })));
    stop = startSignInReady({ db, secretKey: "sk_test_stand_in", log: { info: vi.fn(), warn: vi.fn() } });
    await looksDone(5);
    const named = new Set(provider.teamAsked.flat());
    expect([provider.teamAsked.length, named.size]).toEqual([5, TEAM_LIMIT]);
    for (const clerkId of team.filter((one) => !named.has(one))) expect(await asks(clerkId)).toMatchObject(letIn(clerkId));
  });
});
