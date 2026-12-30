import { randomUUID } from "node:crypto";
import { getTableConfig } from "drizzle-orm/pg-core";
import Fastify, { type FastifyInstance } from "fastify";
import type { PoolClient, QueryResult } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { proposalVersionPayloadDigest, scheduleOf, type ClientPayments, type ClientPayTo, type SaveVenuePayTo, type Schedule, type VenuePayTo } from "@omnitwin/types";
import { venuePayTo } from "../db/schema.js";
import { registerErrorNormalizer } from "../middleware/error-normalizer.js";
import { apiLoggerOptions } from "../observability/health-redaction.js";
import { buildSentryOptions } from "../observability/sentry.js";
import { payToRoutes } from "../routes/pay-to.js";
import { formatVenueDay } from "../utils/venue-day.js";
import { sqlStateOf } from "../utils/sql-state.js";
import { PRICE } from "./helpers/agreed-payments.js";
import { ConfirmRuleBench, HOLD_DAY, type Place, type Reply } from "./helpers/confirm-rule-db.js";
import { paymentsTestUrl } from "./helpers/payments-db.js";

// ---------------------------------------------------------------------------
// Where the venue's clients pay by bank transfer (T-NNN), through the real
// routes on migrated PostgreSQL. Who may change it, by the role they have at
// the press; that every change is told or not made; where the numbers never
// go; who among clients reads them, and when nobody does; and what the table
// holds by itself, whichever code writes. Every account here is made up.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";

type Details = Pick<SaveVenuePayTo, "accountName" | "sortCode" | "accountNumber">;
const RIVERBANK: Details = { accountName: "Riverbank Rooms Ltd", sortCode: "12-34-56", accountNumber: "12345678" };
const KEPT: ClientPayTo = { accountName: "Riverbank Rooms Ltd", sortCode: "123456", accountNumber: "12345678" };
/** Another account of the same venue. */
const SECOND: Details = { accountName: "Riverbank Rooms Clients", sortCode: "12-34-56", accountNumber: "12345670" };
const SECOND_KEPT: ClientPayTo = { accountName: "Riverbank Rooms Clients", sortCode: "123456", accountNumber: "12345670" };
const NO_DETAILS: Details = { accountName: null, sortCode: null, accountNumber: null };
const NOTHING: VenuePayTo = { payTo: null, revision: 0, updatedAt: null, updatedBy: null, testVenue: false };
/** Any of it, however it is written. */
const NUMBERS = /12-?34-?56|1234567/u;

interface Told { readonly title: string; readonly body: string; readonly severity: string; readonly role: string; readonly to: string | null; readonly path: string | null; readonly read: boolean }

