import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { getTableConfig } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { emptyDietarySummary, emptyEventInstructions, type EventInstructions } from "@omnitwin/types";
import * as schema from "../db/schema.js";
import { configurationRoutes } from "../routes/configurations.js";

// T-935: two people who each changed a layout's Event details used to save
// over one another. Each save sent the whole set of instructions its sheet
// had opened with, and the route put it back whole, so the later save
// silently reverted the earlier one, an allergy note included. These cases
// run the real route against real PostgreSQL, with the saves really at once:
// a held row lock makes every save read the instructions first and then wait
// at its write, which is exactly the race two open sheets run.
//
// Opt-in, isolated PostgreSQL only. Never consult DATABASE_URL or load .env.
const testUrl = process.env["VENVIEWER_ROUTE_TEST_DATABASE_URL"];
if (testUrl !== undefined) {
  const parsed = new URL(testUrl);
  if (!["postgres:", "postgresql:"].includes(parsed.protocol)
    || parsed.hostname !== "127.0.0.1" || parsed.port !== "55476"
    || parsed.pathname !== "/venviewer_route_atomicity_test"
    || parsed.search !== "" || parsed.hash !== "") {
    throw new Error("Event details concurrency tests require their explicit isolated loopback database");
  }
}

const CONFIG = "71111111-1111-4111-8111-111111111111";
const VENUE = "72222222-2222-4222-8222-222222222222";
const STAFF = "73333333-3333-4333-8333-333333333333";
const CLIENT = "74444444-4444-4444-8444-444444444444";

/** The venue's staff, and the client whose layout it is. */
function as(who: "staff" | "client"): { authorization: string } {
  const user = who === "staff"
    ? { id: STAFF, email: "staff@example.test", role: "staff", platformRole: "none", venueId: VENUE }
    : { id: CLIENT, email: "client@example.test", role: "client", platformRole: "none", venueId: null };
  return { authorization: `Bearer ${JSON.stringify(user)}` };
}

/** What both sheets opened: a note for the hallkeeper and the guests' allergies. */
const OPENED: EventInstructions = {
  ...emptyEventInstructions(),
  specialInstructions: "TEST ONLY: board arrives 18:45.",
  dietary: { ...emptyDietarySummary(), vegetarian: 4, otherAllergies: "TEST ONLY: one guest, shellfish." },
};

