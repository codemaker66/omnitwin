import { randomUUID } from "node:crypto";
import { PlanEnvelopeV1Schema } from "@omnitwin/types";
import { TransactionRollbackError, sql } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { configurationReviewRoutes } from "../routes/configuration-reviews.js";
import { planRoutes } from "../routes/plans.js";
import { databasePersistence, processClerkWebhookEvent } from "../routes/webhooks.js";
import { documentSaving } from "../services/plan-document-write.js";
import { removeVenueTeamMember } from "../services/venue-team-removal.js";
import { sqlStateOf } from "../utils/sql-state.js";
import { plantDocumentPlan } from "./helpers/document-plan.js";
import {
  openSpineDatabase,
  openSpineDatabaseBefore,
  platformTarget,
  venue as venueIn,
  type SpineDatabase,
  type SpineDatabaseBefore,
  type SpineVenue,
} from "./helpers/event-spine-fixtures.js";
import { race, watchedDatabase, type WatchedDatabase } from "./helpers/plan-race.js";
import { composeSave, copyOf, newPlan, type Answered } from "./helpers/plan-saving.js";
import { storedPlan } from "./helpers/stored-plans.js";
import { migrationText, sqlWithoutComments } from "./migration-text.js";

// ---------------------------------------------------------------------------
// The record of a plan sent to its venue (migration *_plan_sends; T-1052).
//
// The migration as a release makes it, over a database that has every one
// before it, with plans, versions and people in it: what was there is as it
// was, and the version of the API that wrote it goes on.
//
// The migration beside work in progress. It locks three tables that every
// request writes and the one row that every save reads. So it is run beside
// each kind of request that takes two of them, one of the two stopped before
// each of its statements in turn while the other runs (helpers/plan-race.ts):
// each may wait for the other, and neither is ended by PostgreSQL as one half
// of a deadlock.
//
// The table as it stands: what its keys hold, and what becomes of a send when
// its plan goes, when its version would, and when its sender's account is
// closed.
//
// Each part has a database of its own, dropped at its end; the platform
// database on the test cluster is only the door.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = platformTarget();
const TAG_END = "_plan_sends";

// A review writes to the people it concerns once it is done. Nobody is written to here, and no statement of that counts as the request's.
vi.mock("../services/email.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  sendEmailAsync: () => undefined,
}));

/** The tables the new keys point at. */
const POINTED_AT = ["configuration_sheet_snapshots", "configurations", "users"] as const;

/** The migration's statements as the migrator sends them. */
const migrationStatements = async (): Promise<string[]> =>
  (await migrationText(TAG_END)).split("--> statement-breakpoint").map((part) => sqlWithoutComments(part).trim());

/** The database's own word for a statement: "taken", or the state it is refused with. */
const answerTo = (pool: Pool, text: string, values: readonly unknown[] = []): Promise<string | null> =>
  pool.query(text, [...values]).then(() => "taken", (error: unknown) => sqlStateOf(error));

