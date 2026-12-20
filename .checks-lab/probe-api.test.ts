import { appendFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import { Pool, type PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { getTableConfig } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { emptyDietarySummary, emptyEventInstructions, type EventInstructions } from "@omnitwin/types";
import * as schema from "../db/schema.js";
import { configurationRoutes } from "../routes/configurations.js";

// Checks lab, measuring only: the real layout route on a disposable PostgreSQL,
// asked the questions the change's own cases do not ask. Each case states what
// a person needs to be true; one that fails shows where it is not. What was
// seen is written beside the results.

const testUrl = process.env["VENVIEWER_ROUTE_TEST_DATABASE_URL"];
if (testUrl !== undefined) {
  const parsed = new URL(testUrl);
  if (!["postgres:", "postgresql:"].includes(parsed.protocol)
    || parsed.hostname !== "127.0.0.1" || parsed.port !== "55476"
    || parsed.pathname !== "/venviewer_route_atomicity_test"
    || parsed.search !== "" || parsed.hash !== "") {
    throw new Error("These cases require their explicit isolated loopback database");
  }
}

const OUT = process.env["LAB_OUT"] ?? "";
function saw(label: string, value: unknown): void {
  if (OUT !== "") appendFileSync(`${OUT}/probe-api-observed.txt`, `${label} ${JSON.stringify(value)}\n`, "utf8");
}

const CONFIG = "81111111-1111-4111-8111-111111111111";
const VENUE = "82222222-2222-4222-8222-222222222222";
const OTHER_VENUE = "83333333-3333-4333-8333-333333333333";
const CLIENT = "84444444-4444-4444-8444-444444444444";

interface Person { readonly id: string; readonly email: string; readonly role: string; readonly platformRole: string; readonly venueId: string | null }
const person = (role: string, venueId: string | null, id: string = randomUUID(), platformRole = "none"): Person => ({ id, email: `${role}@example.test`, role, platformRole, venueId });
const STAFF = person("staff", VENUE);
const OWNER = person("client", null, CLIENT);
const as = (who: Person): { authorization: string } => ({ authorization: `Bearer ${JSON.stringify(who)}` });

const EMPTY = emptyEventInstructions();
const OPENED: EventInstructions = { ...EMPTY, specialInstructions: "TEST ONLY: board arrives 18:45." };

interface Answer { readonly statusCode: number; readonly body: string; json(): unknown }
interface Refusal { readonly code: string; readonly details: { readonly sections: string[]; readonly collisions: { at: string; stored?: unknown }[] } }

describe.skipIf(testUrl === undefined)("questions of the Event details save on isolated PostgreSQL", () => {
  let pool: Pool;
  let server: FastifyInstance;
  const fixtureSchema = `event_details_probe_${randomUUID().replaceAll("-", "")}`;

  beforeAll(async () => {
    pool = new Pool({ connectionString: testUrl, application_name: fixtureSchema.slice(0, 63), max: 12, options: `-c search_path=${fixtureSchema}` });
    await pool.query(`CREATE SCHEMA "${fixtureSchema}"`);
    const config = getTableConfig(schema.configurations);
    const columns = config.columns.map((column) => {
      let defaultSql = "";
      if (column.name === "id") defaultSql = " primary key default gen_random_uuid()";
      else if (column.name === "created_at" || column.name === "updated_at") defaultSql = " default now()";
      else if (column.name === "revision") defaultSql = " default 1";
      else if (column.name === "review_status") defaultSql = " not null default 'draft'";
      return `"${column.name}" ${column.getSQLType()}${defaultSql}`;
    });
    await pool.query(`CREATE TABLE "${config.name}" (${columns.join(", ")})`);
    server = Fastify();
    await server.register(configurationRoutes, { db: drizzle(pool, { schema }), prefix: "/configurations" });
    await server.ready();
  });

  beforeEach(async () => {
    await pool.query("TRUNCATE configurations");
    await pool.query("INSERT INTO configurations (id, venue_id, user_id, name, is_public_preview, visibility, metadata) VALUES ($1, $2, $3, 'TEST ONLY', false, 'private', $4::jsonb)",
      [CONFIG, VENUE, CLIENT, JSON.stringify({ fixtureKept: "Kept", instructions: OPENED })]);
  });

  afterAll(async () => {
    if (server !== undefined) await server.close();
    if (pool !== undefined) {
      await pool.query(`DROP SCHEMA IF EXISTS "${fixtureSchema}" CASCADE`);
      await pool.end();
    }
  });

  const save = (who: Person | null, base: unknown, mine: unknown, more: Record<string, unknown> = {}): Promise<Answer> => server.inject({
    method: "PATCH", url: `/configurations/${CONFIG}`, headers: who === null ? {} : as(who),
    payload: { metadata: { instructions: mine }, ...(base === undefined ? {} : { instructionsBase: base }), ...more },
  }).then((r) => r);

  async function stored(): Promise<{ instructions: EventInstructions; metadata: Record<string, unknown> | null; name: string; status: string }> {
    const result = await pool.query<{ instructions: EventInstructions; metadata: Record<string, unknown> | null; name: string; status: string }>(
      "SELECT metadata -> 'instructions' AS instructions, metadata, name, review_status AS status FROM configurations WHERE id = $1", [CONFIG]);
    const row = result.rows[0];
    if (row === undefined) throw new Error("fixture layout missing");
    return row;
  }
  const hold = async (instructions: EventInstructions): Promise<void> => {
    await pool.query("UPDATE configurations SET metadata = jsonb_set(coalesce(metadata, '{}'::jsonb), '{instructions}', $2::jsonb) WHERE id = $1", [CONFIG, JSON.stringify(instructions)]);
  };
  async function waitForBlockedQueries(count: number): Promise<void> {
    await expect.poll(async () => {
      const result = await pool.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'", [fixtureSchema.slice(0, 63)]);
      return Number(result.rows[0]?.count);
    }, { timeout: 5000 }).toBe(count);
  }
  async function whileTheRowIsHeld(saves: () => Promise<readonly Answer[]>, waiting: number, meanwhile?: (client: PoolClient) => Promise<void>): Promise<readonly Answer[]> {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT id FROM configurations WHERE id = $1 FOR UPDATE", [CONFIG]);
      const responses = saves();
      await waitForBlockedQueries(waiting);
      if (meanwhile !== undefined) await meanwhile(client);
      await client.query("COMMIT");
      return await responses;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  const refused = (answer: Answer): Refusal => answer.json() as Refusal;
  const over = (answer: Answer): Record<string, unknown> => ({ instructionsToReplace: refused(answer).details.collisions });

  it("a. two people who each choose theirs over the same third change at once: one goes through, the other is told of it", async () => {
    await hold({ ...OPENED, specialInstructions: "TEST ONLY: third." });
    const first = { ...OPENED, specialInstructions: "TEST ONLY: staff's." }, second = { ...OPENED, specialInstructions: "TEST ONLY: client's." };
    const told = [await save(STAFF, OPENED, first), await save(OWNER, OPENED, second)] as const;
    expect(told.map((r) => r.statusCode)).toEqual([409, 409]);
    const answers = await whileTheRowIsHeld(() => Promise.all([save(STAFF, OPENED, first, over(told[0])), save(OWNER, OPENED, second, over(told[1]))]), 2);
    expect(answers.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    const won = answers[0]?.statusCode === 200 ? first : second;
    const lost = answers.find((r) => r.statusCode === 409);
    expect((await stored()).instructions.specialInstructions).toBe(won.specialInstructions);
    expect(lost === undefined ? null : refused(lost).details.collisions).toEqual([{ at: "specialInstructions", stored: won.specialInstructions }]);
  });

  it("b. a whole contact, stored by the database with its keys in another order, is still the one the person was told of", async () => {
    const sarah = { name: "Sarah", role: "", phone: "+44 7700 900000", email: "" };
    const opened = { ...OPENED, dayOfContact: sarah };
    await hold({ ...OPENED, dayOfContact: { ...sarah, email: "sarah@example.test" } });
    const mine = { ...opened, dayOfContact: { name: "Tom", role: "Best man", phone: "+44 7700 900222", email: "" } };
    const told = await save(STAFF, opened, mine);
    expect(refused(told).details.sections).toEqual(["dayOfContact"]);
    expect((await save(STAFF, opened, mine, over(told))).statusCode).toBe(200);
    expect((await stored()).instructions.dayOfContact).toEqual(mine.dayOfContact);
  });

  it("c. doors added at once by two people: one is stored, the other is told, and nothing is stored of it", async () => {
    const door = (label: string) => ({ ...OPENED, doorSchedule: { entries: [{ label, events: [{ at: "2026-06-15T17:00:00.000Z", kind: "open" as const, note: "" }] }] } });
    const answers = await whileTheRowIsHeld(() => Promise.all([save(STAFF, OPENED, door("Side door")), save(OWNER, OPENED, door("Front door"))]), 2);
    expect(answers.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    const lost = answers.find((r) => r.statusCode === 409);
    expect(lost === undefined ? null : refused(lost).details.sections).toEqual(["doorSchedule"]);
    expect((await stored()).instructions.doorSchedule?.entries).toHaveLength(1);
  });

  it("d. a layout under review: a client whose save collides is told the layout is held, not offered a choice that cannot be saved", async () => {
    await hold({ ...OPENED, specialInstructions: "TEST ONLY: theirs." });
    await pool.query("UPDATE configurations SET review_status = 'submitted' WHERE id = $1", [CONFIG]);
    const mine = { ...OPENED, specialInstructions: "TEST ONLY: mine." };
    const plain = await save(OWNER, OPENED, { ...OPENED, accessNotes: "TEST ONLY: side door." });
    const told = await save(OWNER, OPENED, mine);
    const chosen = refused(told).code === "INSTRUCTIONS_CHANGED" ? await save(OWNER, OPENED, mine, over(told)) : told;
    saw("[d]", { withoutACollision: refused(plain).code, withOne: refused(told).code, thenChosen: refused(chosen).code });
    expect((await stored()).instructions.specialInstructions).toBe("TEST ONLY: theirs.");
    expect(refused(told).code).toBe("CONFIG_LOCKED");
  });

  it("e. a refusal sent back by someone the layout refuses, or without the opening copy, writes nothing", async () => {
    await hold({ ...OPENED, specialInstructions: "TEST ONLY: theirs." });
    const mine = { ...OPENED, specialInstructions: "TEST ONLY: mine." };
    const told = over(await save(STAFF, OPENED, mine));
    const answers = [await save(person("staff", OTHER_VENUE), OPENED, mine, told), await save(null, OPENED, mine, told), await save(STAFF, undefined, mine, told),
      await save(STAFF, OPENED, mine, { instructionsToReplace: "all" }), await save(STAFF, OPENED, mine, { instructionsToReplace: [{ at: "" }, { at: "dayOfContact" }, { at: "specialInstructions" }] })];
    expect(answers.map((r) => r.statusCode)).toEqual([403, 401, 428, 400, 409]);
    expect(answers[0]?.body).not.toContain("theirs");
    expect((await stored()).instructions.specialInstructions).toBe("TEST ONLY: theirs.");
  });

  it("f. the choice, the copy and the collisions are never stored, and the other keys of the metadata stay", async () => {
    await hold({ ...OPENED, dietary: { ...emptyDietarySummary(), otherAllergies: "TEST ONLY: theirs." } });
    const mine = { ...OPENED, dietary: { ...emptyDietarySummary(), otherAllergies: "TEST ONLY: mine." } };
    expect((await save(STAFF, OPENED, mine, over(await save(STAFF, OPENED, mine)))).statusCode).toBe(200);
    const now = await stored();
    expect(Object.keys(now.metadata ?? {}).sort()).toEqual(["fixtureKept", "instructions"]);
    expect(JSON.stringify(now.metadata)).not.toContain("theirs");
  });
});
