import { randomUUID } from "node:crypto";
import { getTableConfig } from "drizzle-orm/pg-core";
import Fastify, { type FastifyInstance } from "fastify";
import type { PoolClient, QueryResult } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SaveVenuePayToSchema, proposalVersionPayloadDigest, scheduleOf,
  type ClientPayments, type ClientPayTo, type EarlierPayTo, type SaveVenuePayTo, type Schedule, type VenuePayTo,
} from "@omnitwin/types";
import { venuePayTo, venuePayToRevisions } from "../db/schema.js";
import { registerErrorNormalizer } from "../middleware/error-normalizer.js";
import { subscribe, type EventPayload } from "../observability/event-bus.js";
import { apiLoggerOptions } from "../observability/health-redaction.js";
import { buildSentryOptions } from "../observability/sentry.js";
import { payToRoutes } from "../routes/pay-to.js";
import { formatVenueDay } from "../utils/venue-day.js";
import { sqlStateOf } from "../utils/sql-state.js";
import { PRICE } from "./helpers/agreed-payments.js";
import { ConfirmRuleBench, HOLD_DAY, type Place, type Reply } from "./helpers/confirm-rule-db.js";
import { addColleague, paymentsTestUrl } from "./helpers/payments-db.js";

interface Letter { readonly to: string; readonly subject: string; readonly html: string }
interface Taken { readonly data: { readonly id: string } | null; readonly error: { readonly statusCode: number; readonly name: string; readonly message: string } | null }
const provider = vi.hoisted(() => ({ send: vi.fn<(letter: { readonly to: string; readonly subject: string; readonly html: string }) => Promise<unknown>>() }));
vi.mock("resend", () => ({ Resend: class { readonly emails = { send: provider.send }; } }));

// ---------------------------------------------------------------------------
// Where the venue's clients pay by bank transfer (T-NNN), through the real
// routes on migrated PostgreSQL. Who may change it, by the role they have at
// the press; that every change is told or not made; the emails and the open
// pages it is told to once it is kept; what stood there before; where the
// numbers never go; who among clients reads them, and when nobody does; and
// what the tables hold by themselves, whichever code writes. Every account here
// is made up, and the email service is a stand-in.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
process.env["RESEND_API_KEY"] = "re_test_key";
process.env["FRONTEND_URL"] = "https://venviewer.test";

type Details = Pick<SaveVenuePayTo, "accountName" | "sortCode" | "accountNumber">;
const RIVERBANK: Details = { accountName: "Riverbank Rooms Ltd", sortCode: "12-34-56", accountNumber: "12345678" };
const KEPT: ClientPayTo = { accountName: "Riverbank Rooms Ltd", sortCode: "123456", accountNumber: "12345678" };
/** Another account of the same venue. */
const SECOND: Details = { accountName: "Riverbank Rooms Clients", sortCode: "12-34-56", accountNumber: "12345670" };
const SECOND_KEPT: ClientPayTo = { accountName: "Riverbank Rooms Clients", sortCode: "123456", accountNumber: "12345670" };
const NO_DETAILS: Details = { accountName: null, sortCode: null, accountNumber: null };
const ALL_WENT = { notSent: [], going: [], unknown: [] };
const NOTHING: VenuePayTo = { payTo: null, revision: 0, updatedAt: null, updatedBy: null, testVenue: false };
/** Any of it, however it is written. */
const NUMBERS = /12-?34-?56|1234567/u;

interface Told { readonly title: string; readonly body: string; readonly severity: string; readonly role: string; readonly to: string | null; readonly path: string | null; readonly read: boolean }