/** A plan kept as rows, with no piece in it, and with so many versions. The venue's own, unless somebody's. */
async function planWith(pool: Pool, at: SpineVenue, versions = 0, ownerId: string | null = null): Promise<{ readonly id: string; readonly versions: readonly string[] }> {
  const id = randomUUID();
  await pool.query(
    "INSERT INTO configurations (id, venue_id, space_id, user_id, name, layout_style) VALUES ($1, $2, $3, $4, 'TEST ONLY plan', 'custom')",
    [id, at.venueId, at.rooms.hall, ownerId]);
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO configuration_sheet_snapshots (configuration_id, version, payload, source_hash, created_by)
     SELECT $1::uuid, n, '{"fixture": "plan sends"}'::jsonb, md5($1::text || n::text) || md5(n::text), $2 FROM generate_series(1, $3::int) AS n RETURNING id`,
    [id, at.admin.id, versions]);
  return { id, versions: rows.map((row) => row.id) };
}

describe.skipIf(target === undefined)("the record of a plan sent to its venue: its migration over the version before it", { timeout: 60_000 }, () => {
  let base: SpineDatabaseBefore;
  let statements: readonly string[];
  let planId: string;
  let before: unknown;

  /** Everything there is of the plans, the versions, the people and the switches, but for the new word. */
  const everything = async (): Promise<unknown> => (await base.pool.query<{ held: unknown }>(`SELECT jsonb_build_object(
    'plans', (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM configurations c),
    'versions', (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.id) FROM configuration_sheet_snapshots s),
    'people', (SELECT jsonb_agg(to_jsonb(u) ORDER BY u.id) FROM users u),
    'switches', (SELECT jsonb_agg(to_jsonb(w) - 'send_route') FROM plan_save_switches w)) AS held`)).rows[0]?.held;

  /** This migration alone, in one transaction as the migrator runs it: "made", or the state that ended it. */
  async function release(): Promise<string | null> {
    const client = await base.pool.connect();
    try {
      await client.query("BEGIN");
      for (const statement of statements) await client.query(statement);
      await client.query("COMMIT");
      return "made";
    } catch (error) {
      await client.query("ROLLBACK");
      return sqlStateOf(error);
    } finally {
      client.release();
    }
  }

  beforeAll(async () => {
    statements = await migrationStatements();
    base = await openSpineDatabaseBefore("plan_sends_before", TAG_END);
    const hall = await venueIn(base.pool, "plan sends");
    ({ id: planId } = await planWith(base.pool, hall, 2, hall.admin.id));
    await planWith(base.pool, hall, 1);
    // Saving stands open, as it may on the day: an operator opened it, and that must still be so afterwards.
    await base.pool.query("UPDATE plan_save_switches SET save_route = 'open', changed_by = 'TEST ONLY the release before'");
    before = await everything();
  }, 180_000);
  afterAll(async () => { await base?.close(); }, 120_000);

  it("gives up after five seconds behind somebody else's work, and leaves the database as it was", async () => {
    const holder = await base.pool.connect();
    try {
      await holder.query("BEGIN");
      await holder.query("UPDATE configurations SET name = name WHERE id = $1", [planId]);
      const began = performance.now();
      expect(await release()).toBe("55P03");
      expect(performance.now() - began).toBeGreaterThan(4_500);
    } finally {
      await holder.query("ROLLBACK");
      holder.release();
    }
    expect((await base.pool.query(`SELECT to_regclass('public.plan_sends') AS made,
      (SELECT count(*)::int FROM information_schema.columns WHERE table_name = 'plan_save_switches' AND column_name = 'send_route') AS words`)).rows)
      .toEqual([{ made: null, words: 0 }]);
    expect(await everything()).toEqual(before);
  });

  it("what was there is as it was, nothing has been sent, and sending is closed while saving stands open", async () => {
    expect(await release()).toBe("made");
    expect(await everything()).toEqual(before);
    expect((await base.pool.query("SELECT count(*)::int AS n FROM plan_sends")).rows).toEqual([{ n: 0 }]);
    expect((await base.pool.query("SELECT save_route, send_route, changed_by FROM plan_save_switches")).rows)
      .toEqual([{ save_route: "open", send_route: "closed", changed_by: "TEST ONLY the release before" }]);
  });

  it("what the version before writes to the switches goes on, and leaves sending closed", async () => {
    // As its operator's command writes them: the row made when it is missing, every column it knows named, and then turned.
    const made = `INSERT INTO plan_save_switches (id, save_route, adoption, adoption_plan_ids, changed_at, changed_by)
      VALUES (default, default, default, default, default, default) ON CONFLICT DO NOTHING`;
    const turned = "UPDATE plan_save_switches SET save_route = 'open', changed_at = now(), changed_by = 'TEST ONLY the release before' WHERE id = true";
    for (const missing of [false, true]) {
      if (missing) await base.pool.query("DELETE FROM plan_save_switches");
      expect([await answerTo(base.pool, made), await answerTo(base.pool, turned)]).toEqual(["taken", "taken"]);
      expect((await base.pool.query("SELECT save_route, send_route FROM plan_save_switches")).rows).toEqual([{ save_route: "open", send_route: "closed" }]);
    }
  });
});

describe.skipIf(target === undefined)("the record of a plan sent to its venue, on the migrated database", { timeout: 120_000 }, () => {
  let own: SpineDatabase;
  /** The hall that Studio furnishes, and its one administrator. */
  let hall: SpineVenue;
  /**
   * The migration again, over the database that has it: the same statements, with the two new names changed. So the requests
   * beside it are today's own, and it takes the locks that the release takes, in its order.
   */
  let again: readonly string[];

  beforeAll(async () => {
    again = (await migrationStatements()).map((statement) => statement.replaceAll("plan_sends", "plan_sends_again").replaceAll("send_route", "send_route_again"));
    own = await openSpineDatabase("plan_sends");
    hall = await venueIn(own.pool, "plan sends");
    await own.pool.query("UPDATE venues SET slug = 'trades-hall-glasgow' WHERE id = $1", [hall.venueId]);
    await own.pool.query("UPDATE spaces SET slug = 'grand-hall' WHERE id = $1", [hall.rooms.hall]);
    await own.pool.query("UPDATE plan_save_switches SET save_route = 'open', changed_by = 'TEST ONLY plan sends'");
  }, 180_000);
  afterAll(async () => { await own?.close(); }, 120_000);

  async function member(at: SpineVenue, role: string): Promise<{ readonly id: string; readonly clerkId: string }> {
    const id = randomUUID();
    const clerkId = `user_${id.replaceAll("-", "")}`;
    await own.pool.query("INSERT INTO users (id, clerk_id, email, name, role, venue_id) VALUES ($1, $2, $3, 'TEST ONLY member', $4, $5)",
      [id, clerkId, `${id}@plan-sends.invalid`, role, at.venueId]);
    return { id, clerkId };
  }

  it("the migration takes its locks before anything else, the switches first, holds them as they are to the end, and reads and writes no row of a table its keys point at", async () => {
    // Rows there are, so that a scan would be counted.
    await planWith(own.pool, hall, 3);
    const client = await own.pool.connect();
    /** What this connection holds that keeps a writer or a reader out, on each table that was there. */
    const held = async (): Promise<Readonly<Record<string, string>>> => Object.fromEntries((await client.query<{ name: string; mode: string }>(
      `SELECT c.relname AS name, l.mode FROM pg_locks l JOIN pg_class c ON c.oid = l.relation JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE l.pid = pg_backend_pid() AND l.granted AND n.nspname = 'public' AND c.relkind = 'r' AND c.relname <> 'plan_sends_again'
         AND l.mode NOT IN ('AccessShareLock', 'RowShareLock', 'RowExclusiveLock') ORDER BY 1, 2`)).rows.map((row) => [row.name, row.mode]));
    /** What its own statements have read and written there since its transaction began. */
    const touched = async (): Promise<unknown> => (await client.query(
      "SELECT relname, seq_scan, idx_scan, n_tup_ins, n_tup_upd, n_tup_del FROM pg_stat_xact_user_tables WHERE relname = ANY ($1) ORDER BY 1", [POINTED_AT])).rows;
    try {
      await client.query("BEGIN");
      const untouched = await touched();
      const after: Readonly<Record<string, string>>[] = [];
      for (const statement of again) {
        await client.query(statement);
        after.push(await held());
      }
      const theSwitches = { plan_save_switches: "AccessExclusiveLock" };
      const allFour = { ...theSwitches, ...Object.fromEntries(POINTED_AT.map((table) => [table, "ShareRowExclusiveLock"])) };
      // The limit takes none, then come the switches, then the three; what is made after that takes no other, and none more strongly.
      expect(after).toEqual([{}, theSwitches, ...Array.from({ length: again.length - 2 }, () => allFour)]);
      expect(await touched()).toEqual(untouched);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });

  describe("the migration beside work in progress", () => {
    let working: WatchedDatabase;
    let migrating: WatchedDatabase;
    let api: FastifyInstance;

    beforeAll(async () => {
      working = watchedDatabase(own.url, `a_request_${randomUUID()}`);
      migrating = watchedDatabase(own.url, `the_release_${randomUUID()}`);
      api = Fastify();
      await api.register(planRoutes, { db: working.db, codeLimit: () => Promise.resolve(), saving: documentSaving(working.db), prefix: "/plans" });
      await api.register(configurationReviewRoutes, { db: working.db, prefix: "/configurations" });
    });
    afterAll(async () => {
      await api?.close();
      await working?.close();
      await migrating?.close();
    });

    /** An answer in a word: "done" when it is well, and otherwise its code. */
    const word = (answer: Answered): string => (answer.statusCode < 300 ? "done" : answer.json<{ code?: string }>().code ?? String(answer.statusCode));
    const ask = (method: "GET" | "POST" | "PUT", url: string, payload?: unknown, headers: Readonly<Record<string, string>> = {}): Promise<Answered> => api.inject({
      method, url, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }),
      headers: {
        ...(payload === undefined ? {} : { "content-type": "application/json" }), ...headers,
        authorization: `Bearer ${JSON.stringify({ ...hall.admin, email: `${hall.admin.id}@event-spine.invalid`, name: "Fixture coordinator" })}`,
      },
    });

    /** Each kind of request that takes two of the locked tables, or the switches and one of them: sets it up afresh, and gives what runs it. */
    const REQUESTS: readonly (readonly [string, () => Promise<() => Promise<string>>])[] = [
      ["a plan being submitted for review", async () => {
        const { id } = await planWith(own.pool, hall);
        return async () => word(await ask("POST", `/configurations/${id}/review/submit`, {}));
      }],
      ["a plan being approved", async () => {
        const { id } = await planWith(own.pool, hall);
        expect(word(await ask("POST", `/configurations/${id}/review/submit`, {}))).toBe("done");
        await own.pool.query("UPDATE configurations SET review_status = 'under_review' WHERE id = $1", [id]);
        return async () => word(await ask("POST", `/configurations/${id}/review/approve`, {}));
      }],
      ["a plan kept as one document being saved", async () => {
        const id = randomUUID();
        await plantDocumentPlan(own.pool, {
          id, venueId: hall.venueId, spaceId: hall.rooms.hall, ownerId: null, isPublicPreview: false, stored: storedPlan("empty-document").stored,
        });
        const opened = await ask("GET", `/plans/${id}`);
        expect(opened.statusCode, opened.body).toBe(200);
        const copy = copyOf(PlanEnvelopeV1Schema.parse(opened.json<{ data: unknown }>().data));
        const save = composeSave(copy, { ...copy.document, counts: { ...copy.document.counts, plannedGuests: 64 } });
        return async () => word(await ask("PUT", `/plans/${id}/document`, save.body, { "idempotency-key": save.saveId }));
      }],
      ["a new plan being made", () => Promise.resolve(async () => word(await ask("POST", "/plans", newPlan())))],
      ["somebody being taken off a venue's team, with a plan of theirs", async () => {
        const elsewhere = await venueIn(own.pool, "plan sends, a team");
        const { id: userId } = await member(elsewhere, "staff");
        await planWith(own.pool, elsewhere, 0, userId);
        return async () => {
          const answer = await removeVenueTeamMember(working.db, { venueId: elsewhere.venueId, userId, actorUserId: elsewhere.admin.id });
          return answer.kind === "removed" && answer.taken.layoutIds.length === 1 ? "done" : JSON.stringify(answer);
        };
      }],
    ];

    /** The migration, statement by statement in one transaction as the migrator runs it, and undone, so that it can be run again. */
    async function release(): Promise<string> {
      try {
        await migrating.db.transaction(async (tx) => {
          for (const statement of again) await tx.execute(sql.raw(statement));
          tx.rollback();
        });
      } catch (error) {
        if (!(error instanceof TransactionRollbackError)) throw error;
      }
      return "done";
    }

    it.each(REQUESTS)("%s: whichever of the two is part-way when the other begins, both are done", async (_what, setUp) => {
      for (const requestFirst of [true, false]) {
        let places = 0;
        let waited = false;
        for (let at = 1; ; at += 1) {
          const request = await setUp();
          const fell = requestFirst
            ? await race(own.pool, working, migrating, at, request, release)
            : await race(own.pool, migrating, working, at, release, request);
          expect([fell.first, fell.second], `the ${requestFirst ? "request" : "migration"} stopped before its statement ${String(at)}`)
            .toEqual(["done", fell.reached ? "done" : null]);
          if (!fell.reached) break;
          places += 1;
          waited ||= fell.waited;
        }
        // At some place the second had to wait for the first: a pair that never met would show nothing.
        expect({ waited, enough: places >= (requestFirst ? 4 : again.length) }, `${String(places)} places`).toEqual({ waited: true, enough: true });
      }
    });
  });

  // --- The table as it stands ----------------------------------------------

  const newSend = (planId: string, snapshotId: string, change: Readonly<Record<string, unknown>> = {}): Readonly<Record<string, unknown>> => ({
    configuration_id: planId, send_key: randomUUID(), kind: "review", revision: 1, snapshot_id: snapshotId, version_created: true,
    sent_by: hall.admin.id, sent_at: "2026-12-24T14:32:05.678Z", ...change,
  });
  const send = (row: Readonly<Record<string, unknown>>): Promise<string | null> => {
    const names = Object.keys(row);
    return answerTo(own.pool, `INSERT INTO plan_sends (${names.join(", ")}) VALUES (${names.map((_, n) => `$${String(n + 1)}`).join(", ")})`, Object.values(row));
  };
  /** What stands of a plan: how many of it, of its versions and of its sends. */
  const standing = async (planId: string): Promise<unknown> => (await own.pool.query(`SELECT
    (SELECT count(*)::int FROM configurations WHERE id = $1) AS plans,
    (SELECT count(*)::int FROM configuration_sheet_snapshots WHERE configuration_id = $1) AS versions,
    (SELECT count(*)::int FROM plan_sends WHERE configuration_id = $1) AS sends`, [planId])).rows[0];

  it("a version that a send names cannot be deleted by itself, nor among others, and one that no send names can", async () => {
    const plan = await planWith(own.pool, hall, 3);
    const [first = "", second = "", third = ""] = plan.versions;
    const deleted = (...versions: readonly string[]) => answerTo(own.pool, "DELETE FROM configuration_sheet_snapshots WHERE id = ANY ($1::uuid[])", [versions]);
    expect(await send(newSend(plan.id, second))).toBe("taken");
    expect(await deleted(second)).toBe("23503");
    // As versions are pruned: several in one statement. If one of them was sent, none of them goes.
    expect(await deleted(first, second, third)).toBe("23503");
    expect(await standing(plan.id)).toEqual({ plans: 1, versions: 3, sends: 1 });
    expect(await deleted(first, third)).toBe("taken");
    expect(await standing(plan.id)).toEqual({ plans: 1, versions: 1, sends: 1 });
  });

  it("deleting the plan takes its versions and its sends with it, and nothing of another plan's", async () => {
    const plan = await planWith(own.pool, hall, 2);
    const other = await planWith(own.pool, hall, 1);
    const [first = "", second = ""] = plan.versions;
    // One version sent twice, and another once.
    for (const version of [first, first, second]) expect(await send(newSend(plan.id, version))).toBe("taken");
    expect(await send(newSend(other.id, other.versions[0] ?? ""))).toBe("taken");
    expect(await answerTo(own.pool, "DELETE FROM configurations WHERE id = $1", [plan.id])).toBe("taken");
    expect(await standing(plan.id)).toEqual({ plans: 0, versions: 0, sends: 0 });
    expect(await standing(other.id)).toEqual({ plans: 1, versions: 1, sends: 1 });
  });

  it("closing the account of whoever sent it leaves the record as it is, and their row cannot be deleted under it", async () => {
    const sender = await member(hall, "staff");
    const plan = await planWith(own.pool, hall, 1, sender.id);
    expect(await send(newSend(plan.id, plan.versions[0] ?? "", { sent_by: sender.id }))).toBe("taken");
    const record = async (): Promise<unknown> => (await own.pool.query("SELECT to_jsonb(s) AS send FROM plan_sends s WHERE configuration_id = $1", [plan.id])).rows;
    const written = await record();

    await processClerkWebhookEvent({ type: "user.deleted", data: { id: sender.clerkId } }, databasePersistence(own.db));

    expect(await record()).toEqual(written);
    // Nobody is signed in to the row, it is on no team, and the plan is the venue's.
    expect((await own.pool.query("SELECT u.clerk_id, u.venue_id, u.role, c.user_id AS owner FROM users u, configurations c WHERE u.id = $1 AND c.id = $2", [sender.id, plan.id])).rows)
      .toEqual([{ clerk_id: null, venue_id: null, role: "client", owner: null }]);

    // A row is deleted by hand only. One with nothing else to its name goes once its sends have, and not before.
    const byHand = await member(hall, "staff");
    const deleted = () => answerTo(own.pool, "DELETE FROM users WHERE id = $1", [byHand.id]);
    expect(await send(newSend(plan.id, plan.versions[0] ?? "", { sent_by: byHand.id }))).toBe("taken");
    expect(await deleted()).toBe("23503");
    expect(await answerTo(own.pool, "DELETE FROM plan_sends WHERE sent_by = $1", [byHand.id])).toBe("taken");
    expect(await deleted()).toBe("taken");
  });

  it("holds one record for a key on a plan, and nothing that is no send", async () => {
    const plan = await planWith(own.pool, hall, 1);
    const other = await planWith(own.pool, hall, 1);
    const version = plan.versions[0] ?? "";
    const first = newSend(plan.id, version);
    expect(await send(first)).toBe("taken");
    // The same key again on the plan is the same press, whatever else it says. On another plan it is another one.
    expect(await send({ ...first, revision: 2 })).toBe("23505");
    expect(await send(newSend(other.id, other.versions[0] ?? "", { send_key: first["send_key"] }))).toBe("taken");
    const tried: readonly (readonly [string, Readonly<Record<string, unknown>>, string])[] = [
      ["with an enquiry", { kind: "enquiry" }, "taken"], ["by nobody who is known", { sent_by: null }, "taken"],
      ["of a kind it does not know", { kind: "guest" }, "23514"], ["of a revision before the first", { revision: 0 }, "23514"],
      ["of a version that is not there", { snapshot_id: randomUUID() }, "23503"], ["of a plan that is not there", { configuration_id: randomUUID() }, "23503"],
      ["by somebody who is not there", { sent_by: randomUUID() }, "23503"],
      ...["kind", "revision", "snapshot_id", "version_created", "sent_at"].map((name) => [`with no ${name}`, { [name]: null }, "23502"] as const),
    ];
    for (const [what, change, answer] of tried) expect(await send(newSend(plan.id, version, change)), what).toBe(answer);
    // Nor does the database make up a time for a writer who leaves it out.
    const { sent_at: _left, ...untimed } = newSend(plan.id, version);
    expect(await send(untimed)).toBe("23502");
  });
});