describe.skipIf(paymentsTestUrl === undefined)("where the venue's clients pay, through its routes on migrated PostgreSQL", () => {
  let bench: ConfirmRuleBench;
  beforeAll(async () => { bench = await ConfirmRuleBench.open("pay_to"); }, 180_000);
  afterAll(async () => { await bench?.close(); });

  const url = (venueId: string): string => `/venues/${venueId}/pay-to`;
  const read = (p: Place, headers = p.staff): Promise<Reply<VenuePayTo>> => bench.call("GET", url(p.venueId), headers);
  const save = (p: Place, details: Details, revision = 0, headers = p.admin): Promise<Reply<VenuePayTo>> => bench.call("PUT", url(p.venueId), headers, { ...details, revision });
  const traces = async (p: Place) => (await bench.pool.query<{ actor: string; summary: string; metadata: Record<string, unknown> }>(
    `SELECT actor_user_id AS actor, summary, metadata FROM general_audit_log
     WHERE action = 'venue_pay_to.changed' AND target_type = 'venue' AND target_id = $1 ORDER BY created_at, id`, [p.venueId])).rows;
  const told = async (p: Place): Promise<readonly Told[]> => (await bench.pool.query<Told>(
    `SELECT title, body, severity, audience_role AS role, recipient_user_id AS to, action_path AS path,
            EXISTS (SELECT 1 FROM event_plan_notification_reads r WHERE r.notification_id = n.id) AS read
     FROM event_plan_notifications n WHERE venue_id = $1 AND title LIKE '%bank details%' ORDER BY created_at, audience_role`, [p.venueId])).rows;

  describe("who changes it, and who is told", () => {
    it("is nothing until an administrator gives it, and then says who did and when; every change is told to the administrators and managers, without a number", async () => {
      const p = await bench.place();
      expect((await read(p)).body.data).toEqual(NOTHING);
      const made = await save(p, RIVERBANK);
      expect(made.status, made.text).toBe(200);
      expect(made.body.data).toEqual({ payTo: KEPT, revision: 1, updatedBy: "Isla Admin", updatedAt: expect.any(String), testVenue: false });
      expect(Math.abs(Date.parse(made.body.data?.updatedAt ?? "") - Date.now())).toBeLessThan(60_000);
      expect((await read(p, p.sales)).body.data).toEqual(made.body.data);
      expect((await save(p, SECOND, 1)).body.data).toMatchObject({ payTo: SECOND_KEPT, revision: 2 });
      expect((await save(p, NO_DETAILS, 2)).body.data).toMatchObject({ payTo: null, revision: 3, updatedBy: "Isla Admin" });

      const notices = await told(p);
      expect(notices.map(({ title, role }) => [title, role])).toEqual([
        ["The venue's bank details were given", "admin"], ["The venue's bank details were given", "manager"],
        ["The venue's bank details were changed", "admin"], ["The venue's bank details were changed", "manager"],
        ["The venue's bank details were taken away", "admin"], ["The venue's bank details were taken away", "manager"],
      ]);
      // Whoever made it finds it unread as well: it is news to them if they did not.
      for (const one of notices) {
        expect(one).toMatchObject({ severity: "urgent", to: null, path: "/dashboard?view=settings#bank-transfers", read: false });
        expect(one.body).toMatch(/^The venue's bank details for its clients were (given|changed|taken away) by Isla Admin at [0-9]{2}:[0-9]{2} on /u);
        expect(one.body).toContain(formatVenueDay(new Date(), "Europe/London"));
        expect(one.body).toContain("If that was not meant, tell Isla Admin now. An administrator can put them right in Venue settings.");
        expect(`${one.title} ${one.body}`).not.toMatch(NUMBERS);
        expect(one.body).not.toContain("Riverbank");
      }
      expect(notices.map(({ body }) => body.includes("Clients read none now."))).toEqual([false, false, false, false, true, true]);
      const left = await traces(p);
      expect(left.map(({ actor, metadata }) => [actor, metadata])).toEqual(["given", "changed", "taken away"].map((became, at) => [p.ids.admin, { venueId: p.venueId, became, revision: at + 1 }]));
      expect(JSON.stringify(left)).not.toMatch(/Riverbank|12-?34-?56|1234567/u);
    });

    it("is changed by the venue's administrators alone, read by whoever writes its quotes, and told to nobody else", async () => {
      const p = await bench.place();
      const kept = await save(p, RIVERBANK);
      const client = { authorization: p.staff["authorization"]?.replace('"role":"staff"', '"role":"client"') ?? "" };
      const everyone = {
        admin: [p.admin, 200, 200], manager: [p.manager, 200, 403], sales: [p.sales, 200, 403], staff: [p.staff, 200, 403],
        "a platform administrator": [p.platformAdmin, 200, 403], hallkeeper: [p.hallkeeper, 403, 403], "a client with an account here": [client, 403, 403],
        "another venue's administrator": [p.otherAdmin, 404, 404], "another venue's staff": [p.otherStaff, 404, 404], nobody: [{}, 401, 401],
      } as const;
      for (const [who, [headers, reads, saves]] of Object.entries(everyone)) {
        // The administrator's own is the same details again, which changes nothing.
        const [seen, saved] = [await read(p, headers), await save(p, who === "admin" ? RIVERBANK : SECOND, 1, headers)];
        expect([who, seen.status, saved.status]).toEqual([who, reads, saves]);
        for (const answer of [seen, saved]) if (answer.status !== 200) expect([who, /Riverbank|123/u.test(answer.text)]).toEqual([who, false]);
        if (reads === 404) expect([seen.body.code, saved.body.code]).toEqual(["VENUE_NOT_FOUND", "VENUE_NOT_FOUND"]);
        if (saves === 403) expect(saved.body.code).toBe("FORBIDDEN");
      }
      expect((await read(p)).body.data).toEqual(kept.body.data);
      expect((await bench.call("GET", url(p.otherVenueId), p.otherAdmin)).body.data).toEqual(NOTHING);
      expect([(await traces(p)).length, (await told(p)).length]).toEqual([1, 2]);
    });

    it.each([
      ["is a manager now", "UPDATE users SET role = 'manager' WHERE id = $1"],
      ["is at no venue now", "UPDATE users SET venue_id = NULL WHERE id = $1"],
      ["has no account any more", "DELETE FROM users WHERE id = $1"],
    ])("goes by the role somebody has at the press, not by the one their page was opened with: one who %s changes nothing", async (_who, statement) => {
      const p = await bench.place();
      await bench.pool.query(statement, [p.ids.admin]);
      expect(await save(p, RIVERBANK)).toMatchObject({ status: 403, body: { code: "FORBIDDEN" } });
      expect((await read(p)).body.data).toEqual(NOTHING);
      expect([await told(p), await traces(p)]).toEqual([[], []]);
    });

    it("goes by it also where the role is being taken away as they press, and where they wait for a colleague's change meanwhile", async () => {
      const p = await bench.place();
      const early = await bench.asItLands((theirs) => theirs.query("UPDATE users SET role = 'manager' WHERE id = $1", [p.ids.admin]), () => save(p, RIVERBANK));
      expect([early.waited, early.answer.status]).toEqual([true, 403]);

      const q = await bench.place();
      await save(q, RIVERBANK);
      const late = await meanwhile(
        (theirs) => theirs.query("UPDATE venue_pay_to SET revision = revision WHERE venue_id = $1", [q.venueId]),
        () => save(q, SECOND, 1),
        () => bench.pool.query("UPDATE users SET role = 'manager' WHERE id = $1", [q.ids.admin]),
      );
      expect(late.status).toBe(403);
      expect((await read(q)).body.data).toMatchObject({ payTo: KEPT, revision: 1 });
      expect([(await told(p)).length, (await told(q)).length]).toEqual([0, 2]);
    });

    it("is not changed at all where the administrators and managers cannot be told", async () => {
      const p = await bench.place();
      await save(p, RIVERBANK);
      const mend = await breaks("event_plan_notifications", p.venueId, "RAISE EXCEPTION 'no notice is kept'");
      try {
        for (const details of [SECOND, NO_DETAILS]) expect((await save(p, details, 1)).status).toBe(500);
      } finally { await mend(); }
      expect((await read(p)).body.data).toMatchObject({ payTo: KEPT, revision: 1 });
      expect([(await told(p)).length, (await traces(p)).length]).toEqual([2, 1]);
      expect((await save(p, SECOND, 1)).body.data).toMatchObject({ payTo: SECOND_KEPT, revision: 2 });
    });

    it("tells nobody of a change that was not stored after all", async () => {
      const p = await bench.place();
      const mend = await breaks("general_audit_log", p.venueId, "RAISE EXCEPTION 'no trace is kept'", "target_id");
      try { expect((await save(p, RIVERBANK)).status).toBe(500); } finally { await mend(); }
      expect((await read(p)).body.data).toEqual(NOTHING);
      expect([(await told(p)).length, (await traces(p)).length]).toEqual([0, 0]);
    });
  });

  /** Makes this venue's writes to a table fail; the answer mends it. */
  async function breaks(table: string, venueId: string, how: string, whose = "venue_id"): Promise<() => Promise<void>> {
    const name = `pay_to_test_${randomUUID().replaceAll("-", "").slice(0, 20)}`;
    await bench.pool.query(`CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.${whose}::text = '${venueId}' THEN ${how}; END IF; RETURN NEW; END $$`);
    await bench.pool.query(`CREATE TRIGGER ${name} BEFORE INSERT OR UPDATE ON ${table} FOR EACH ROW EXECUTE FUNCTION ${name}()`);
    return async () => {
      await bench.pool.query(`DROP TRIGGER ${name} ON ${table}`);
      await bench.pool.query(`DROP FUNCTION ${name}()`);
    };
  }

  /** While a colleague's own statement is not yet stored: `mine` begins and waits behind it, `then` happens, and theirs stands. */
  async function meanwhile<T>(theirStatement: (theirs: PoolClient) => Promise<unknown>, mine: () => Promise<T>, then: () => Promise<unknown> = () => Promise.resolve()): Promise<T> {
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
      await then();
      await theirs.query("COMMIT");
      return await going;
    } finally {
      await theirs.query("ROLLBACK").catch(() => undefined);
      theirs.release();
    }
  }

  describe("where the numbers never go", () => {
    /** The API as it runs live, to its last log line and its last report of an error. */
    async function live(): Promise<{ readonly server: FastifyInstance; readonly lines: string[]; readonly reports: string[] }> {
      const lines: string[] = [];
      const reports: string[] = [];
      const logger = apiLoggerOptions("production", { write: (line: string) => { lines.push(line); } });
      if (logger === false) throw new Error("production must log");
      const server = Fastify({ logger });
      const { beforeSend } = buildSentryOptions({ SENTRY_DSN: "https://public@sentry.invalid/1", SENTRY_ENVIRONMENT: "production", NODE_ENV: "production", SENTRY_TRACES_SAMPLE_RATE: 0 });
      registerErrorNormalizer(server, { onServerError: (error) => {
        const chain: { type: string; value: string }[] = [];
        for (let one: unknown = error; one instanceof Error; one = one.cause) chain.push({ type: one.name, value: `${one.message}\n${one.stack ?? ""}` });
        reports.push(JSON.stringify(beforeSend?.({ type: undefined, exception: { values: chain } }, { originalException: error })));
      } });
      await server.register(payToRoutes, { db: bench.db, prefix: "/venues/:venueId/pay-to" });
      await server.ready();
      return { server, lines, reports };
    }

    it("leaves nothing of them in the log, the error report or the answer of a save that was refused, or that failed", async () => {
      const p = await bench.place();
      const { server, lines, reports } = await live();
      const send = (payload: unknown, headers = p.admin) => server.inject({ method: "PUT", url: url(p.venueId), headers: { ...headers, "content-type": "application/json" }, payload: typeof payload === "string" ? payload : JSON.stringify(payload) });
      try {
        const refused = [
          await send({ ...RIVERBANK, accountNumber: "1234567", revision: 0 }), await send({ ...RIVERBANK, sortCode: "12-34-5", revision: 0 }),
          await send({ ...RIVERBANK, revision: 0, reference: "12345678" }), await send({ ...RIVERBANK, revision: 0 }, p.manager),
          // Cut off on its way: what is wrong with it is said without quoting it.
          await send('{"accountNumber":"12345678","sortCode":"123456","accountName":"Riverbank Rooms Ltd"'), await send('12345678 123456'),
        ];
        expect(refused.map(({ statusCode }) => statusCode)).toEqual([400, 400, 400, 403, 400, 400]);
        // The notice fails; and the row itself does, whose values PostgreSQL would quote.
        const failed = [];
        for (const [table, how] of [["event_plan_notifications", "RAISE EXCEPTION 'no notice is kept'"], ["venue_pay_to", "NEW.revision := 0"]] as const) {
          const mend = await breaks(table, p.venueId, how);
          try { failed.push(await send({ ...RIVERBANK, revision: 0 })); } finally { await mend(); }
        }
        expect(failed.map(({ statusCode }) => statusCode)).toEqual([500, 500]);
        expect([lines.filter((line) => line.includes("request completed")).length, lines.filter((line) => line.includes("venue_pay_to_revision_check")).length > 0, reports.length]).toEqual([8, true, 2]);
        const said = [...lines, ...reports, ...[...refused, ...failed].map(({ body }) => body.replaceAll("like 12-34-56.", ""))];
        expect(said.filter((one) => NUMBERS.test(one) || one.includes("Riverbank"))).toEqual([]);
        expect((await read(p)).body.data).toEqual(NOTHING);
        // And of one that was kept.
        lines.length = 0;
        expect((await send({ ...RIVERBANK, revision: 0 })).statusCode).toBe(200);
        expect(lines.length).toBeGreaterThan(0);
        expect(lines.filter((one) => NUMBERS.test(one) || one.includes("Riverbank"))).toEqual([]);
      } finally { await server.close(); }
    });
  });

  describe("a save", () => {
    it("is refused in the words said at the field, and changes nothing", async () => {
      const p = await bench.place();
      const words = async (over: object): Promise<unknown> => {
        const answer = await bench.call("PUT", url(p.venueId), p.admin, { ...RIVERBANK, revision: 0, ...over });
        expect([over, answer.status, answer.body.code]).toEqual([over, 400, "VALIDATION_ERROR"]);
        return (answer.body.details as { path: string[]; message: string }[]).map(({ path, message }) => [path[0], message]);
      };
      const NUMBER = ["accountNumber", "An account number is eight digits. Put a nought in front of seven."];
      expect(await words({ accountNumber: "1234567" })).toEqual([NUMBER]);
      expect(await words({ sortCode: "12-34-5" })).toEqual([["sortCode", "A sort code is six digits, like 12-34-56."]]);
      expect(await words({ accountName: "  " })).toEqual([["accountName", "Give the name on the account."]]);
      expect(await words({ accountNumber: null })).toEqual([NUMBER]);
      for (const over of [{ revision: undefined }, { revision: -1 }, { iban: "made up" }, { accountName: undefined }]) await words(over);
      expect((await bench.call("PUT", url(p.venueId), p.admin)).status).toBe(400);
      expect((await read(p)).body.data).toEqual(NOTHING);
      expect([await told(p), await traces(p)]).toEqual([[], []]);
    });

    it("answers for a venue that is there and an address that is one, and is kept by nobody on the way", async () => {
      const p = await bench.place();
      for (const method of ["GET", "PUT"] as const) {
        expect((await bench.call(method, url("nowhere"), p.admin, method === "PUT" ? { ...RIVERBANK, revision: 0 } : undefined)).status).toBe(400);
      }
      for (const answer of [
        await bench.server.inject({ method: "GET", url: url(p.venueId), headers: p.staff }),
        await bench.server.inject({ method: "PUT", url: url(p.venueId), headers: p.admin, payload: { ...RIVERBANK, revision: 0 } }),
      ]) expect([answer.statusCode, answer.headers["cache-control"]]).toEqual([200, "private, no-store"]);
      await bench.pool.query("UPDATE venues SET deleted_at = now() WHERE id = $1", [p.venueId]);
      expect(await save(p, SECOND, 1)).toMatchObject({ status: 404, body: { code: "VENUE_NOT_FOUND" } });
      expect(await read(p, p.platformAdmin)).toMatchObject({ status: 404 });
    });

    it("made over details that were changed meanwhile is refused, with the ones that stand, and told to nobody", async () => {
      const p = await bench.place();
      expect(await save(p, RIVERBANK, 3)).toMatchObject({ status: 409, body: { code: "PAY_TO_CHANGED", details: NOTHING } });
      await save(p, RIVERBANK);
      for (const revision of [0, 2, 9]) {
        for (const details of [SECOND, NO_DETAILS]) {
          const late = await save(p, details, revision);
          expect([revision, late.status, late.body.code]).toEqual([revision, 409, "PAY_TO_CHANGED"]);
          expect(late.body.details).toMatchObject({ payTo: KEPT, revision: 1, updatedBy: "Isla Admin" });
        }
      }
      expect([(await traces(p)).length, (await told(p)).length]).toEqual([1, 2]);
    });

    it("is told once when the same save comes again after its answer was lost, and nothing is told of nothing", async () => {
      const p = await bench.place();
      expect((await save(p, NO_DETAILS)).body.data).toEqual(NOTHING);
      const first = await save(p, RIVERBANK);
      expect(await save(p, { ...RIVERBANK, sortCode: "123456" })).toMatchObject({ status: 200, body: { data: first.body.data } });
      const second = await save(p, SECOND, 1);
      expect(await save(p, SECOND, 1)).toMatchObject({ status: 200, body: { data: second.body.data } });
      expect(second.body.data).toMatchObject({ revision: 2 });
      // One figure of one of the three is another account.
      expect((await save(p, { ...SECOND, accountNumber: "12345679" }, 2)).body.data).toMatchObject({ revision: 3 });
      expect((await save(p, { ...SECOND, accountNumber: "12345679", sortCode: "12-34-57" }, 3)).body.data).toMatchObject({ revision: 4 });
      expect((await save(p, { ...SECOND, accountNumber: "12345679", sortCode: "12-34-57", accountName: "Riverbank" }, 4)).body.data).toMatchObject({ revision: 5 });
      expect([(await traces(p)).length, (await told(p)).length]).toEqual([5, 10]);
    });

    it("keeps the first of two made at once, first ones and later ones, and tells the other what stands", async () => {
      const p = await bench.place();
      const first = await meanwhile((theirs) => theirs.query(
        "INSERT INTO venue_pay_to (venue_id, account_name, sort_code, account_number, updated_by) VALUES ($1, 'Riverbank Rooms Clients', '123456', '12345670', $2)", [p.venueId, p.ids.admin]), () => save(p, RIVERBANK));
      expect(first).toMatchObject({ status: 409, body: { code: "PAY_TO_CHANGED", details: { payTo: SECOND_KEPT, revision: 1 } } });
      const later = await meanwhile((theirs) => theirs.query("UPDATE venue_pay_to SET account_name = NULL, sort_code = NULL, account_number = NULL, revision = 2 WHERE venue_id = $1", [p.venueId]), () => save(p, RIVERBANK, 1));
      expect(later).toMatchObject({ status: 409, body: { details: { payTo: null, revision: 2 } } });
      // The same details at once are one save.
      const once = await meanwhile((theirs) => theirs.query("UPDATE venue_pay_to SET account_name = $2, sort_code = '123456', account_number = '12345678', revision = 3 WHERE venue_id = $1", [p.venueId, KEPT.accountName]), () => save(p, RIVERBANK, 2));
      expect(once).toMatchObject({ status: 200, body: { data: { payTo: KEPT, revision: 3 } } });
      expect([await traces(p), await told(p)]).toEqual([[], []]);
    });

    it("says that a former colleague made it once that person has no account", async () => {
      const p = await bench.place();
      await save(p, RIVERBANK);
      await bench.pool.query("DELETE FROM general_audit_log WHERE actor_user_id = $1", [p.ids.admin]);
      await bench.pool.query("DELETE FROM users WHERE id = $1", [p.ids.admin]);
      expect((await read(p)).body.data).toMatchObject({ payTo: KEPT, updatedBy: "a former colleague" });
    });
  });

  describe("what a client reads on their link", () => {
    function inTwo(eventDate: string): Schedule {
      const made = scheduleOf([{ share: { of: "percent", basisPoints: 2_500 }, due: { on: "acceptance" } }, { share: { of: "rest" }, due: { on: "before_event", days: 14 } }], PRICE.totalMinor, eventDate, "2026-12-01");
      if (!made.ok) throw new Error(made.refusal);
      return { parts: made.parts };
    }
    /** A proposal sent with these payments, at a venue that has given its details. */
    async function sent(options: { readonly schedule?: Schedule | null; readonly testMailTo?: string; readonly details?: Details | null } = {}): Promise<Place> {
      const { schedule = inTwo(HOLD_DAY), details = RIVERBANK, ...venue } = options;
      const p = await bench.place({ status: "sent", quote: PRICE, eventDate: HOLD_DAY, ...venue });
      if (schedule !== null) {
        const payload = { ...p.payload, schedule };
        await bench.pool.query("UPDATE proposal_versions SET payload = $2, source_hash = $3 WHERE proposal_id = $1", [p.proposalId, JSON.stringify(payload), proposalVersionPayloadDigest(payload)]);
      }
      await bench.pool.query("UPDATE enquiries SET preferred_date = $2 WHERE id = $1", [p.enquiryId, HOLD_DAY]);
      if (details !== null) await bench.must(save(p, details));
      return p;
    }
    async function agreed(options: Parameters<typeof sent>[0] = {}): Promise<Place> {
      const p = await sent(options);
      await bench.must(bench.call("POST", `/proposal-share/${p.token}/approve`, {}, { version: 1, authorName: "Ada Client", ...(options?.schedule === null ? {} : { scheduleShown: true }) }));
      return p;
    }
    const theirs = (p: Place): Promise<Reply<ClientPayments>> => bench.call("GET", `/proposal-share/${p.token}/payments`);
    /** What there is of it in an answer: the details, or that there is no key at all. */
    const payToIn = async (p: Place): Promise<unknown> => {
      const answer = await bench.must(theirs(p));
      expect(answer.schedule === undefined).toBe(false);
      return "payTo" in answer ? answer.payTo : "no key";
    };

    it("is where to pay, once they have accepted payments: the three details and nothing of who gave them", async () => {
      const p = await agreed();
      expect(await payToIn(p)).toEqual(KEPT);
      const answer = await bench.server.inject({ method: "GET", url: `/proposal-share/${p.token}/payments` });
      expect(answer.headers["cache-control"]).toBe("private, no-store");
      expect(answer.body).not.toMatch(/Isla|updatedBy|revision/u);
      // The next read has what holds then.
      await save(p, SECOND, 1);
      expect(await payToIn(p)).toEqual(SECOND_KEPT);
      await save(p, NO_DETAILS, 2);
      expect(await payToIn(p)).toBe("no key");
    });

    it("has nothing of it on an open proposal, on any of its answers, or on a link that is not one", async () => {
      const p = await sent();
      expect((await theirs(p)).status).toBe(404);
      for (const path of ["", "/payments", "/deposit", "/contract"]) expect([path, NUMBERS.test((await bench.call("GET", `/proposal-share/${p.token}${path}`)).text)]).toEqual([path, false]);
      expect(await bench.call("GET", `/proposal-share/${"x".repeat(43)}/payments`)).toMatchObject({ status: 404 });
    });

    it("has no key of it where no payments were agreed, or the venue has not said", async () => {
      const none = await bench.must(theirs(await agreed({ schedule: null })));
      expect(["schedule" in none, "payTo" in none]).toEqual([false, false]);
      expect(await payToIn(await agreed({ details: null }))).toBe("no key");
    });

    it("has it while a penny is due, and no key once all of it is on record", async () => {
      const p = await agreed();
      await bench.record(p, null, PRICE.totalMinor - 1);
      expect(await payToIn(p)).toEqual(KEPT);
      await bench.record(p, null, 1);
      expect(await payToIn(p)).toBe("no key");
    });

    it.each(["cancelled", "lost"])("has no key once the event is %s", async (status) => {
      const p = await agreed();
      expect(await payToIn(p)).toEqual(KEPT);
      await bench.pool.query("UPDATE events SET status = $2 WHERE id = $1", [p.proposalEventId, status]);
      expect(await payToIn(p)).toBe("no key");
    });

    it("has no key at a test venue, which takes no money, whatever is given there; its settings are told so", async () => {
      const p = await agreed({ testMailTo: "checks@example.test" });
      expect((await read(p)).body.data).toMatchObject({ payTo: KEPT, testVenue: true });
      expect(await payToIn(p)).toBe("no key");
    });

    it("has no key where only another venue has given details, and none is in the office's own answer of the payments", async () => {
      const p = await agreed({ details: null });
      await bench.pool.query("INSERT INTO venue_pay_to (venue_id, account_name, sort_code, account_number, updated_by) VALUES ($1, 'Elsewhere', '123456', '12345670', $2)", [p.otherVenueId, randomUUID()]);
      expect(await payToIn(p)).toBe("no key");
      expect((await bench.call("GET", `/proposals/${(await agreed()).proposalId}/payments`, p.platformAdmin)).text).not.toMatch(NUMBERS);
    });
  });

  describe("the table by itself", () => {
    const write = (p: Place, name: string | null, sortCode: string | null, number: string | null, revision = 1): Promise<QueryResult> =>
      bench.pool.query("INSERT INTO venue_pay_to (venue_id, account_name, sort_code, account_number, revision, updated_by) VALUES ($1, $2, $3, $4, $5, $6)", [p.venueId, name, sortCode, number, revision, p.ids.admin]);
    async function refusal(work: Promise<QueryResult>): Promise<string | null> {
      try {
        await work;
        return null;
      } catch (error) {
        return error instanceof Error && "constraint" in error && typeof error.constraint === "string" ? error.constraint : String(sqlStateOf(error));
      }
    }

    it("has the columns the code reads, with their types and which of them can be empty", async () => {
      const { rows } = await bench.pool.query<{ name: string; type: string; empty: boolean }>(
        `SELECT attname AS name, format_type(atttypid, atttypmod) AS type, NOT attnotnull AS empty
         FROM pg_attribute WHERE attrelid = 'venue_pay_to'::regclass AND attnum > 0 AND NOT attisdropped ORDER BY attnum`);
      expect(rows.map(({ name, type, empty }) => ({ name, type: type.replace("character varying", "varchar"), empty })))
        .toEqual(getTableConfig(venuePayTo).columns.map((column) => ({ name: column.name, type: column.getSQLType(), empty: !column.notNull })));
    });

    it("holds all three details or none, a name with something in it, six digits and eight", async () => {
      const p = await bench.place();
      const whole = "venue_pay_to_whole_check";
      for (const [name, sortCode, number, by] of [
        ["Riverbank", "123456", null, whole], ["Riverbank", null, "12345678", whole], [null, "123456", "12345678", whole], ["Riverbank", null, null, whole], [null, null, "12345678", whole],
        [" \t", "123456", "12345678", "venue_pay_to_name_check"], ["", "123456", "12345678", "venue_pay_to_name_check"],
        ["Riverbank", "12345", "12345678", "venue_pay_to_sort_code_check"], ["Riverbank", "12345a", "12345678", "venue_pay_to_sort_code_check"], ["Riverbank", "", "12345678", "venue_pay_to_sort_code_check"],
        ["Riverbank", "123456", "1234567", "venue_pay_to_account_number_check"], ["Riverbank", "123456", "1234567x", "venue_pay_to_account_number_check"], ["Riverbank", "123456", "", "venue_pay_to_account_number_check"],
        ["Riverbank", "123456", "123456\n8", "venue_pay_to_account_number_check"], ["Riverbank", "123456", "123456789", "22001"],
      ] as const) expect([name, sortCode, number, await refusal(write(p, name, sortCode, number))]).toEqual([name, sortCode, number, by]);
      expect(await refusal(write(p, "Riverbank", "123456", "12345678", 0))).toBe("venue_pay_to_revision_check");
      expect(await refusal(write(p, "Riverbank", "001234", "00000001"))).toBeNull();
      expect(await refusal(write(p, null, null, null))).toBe("venue_pay_to_pkey");
      expect(await refusal(write(await bench.place(), null, null, null))).toBeNull();
    });

    it("goes with its venue", async () => {
      const { rows } = await bench.pool.query<{ rule: string }>("SELECT confdeltype AS rule FROM pg_constraint WHERE conrelid = 'venue_pay_to'::regclass AND contype = 'f'");
      expect(rows).toEqual([{ rule: "c" }]);
    });
  });
});
