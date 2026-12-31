import { getTableConfig } from "drizzle-orm/pg-core";
import type { PoolClient, QueryResult } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PlanPart, SaveVenuePaymentPlan, VenuePaymentPlan } from "@omnitwin/types";
import { venuePaymentPlans } from "../db/schema.js";
import { sqlStateOf } from "../utils/sql-state.js";
import { ConfirmRuleBench, type Place, type Reply } from "./helpers/confirm-rule-db.js";
import { paymentsTestUrl } from "./helpers/payments-db.js";

// ---------------------------------------------------------------------------
// When the venue's clients usually pay (T-NNN), through the real routes on
// migrated PostgreSQL: its administrators and managers save it, whoever writes
// its quotes reads it, nobody else is told a word; a save over a plan that
// somebody changed is refused with the plan as it stands, also when two are
// pressed at once; and what the table holds by itself, whichever code writes.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";

type Parts = SaveVenuePaymentPlan["parts"];
const NOTHING: VenuePaymentPlan = { parts: null, revision: 0, updatedAt: null, updatedBy: null };
const deposit = (basisPoints: number): PlanPart => ({ share: { of: "percent", basisPoints }, due: { on: "acceptance" } });
const balance: PlanPart = { share: { of: "rest" }, due: { on: "before_event", days: 14 } };
const USUAL: Parts = [deposit(2_500), { share: { of: "percent", basisPoints: 5_000 }, due: { on: "before_event", days: 60 } }, balance];
const HALF: Parts = [deposit(5_000), balance];
const FIRM: Parts = [{ share: { of: "rest" }, due: { on: "after_event", days: 14 } }];