describe.skipIf(paymentsTestUrl === undefined)("where the venue's clients pay, through its routes on migrated PostgreSQL", () => {
  let bench: ConfirmRuleBench;
  beforeAll(async () => { bench = await ConfirmRuleBench.open("pay_to"); }, 180_000);
  afterAll(async () => { await bench?.close(); });

  /** What the email service was handed. */
  const letters: Letter[] = [];
  const takes = (letter: Letter): Promise<Taken> => { letters.push(letter); return Promise.resolve({ data: { id: randomUUID() }, error: null }); };
  beforeEach(() => { letters.length = 0; provider.send.mockReset(); provider.send.mockImplementation(takes); });
  const lettersAt = (p: Place): readonly Letter[] => letters.filter(({ to }) => Object.values(p.ids).some((id) => to === `${id}@example.test`));
  /** Every notice announced to open pages while `work` runs, each with whether another connection found it stored then. */
  async function announced(p: Place, work: () => Promise<unknown>): Promise<readonly (EventPayload<"notification.created"> & { readonly stored: boolean })[]> {
    const heard: Promise<EventPayload<"notification.created"> & { readonly stored: boolean }>[] = [];
    const stop = subscribe("notification.created", { name: "an open page", handle: (news) => {
      if (news.venueId !== p.venueId) return;
      heard.push(bench.pool.query("SELECT 1 FROM event_plan_notifications WHERE id = ANY($1::uuid[])", [news.notificationIds])
        .then(({ rowCount }) => ({ ...news, stored: rowCount === news.notificationIds.length && rowCount > 0 })));
    } });
    try { await work(); return await Promise.all(heard); } finally { stop(); }
  }
  const earlier = (p: Place, headers = p.admin): Promise<Reply<EarlierPayTo>> => bench.call("GET", `${url(p.venueId)}/earlier`, headers);
  /** What is on record of a venue's changes, the oldest first. */
  const record = async (p: Place) => (await bench.pool.query<{ revision: number; name: string | null; code: string | null; number: string | null; by: string; same: boolean }>(
    `SELECT r.revision, r.account_name AS name, r.sort_code AS code, r.account_number AS number, r.changed_by AS by,
            coalesce((SELECT p.updated_at = r.changed_at FROM venue_pay_to p WHERE p.venue_id = r.venue_id AND p.revision = r.revision), false) AS same
     FROM venue_pay_to_revisions r WHERE r.venue_id = $1 ORDER BY r.revision`, [p.venueId])).rows;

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
      expect(made.body.data).toEqual({ payTo: KEPT, revision: 1, updatedBy: "Isla Admin", updatedAt: expect.any(String), testVenue: false, emails: ALL_WENT });
      expect(Math.abs(Date.parse(made.body.data?.updatedAt ?? "") - Date.now())).toBeLessThan(60_000);
      const { emails: _emails, ...standing } = made.body.data ?? NOTHING;
      expect((await read(p, p.sales)).body.data).toEqual(standing);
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
        expect(one.body.startsWith("The venue's bank details for its clients were ")).toBe(true);
        expect(one.body).toMatch(new RegExp(`were (given|changed|taken away) by Isla Admin \\(${p.ids.admin}@example\\.test\\) at [0-9]{2}:[0-9]{2} on `, "u"));
        expect(one.body).toContain(formatVenueDay(new Date(), "Europe/London"));
        expect(`${one.title} ${one.body}`).not.toMatch(NUMBERS);
        expect(one.body).not.toContain("Riverbank");
      }
      expect(notices.map(({ body }) => body.split(/(?<=2[0-9]{3}\.) /u)[1])).toEqual([
        ...Array.from({ length: 4 }, () => "Open Venue settings and compare the account with a bank statement."),
        ...Array.from({ length: 2 }, () => "Clients read none now. Open Venue settings and see that this is right."),
      ]);
      const left = await traces(p);
      // In the order of their names.
      expect(left.map(({ actor, metadata }) => [actor, metadata])).toEqual(["given", "changed", "taken away"].map((became, at) => [p.ids.admin, { venueId: p.venueId, became, revision: at + 1, emailTo: [p.ids.admin, p.ids.manager] }]));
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
      expect((await read(p, p.admin)).body.data).toEqual(kept.body.data);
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
      expect([(await told(p)).length, (await traces(p)).length, (await record(p)).length]).toEqual([2, 1, 1]);
      expect((await save(p, SECOND, 1)).body.data).toMatchObject({ payTo: SECOND_KEPT, revision: 2 });
    });

    it.each([["the audit log", "general_audit_log", "target_id"], ["the record of what stood there", "venue_pay_to_revisions", "venue_id"]])(
      "tells nobody of a change that was not stored after all, because %s failed: no notice, no open page, no email", async (_what, table, whose) => {
        const p = await bench.place();
        const mend = await breaks(table, p.venueId, "RAISE EXCEPTION 'nothing is kept'", whose);
        const heard = await announced(p, async () => { try { expect((await save(p, RIVERBANK)).status).toBe(500); } finally { await mend(); } });
        expect((await read(p)).body.data).toEqual(NOTHING);
        expect([(await told(p)).length, (await traces(p)).length, (await record(p)).length, heard.length, lettersAt(p).length]).toEqual([0, 0, 0, 0, 0]);
      });
  });

  describe("telling it, once it is kept", () => {
    it("shows the notice at once on the open pages of the administrators and managers, and says nothing there of a save that stored nothing", async () => {
      const p = await bench.place();
      const heard = await announced(p, async () => {
        await bench.must(save(p, RIVERBANK));
        await bench.must(save(p, SECOND, 1));
        await bench.must(save(p, NO_DETAILS, 2));
        // The same again, over older ones, and by somebody who may not.
        expect([(await save(p, NO_DETAILS, 2)).status, (await save(p, RIVERBANK, 1)).status, (await save(p, RIVERBANK, 3, p.manager)).status]).toEqual([200, 409, 403]);
      });
      const { rows } = await bench.pool.query<{ title: string; ids: string[] }>(
        "SELECT title, array_agg(id::text ORDER BY id) AS ids FROM event_plan_notifications WHERE venue_id = $1 AND title LIKE '%bank details%' GROUP BY title, created_at ORDER BY created_at", [p.venueId]);
      expect(heard.map(({ title, notificationIds }) => ({ title, ids: [...notificationIds].sort() }))).toEqual(rows);
      expect(rows.map(({ ids }) => ids.length)).toEqual([2, 2, 2]);
      for (const one of heard) {
        expect(one).toMatchObject({ audienceRoles: ["admin", "manager"], recipientUserIds: [], severity: "urgent", stored: true });
        expect(JSON.stringify(one)).not.toMatch(/Riverbank|12-?34-?56|1234567/u);
      }
    });

    it("sends each administrator and manager an email, whoever made the change among them, with who, when and where to look and never the account", async () => {
      const p = await bench.place();
      const second = await addColleague(bench.pool, p.venueId, "admin", "Second Admin");
      const mail = (id: string): string => `${id}@example.test`;
      expect((await save(p, RIVERBANK)).body.data?.emails).toEqual(ALL_WENT);
      expect(letters.map(({ to }) => to).sort()).toEqual([mail(p.ids.admin), mail(`admin-${second.id}`), mail(p.ids.manager)].sort());
      await save(p, SECOND, 1, second.headers);
      await save(p, NO_DETAILS, 2);
      expect(letters.length).toBe(9);
      const { rows: [venue] } = await bench.pool.query<{ name: string }>("SELECT name FROM venues WHERE id = $1", [p.venueId]);
      for (const [at, became] of (["given", "changed", "taken away"] as const).entries()) {
        const by = at === 1 ? { name: "Second Admin", email: mail(`admin-${second.id}`) } : { name: "Isla Admin", email: mail(p.ids.admin) };
        for (const { to, subject, html } of letters.slice(at * 3, at * 3 + 3)) {
          const words = html.replace(/<style[\s\S]*?<\/style>|<[^>]+>/gu, " ").replace(/\s+/gu, " ").replaceAll("&#x27;", "'");
          expect(subject).toBe(`${venue?.name ?? ""}: the bank details for clients were ${became}`);
          expect(words).toContain(`${by.name}, ${by.email}`);
          expect(words).toMatch(/When [0-9]{2}:[0-9]{2} on /u);
          expect(words).toContain(formatVenueDay(new Date(), "Europe/London"));
          expect(words).toContain(became === "taken away" ? "Open Venue settings and see that this is right." : "Open Venue settings and compare the account with a bank statement.");
          expect([to === by.email, words.includes("This was done with your sign-in. If it was not you, somebody else is using it")]).toEqual([to === by.email, to === by.email]);
          expect([to === by.email, words.includes(`If this surprises you, ring ${by.name} on a number you already know.`)]).toEqual([to === by.email, to !== by.email]);
          expect([...html.matchAll(/href="([^"]+)"/gu)].map(([, href]) => href)).toEqual(["https://venviewer.test/dashboard?view=settings#bank-transfers"]);
          expect(`${subject} ${html}`).not.toMatch(/Riverbank|12-?34-?56|1234567/u);
        }
      }
      // A save that stored nothing sends nothing.
      letters.length = 0;
      await save(p, NO_DETAILS, 2);
      await save(p, RIVERBANK, 1);
      expect(letters).toEqual([]);
    });

    it("sends no email from a test venue, which takes no money, and none to somebody who left as it went", async () => {
      const q = await bench.place({ testMailTo: "checks@example.test" });
      const saved = await save(q, RIVERBANK);
      expect([saved.status, "emails" in (saved.body.data ?? {}), letters.length, (await told(q)).length]).toEqual([200, false, 0, 2]);

      const p = await bench.place();
      const answer = await bench.asItLands((theirs) => theirs.query("UPDATE users SET venue_id = NULL, role = 'client' WHERE id = $1", [p.ids.manager]), () => save(p, RIVERBANK));
      expect(answer.waited).toBe(true);
      expect(lettersAt(p).map(({ to }) => to)).toEqual([`${p.ids.admin}@example.test`]);
      expect(answer.answer.body.data?.emails).toEqual(ALL_WENT);
    });

    it("keeps the change where an email cannot go, and says to the administrators whom it did not reach, for some days", async () => {
      const p = await bench.place();
      provider.send.mockImplementation((letter) => letter.to.startsWith(p.ids.manager)
        ? Promise.resolve({ data: null, error: { statusCode: 422, name: "validation_error", message: "Invalid `to` field." } }) : takes(letter));
      const saved = await save(p, RIVERBANK);
      expect(saved).toMatchObject({ status: 200, body: { data: { payTo: KEPT, revision: 1, emails: { notSent: ["Moira Manager"], going: [], unknown: [] } } } });
      expect((await read(p, p.admin)).body.data).toEqual(saved.body.data);
      // Asked for again after its answer was lost, it says the same.
      expect((await save(p, RIVERBANK)).body.data).toEqual(saved.body.data);
      for (const headers of [p.manager, p.sales, p.staff, p.platformAdmin]) expect("emails" in ((await read(p, headers)).body.data ?? {})).toBe(false);
      await bench.pool.query("UPDATE general_audit_log SET created_at = created_at - interval '6 days' WHERE target_id = $1", [p.venueId]);
      expect((await read(p, p.admin)).body.data?.emails?.notSent).toEqual(["Moira Manager"]);
      await bench.pool.query("UPDATE general_audit_log SET created_at = created_at - interval '2 days' WHERE target_id = $1", [p.venueId]);
      expect("emails" in ((await read(p, p.admin)).body.data ?? {})).toBe(false);
      // The next change has emails of its own.
      provider.send.mockImplementation(takes);
      expect((await save(p, SECOND, 1)).body.data?.emails).toEqual(ALL_WENT);
    });

    it("keeps the change where nothing of the emails can be written down, or read", async () => {
      const p = await bench.place();
      const name = `pay_to_mail_${randomUUID().slice(0, 8)}`;
      await bench.pool.query(`ALTER TABLE email_sends ADD CONSTRAINT "${name}" CHECK (idempotency_key NOT LIKE 'venue-pay-to:${p.venueId}:%')`);
      try {
        const saved = await save(p, RIVERBANK);
        expect(saved).toMatchObject({ status: 200, body: { data: { payTo: KEPT, revision: 1, emails: { notSent: ["Moira Manager", "you"] } } } });
        // Another administrator reads of both by name. With no record of an email, a later reading can only say that it may be on its way.
        const second = await addColleague(bench.pool, p.venueId, "admin", "Second Admin");
        expect((await read(p, second.headers)).body.data?.emails).toEqual({ notSent: [], going: ["Isla Admin", "Moira Manager"], unknown: [] });
        expect((await read(p, p.admin)).body.data?.emails).toEqual({ notSent: [], going: ["Moira Manager", "you"], unknown: [] });
      } finally { await bench.pool.query(`ALTER TABLE email_sends DROP CONSTRAINT "${name}"`); }
      await bench.pool.query("ALTER TABLE email_sends RENAME TO email_sends_away");
      try {
        const saved = await save(p, SECOND, 1);
        expect(saved).toMatchObject({ status: 200, body: { data: { payTo: SECOND_KEPT, revision: 2, emails: { unknown: ["Moira Manager", "Second Admin", "you"] } } } });
        expect((await read(p, p.admin)).body.data).toMatchObject({ payTo: SECOND_KEPT, revision: 2 });
      } finally { await bench.pool.query("ALTER TABLE email_sends_away RENAME TO email_sends"); }
      expect(lettersAt(p)).toEqual([]);
      expect([(await told(p)).length, (await traces(p)).length, (await record(p)).length]).toEqual([4, 2, 2]);
    });

    it("answers a save whose emails are still on their way after some seconds, and says so", async () => {
      const p = await bench.place();
      let letGo = (): void => undefined;
      const held = new Promise<void>((resolve) => { letGo = resolve; });
      provider.send.mockImplementation(async (letter) => { await held; return takes(letter); });
      const began = Date.now();
      const saved = await save(p, RIVERBANK);
      const took = Date.now() - began;
      expect(saved).toMatchObject({ status: 200, body: { data: { payTo: KEPT, emails: { notSent: [], going: ["Moira Manager", "you"], unknown: [] } } } });
      expect([took >= 5_500, took < 9_500]).toEqual([true, true]);
      letGo();
      await vi.waitFor(async () => { expect((await read(p, p.admin)).body.data?.emails).toEqual(ALL_WENT); }, { timeout: 5_000, interval: 50 });
    }, 30_000);
  });

  describe("what stood there before", () => {
    it("is on record from each change on, with who and when, and is read by the venue's administrators alone", async () => {
      const p = await bench.place();
      const second = await addColleague(bench.pool, p.venueId, "admin", "Second Admin");
      expect((await earlier(p)).body.data).toEqual({ earlier: [], more: false });
      await bench.must(save(p, RIVERBANK));
      expect((await earlier(p)).body.data).toEqual({ earlier: [], more: false });
      // Another account for a while, and back again; then none, and one more.
      await bench.must(save(p, SECOND, 1, second.headers));
      const back = await bench.must(save(p, RIVERBANK, 2, second.headers));
      await bench.must(save(p, NO_DETAILS, 3));
      const last = await bench.must(save(p, SECOND, 4));
      expect((await record(p)).map(({ revision, name, code, number, by, same }) => [revision, name, code, number, by, same])).toEqual([
        [1, KEPT.accountName, "123456", "12345678", p.ids.admin, false], [2, SECOND_KEPT.accountName, "123456", "12345670", second.id, false],
        [3, KEPT.accountName, "123456", "12345678", second.id, false], [4, null, null, null, p.ids.admin, false], [5, SECOND_KEPT.accountName, "123456", "12345670", p.ids.admin, true],
      ]);
      const read = await bench.must(earlier(p));
      expect(read.more).toBe(false);
      expect(read.earlier.map(({ revision, payTo, changedBy }) => [revision, payTo, changedBy])).toEqual([[4, null, "Isla Admin"], [3, KEPT, "Second Admin"], [2, SECOND_KEPT, "Second Admin"], [1, KEPT, "Isla Admin"]]);
      expect(read.earlier[1]?.from).toBe(back.updatedAt);
      expect(read.earlier[0]?.until).toBe(last.updatedAt);
      for (const [at, one] of read.earlier.entries()) if (at > 0) expect(one.until).toBe(read.earlier[at - 1]?.from);

      const client = { authorization: p.staff["authorization"]?.replace('"role":"staff"', '"role":"client"') ?? "" };
      for (const [headers, status] of [
        [p.manager, 403], [p.sales, 403], [p.staff, 403], [p.hallkeeper, 403], [p.platformAdmin, 403], [client, 403], [p.otherAdmin, 404], [{}, 401],
      ] as const) {
        const answer = await earlier(p, headers);
        expect([answer.status, NUMBERS.test(answer.text)]).toEqual([status, false]);
      }
      expect((await bench.server.inject({ method: "GET", url: `${url(p.venueId)}/earlier`, headers: p.admin })).headers["cache-control"]).toBe("private, no-store");
      expect((await bench.call("GET", `${url("nowhere")}/earlier`, p.admin)).status).toBe(400);
      expect((await bench.must(bench.call<EarlierPayTo>("GET", `${url(p.otherVenueId)}/earlier`, p.otherAdmin))).earlier).toEqual([]);
    });

    it("has one row for each change that was kept, and none for one that was not: two at once, one sent twice, one that changes nothing", async () => {
      const p = await bench.place();
      const second = await addColleague(bench.pool, p.venueId, "admin", "Second Admin");
      const both = await Promise.all([save(p, RIVERBANK), save(p, SECOND, 0, second.headers)]);
      expect(both.map(({ status }) => status).sort()).toEqual([200, 409]);
      const stands = (await read(p)).body.data;
      const again = await Promise.all([save(p, { ...RIVERBANK, accountNumber: "12345671" }, 1), save(p, { ...RIVERBANK, accountNumber: "12345672" }, 1, second.headers)]);
      expect(again.map(({ status }) => status).sort()).toEqual([200, 409]);
      const now = (await read(p)).body.data;
      if (now?.payTo === undefined || now.payTo === null) throw new Error("the second change is kept");
      expect((await save(p, now.payTo, 1)).status).toBe(200);
      expect((await save(p, now.payTo, 2)).status).toBe(200);
      const kept = await record(p);
      expect(kept.map(({ revision, number }) => [revision, number])).toEqual([[1, stands?.payTo?.accountNumber], [2, now.payTo.accountNumber]]);
      expect([(await told(p)).length, (await traces(p)).length]).toEqual([4, 2]);
    });

    it("says that a former colleague set it once that person has no account, and that there are older ones than it shows", async () => {
      const p = await bench.place();
      await bench.pool.query(
        `INSERT INTO venue_pay_to_revisions (venue_id, revision, account_name, sort_code, account_number, changed_by, changed_at)
         SELECT $1, n, 'Riverbank ' || n, '123456', '12345678', $2, now() - interval '1 day' * (100 - n) FROM generate_series(1, 51) n`, [p.venueId, randomUUID()]);
      const fifty = await bench.must(earlier(p));
      expect([fifty.earlier.length, fifty.more, fifty.earlier.at(-1)?.revision, fifty.earlier[0]?.changedBy]).toEqual([50, false, 1, "a former colleague"]);
      await bench.pool.query("INSERT INTO venue_pay_to_revisions (venue_id, revision, changed_by) VALUES ($1, 52, $2)", [p.venueId, p.ids.admin]);
      const more = await bench.must(earlier(p));
      expect([more.earlier.length, more.more, more.earlier[0]?.revision, more.earlier.at(-1)?.revision]).toEqual([50, true, 51, 2]);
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
      expect(answer.body).not.toMatch(/Isla|updatedBy|updatedAt|revision/u);
      // The next read has what holds then.
      await save(p, SECOND, 1);
      expect(await payToIn(p)).toEqual(SECOND_KEPT);
      await save(p, NO_DETAILS, 2);
      expect(await payToIn(p)).toBe("no key");
    });

    it("says since what day of the venue's own calendar they have been there, whoever opens the link and however late", async () => {
      const p = await agreed();
      // Half past midnight in Glasgow's summer time, and still the day before by the clock of the server.
      await bench.pool.query("UPDATE venue_pay_to SET updated_at = '2027-05-01T23:30:00Z' WHERE venue_id = $1", [p.venueId]);
      expect((await bench.must(theirs(p))).payToSince).toBe("2027-05-02");
      await bench.pool.query("UPDATE venues SET timezone = 'Atlantic/Reykjavik' WHERE id = $1", [p.venueId]);
      expect((await bench.must(theirs(p))).payToSince).toBe("2027-05-01");
      // A change begins it anew; without details there is no day.
      await save(p, SECOND, 1);
      const [row] = (await bench.pool.query<{ day: string }>("SELECT to_char(updated_at AT TIME ZONE 'Atlantic/Reykjavik', 'YYYY-MM-DD') AS day FROM venue_pay_to WHERE venue_id = $1", [p.venueId])).rows;
      expect((await bench.must(theirs(p))).payToSince).toBe(row?.day);
      await save(p, NO_DETAILS, 2);
      expect("payToSince" in (await bench.must(theirs(p)))).toBe(false);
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

    it("has no key once the venue was removed", async () => {
      const p = await agreed();
      expect(await payToIn(p)).toEqual(KEPT);
      await bench.pool.query("UPDATE venues SET deleted_at = now() WHERE id = $1", [p.venueId]);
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

  describe("the tables by themselves", () => {
    /** The details that stand, and the record of what stood: the same rules in both. */
    const TABLES = [{ table: "venue_pay_to", who: "updated_by", declared: venuePayTo }, { table: "venue_pay_to_revisions", who: "changed_by", declared: venuePayToRevisions }] as const;
    type Table = (typeof TABLES)[number];
    const write = ({ table, who }: Table, p: Place, name: string | null, sortCode: string | null, number: string | null, revision = 1): Promise<QueryResult> =>
      bench.pool.query(`INSERT INTO ${table} (venue_id, account_name, sort_code, account_number, revision, ${who}) VALUES ($1, $2, $3, $4, $5, $6)`, [p.venueId, name, sortCode, number, revision, p.ids.admin]);
    async function refusal(work: Promise<QueryResult>): Promise<string | null> {
      try {
        await work;
        return null;
      } catch (error) {
        return error instanceof Error && "constraint" in error && typeof error.constraint === "string" ? error.constraint : String(sqlStateOf(error));
      }
    }

    it.each(TABLES)("has the columns the code reads, with their types and which of them can be empty: $table", async ({ table, declared }) => {
      const { rows } = await bench.pool.query<{ name: string; type: string; empty: boolean }>(
        `SELECT attname AS name, format_type(atttypid, atttypmod) AS type, NOT attnotnull AS empty
         FROM pg_attribute WHERE attrelid = $1::regclass AND attnum > 0 AND NOT attisdropped ORDER BY attnum`, [table]);
      expect(rows.map(({ name, type, empty }) => ({ name, type: type.replace("character varying", "varchar"), empty })))
        .toEqual(getTableConfig(declared).columns.map((column) => ({ name: column.name, type: column.getSQLType(), empty: !column.notNull })));
    });

    it.each(TABLES)("holds all three details or none, a name that can be seen, six digits and eight: $table", async (one) => {
      const p = await bench.place();
      const rule = (what: string): string => `${one.table}_${what}_check`;
      const whole = rule("whole");
      for (const [name, sortCode, number, by] of [
        ["Riverbank", "123456", null, whole], ["Riverbank", null, "12345678", whole], [null, "123456", "12345678", whole], ["Riverbank", null, null, whole], [null, null, "12345678", whole],
        ...["  ", " \t", "", "\u200B", "\u2060\u200D", "\u00AD", "\u3164", "\u00A0 \u2800"].map((unseen) => [unseen, "123456", "12345678", rule("name")] as const),
        ["Riverbank", "12345", "12345678", rule("sort_code")], ["Riverbank", "12345a", "12345678", rule("sort_code")], ["Riverbank", "", "12345678", rule("sort_code")],
        ["Riverbank", "123456", "1234567", rule("account_number")], ["Riverbank", "123456", "1234567x", rule("account_number")], ["Riverbank", "123456", "", rule("account_number")],
        ["Riverbank", "123456", "123456\n8", rule("account_number")], ["Riverbank", "123456", "123456789", "22001"],
      ] as const) expect([name, sortCode, number, await refusal(write(one, p, name, sortCode, number))]).toEqual([name, sortCode, number, by]);
      expect(await refusal(write(one, p, "Riverbank", "123456", "12345678", 0))).toBe(rule("revision"));
      expect(await refusal(write(one, p, "\u200BÅ", "001234", "00000001"))).toBeNull();
      expect(await refusal(write(one, p, null, null, null))).toBe(one.table === "venue_pay_to" ? "venue_pay_to_pkey" : "venue_pay_to_revisions_pk");
      expect(await refusal(write(one, await bench.place(), null, null, null))).toBeNull();
    });

    /** Every character that is no name by itself, as the schema has it: worked out once. */
    const unseen: number[] = [];
    it.each(TABLES)("knows the same characters as unseen as the page does, every one there is: $table", async ({ table }) => {
      const { rows: [check] } = await bench.pool.query<{ pattern: string | null }>(
        "SELECT substring(pg_get_constraintdef(oid) FROM $2) AS pattern FROM pg_constraint WHERE conname = $1", [`${table}_name_check`, "~ '(.+)'::text"]);
      const { rows } = await bench.pool.query<{ c: number }>(
        "SELECT c FROM generate_series(1, 1114111) c WHERE NOT (c BETWEEN 55296 AND 57343) AND NOT chr(c) ~ $1 ORDER BY c", [check?.pattern]);
      if (unseen.length === 0) for (let c = 1; c <= 0x10ffff; c += 1) {
        if (c >= 0xd800 && c <= 0xdfff) continue;
        const read = SaveVenuePayToSchema.shape.accountName.safeParse(String.fromCodePoint(c));
        if (!read.success && read.error.issues.some(({ message }) => message === "Give the name on the account.")) unseen.push(c);
      }
      expect(unseen.length).toBeGreaterThan(4_000);
      expect(rows.map(({ c }) => c)).toEqual(unseen);
    }, 60_000);

    it("never changes and never lets go of what stood: no row of it, not all of them at once, and not with its venue", async () => {
      const p = await bench.place();
      await bench.must(save(p, RIVERBANK));
      const before = await record(p);
      for (const statement of [
        "UPDATE venue_pay_to_revisions SET account_number = '12345670' WHERE venue_id = $1", "UPDATE venue_pay_to_revisions SET changed_at = now() WHERE venue_id = $1",
        "DELETE FROM venue_pay_to_revisions WHERE venue_id = $1",
      ]) await expect(bench.pool.query(statement, [p.venueId])).rejects.toThrow("What stood as a venue's bank details is never changed or removed");
      await expect(bench.pool.query("TRUNCATE venue_pay_to_revisions")).rejects.toThrow("What stood as a venue's bank details is never changed or removed");
      const { rows } = await bench.pool.query<{ table: string; rule: string }>(
        `SELECT conrelid::regclass::text AS table, confdeltype AS rule FROM pg_constraint WHERE confrelid = 'venues'::regclass AND contype = 'f' AND conrelid::regclass::text LIKE 'venue_pay_to%' ORDER BY 1`);
      expect(rows).toEqual([{ table: "venue_pay_to", rule: "c" }, { table: "venue_pay_to_revisions", rule: "a" }]);
      expect(await record(p)).toEqual(before);
    });
  });
});
