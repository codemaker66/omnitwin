import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CONTRACT_CONSENT_STATEMENT } from "@omnitwin/types";
import { extractRoutes } from "../test-support/route-tree.js";
import { ConfirmRuleBench, type Place, type Reply } from "./helpers/confirm-rule-db.js";
import { paymentsTestUrl } from "./helpers/payments-db.js";

// ---------------------------------------------------------------------------
// The office closes the links to a proposal that it has sent (T-NNN), through
// the real routes on migrated PostgreSQL: who may, that a closed link answers
// as one that never was on every route a link has, that a link made afterwards
// opens, that nothing sent from a closed link is kept, that the team is told of
// all that is kept, that a press closes no link its page did not show, and what
// is on record of it.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";

interface Row {
  readonly id: string; readonly status: string; readonly linkOpen: boolean; readonly linkOpenedAt: string | null;
  readonly openLinks: number; readonly closedLinks: number; readonly madeLinks: number;
}
interface Closing { readonly closed: number; readonly proposal: Row }
interface Trace { readonly by: string | null; readonly target: string; readonly summary: string; readonly metadata: unknown }

const NEVER_WAS = "n".repeat(43);
const BEING_MADE = "m".repeat(43);
const kept = (token: string): string => createHash("sha256").update(token, "utf8").digest("hex");
const NOT_THERE = { status: 404, body: { code: "PROPOSAL_NOT_FOUND" } } as const;

