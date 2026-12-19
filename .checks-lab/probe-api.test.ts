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

  it("1. saving over a collision in a block both people added keeps the allergy note the saver never touched", async () => {
    const staffs: EventInstructions = { ...OPENED, dietary: { ...emptyDietarySummary(), otherAllergies: "TEST ONLY: one guest, peanuts, carries adrenaline." } };
    const clients: EventInstructions = { ...OPENED, dietary: { ...emptyDietarySummary(), vegan: 3 } };
    expect((await save(STAFF, OPENED, staffs)).statusCode).toBe(200);
    const refused = await save(OWNER, OPENED, clients);
    const refusal = refused.json() as Refusal;
    const over = refused.statusCode === 200 ? refused : await save(OWNER, OPENED, clients, { instructionsToReplace: refusal.details.collisions });
    const now = await stored();
    saw("[1]", { refused: refused.statusCode, sections: refused.statusCode === 200 ? [] : refusal.details.sections, over: over.statusCode, stored: now.instructions.dietary });
    expect(over.statusCode).toBe(200);
    expect(now.instructions.dietary?.otherAllergies).toBe("TEST ONLY: one guest, peanuts, carries adrenaline.");
  });

  it("2. two different changes to one day-of contact do not make a contact neither person wrote", async () => {
    const opened: EventInstructions = { ...OPENED, dayOfContact: { name: "Sarah Reid", role: "Bride", phone: "+44 7700 900000", email: "" } };
    await hold(opened);
    const staffs = { ...opened, dayOfContact: { name: "Sarah Reid", role: "Bride", phone: "+44 7700 900000", email: "sarah@example.test" } };
    const clients = { ...opened, dayOfContact: { name: "Tom Baird", role: "Best man", phone: "+44 7700 900222", email: "" } };
    const answers = [(await save(STAFF, opened, staffs)).statusCode, (await save(OWNER, opened, clients)).statusCode];
    const contact = (await stored()).instructions.dayOfContact;
    saw("[2]", { answers, contact });
    expect(answers[1] === 409 || contact?.email !== "sarah@example.test" || contact.name !== "Tom Baird").toBe(true);
  });

  it("3. one save over a Martyn's Law collision settles it and keeps the other person's entry", async () => {
    const opened: EventInstructions = { ...EMPTY, protectedPremises: { notes: "Plan v2" } };
    await hold({ ...EMPTY, protectedPremises: { responsiblePerson: "The venue" } });
    const mine: EventInstructions = { ...EMPTY, protectedPremises: { notes: "Plan v3" } };
    const answers: number[] = [];
    let more: Record<string, unknown> = {};
    for (let press = 0; press < 4; press += 1) {
      const answer = await save(STAFF, opened, mine, more);
      answers.push(answer.statusCode);
      if (answer.statusCode !== 409) break;
      more = { instructionsToReplace: (answer.json() as Refusal).details.collisions };
    }
    const law = (await stored()).instructions.protectedPremises;
    saw("[3] the save, then each press of 'save mine instead', with nobody else writing", { answers, stored: law });
    expect(answers).toEqual([409, 200]);
    expect(law).toEqual({ responsiblePerson: "The venue", notes: "Plan v3" });
  });

  it("4. a layout whose stored instructions stopped reading while the sheet was open does not lose what the sheet left alone", async () => {
    const opened: EventInstructions = { ...OPENED, accessNotes: "TEST ONLY: south door.", dietary: { ...emptyDietarySummary(), otherAllergies: "TEST ONLY: sesame." } };
    await hold(opened);
    await pool.query(`UPDATE configurations SET metadata = jsonb_set(metadata, '{instructions,doorSchedule}', '{"entries":[{"label":"","events":[]}]}') WHERE id = $1`, [CONFIG]);
    const answer = await save(STAFF, opened, { ...opened, accessNotes: "TEST ONLY: south door, from 08:00." });
    const now = (await stored()).instructions;
    saw("[4]", { answer: answer.statusCode, specialInstructions: now.specialInstructions, dietary: now.dietary, accessNotes: now.accessNotes });
    expect(answer.statusCode !== 200 || now.specialInstructions === OPENED.specialInstructions).toBe(true);
  });

  it("5. admits and refuses the same people as before, with and without the opening copy, and tells the refused nothing", async () => {
    const mine: EventInstructions = { ...OPENED, accessNotes: "TEST ONLY: intruder." };
    const rows: Record<string, number[]> = {};
    const refusedPeople: [string, Person | null][] = [
      ["signed out", null], ["another client", person("client", null)], ["another venue's admin", person("admin", OTHER_VENUE)],
      ["another venue's staff", person("staff", OTHER_VENUE)], ["another venue's hallkeeper", person("hallkeeper", OTHER_VENUE)],
      ["this venue's sales", person("sales", VENUE)], ["this venue's caterer", person("caterer", VENUE)], ["legacy planner", person("planner", VENUE)],
    ];
    for (const [label, who] of refusedPeople) {
      const answers = [await save(who, OPENED, mine), await save(who, undefined, mine), await save(who, EMPTY, { ...EMPTY, specialInstructions: "x" })];
      rows[label] = answers.map((answer) => answer.statusCode);
      for (const answer of answers) {
        expect([401, 403], `${label}: ${answer.body}`).toContain(answer.statusCode);
        expect(answer.body, label).not.toContain("board arrives");
      }
    }
    expect((await stored()).instructions).toEqual(OPENED);
    const admitted: [string, Person][] = [
      ["the layout's owner", OWNER], ["staff", STAFF], ["hallkeeper", person("hallkeeper", VENUE)], ["manager", person("manager", VENUE)],
      ["venue admin", person("admin", VENUE)], ["platform admin", person("admin", null, randomUUID(), "admin")],
    ];
    for (const [label, who] of admitted) {
      await hold(OPENED);
      const without = await save(who, undefined, mine);
      const kept = (await stored()).instructions;
      const within = await save(who, OPENED, mine);
      rows[label] = [within.statusCode, without.statusCode];
      expect(kept, label).toEqual(OPENED);
      expect(rows[label], label).toEqual([200, 428]);
    }
    saw("[5] refused: with the copy, without it, with a wrong copy; admitted: with it, without it", rows);
  });

  it("6. a review submitted between a save's read and its write holds the layout, and its venue's admin may still save", async () => {
    const mine: EventInstructions = { ...OPENED, accessNotes: "TEST ONLY: side door." };
    const answers = await whileTheRowIsHeld(() => Promise.all([save(STAFF, OPENED, mine)]), 1, async (client) => {
      await client.query("UPDATE configurations SET review_status = 'submitted' WHERE id = $1", [CONFIG]);
    });
    expect([answers[0]?.statusCode, (answers[0]?.json() as { code?: string }).code]).toEqual([409, "CONFIG_LOCKED"]);
    expect((await stored()).instructions).toEqual(OPENED);

    // Its instructions changed at the same moment too: still the lock, and nothing written.
    await pool.query("UPDATE configurations SET review_status = 'draft' WHERE id = $1", [CONFIG]);
    const both = await whileTheRowIsHeld(() => Promise.all([save(STAFF, OPENED, mine)]), 1, async (client) => {
      await client.query(`UPDATE configurations SET review_status = 'submitted', metadata = jsonb_set(metadata, '{instructions,specialInstructions}', '"TEST ONLY: changed."') WHERE id = $1`, [CONFIG]);
    });
    expect([both[0]?.statusCode, (both[0]?.json() as { code?: string }).code]).toEqual([409, "CONFIG_LOCKED"]);
    expect((await stored()).instructions.accessNotes).toBe("");

    const admin = await save(person("admin", VENUE), { ...OPENED, specialInstructions: "TEST ONLY: changed." }, { ...mine, specialInstructions: "TEST ONLY: changed." });
    expect(admin.statusCode).toBe(200);
  });

  it("7. six people saving different fields at once: nobody told their save went through loses it", async () => {
    const changes: EventInstructions[] = [
      { ...OPENED, specialInstructions: "TEST ONLY: one." }, { ...OPENED, accessNotes: "TEST ONLY: two." },
      { ...OPENED, dayOfContact: { name: "Three", role: "", phone: "", email: "" } },
      { ...OPENED, phaseDeadlines: [{ phase: "furniture", deadline: "2027-06-15T14:30:00.000Z", reason: "four" }] },
      { ...OPENED, dietary: { ...emptyDietarySummary(), otherAllergies: "TEST ONLY: five." } },
      { ...OPENED, doorSchedule: { entries: [{ label: "Six", events: [] }] } },
    ];
    const answers = await whileTheRowIsHeld(() => Promise.all(changes.map((mine) => save(STAFF, OPENED, mine))), 6);
    const now = (await stored()).instructions;
    const kept = [now.specialInstructions === "TEST ONLY: one.", now.accessNotes === "TEST ONLY: two.", now.dayOfContact?.name === "Three",
      now.phaseDeadlines[0]?.reason === "four", now.dietary?.otherAllergies === "TEST ONLY: five.", now.doorSchedule?.entries[0]?.label === "Six"];
    const told = answers.map((answer) => (answer.statusCode === 200 ? "saved" : (answer.json() as { code?: string }).code ?? "?"));
    saw("[7]", { told, kept });
    answers.forEach((answer, index) => { expect(kept[index], told[index]).toBe(answer.statusCode === 200); });
  });

  it("8. a save that collides writes nothing else it carried", async () => {
    await hold({ ...OPENED, specialInstructions: "TEST ONLY: theirs." });
    const answer = await save(STAFF, OPENED, { ...OPENED, specialInstructions: "TEST ONLY: mine." }, { name: "TEST ONLY renamed" });
    expect(answer.statusCode).toBe(409);
    expect(await stored()).toMatchObject({ name: "TEST ONLY", instructions: { specialInstructions: "TEST ONLY: theirs." } });
  });

  it("9. a layout deleted between a save's read and its write answers not found, and one cleared meanwhile takes only what was changed", async () => {
    const mine: EventInstructions = { ...OPENED, accessNotes: "TEST ONLY: side door." };
    const cleared = await whileTheRowIsHeld(() => Promise.all([save(STAFF, OPENED, mine)]), 1, async (client) => {
      await client.query("UPDATE configurations SET metadata = NULL WHERE id = $1", [CONFIG]);
    });
    expect(cleared[0]?.statusCode).toBe(200);
    expect((await stored()).metadata).toEqual({ instructions: { ...EMPTY, accessNotes: "TEST ONLY: side door." } });
    const gone = await whileTheRowIsHeld(() => Promise.all([save(STAFF, mine, OPENED)]), 1, async (client) => {
      await client.query("UPDATE configurations SET deleted_at = now() WHERE id = $1", [CONFIG]);
    });
    expect(gone[0]?.statusCode).toBe(404);
  });

  it("10. a person's own save that was written but never answered is not called somebody else's change", async () => {
    const first: EventInstructions = { ...OPENED, specialInstructions: "TEST ONLY: board arrives 18:30." };
    expect((await save(STAFF, OPENED, first)).statusCode).toBe(200);
    // The answer was lost: the sheet still stands on what it opened with, and the person typed on.
    const answer = await save(STAFF, OPENED, { ...OPENED, specialInstructions: "TEST ONLY: board arrives 18:30, side door." });
    saw("[10]", { answer: answer.statusCode, body: answer.json() });
    expect(answer.statusCode).toBe(200);
  });
});