describe.skipIf(testUrl === undefined)("Event details saves at once on isolated PostgreSQL (T-935)", () => {
  let pool: Pool;
  let server: FastifyInstance;
  const fixtureSchema = `event_details_${randomUUID().replaceAll("-", "")}`;

  beforeAll(async () => {
    pool = new Pool({ connectionString: testUrl, application_name: fixtureSchema, max: 8, options: `-c search_path=${fixtureSchema}` });
    await pool.query(`CREATE SCHEMA "${fixtureSchema}"`);
    // Every column from the real Drizzle table; the defaults the route relies on.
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
    await pool.query("INSERT INTO configurations (id, venue_id, user_id, is_public_preview, visibility, metadata) VALUES ($1, $2, $3, false, 'private', $4::jsonb)",
      [CONFIG, VENUE, CLIENT, JSON.stringify({ fixtureKept: "Kept", instructions: OPENED })]);
  });

  afterAll(async () => {
    if (server !== undefined) await server.close();
    if (pool !== undefined) {
      // Only the random schema created by this invocation is removed.
      await pool.query(`DROP SCHEMA IF EXISTS "${fixtureSchema}" CASCADE`);
      await pool.end();
    }
  });

  interface Answer { readonly statusCode: number; json(): unknown }

  interface Refusal { readonly code: string; readonly details: { readonly sections: string[]; readonly collisions: { readonly at: string; readonly stored?: unknown }[] } }

  /** A save from a sheet; `over` sends back the refusal whose collisions the person chose theirs over. */
  function save(who: "staff" | "client", base: EventInstructions | undefined, mine: EventInstructions, over?: Refusal): Promise<Answer> {
    return server.inject({
      method: "PATCH", url: `/configurations/${CONFIG}`, headers: as(who),
      payload: {
        metadata: { instructions: mine },
        ...(base === undefined ? {} : { instructionsBase: base }),
        ...(over === undefined ? {} : { instructionsToReplace: over.details.collisions }),
      },
    }).then((r) => r);
  }

  async function stored(): Promise<{ instructions: EventInstructions | null; metadata: Record<string, unknown> | null }> {
    const result = await pool.query<{ instructions: EventInstructions | null; metadata: Record<string, unknown> | null }>(
      "SELECT metadata -> 'instructions' AS instructions, metadata FROM configurations WHERE id = $1", [CONFIG]);
    const row = result.rows[0];
    if (row === undefined) throw new Error("fixture layout missing");
    return row;
  }

  async function waitForBlockedQueries(count: number): Promise<void> {
    await expect.poll(async () => {
      const result = await pool.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'", [fixtureSchema]);
      return Number(result.rows[0]?.count);
    }, { timeout: 5000 }).toBe(count);
  }

  /** Holds the layout's row while the saves are started, so each reads first and then waits at its write. */
  async function holdingTheRow(saves: () => Promise<readonly Answer[]>, waiting: number, meanwhile?: (client: PoolClient) => Promise<void>): Promise<readonly Answer[]> {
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

  it("keeps both people's changes when two saves of different fields land at once", async () => {
    const staffs: EventInstructions = { ...OPENED, specialInstructions: "TEST ONLY: board arrives 18:30, side door." };
    const clients: EventInstructions = { ...OPENED, dietary: { ...emptyDietarySummary(), vegetarian: 4, otherAllergies: "TEST ONLY: one guest, shellfish. Two guests, sesame, severe." } };

    const responses = await holdingTheRow(() => Promise.all([save("staff", OPENED, staffs), save("client", OPENED, clients)]), 2);

    expect(responses.map((r) => r.statusCode)).toEqual([200, 200]);
    const now = await stored();
    expect(now.instructions?.specialInstructions).toBe(staffs.specialInstructions);
    expect(now.instructions?.dietary?.otherAllergies).toBe(clients.dietary?.otherAllergies);
    expect(now.metadata?.["fixtureKept"]).toBe("Kept");
  });

  it("refuses the later of two saves that change the same field differently, writes nothing of it, and says where", async () => {
    // One changes the note for the hallkeeper and the allergy note; the other the allergy note alone.
    const first: EventInstructions = { ...OPENED, specialInstructions: "TEST ONLY: board arrives 18:30.", dietary: { ...emptyDietarySummary(), vegetarian: 4, otherAllergies: "TEST ONLY: shellfish and nuts." } };
    const second: EventInstructions = { ...OPENED, dietary: { ...emptyDietarySummary(), vegetarian: 4, otherAllergies: "TEST ONLY: shellfish and sesame." } };

    const responses = await holdingTheRow(() => Promise.all([save("staff", OPENED, first), save("client", OPENED, second)]), 2);

    expect(responses.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    const won = responses[0]?.statusCode === 200 ? first : second;
    const lost = won === first ? second : first;
    const refusal = responses.find((r) => r.statusCode === 409)?.json() as Refusal | undefined;
    expect(refusal?.code).toBe("INSTRUCTIONS_CHANGED");
    expect(refusal?.details.sections).toEqual(["dietary"]);
    // Only the save that went through is stored: the refused one wrote nothing at all.
    expect((await stored()).instructions).toMatchObject({ specialInstructions: won.specialInstructions, dietary: { otherAllergies: won.dietary?.otherAllergies } });

    // Told, the person chooses to save theirs over the collided field: their
    // note goes there, and the other person's note for the hallkeeper stays.
    const overwrite = await save(lost === first ? "staff" : "client", OPENED, lost, refusal);
    expect(overwrite.statusCode).toBe(200);
    expect((await stored()).instructions).toMatchObject({ specialInstructions: first.specialInstructions, dietary: { vegetarian: 4, otherAllergies: lost.dietary?.otherAllergies } });
  });

  it("takes two saves of the same words, one with a space after them, and asks nobody", async () => {
    const same: EventInstructions = { ...OPENED, specialInstructions: "TEST ONLY: board arrives 18:30." };
    const spaced: EventInstructions = { ...OPENED, specialInstructions: "TEST ONLY: board arrives 18:30. " };
    const responses = await holdingTheRow(() => Promise.all([save("staff", OPENED, same), save("client", OPENED, spaced)]), 2);
    expect(responses.map((r) => r.statusCode)).toEqual([200, 200]);
    expect((await stored()).instructions?.specialInstructions.trim()).toBe(same.specialInstructions);
  });

  it("saves over a collision only what the person changed and was told of, not a value changed again since", async () => {
    // Nothing saved yet. The venue's staff add dietary counts and an allergy
    // note while the client's sheet stands filled in with their remembered note.
    await pool.query("UPDATE configurations SET metadata = NULL WHERE id = $1", [CONFIG]);
    const empty = emptyEventInstructions();
    const staffs: EventInstructions = { ...empty, dietary: { ...emptyDietarySummary(), vegetarian: 12, otherAllergies: "TEST ONLY: one guest, peanuts." } };
    const prefilled: EventInstructions = { ...empty, dietary: { ...emptyDietarySummary(), otherAllergies: "TEST ONLY: two guests, sesame, severe." } };
    expect((await save("staff", empty, staffs)).statusCode).toBe(200);
    const refusal = (await save("client", empty, prefilled)).json() as Refusal;
    expect(refusal.details.collisions).toEqual([{ at: "dietary.otherAllergies", stored: "TEST ONLY: one guest, peanuts." }]);

    // The client chooses theirs; staff change the note again between that save's read and its write.
    const overtaken = await holdingTheRow(() => Promise.all([save("client", empty, prefilled, refusal)]), 1, async (client) => {
      await client.query(`UPDATE configurations SET metadata = jsonb_set(metadata, '{instructions,dietary,otherAllergies}', '"TEST ONLY: one guest, peanuts, carries adrenaline."') WHERE id = $1`, [CONFIG]);
    });
    expect(overtaken.map((r) => r.statusCode)).toEqual([409]);
    expect((await stored()).instructions).toMatchObject({ dietary: { vegetarian: 12, otherAllergies: "TEST ONLY: one guest, peanuts, carries adrenaline." } });

    // Told of that one, they choose theirs again: the note is theirs, and the counts they never touched stay.
    expect((await save("client", empty, prefilled, overtaken[0]?.json() as Refusal)).statusCode).toBe(200);
    expect((await stored()).instructions?.dietary).toEqual({ ...emptyDietarySummary(), vegetarian: 12, otherAllergies: prefilled.dietary?.otherAllergies });
  });

  it("does not let a sheet filled in from a remembered note put back a staff note saved meanwhile", async () => {
    // Nothing saved yet: the client's sheet opens with their remembered allergy
    // note filled in, the staff's sheet opens empty, and both save at once.
    await pool.query("UPDATE configurations SET metadata = NULL WHERE id = $1", [CONFIG]);
    const empty = emptyEventInstructions();
    const staffs: EventInstructions = { ...empty, specialInstructions: "TEST ONLY: fire exits stay clear." };
    const prefilled: EventInstructions = { ...empty, dietary: { ...emptyDietarySummary(), otherAllergies: "TEST ONLY: two guests, sesame, severe." } };

    const responses = await holdingTheRow(() => Promise.all([save("staff", empty, staffs), save("client", empty, prefilled)]), 2);

    expect(responses.map((r) => r.statusCode)).toEqual([200, 200]);
    expect((await stored()).instructions).toMatchObject({ specialInstructions: staffs.specialInstructions, dietary: { otherAllergies: prefilled.dietary?.otherAllergies } });
  });

  it("merges onto a write made from outside the route between a save's read and its write", async () => {
    // The allergy note's retention date blanks it in the database while a save
    // of the access notes, which read the note before, waits at its write.
    const mine: EventInstructions = { ...OPENED, accessNotes: "TEST ONLY: service entrance at the south door." };

    const responses = await holdingTheRow(() => Promise.all([save("staff", OPENED, mine)]), 1, async (client) => {
      await client.query(`UPDATE configurations SET metadata = jsonb_set(metadata, '{instructions,dietary,otherAllergies}', '""') WHERE id = $1`, [CONFIG]);
    });

    expect(responses.map((r) => r.statusCode)).toEqual([200]);
    expect((await stored()).instructions).toMatchObject({ accessNotes: mine.accessNotes, dietary: { vegetarian: 4, otherAllergies: "" } });
  });

  it("keeps the gangway review and the event kind written at the same moment, and refuses neither", async () => {
    const mine: EventInstructions = { ...OPENED, accessNotes: "TEST ONLY: load in from 08:00." };
    const review = { items: [] };

    const responses = await holdingTheRow(() => Promise.all([
      save("staff", OPENED, mine),
      server.inject({ method: "PATCH", url: `/configurations/${CONFIG}`, headers: as("staff"), payload: { metadata: { gangwayReview: review } } }).then((r) => r),
      server.inject({ method: "PATCH", url: `/configurations/${CONFIG}`, headers: as("client"), payload: { metadata: { eventKind: "wedding" } } }).then((r) => r),
    ]), 3);

    expect(responses.map((r) => r.statusCode)).toEqual([200, 200, 200]);
    expect((await stored()).metadata).toMatchObject({ fixtureKept: "Kept", gangwayReview: review, eventKind: "wedding", instructions: { accessNotes: mine.accessNotes } });
  });

  it("refuses a save of instructions that does not say what it opened with, and writes nothing", async () => {
    // An open page from before the copy was sent: taken whole, its save would
    // put back anything saved since it opened.
    const response = await save("staff", undefined, { ...OPENED, specialInstructions: "TEST ONLY: from an old page." });

    expect(response.statusCode).toBe(428);
    expect(response.json()).toEqual({
      code: "INSTRUCTIONS_BASE_REQUIRED",
      error: "This page is out of date, so these event details were not saved. Copy anything you typed, then reload the page and save again.",
    });
    expect((await stored()).instructions).toEqual(OPENED);
  });

  // T-1016: until T-993 an erasure could leave a stored field longer than the sheet allows, or no address where one is
  // needed. The whole set then read as nothing saved, and any save wrote over all of it.
  describe("with stored details that no longer read", () => {
    const TOO_LONG = `TEST ONLY: ${"x".repeat(4000)}`;
    const HELD = {
      ...OPENED, specialInstructions: TOO_LONG,
      dayOfContact: { name: "TEST ONLY Anna", role: "Planner", phone: "0141 000 0000", email: "anna.Erased" },
      phaseDeadlines: [{ phase: "furniture", deadline: "2027-01-10T16:30:00.000Z", reason: "" }],
    };
    /** What a sheet that opens on it holds: what reads, and the two that do not left blank. */
    const SHOWN = { ...HELD, specialInstructions: "", dayOfContact: { ...HELD.dayOfContact, email: "" } } as EventInstructions;
    beforeEach(async () => {
      await pool.query("UPDATE configurations SET metadata = $2::jsonb WHERE id = $1", [CONFIG, JSON.stringify({ fixtureKept: "Kept", instructions: HELD })]);
    });

    it("saves another field and leaves everything else as it is stored, from a sheet that shows them and from one that opened empty", async () => {
      const first = await save("staff", SHOWN, { ...SHOWN, accessNotes: "TEST ONLY: south door." });
      expect(first.statusCode).toBe(200);
      expect((await stored()).instructions).toEqual({ ...HELD, accessNotes: "TEST ONLY: south door." });
      const empty = emptyEventInstructions();
      const second = await save("client", empty, { ...empty, doorSchedule: { entries: [{ label: "TEST ONLY: side door", events: [] }] } });
      expect(second.statusCode).toBe(200);
      expect((await stored()).metadata).toEqual({
        fixtureKept: "Kept",
        instructions: { ...HELD, accessNotes: "TEST ONLY: south door.", doorSchedule: { entries: [{ label: "TEST ONLY: side door", events: [] }] } },
      });
    });

    it("writes over one of them only for a save that says what stands there", async () => {
      const mine = { ...SHOWN, specialInstructions: "TEST ONLY: board arrives 18:30." };
      const refused = await save("staff", SHOWN, mine);
      expect(refused.statusCode).toBe(409);
      expect((refused.json() as Refusal).details).toEqual({ sections: ["specialInstructions"], collisions: [{ at: "specialInstructions", stored: TOO_LONG }] });
      expect((await stored()).instructions).toEqual(HELD);
      expect((await save("staff", SHOWN, mine, refused.json() as Refusal)).statusCode).toBe(200);
      expect((await stored()).instructions).toEqual({ ...HELD, specialInstructions: mine.specialInstructions });
    });
  });

  it("does not take the keys an older record lacks for changes made elsewhere", async () => {
    // Stored before the newer keys existed: the sheet opens it with their defaults.
    await pool.query(`UPDATE configurations SET metadata = '{"instructions":{"specialInstructions":"TEST ONLY: older note."}}'::jsonb WHERE id = $1`, [CONFIG]);
    const opened: EventInstructions = { ...emptyEventInstructions(), specialInstructions: "TEST ONLY: older note." };

    const response = await save("staff", opened, { ...opened, accessNotes: "TEST ONLY: side door." });

    expect(response.statusCode).toBe(200);
    expect((await stored()).instructions).toMatchObject({ specialInstructions: "TEST ONLY: older note.", accessNotes: "TEST ONLY: side door." });
  });

  // A sheet waits fifteen seconds for an answer and is told nothing after it has given up, so a save that wrote later would
  // put back words the person may since have taken out. A merged save writes within its time of reaching the API or not at
  // all; the sheet counts on that before it takes a reading of the layout as proof that a save it gave up on is not there.
  describe("a save that cannot be written in time", () => {
    const servers: FastifyInstance[] = [];
    /** A server whose saves write within `ms`, each held `beforeMs` after its body is read, as a wait for a connection to sign its sender in holds it. */
    async function withinMs(ms: number, beforeMs = 0): Promise<FastifyInstance> {
      const one = Fastify();
      if (beforeMs > 0) one.addHook("preValidation", async () => { await new Promise((resolve) => { setTimeout(resolve, beforeMs); }); });
      await one.register(configurationRoutes, { db: drizzle(pool, { schema }), prefix: "/configurations", instructionsWriteWithinMs: ms });
      await one.ready();
      servers.push(one);
      return one;
    }
    afterAll(async () => { await Promise.all(servers.map((one) => one.close())); });
    const mine: EventInstructions = { ...OPENED, specialInstructions: "TEST ONLY: board arrives 18:30." };
    const send = (on: FastifyInstance): Promise<Answer> => on.inject({
      method: "PATCH", url: `/configurations/${CONFIG}`, headers: as("staff"), payload: { metadata: { instructions: mine }, instructionsBase: OPENED },
    }).then((r) => r);

    it("writes nothing, and says so, when the wait for the row's lock takes it past its time", async () => {
      const late = await withinMs(600);
      const client = await pool.connect();
      let answer: Answer;
      try {
        await client.query("BEGIN");
        await client.query("SELECT id FROM configurations WHERE id = $1 FOR UPDATE", [CONFIG]);
        const sent = send(late);
        await waitForBlockedQueries(1);
        // Held past the save's time, then let go: it must not write now.
        await new Promise((resolve) => { setTimeout(resolve, 1200); });
        await client.query("COMMIT");
        answer = await sent;
      } finally {
        client.release();
      }
      expect(answer.statusCode).toBe(503);
      expect(answer.json()).toEqual({ error: "The server was too slow to save these event details, so nothing was saved. Save again.", code: "INSTRUCTIONS_SAVE_TOO_LATE" });
      expect((await stored()).instructions?.specialInstructions).toBe(OPENED.specialInstructions);
    });

    it("writes nothing, and says so, when its time has gone before it could begin to write", async () => {
      const answer = await send(await withinMs(1));
      expect(answer.statusCode).toBe(503);
      expect((answer.json() as { code: string }).code).toBe("INSTRUCTIONS_SAVE_TOO_LATE");
      expect((await stored()).instructions?.specialInstructions).toBe(OPENED.specialInstructions);
    });

    it("counts its time from when it reached the API, the wait before its handler began included", async () => {
      const answer = await send(await withinMs(300, 450));
      expect(answer.statusCode).toBe(503);
      expect((answer.json() as { code: string }).code).toBe("INSTRUCTIONS_SAVE_TOO_LATE");
      expect((await stored()).instructions?.specialInstructions).toBe(OPENED.specialInstructions);
    });

    it("writes a save in time as before, the row's lock held for part of it", async () => {
      const answer = await holdingTheRow(() => Promise.all([send(server)]), 1);
      expect(answer.map((one) => one.statusCode)).toEqual([200]);
      expect((await stored()).instructions?.specialInstructions).toBe(mine.specialInstructions);
    });
  });
});