describe.skipIf(paymentsTestUrl === undefined)("when the venue's clients usually pay, through its routes on migrated PostgreSQL", () => {
  let bench: ConfirmRuleBench;
  beforeAll(async () => { bench = await ConfirmRuleBench.open("payment_plan"); }, 180_000);
  afterAll(async () => { await bench?.close(); });

  const url = (venueId: string): string => `/venues/${venueId}/payment-plan`;
  const read = (p: Place, headers = p.staff): Promise<Reply<VenuePaymentPlan>> => bench.call("GET", url(p.venueId), headers);
  const save = (p: Place, parts: Parts, revision = 0, headers = p.admin): Promise<Reply<VenuePaymentPlan>> => bench.call("PUT", url(p.venueId), headers, { parts, revision });
  const traces = async (p: Place): Promise<readonly { readonly actor: string; readonly metadata: Record<string, unknown> }[]> =>
    (await bench.pool.query<{ actor: string; metadata: Record<string, unknown> }>(
      `SELECT actor_user_id AS actor, metadata FROM general_audit_log
       WHERE action = 'venue_payment_plan.changed' AND target_type = 'venue' AND target_id = $1 ORDER BY created_at, id`, [p.venueId])).rows;

  it("is nothing until the venue sets it, and then says who saved it and when, and what it was before", async () => {
    const p = await bench.place();
    expect((await read(p)).body.data).toEqual(NOTHING);
    const made = await save(p, USUAL, 0, p.manager);
    expect(made.status, made.text).toBe(200);
    expect(made.body.data).toEqual({ parts: USUAL, revision: 1, updatedBy: "Moira Manager", updatedAt: expect.any(String) });
    expect(Math.abs(Date.parse(made.body.data?.updatedAt ?? "") - Date.now())).toBeLessThan(60_000);
    expect((await read(p, p.sales)).body.data).toEqual(made.body.data);
    expect((await save(p, null, 1)).body.data).toMatchObject({ parts: null, revision: 2, updatedBy: "Isla Admin" });
    expect((await save(p, FIRM, 2)).body.data).toMatchObject({ parts: FIRM, revision: 3 });
    expect(await traces(p)).toEqual([
      { actor: p.ids.manager, metadata: { venueId: p.venueId, from: null, to: USUAL } },
      { actor: p.ids.admin, metadata: { venueId: p.venueId, from: USUAL, to: null } },
      { actor: p.ids.admin, metadata: { venueId: p.venueId, from: null, to: FIRM } },
    ]);
  });

  it("can be said to be none, which is an answer and not nothing", async () => {
    const p = await bench.place();
    expect((await save(p, null)).body.data).toMatchObject({ parts: null, revision: 1, updatedBy: "Isla Admin" });
  });

  it("is saved by the venue's administrators and managers, read by whoever writes its quotes, and told to nobody else", async () => {
    const p = await bench.place();
    const kept = await save(p, USUAL);
    const client = { authorization: p.staff["authorization"]?.replace('"role":"staff"', '"role":"client"') ?? "" };
    const everyone = {
      staff: [p.staff, 200, 403], sales: [p.sales, 200, 403], manager: [p.manager, 200, 200], admin: [p.admin, 200, 200], "a platform administrator": [p.platformAdmin, 200, 200],
      hallkeeper: [p.hallkeeper, 403, 403], "a client with an account here": [client, 403, 403],
      "another venue's administrator": [p.otherAdmin, 404, 404], "another venue's staff": [p.otherStaff, 404, 404], nobody: [{}, 401, 401],
    } as const;
    for (const [who, [headers, reads, saves]] of Object.entries(everyone)) {
      const [seen, saved] = [await read(p, headers), await save(p, USUAL, 1, headers)];
      expect([who, seen.status, saved.status]).toEqual([who, reads, saves]);
      for (const answer of [seen, saved]) if (answer.status !== 200) expect([who, /share|before_event/u.test(answer.text)]).toEqual([who, false]);
      if (reads === 404) expect([seen.body.code, saved.body.code]).toEqual(["VENUE_NOT_FOUND", "VENUE_NOT_FOUND"]);
    }
    expect((await read(p)).body.data).toEqual(kept.body.data);
    expect((await bench.call("GET", url(p.otherVenueId), p.otherAdmin)).body.data).toEqual(NOTHING);
    expect(await traces(p)).toHaveLength(1);
  });

  it("refuses a list that no quote could be paid by, and a save that does not say what it was begun from", async () => {
    const p = await bench.place();
    for (const body of [
      {}, { parts: USUAL }, { parts: USUAL, revision: -1 }, { parts: USUAL, revision: 0, name: "Weddings" }, { parts: [], revision: 0 }, { parts: [deposit(2_500)], revision: 0 },
      { parts: [deposit(5_000), { ...deposit(5_000), due: balance.due }, balance], revision: 0 }, { parts: [{ ...balance, due: { on: "date", date: "2031-06-05" } }], revision: 0 },
    ]) {
      const said = JSON.stringify(body);
      expect([said, (await bench.call("PUT", url(p.venueId), p.admin, body)).body.code]).toEqual([said, "VALIDATION_ERROR"]);
    }
    expect((await read(p)).body.data).toEqual(NOTHING);
    expect(await traces(p)).toEqual([]);
  });

  it("answers for a venue that is there and an address that is one, and is kept by nobody on the way", async () => {
    const p = await bench.place();
    for (const method of ["GET", "PUT"] as const) {
      expect((await bench.call(method, url("nowhere"), p.admin, method === "PUT" ? { parts: null, revision: 0 } : undefined)).status).toBe(400);
    }
    for (const answer of [
      await bench.server.inject({ method: "GET", url: url(p.venueId), headers: p.staff }),
      await bench.server.inject({ method: "PUT", url: url(p.venueId), headers: p.admin, payload: { parts: USUAL, revision: 0 } }),
    ]) expect([answer.statusCode, answer.headers["cache-control"]]).toEqual([200, "private, no-store"]);
    await bench.pool.query("UPDATE venues SET deleted_at = now() WHERE id = $1", [p.venueId]);
    expect(await save(p, HALF, 1)).toMatchObject({ status: 404, body: { code: "VENUE_NOT_FOUND" } });
    expect(await read(p, p.platformAdmin)).toMatchObject({ status: 404 });
  });

  it("refuses a save made over payments that were changed meanwhile, and says how they stand", async () => {
    const p = await bench.place();
    expect(await save(p, USUAL, 3)).toMatchObject({ status: 409, body: { code: "PAYMENT_PLAN_CHANGED", details: NOTHING } });
    await save(p, USUAL, 0, p.manager);
    for (const revision of [0, 2, 9]) {
      const late = await save(p, HALF, revision);
      expect([revision, late.status, late.body.code]).toEqual([revision, 409, "PAYMENT_PLAN_CHANGED"]);
      expect(late.body.details).toMatchObject({ parts: USUAL, revision: 1, updatedBy: "Moira Manager" });
    }
    expect((await save(p, HALF, 1)).body.data).toMatchObject({ parts: HALF, revision: 2, updatedBy: "Isla Admin" });
  });

  it("is saved once when the same save comes again after its answer was lost", async () => {
    const p = await bench.place();
    const first = await save(p, USUAL);
    expect(await save(p, USUAL)).toMatchObject({ status: 200, body: { data: first.body.data } });
    const second = await save(p, HALF, 1);
    expect(await save(p, HALF, 1, p.manager)).toMatchObject({ status: 200, body: { data: second.body.data } });
    expect(second.body.data).toMatchObject({ revision: 2, updatedBy: "Isla Admin" });
    expect(await traces(p)).toHaveLength(2);
  });

  it("says that a former colleague saved it once that person has no account", async () => {
    const p = await bench.place();
    await save(p, USUAL, 0, p.manager);
    await bench.pool.query("DELETE FROM general_audit_log WHERE actor_user_id = $1", [p.ids.manager]);
    await bench.pool.query("DELETE FROM users WHERE id = $1", [p.ids.manager]);
    expect((await read(p)).body.data).toMatchObject({ parts: USUAL, updatedBy: "a former colleague" });
  });

  /** While a colleague's own statement is not yet stored: `mine` begins, waits behind it, and then theirs stands. */
  async function meanwhile<T>(theirStatement: (theirs: PoolClient) => Promise<unknown>, mine: () => Promise<T>): Promise<T> {
    const theirs = await bench.pool.connect();
    try {
      await theirs.query("BEGIN");
      await theirStatement(theirs);
      const pid = (await theirs.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]?.pid ?? -1;
      const going = mine();
      for (let tries = 0; ; tries += 1) {
        if (tries === 200) throw new Error("nobody waits for that connection");
        if (((await bench.pool.query("SELECT 1 FROM pg_stat_activity WHERE $1::int = ANY(pg_blocking_pids(pid))", [pid])).rowCount ?? 0) > 0) break;
        await new Promise((resolve) => { setTimeout(resolve, 25); });
      }
      await theirs.query("COMMIT");
      return await going;
    } finally {
      await theirs.query("ROLLBACK").catch(() => undefined);
      theirs.release();
    }
  }

  it("keeps the first of two saves made at once, first ones and later ones, and tells the other what stands", async () => {
    const p = await bench.place();
    const first = await meanwhile((theirs) => theirs.query("INSERT INTO venue_payment_plans (venue_id, parts, updated_by) VALUES ($1, $2, $3)", [p.venueId, JSON.stringify(HALF), p.ids.manager]), () => save(p, USUAL));
    expect(first).toMatchObject({ status: 409, body: { code: "PAYMENT_PLAN_CHANGED", details: { parts: HALF, revision: 1, updatedBy: "Moira Manager" } } });
    const later = await meanwhile((theirs) => theirs.query("UPDATE venue_payment_plans SET parts = NULL, revision = 2 WHERE venue_id = $1", [p.venueId]), () => save(p, USUAL, 1));
    expect(later).toMatchObject({ status: 409, body: { details: { parts: null, revision: 2 } } });
    // The same payments at once are one save.
    const same = await meanwhile((theirs) => theirs.query("UPDATE venue_payment_plans SET parts = $2, revision = 3 WHERE venue_id = $1", [p.venueId, JSON.stringify(USUAL)]), () => save(p, USUAL, 2));
    expect(same).toMatchObject({ status: 200, body: { data: { parts: USUAL, revision: 3 } } });
    expect(await traces(p)).toEqual([]);
  });

  describe("the table by itself", () => {
    const write = (p: Place, parts: string | null, revision = 1): Promise<QueryResult> =>
      bench.pool.query("INSERT INTO venue_payment_plans (venue_id, parts, revision, updated_by) VALUES ($1, $2, $3, $4)", [p.venueId, parts, revision, p.ids.admin]);
    async function refusal(work: Promise<QueryResult>): Promise<{ readonly state: string | null; readonly by: string | null } | null> {
      try {
        await work;
        return null;
      } catch (error) {
        return { state: sqlStateOf(error) ?? null, by: error instanceof Error && "constraint" in error && typeof error.constraint === "string" ? error.constraint : null };
      }
    }

    it("has the columns the code reads, with their types and which of them can be empty", async () => {
      const { rows } = await bench.pool.query<{ name: string; type: string; empty: boolean }>(
        `SELECT attname AS name, format_type(atttypid, atttypmod) AS type, NOT attnotnull AS empty
         FROM pg_attribute WHERE attrelid = 'venue_payment_plans'::regclass AND attnum > 0 AND NOT attisdropped ORDER BY attnum`);
      expect(rows).toEqual(getTableConfig(venuePaymentPlans).columns.map((column) => ({ name: column.name, type: column.getSQLType(), empty: !column.notNull })));
    });

    it("holds one to six payments in a list whose last is the rest, or none at all", async () => {
      const p = await bench.place();
      const parts = { state: "23514", by: "venue_payment_plans_parts_check" };
      const [last, share] = [JSON.stringify(balance), JSON.stringify(deposit(100))];
      for (const wrong of [
        `[${share}]`, `[${[share, share, share, share, share, share, last].join(",")}]`, last, "[]", "null", "\"rest\"", "6", "[null]", "[{}]", "[{\"share\":null}]", `[${last},${share}]`,
      ]) expect([wrong, await refusal(write(p, wrong))]).toEqual([wrong, parts]);
      expect(await refusal(write(p, `[${last}]`, 0))).toEqual({ state: "23514", by: "venue_payment_plans_revision_check" });
      expect(await refusal(write(p, `[${[share, share, share, share, share, last].join(",")}]`))).toBeNull();
      expect(await refusal(write(p, null))).toEqual({ state: "23505", by: "venue_payment_plans_pkey" });
      expect(await refusal(write(await bench.place(), null))).toBeNull();
    });
  });
});