describe.skipIf(paymentsTestUrl === undefined)("the links to a proposal, closed by the office", () => {
  const signals = process.env["ENQUIRY_FUNNEL_BROWSER_SIGNALS"];
  let bench: ConfirmRuleBench;
  beforeAll(async () => {
    // So that the one route of a link that is off until then answers too.
    process.env["ENQUIRY_FUNNEL_BROWSER_SIGNALS"] = "on";
    bench = await ConfirmRuleBench.open("close_links");
  }, 180_000);
  afterAll(async () => {
    if (signals === undefined) delete process.env["ENQUIRY_FUNNEL_BROWSER_SIGNALS"];
    else process.env["ENQUIRY_FUNNEL_BROWSER_SIGNALS"] = signals;
    await bench?.close();
  });

  const close = (p: Place, headers = p.sales, body?: unknown): Promise<Reply<Closing>> => bench.call("POST", `/proposals/${p.proposalId}/close-links`, headers, body);
  const opens = async (token: string): Promise<number> => (await bench.call("GET", `/proposal-share/${token}`)).status;
  const row = (p: Place): Promise<Row> => bench.must(bench.call<Row>("GET", `/proposals/${p.proposalId}`, p.staff));
  const listed = async (p: Place): Promise<Row | undefined> => (await bench.must(bench.call<readonly Row[]>("GET", "/proposals/desk?limit=20&offset=0", p.staff))).find(({ id }) => id === p.proposalId);
  const another = async (p: Place): Promise<string> => (await bench.must(bench.call<{ token: string }>("POST", `/proposals/${p.proposalId}/share-token`, p.manager, {}))).token;
  const traces = async (p: Place): Promise<readonly Trace[]> => (await bench.pool.query<Trace>(
    "SELECT actor_user_id AS by, target_id AS target, summary, metadata FROM general_audit_log WHERE action = 'proposal.links_closed' AND target_id = $1 ORDER BY created_at", [p.proposalId])).rows;
  /** What is on record of a client's act, and what the team was told of it. */
  const told = async (p: Place): Promise<{ readonly kept: number; readonly stands: string; readonly inTheFeed: number; readonly notices: number }> => {
    const { rows: [now] } = await bench.pool.query<{ kept: number; stands: string; inTheFeed: number; notices: number }>(
      `SELECT (SELECT count(*)::int FROM proposal_comments WHERE proposal_id = $1) AS kept, (SELECT status FROM proposals WHERE id = $1) AS stands,
              (SELECT count(*)::int FROM event_plan_changes WHERE proposal_id = $1) AS "inTheFeed",
              (SELECT count(*)::int FROM event_plan_notifications WHERE venue_id = $2) AS notices`, [p.proposalId, p.venueId]);
    if (now === undefined) throw new Error("the proposal was not found");
    return now;
  };
  const theirs = (p: Place) => async (other: { query: (sql: string, values: readonly unknown[]) => Promise<unknown> }): Promise<void> => {
    await other.query("SELECT 1 FROM proposals WHERE id = $1 FOR UPDATE", [p.proposalId]);
    await other.query("UPDATE proposal_share_tokens SET revoked_at = now() WHERE proposal_id = $1", [p.proposalId]);
  };

  it("closes every link there is, and says how many; one made afterwards opens, and the closed ones stay closed", async () => {
    const p = await bench.place({ status: "sent" });
    const second = await another(p);
    expect([await opens(p.token), await opens(second), await row(p)]).toMatchObject([200, 200, { openLinks: 2, closedLinks: 0 }]);
    const done = await close(p);
    expect([done.status, done.body.data], done.text).toMatchObject([200, { closed: 2, proposal: { id: p.proposalId, status: "sent", linkOpen: true, openLinks: 0, closedLinks: 2 } }]);
    expect([await opens(p.token), await opens(second)]).toEqual([404, 404]);
    expect(await listed(p)).toMatchObject({ openLinks: 0, closedLinks: 2 });
    const third = await another(p);
    expect([await opens(third), await opens(p.token), await opens(second)]).toEqual([200, 404, 404]);
    expect(await row(p)).toMatchObject({ openLinks: 1, closedLinks: 2 });
  });

  it("does nothing more when it is pressed again, and moves the proposal nowhere", async () => {
    const p = await bench.place();
    const before = await bench.pool.query("SELECT to_jsonb(proposals) AS row, (SELECT count(*) FROM proposal_status_history h WHERE h.proposal_id = proposals.id) AS steps FROM proposals WHERE id = $1", [p.proposalId]);
    const hours = async (): Promise<unknown> => (await bench.pool.query("SELECT revoked_at FROM proposal_share_tokens WHERE proposal_id = $1", [p.proposalId])).rows;
    expect((await close(p)).body.data).toMatchObject({ closed: 1, proposal: { openLinks: 0 } });
    const first = await hours();
    expect((await close(p, p.admin)).body.data).toMatchObject({ closed: 0, proposal: { openLinks: 0, closedLinks: 1 } });
    // The hour it was closed at is the first one's.
    expect(await hours()).toEqual(first);
    expect(await traces(p)).toHaveLength(1);
    const after = await bench.pool.query("SELECT to_jsonb(proposals) AS row, (SELECT count(*) FROM proposal_status_history h WHERE h.proposal_id = proposals.id) AS steps FROM proposals WHERE id = $1", [p.proposalId]);
    expect(after.rows).toEqual(before.rows);
  });

  it("keeps one line of who did it and how many, with nobody's name and no address in it", async () => {
    const p = await bench.place();
    await another(p);
    await close(p, p.manager);
    expect(await traces(p)).toEqual([{ by: p.ids.manager, target: p.proposalId, summary: "Closed 2 links to a proposal.", metadata: { venueId: p.venueId, links: 2 } }]);
    const one = await bench.place();
    await close(one);
    expect((await traces(one)).map(({ summary }) => summary)).toEqual(["Closed 1 link to a proposal."]);
  });

  it("is for those who may send one, at that venue", async () => {
    const p = await bench.place();
    const client = { authorization: p.staff["authorization"]?.replace('"role":"staff"', '"role":"client"') ?? "" };
    const refused = {
      hallkeeper: [p.hallkeeper, 403], "a client with an account here": [client, 403],
      "another venue's administrator": [p.otherAdmin, 404], "another venue's staff": [p.otherStaff, 404], nobody: [{}, 401],
    } as const;
    for (const [who, [headers, status]] of Object.entries(refused)) {
      const answer = await close(p, headers);
      expect([who, answer.status]).toEqual([who, status]);
      if (status === 404) expect([who, answer]).toMatchObject([who, NOT_THERE]);
    }
    expect([await opens(p.token), await traces(p)]).toEqual([200, []]);
    expect(await bench.call("POST", `/proposals/${randomUUID()}/close-links`, p.staff)).toMatchObject(NOT_THERE);
    expect((await bench.call("POST", "/proposals/not-an-id/close-links", p.staff)).status).toBe(400);
    for (const headers of [p.staff, p.sales, p.manager, p.admin, p.platformAdmin]) {
      const fresh = await another(p);
      expect((await close(p, headers)).status).toBe(200);
      expect(await opens(fresh)).toBe(404);
    }
  });

  it("closes no link but this proposal's", async () => {
    const [p, other] = [await bench.place(), await bench.place()];
    await close(p);
    expect([await opens(p.token), await opens(other.token), await row(other)]).toMatchObject([404, 200, { openLinks: 1, closedLinks: 0 }]);
  });

  it("counts none to close where a link is past its last day, and none closed by that", async () => {
    const p = await bench.place();
    await bench.pool.query("UPDATE proposal_share_tokens SET expires_at = now() - interval '1 day' WHERE proposal_id = $1", [p.proposalId]);
    expect(await row(p)).toMatchObject({ openLinks: 0, closedLinks: 0 });
    expect((await close(p)).body.data).toMatchObject({ closed: 0, proposal: { openLinks: 0, closedLinks: 0 } });
  });

  it("closes nothing where a link has been made since the page was read, also where one was closed for it", async () => {
    const since = { error: "A new link to this proposal has been made since. Nothing was closed.", code: "LINK_MADE_SINCE" };
    const p = await bench.place({ status: "sent" });
    const shown = (await row(p)).madeLinks;
    expect(shown).toBe(1);
    const second = await another(p);
    expect(await close(p, p.sales, { madeLinks: shown })).toMatchObject({ status: 409, body: since });
    expect([await opens(p.token), await opens(second), await traces(p)]).toEqual([200, 200, []]);
    // As many open as the page showed, and yet another one: a colleague has closed that one, and made this one.
    await close(p, p.manager);
    const third = await another(p);
    expect(await row(p)).toMatchObject({ openLinks: 1, closedLinks: 2, madeLinks: 3 });
    expect(await close(p, p.sales, { madeLinks: 2 })).toMatchObject({ status: 409, body: since });
    expect(await opens(third)).toBe(200);
    // Told of it, and pressed again.
    expect((await close(p, p.sales, { madeLinks: 3 })).body.data).toMatchObject({ closed: 1, proposal: { openLinks: 0, closedLinks: 3, madeLinks: 3 } });
    // Made and closed since: there is nothing left that the page did not show.
    expect(await close(p, p.sales, { madeLinks: 1 })).toMatchObject({ status: 200, body: { data: { closed: 0 } } });
    expect((await close(p, p.sales, { madeLinks: "3" })).status).toBe(400);
  });

  it("closes nothing where a link is being made in that moment, for a page that says what it showed", async () => {
    const p = await bench.place();
    const { waited, answer } = await bench.asItLands(async (other) => {
      await other.query("SELECT 1 FROM proposals WHERE id = $1 FOR UPDATE", [p.proposalId]);
      await other.query("INSERT INTO proposal_share_tokens (proposal_id, token_hash, token_prefix) VALUES ($1, $2, 'made-now')", [p.proposalId, kept(randomUUID())]);
    }, () => close(p, p.sales, { madeLinks: 1 }));
    expect([waited, answer.status, answer.body.code, await opens(p.token)]).toEqual([true, 409, "LINK_MADE_SINCE", 200]);
  });

  it("says when a link was last opened of those alone that open, so a new one has not been opened yet", async () => {
    const p = await bench.place({ status: "sent" });
    const lastOpened = async (): Promise<readonly (string | null | undefined)[]> => [(await row(p)).linkOpenedAt, (await listed(p))?.linkOpenedAt];
    expect(await lastOpened()).toEqual([null, null]);
    await opens(p.token);
    expect(await lastOpened()).toEqual([expect.any(String), expect.any(String)]);
    expect((await close(p)).body.data?.proposal.linkOpenedAt).toBeNull();
    const second = await another(p);
    expect(await lastOpened()).toEqual([null, null]);
    await opens(second);
    expect(await lastOpened()).toEqual([expect.any(String), expect.any(String)]);
  });

  it("closes them once when two press at the same moment, and with them a link that was being made", async () => {
    const p = await bench.place();
    const { waited, answer } = await bench.asItLands(async (other) => {
      await other.query("SELECT 1 FROM proposals WHERE id = $1 FOR UPDATE", [p.proposalId]);
      await other.query("INSERT INTO proposal_share_tokens (proposal_id, token_hash, token_prefix) VALUES ($1, $2, 'made-now')", [p.proposalId, kept(BEING_MADE)]);
    }, () => Promise.all([close(p), close(p, p.manager)]), 2);
    expect(waited).toBe(true);
    expect(answer.map(({ status }) => status)).toEqual([200, 200]);
    expect(answer.map(({ body }) => body.data?.closed ?? -1).sort()).toEqual([0, 2]);
    expect(await traces(p)).toHaveLength(1);
    expect([await opens(p.token), await opens(BEING_MADE)]).toEqual([404, 404]);
  });

  it("answers from a closed link as from one that never was, on every route a link has", async () => {
    const p = await bench.place();
    const contract = await bench.prepare(p);
    const requestId = await bench.askDeposit(p);
    // Whom the invoices are made out to is asked on a link from another change on: until then, there are no such roads.
    const withThatChange = ["GET /proposal-share/:token/bill-to", "PUT /proposal-share/:token/bill-to"];
    const sent: Readonly<Record<string, unknown>> = {
      "GET /proposal-share/:token": undefined,
      "GET /proposal-share/:token/contract": undefined,
      "GET /proposal-share/:token/contract/record": undefined,
      "GET /proposal-share/:token/deposit": undefined,
      "GET /proposal-share/:token/payments": undefined,
      "GET /proposal-share/:token/bill-to": undefined,
      "PUT /proposal-share/:token/bill-to": { name: "Anna Example", address: "2 Sample Road", reference: null, revision: 0 },
      "POST /proposal-share/:token/engagement": { kind: "twin_walk_30s" },
      "POST /proposal-share/:token/comment": { body: "Can we move the band?", messageId: randomUUID() },
      "POST /proposal-share/:token/approve": { version: 1 },
      "POST /proposal-share/:token/deposit/checkout": { requestId },
      "POST /proposal-share/:token/contract/sign": {
        contractVersion: contract.version, documentHash: contract.documentHash, signerName: "Ada Client", consent: true, consentStatement: CONTRACT_CONSENT_STATEMENT,
      },
    };
    // Read from the server itself, so that a route a link is given later has to be written here.
    const routes = [...extractRoutes(bench.server.printRoutes({ commonPrefix: false }))].filter((route) => route.includes("/proposal-share/") && !route.startsWith("HEAD "));
    expect(routes.filter((route) => !(route in sent))).toEqual([]);
    // And each of these is played: one that the bench did not open would be passed over without a word.
    expect(Object.keys(sent).filter((route) => !routes.includes(route) && !withThatChange.includes(route))).toEqual([]);
    const answers = async (token: string): Promise<Record<string, unknown>> => {
      const said: Record<string, unknown> = {};
      // In the order written above: what is signed last changes what the others say.
      for (const route of Object.keys(sent).filter((one) => routes.includes(one))) {
        const [method, path] = route.split(" ") as ["GET" | "POST" | "PUT", string];
        const { status, text } = await bench.call(method, path.replace(":token", token), {}, sent[route]);
        said[route] = { status, text };
      }
      return said;
    };
    const unknown = await answers(NEVER_WAS);
    for (const [route, answer] of Object.entries(unknown)) expect([route, answer]).toMatchObject([route, { status: 404 }]);
    await close(p);
    expect(await answers(p.token)).toEqual(unknown);
    // The same words from a link that opens are answered otherwise, so each of them was one that the route takes.
    const open = await answers(await another(p));
    for (const [route, answer] of Object.entries(open)) expect([route, answer]).not.toEqual([route, unknown[route]]);
  });

  it("keeps nothing that was sent from a link while it was being closed: no message, no yes, no signature", async () => {
    const [asked, agreed, signed] = [await bench.place({ status: "sent" }), await bench.place({ status: "sent" }), await bench.place()];
    const contract = await bench.prepare(signed);
    const said = await bench.asItLands(theirs(asked), () => bench.call("POST", `/proposal-share/${asked.token}/comment`, {}, { body: "Can we move the band?" }));
    const yes = await bench.asItLands(theirs(agreed), () => bench.call("POST", `/proposal-share/${agreed.token}/approve`, {}, { version: 1, authorName: "Ada Client" }));
    const name = await bench.asItLands(theirs(signed), () => bench.call("POST", `/proposal-share/${signed.token}/contract/sign`, {}, {
      contractVersion: contract.version, documentHash: contract.documentHash, signerName: "Ada Client", consent: true, consentStatement: CONTRACT_CONSENT_STATEMENT,
    }));
    expect([said, yes, name]).toMatchObject([{ waited: true, answer: { status: 404 } }, { waited: true, answer: { status: 404 } }, { waited: true, answer: { status: 404, body: { code: "NOT_FOUND" } } }]);
    const { rows: [left] } = await bench.pool.query(
      `SELECT (SELECT count(*)::int FROM proposal_comments WHERE proposal_id = $1) AS messages, (SELECT status FROM proposals WHERE id = $2) AS stands,
              (SELECT count(*)::int FROM proposal_contract_signatures WHERE venue_id = $3) AS signatures`, [asked.proposalId, agreed.proposalId, signed.venueId]);
    expect(left).toEqual({ messages: 0, stands: "sent", signatures: 0 });
  });

  it("tells the team of all that is on record, also where the links are closed in that moment: a message, a wish for changes, a yes", async () => {
    const acts: Readonly<Record<string, (p: Place) => Promise<Reply<unknown>>>> = {
      message: (p) => bench.call("POST", `/proposal-share/${p.token}/comment`, {}, { body: "Our son has a nut allergy.", authorName: "Ada Client", messageId: randomUUID() }),
      changes: (p) => bench.call("POST", `/proposal-share/${p.token}/comment`, {}, { body: "Please start later.", kind: "request_changes", version: 1, messageId: randomUUID() }),
      yes: (p) => bench.call("POST", `/proposal-share/${p.token}/approve`, {}, { version: 1, authorName: "Ada Client" }),
    };
    for (const [what, act] of Object.entries(acts)) {
      const [undisturbed, p] = [await bench.place({ status: "sent" }), await bench.place({ status: "sent" })];
      await act(undisturbed);
      // Both wait for the proposal, the client first: what they sent is on record, and then their link is closed.
      const { answer: [sent, closing] } = await bench.asItLands((other) => other.query("SELECT 1 FROM proposals WHERE id = $1 FOR UPDATE", [p.proposalId]), async () => {
        const sending = act(p);
        for (let tries = 0; tries < 100 && await bench.waiting() < 1; tries += 1) await new Promise((resolve) => { setTimeout(resolve, 20); });
        return Promise.all([sending, close(p)]);
      }, 2);
      expect([what, sent.status < 300, closing.body.data?.closed, await opens(p.token)]).toEqual([what, true, 1, 404]);
      const now = await told(p);
      expect([what, now]).toEqual([what, await told(undisturbed)]);
      expect([what, now.kept, now.inTheFeed, now.notices > 0]).toEqual([what, 1, 1, true]);
    }
  });

  it("keeps nothing that the team is not told of, when a client sends and the office closes at once, twenty times over", async () => {
    const unheard: unknown[] = [];
    for (let at = 0; at < 20; at += 1) {
      const p = await bench.place({ status: "sent" });
      const sending = bench.call("POST", `/proposal-share/${p.token}/comment`, {}, { body: "Our son has a nut allergy.", messageId: randomUUID() });
      await new Promise((resolve) => { setTimeout(resolve, at % 10); });
      const [message] = await Promise.all([sending, close(p)]);
      const { kept: onRecord, inTheFeed, notices } = await told(p);
      const isKept = message.status === 201;
      if (onRecord !== (isKept ? 1 : 0) || inTheFeed !== (isKept ? 1 : 0) || (notices > 0) !== isKept) unheard.push({ at, status: message.status, onRecord, inTheFeed, notices });
    }
    expect(unheard).toEqual([]);
  });

  it("shows the team, in their preview, that the client's link no longer opens", async () => {
    const p = await bench.place({ status: "sent" });
    const preview = async (): Promise<unknown> => (await bench.must(bench.call<{ linkOpen: boolean }>("GET", `/proposals/${p.proposalId}/preview`, p.staff))).linkOpen;
    expect(await preview()).toBe(true);
    await close(p);
    expect(await preview()).toBe(false);
    await another(p);
    expect(await preview()).toBe(true);
    // One that was marked as sent, with no link made here, has none that was closed.
    await bench.pool.query("DELETE FROM proposal_share_tokens WHERE proposal_id = $1", [p.proposalId]);
    expect(await preview()).toBe(true);
  });

  it("closes no other way in that a client may have: their event's own page, and a room plan they were shown", async () => {
    const p = await bench.place();
    await bench.pool.query("INSERT INTO event_participants (event_id, venue_id, email, part, added_by) VALUES ($1, $2, 'ada@example.test', 'client', $3)", [p.proposalEventId, p.venueId, p.ids.staff]);
    await bench.pool.query(
      `INSERT INTO configuration_view_tokens (configuration_id, token_prefix, token_hash, expires_at)
       SELECT configuration_id, 'plan', $2, now() + interval '30 days' FROM proposals WHERE id = $1`, [p.proposalId, kept(randomUUID())]);
    const ways = async (): Promise<readonly unknown[]> => (await bench.pool.query<{ way: unknown }>(
      `SELECT to_jsonb(e) AS way FROM event_participants e WHERE e.venue_id = $2
       UNION ALL SELECT to_jsonb(t) FROM configuration_view_tokens t JOIN proposals p ON p.configuration_id = t.configuration_id WHERE p.id = $1`, [p.proposalId, p.venueId])).rows;
    const before = await ways();
    expect(before).toHaveLength(2);
    expect((await close(p)).body.data).toMatchObject({ closed: 1 });
    expect(await ways()).toEqual(before);
  });
});
