import { CONFIGURATION_REVIEW_STATUSES, type ConfigurationReviewStatus } from "@omnitwin/types";
import type { SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/neon-serverless";
import { PgDialect } from "drizzle-orm/pg-core";
import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import type { JwtUser } from "../../middleware/auth.js";
import { editableAtWrite, lockHolds, requireEditableConfig } from "../../middleware/require-editable-config.js";

// ---------------------------------------------------------------------------
// The lock on a layout that waits for the venue's decision, asked in front of
// a route (requireEditableConfig) and by the write itself (lockHolds,
// editableAtWrite): who it holds back, in which state, and what it leaves to
// the route to answer.
//
// The database is a stand-in that gives the row a case has set, so this proves
// nothing about a review begun during a write: placed-object-batch-postgres
// does, on a real one. The form of the check that a route calls after its own
// validation (checkConfigEditable) is in require-editable-config.test.ts.
// ---------------------------------------------------------------------------

const LAYOUT = "abcdef12-3456-4789-8abc-def012345678";
const VENUE = "22222222-2222-4222-8222-222222222222";
const OTHER_VENUE = "33333333-3333-4333-8333-333333333333";
const OWNER = "44444444-4444-4444-8444-444444444444";
const SOMEBODY_ELSE = "55555555-5555-4555-8555-555555555555";

/** Whether a layout in this state is held. Decided here by hand, not worked out
 *  from isPlannerEditable: that is what these cases check. */
const HELD: Readonly<Record<ConfigurationReviewStatus, boolean>> = {
  draft: false,
  changes_requested: false,
  rejected: false,
  withdrawn: false,
  submitted: true,
  under_review: true,
  approved: true,
  archived: true,
};

/** A state a newer release might add, as this one would read it. */
const UNKNOWN_STATE = "awaiting_deposit";

function person(id: string, role: string, venueId: string | null, platformRole: JwtUser["platformRole"] = "none"): JwtUser {
  return { id, email: "person@test.invalid", name: "Test Person", role, platformRole, venueId };
}

type People = Readonly<Record<string, JwtUser>>;

const OWNING_CLIENT = person(OWNER, "client", null);
const VENUE_ADMINISTRATOR = person(SOMEBODY_ELSE, "admin", VENUE);

const HELD_PEOPLE: People = {
  "the client who owns it": OWNING_CLIENT,
  "the venue's staff": person(SOMEBODY_ELSE, "staff", VENUE),
  "the venue's hallkeeper": person(SOMEBODY_ELSE, "hallkeeper", VENUE),
  "the venue's manager": person(SOMEBODY_ELSE, "manager", VENUE),
  "its owner, another venue's administrator": person(OWNER, "admin", OTHER_VENUE),
};

const NOT_HELD_PEOPLE: People = {
  "the venue's administrator": VENUE_ADMINISTRATOR,
  "a Venviewer administrator": person(SOMEBODY_ELSE, "staff", null, "admin"),
};

/** The route refuses these. The lock lets them through to it, so that they are
 *  not told what state somebody else's layout is in. */
const STRANGERS: People = {
  "a client who does not own it": person(SOMEBODY_ELSE, "client", null),
  "another venue's administrator, who does not own it": person(SOMEBODY_ELSE, "admin", OTHER_VENUE),
};

/** One answer for each of these people, under the words that say who they are. */
function forEach<T>(people: People, answer: (user: JwtUser) => T): Record<string, T> {
  return Object.fromEntries(Object.entries(people).map(([who, user]) => [who, answer(user)]));
}

function layout(reviewStatus: string) {
  return { id: LAYOUT, venueId: VENUE, userId: OWNER, planFormat: 1, reviewStatus };
}

let rows: ReturnType<typeof layout>[] = [];
let outage: Error | null = null;
let timesAsked = 0;
let condition: SQL | undefined;

function select() {
  timesAsked += 1;
  const query = {
    from() { return query; },
    where(value: SQL | undefined) { condition = value; return query; },
    limit() { return outage === null ? Promise.resolve(rows) : Promise.reject(outage); },
  };
  return query;
}

let server: FastifyInstance;
let signedIn: JwtUser = OWNING_CLIENT;
let handlerRuns = 0;
const lines: string[] = [];

beforeAll(async () => {
  const db: Database = Object.assign(drizzle.mock({ schema }), { select });
  server = Fastify({
    logger: { level: "error", stream: { write: (line: string) => { lines.push(line); } } },
  });
  server.addHook("onRequest", (request, _reply, done) => {
    Reflect.set(request, "user", signedIn);
    done();
  });
  const behindTheLock = { preHandler: [requireEditableConfig(db, { paramName: "configId" })] };
  const handler = (): { ran: true } => {
    handlerRuns += 1;
    return { ran: true };
  };
  server.get("/configurations/:configId/objects", behindTheLock, handler);
  server.post("/configurations/:configId/objects", behindTheLock, handler);
  await server.ready();
});
afterAll(async () => { await server.close(); });
beforeEach(() => {
  rows = [];
  outage = null;
  timesAsked = 0;
  condition = undefined;
  lines.length = 0;
});

interface Answer {
  readonly status: number;
  readonly body: unknown;
  readonly handlerRuns: number;
}

async function ask(method: "GET" | "HEAD" | "POST", user: JwtUser, configId: string): Promise<Answer> {
  signedIn = user;
  handlerRuns = 0;
  const response = await server.inject({ method, url: `/configurations/${configId}/objects` });
  return { status: response.statusCode, body: response.body === "" ? null : response.json<unknown>(), handlerRuns };
}

function post(user: JwtUser, configId = LAYOUT): Promise<Answer> {
  return ask("POST", user, configId);
}

const LET_THROUGH: Answer = { status: 200, body: { ran: true }, handlerRuns: 1 };

function heldBack(state: string): Answer {
  return {
    status: 409,
    body: {
      error: `Configuration is locked for editing in state '${state}'. Withdraw the submission to edit, or request an admin override.`,
      code: "CONFIG_LOCKED",
      reviewStatus: state,
    },
    handlerRuns: 0,
  };
}

function rendered(fragment: SQL | undefined): { sql: string; params: unknown[] } | null {
  if (fragment === undefined) return null;
  const { sql, params } = new PgDialect().sqlToQuery(fragment);
  return { sql, params };
}

describe("a layout in review, in every state and for everybody", () => {
  it("has an answer for every state a layout can be in", () => {
    expect(Object.keys(HELD).sort()).toEqual([...CONFIGURATION_REVIEW_STATUSES].sort());
  });

  it.each(Object.entries(HELD))("holds a layout in review back from everyone but the venue's administrator and Venviewer's: %s", async (state, held) => {
    rows = [layout(state)];
    const answers: Record<string, Answer> = {};
    for (const [who, user] of Object.entries({ ...HELD_PEOPLE, ...NOT_HELD_PEOPLE, ...STRANGERS })) {
      answers[who] = await post(user);
    }

    expect(answers).toEqual({
      ...forEach(HELD_PEOPLE, () => held ? heldBack(state) : LET_THROUGH),
      ...forEach(NOT_HELD_PEOPLE, () => LET_THROUGH),
      ...forEach(STRANGERS, () => LET_THROUGH),
    });
  });

  it.each(Object.entries(HELD))("gives the same answer where the write itself asks: %s", (state, held) => {
    expect(forEach({ ...HELD_PEOPLE, ...NOT_HELD_PEOPLE }, (user) => lockHolds(user, VENUE, state))).toEqual({
      ...forEach(HELD_PEOPLE, () => held),
      ...forEach(NOT_HELD_PEOPLE, () => false),
    });
  });

  it("writes only over an editable state", () => {
    for (const [who, user] of Object.entries(HELD_PEOPLE)) {
      const condition = rendered(editableAtWrite(user, VENUE));
      expect(condition?.sql ?? "no condition at all", who).toContain('"configurations"."review_status" in (');
      expect(condition?.params.sort(), who).toEqual(["changes_requested", "draft", "rejected", "withdrawn"]);
    }
    for (const [who, user] of Object.entries(NOT_HELD_PEOPLE)) {
      expect(editableAtWrite(user, VENUE), who).toBeUndefined();
    }
  });

  it("holds a layout in a state this release does not know", async () => {
    rows = [layout(UNKNOWN_STATE)];

    expect(await post(OWNING_CLIENT)).toEqual(heldBack(UNKNOWN_STATE));
    expect(lockHolds(OWNING_CLIENT, VENUE, UNKNOWN_STATE)).toBe(true);

    expect(await post(VENUE_ADMINISTRATOR)).toEqual(LET_THROUGH);
    expect(lockHolds(VENUE_ADMINISTRATOR, VENUE, UNKNOWN_STATE)).toBe(false);
  });
});

describe("what the lock leaves to the route", () => {
  // Deliberate: every route behind this check names the lock again in its own
  // write. What must not happen is that the check fails and nobody can see it.
  it("lets the route answer when the lock cannot be read, and leaves one line in the log", async () => {
    outage = new Error("simulated outage");

    expect(await post(OWNING_CLIENT)).toEqual(LET_THROUGH);
    expect(lines.map((line) => JSON.parse(line) as unknown)).toEqual([
      expect.objectContaining({
        configId: LAYOUT,
        userId: OWNER,
        err: expect.objectContaining({ message: "simulated outage" }) as unknown,
        msg: expect.stringContaining("failing open") as unknown,
      }),
    ]);
  });

  it.each([
    ["abc", "abc"],
    ["an id with a letter before it", `a${LAYOUT}`],
    ["an id with a letter after it", `${LAYOUT}a`],
    ["an id without its last letter", LAYOUT.slice(0, -1)],
    ["an id with a letter that no id has", `g${LAYOUT.slice(1)}`],
  ])("asks the database nothing about an address that is no layout's id: %s", async (_what, configId) => {
    // A layout that would be held, were it looked for.
    rows = [layout("approved")];

    const answer = await post(OWNING_CLIENT, configId);
    expect({ ...answer, timesAsked, lines }).toEqual({ ...LET_THROUGH, timesAsked: 0, lines: [] });
  });

  it("holds a layout asked for in capital letters", async () => {
    rows = [layout("approved")];

    const answer = await post(OWNING_CLIENT, LAYOUT.toUpperCase());
    expect({ ...answer, timesAsked }).toEqual({ ...heldBack("approved"), timesAsked: 1 });
  });

  it("looks only for a layout that has not been deleted, and leaves one it cannot find to the route", async () => {
    rows = [];

    expect(await post(OWNING_CLIENT)).toEqual(LET_THROUGH);
    expect(lines).toEqual([]);
    expect(rendered(condition)).toEqual({
      sql: '("configurations"."id" = $1 and "configurations"."deleted_at" is null)',
      params: [LAYOUT],
    });
  });

  it("shows a locked plan kept as one document as locked to a read, and leaves its write to the route", async () => {
    rows = [{ ...layout("submitted"), planFormat: 2 }];

    expect(await ask("GET", OWNING_CLIENT, LAYOUT)).toEqual(heldBack("submitted"));
    // The answer to a HEAD carries no body.
    expect(await ask("HEAD", OWNING_CLIENT, LAYOUT)).toEqual({ ...heldBack("submitted"), body: null });
    expect(await post(OWNING_CLIENT)).toEqual(LET_THROUGH);
  });
});
