import { randomUUID } from "node:crypto";
import rateLimit from "@fastify/rate-limit";
import Fastify from "fastify";
import { eq } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/pg-core";
import type { QueryResult } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ClientBillTo, ProposalBillTo, SaveBillTo } from "@omnitwin/types";
import { proposalBillTo, proposals } from "../db/schema.js";
import { proposalShareBillToRoutes } from "../routes/bill-to.js";
import { clearBillTo } from "../services/bill-to-erasure.js";
import { officeBillTo } from "../services/bill-to.js";
import { sqlStateOf } from "../utils/sql-state.js";
import { ConfirmRuleBench, type Place, type Reply } from "./helpers/confirm-rule-db.js";
import { paymentsTestUrl } from "./helpers/payments-db.js";

// ---------------------------------------------------------------------------
// Whom an accepted proposal's invoices are made out to (T-NNN), through the
// real routes on migrated PostgreSQL: the client says it on their link or the
// office writes it down; of two who say it the second is told what stands; the
// client is told no colleague's name; nobody else is told a word; and what the
// table holds by itself, whichever code writes.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";

type Words = Omit<SaveBillTo, "revision">;
const COUPLE: Words = { name: "Anna Example and Tom Example", address: "2 Sample Road\nExampletown\nEX2 2BB", reference: null };
const FIRM: Words = { name: "Example Events Ltd", address: "1 Sample Street\nExampletown\nEX1 1AA", reference: "PO 77" };
const NOTHING: ClientBillTo = { name: null, address: null, reference: null, revision: 0, givenBy: null, updatedAt: null, acceptedName: "Ada Client", asks: true, mayChange: true };
const TO_THE_OFFICE = { updatedBy: null, clearedAt: null, known: null } as const;
const CLOSED = { status: 404, body: { code: "PROPOSAL_LINK_CLOSED" } } as const;
const NOT_ACCEPTED = { status: 409, body: { code: "PROPOSAL_NOT_ACCEPTED" } } as const;
const ARCHIVED = { status: 409, body: { code: "PROPOSAL_ARCHIVED", error: "The venue has closed this proposal. Ask them if something has to change." } } as const;

describe.skipIf(paymentsTestUrl === undefined)("whom an invoice is made out to, through its routes on migrated PostgreSQL", () => {
  let bench: ConfirmRuleBench;
  beforeAll(async () => { bench = await ConfirmRuleBench.open("bill_to"); }, 180_000);
  afterAll(async () => { await bench?.close(); });

  const desk = (p: Pick<Place, "proposalId">): string => `/proposals/${p.proposalId}/bill-to`;
  const page = (p: Pick<Place, "token">): string => `/proposal-share/${p.token}/bill-to`;
  const read = (p: Place, headers = p.staff): Promise<Reply<ProposalBillTo>> => bench.call("GET", desk(p), headers);
  const write = (p: Place, words: Words, revision = 0, headers = p.manager): Promise<Reply<ProposalBillTo>> => bench.call("PUT", desk(p), headers, { ...words, revision });
  const look = (p: Place): Promise<Reply<ClientBillTo>> => bench.call("GET", page(p));
  const say = (p: Place, words: Words, revision = 0): Promise<Reply<ClientBillTo>> => bench.call("PUT", page(p), {}, { ...words, revision });
  const rows = async (p: Place): Promise<number> => (await bench.pool.query("SELECT 1 FROM proposal_bill_to WHERE proposal_id = $1", [p.proposalId])).rowCount ?? -1;

  it("is nothing until somebody says, and starts from the name given with the yes without keeping it", async () => {
    const p = await bench.place();
    expect((await look(p)).body.data).toEqual(NOTHING);
    expect((await read(p)).body.data).toEqual({ ...NOTHING, ...TO_THE_OFFICE });
    expect(await rows(p)).toBe(0);
  });

  it("starts from no name where an erasure has taken the one given with the yes, or a part of it", async () => {
    const p = await bench.place();
    for (const name of ["Erased", "Erased and Tom Example"]) {
      await bench.pool.query("UPDATE proposals SET accepted_name = $2 WHERE id = $1", [p.proposalId, name]);
      expect([name, (await look(p)).body.data?.acceptedName, (await read(p)).body.data?.acceptedName]).toEqual([name, null, null]);
    }
    await bench.pool.query("UPDATE proposals SET accepted_name = $2 WHERE id = $1", [p.proposalId, "Ada Erasedale"]);
    expect((await look(p)).body.data?.acceptedName).toBe("Ada Erasedale");
  });

  it("is said by the client on their link, and read by the office as theirs", async () => {
    const p = await bench.place();
    const said = await say(p, { ...COUPLE, name: "  Anna Example  and Tom Example ", address: "2 Sample Road \r\n\r\n Exampletown\r\nEX2 2BB\n" });
    expect(said.status, said.text).toBe(200);
    expect(said.body.data).toEqual({ ...NOTHING, ...COUPLE, revision: 1, givenBy: "client", updatedAt: expect.any(String) });
    expect(Math.abs(Date.parse(said.body.data?.updatedAt ?? "") - Date.now())).toBeLessThan(60_000);
    expect((await look(p)).body.data).toEqual(said.body.data);
    expect((await read(p, p.sales)).body.data).toEqual({ ...said.body.data, ...TO_THE_OFFICE });
  });

  it("is written down by the office, and the client is not told by whom", async () => {
    const p = await bench.place();
    const written = await write(p, FIRM);
    expect(written.body.data).toEqual({ ...NOTHING, ...TO_THE_OFFICE, ...FIRM, revision: 1, givenBy: "venue", updatedAt: expect.any(String), updatedBy: "Moira Manager" });
    const { updatedBy: _by, clearedAt: _cleared, known: _known, ...toTheClient } = written.body.data ?? {};
    const seen = await look(p);
    expect(seen.body.data).toEqual(toTheClient);
    expect(seen.text).not.toMatch(/Moira|updatedBy|known/u);
    // Whoever wrote last is who said it, and when; and a later one needs no reference.
    await bench.pool.query("UPDATE proposal_bill_to SET updated_at = now() - interval '2 days' WHERE proposal_id = $1", [p.proposalId]);
    const later = (await say(p, COUPLE, 1)).body.data;
    expect(later).toMatchObject({ ...COUPLE, revision: 2, givenBy: "client" });
    expect(Math.abs(Date.parse(later?.updatedAt ?? "") - Date.now())).toBeLessThan(60_000);
    expect((await write(p, FIRM, 2, p.admin)).body.data).toMatchObject({ ...FIRM, revision: 3, givenBy: "venue", updatedBy: "Isla Admin" });
  });

  it("is read and written by the venue's commercial team, and told to nobody else", async () => {
    const p = await bench.place();
    await write(p, FIRM);
    const client = { authorization: p.staff["authorization"]?.replace('"role":"staff"', '"role":"client"') ?? "" };
    const everyone = {
      staff: [p.staff, 200], sales: [p.sales, 200], manager: [p.manager, 200], admin: [p.admin, 200], "a platform administrator": [p.platformAdmin, 200],
      hallkeeper: [p.hallkeeper, 403], "a client with an account here": [client, 403],
      "another venue's administrator": [p.otherAdmin, 404], "another venue's staff": [p.otherStaff, 404], nobody: [{}, 401],
    } as const;
    for (const [who, [headers, status]] of Object.entries(everyone)) {
      const [seen, saved] = [await read(p, headers), await write(p, status === 200 ? FIRM : COUPLE, 1, headers)];
      expect([who, seen.status, saved.status]).toEqual([who, status, status]);
      for (const answer of [seen, saved]) if (status !== 200) expect([who, /Example|Sample/u.test(answer.text)]).toEqual([who, false]);
      if (status === 404) expect([seen.body.code, saved.body.code]).toEqual(["PROPOSAL_NOT_FOUND", "PROPOSAL_NOT_FOUND"]);
    }
    expect((await read(p)).body.data).toMatchObject({ ...FIRM, revision: 1 });
  });

  it("reaches one proposal from one link", async () => {
    const [p, other] = [await bench.place(), await bench.place()];
    await say(p, COUPLE);
    expect((await look(other)).body.data).toEqual(NOTHING);
    expect((await read(other)).body.data).toMatchObject({ name: null, revision: 0 });
    expect(await rows(other)).toBe(0);
  });

  it("refuses a save without a name or an address, one too long, and one that does not say what it was begun from", async () => {
    const p = await bench.place();
    for (const body of [
      {}, COUPLE, { ...COUPLE, revision: -1 }, { ...COUPLE, name: " ", revision: 0 }, { ...COUPLE, address: "\n", revision: 0 }, { ...COUPLE, name: "a".repeat(201), revision: 0 },
      { ...COUPLE, address: "a".repeat(501), revision: 0 }, { ...COUPLE, reference: "a".repeat(61), revision: 0 }, { ...COUPLE, revision: 0, givenBy: "venue" }, { ...COUPLE, name: "A\uD800", revision: 0 },
      { ...COUPLE, name: "\u200B", revision: 0 }, { ...COUPLE, address: "\u3164\n\u2060", revision: 0 },
    ]) {
      const said = JSON.stringify(body).slice(0, 90);
      expect([said, (await bench.call("PUT", desk(p), p.staff, body)).body.code, (await bench.call("PUT", page(p), {}, body)).body.code]).toEqual([said, "VALIDATION_ERROR", "VALIDATION_ERROR"]);
    }
    expect(await rows(p)).toBe(0);
  });

  it("is kept without what nobody can see, and without what turns the words after it round", async () => {
    const p = await bench.place();
    const pasted = { name: "\u202EAnna Example\u0000 and\u00A0Tom Example", address: "2 Sample Road\u0085Exampletown\u2028\u200B\u2028EX2\t2BB", reference: "\u2060" };
    expect((await say(p, pasted)).body.data).toMatchObject({ ...COUPLE, revision: 1 });
    expect((await write(p, pasted, 1)).body.data).toMatchObject({ ...COUPLE, revision: 1, givenBy: "client" });
  });

  it("answers for an address that is one, and is kept by nobody on the way", async () => {
    const p = await bench.place();
    for (const url of ["/proposals/nowhere/bill-to", "/proposal-share/short/bill-to"]) {
      expect([url, (await bench.call("GET", url, p.staff)).status, (await bench.call("PUT", url, p.staff, { ...COUPLE, revision: 0 })).status]).toEqual([url, 400, 400]);
    }
    for (const [url, headers] of [[desk(p), p.staff], [page(p), {}]] as const) {
      for (const method of ["GET", "PUT"] as const) {
        const answer = await bench.server.inject({ method, url, headers, ...(method === "PUT" ? { payload: { ...COUPLE, revision: 0 } } : {}) });
        expect([url, method, answer.statusCode, answer.headers["cache-control"]]).toEqual([url, method, 200, "private, no-store"]);
      }
    }
    await bench.pool.query("UPDATE proposals SET deleted_at = now() WHERE id = $1", [p.proposalId]);
    expect(await read(p)).toMatchObject({ status: 404, body: { code: "PROPOSAL_NOT_FOUND" } });
    expect(await write(p, FIRM, 1)).toMatchObject({ status: 404, body: { code: "PROPOSAL_NOT_FOUND" } });
    expect([await look(p), await say(p, FIRM, 1)]).toMatchObject([CLOSED, CLOSED]);
  });

  it("answers a link that is closed, or that never was, by a code of its own", async () => {
    const p = await bench.place();
    const nobodys = { ...p, token: "a".repeat(43) };
    expect([await look(nobodys), await say(nobodys, COUPLE)]).toMatchObject([CLOSED, CLOSED]);
    await bench.pool.query("UPDATE proposal_share_tokens SET revoked_at = now() WHERE proposal_id = $1", [p.proposalId]);
    expect([await look(p), await say(p, COUPLE)]).toMatchObject([CLOSED, CLOSED]);
    expect(await rows(p)).toBe(0);
  });

  it("is asked of nobody before the yes, and shown to no client once the proposal is open again; the office still reads it", async () => {
    const p = await bench.place({ status: "sent" });
    expect([await look(p), await say(p, COUPLE), await write(p, COUPLE)]).toMatchObject([NOT_ACCEPTED, NOT_ACCEPTED, NOT_ACCEPTED]);
    expect((await read(p)).body.data).toEqual({ ...NOTHING, ...TO_THE_OFFICE, acceptedName: null, asks: false, mayChange: false });
    await bench.accept(p);
    expect((await look(p)).body.data).toEqual(NOTHING);
    await say(p, COUPLE);
    await bench.move(p, "sent");
    const [seen, said] = [await look(p), await say(p, FIRM, 1)];
    expect([seen, said]).toMatchObject([NOT_ACCEPTED, NOT_ACCEPTED]);
    expect(seen.text + said.text).not.toMatch(/Anna|Sample/u);
    expect(await write(p, FIRM, 1)).toMatchObject(NOT_ACCEPTED);
    expect((await read(p)).body.data).toMatchObject({ ...COUPLE, revision: 1, asks: false, mayChange: false });
  });

  it("is only read by the link once the venue has filed the accepted proposal away, and stays the office's to change", async () => {
    const [p, neverSaid] = [await bench.place(), await bench.place()];
    await say(p, COUPLE);
    for (const one of [p, neverSaid]) await bench.move(one, "archived", one.staff);
    expect([(await look(p)).body.data, (await look(neverSaid)).body.data]).toMatchObject([{ ...COUPLE, asks: false, mayChange: false }, { ...NOTHING, asks: false, mayChange: false }]);
    // Refused whatever is sent: the very words on record, others, and the first of all.
    expect([await say(p, COUPLE, 1), await say(p, FIRM, 1), await say(neverSaid, COUPLE)]).toMatchObject([ARCHIVED, ARCHIVED, ARCHIVED]);
    expect([(await read(p)).body.data, await rows(neverSaid)]).toMatchObject([{ ...COUPLE, revision: 1, asks: true, mayChange: true }, 0]);
    expect((await write(p, FIRM, 1)).body.data).toMatchObject({ ...FIRM, revision: 2, mayChange: true });
    expect((await look(p)).body.data).toMatchObject({ ...FIRM, mayChange: false });
  });

  it("is not asked for an event that is off, and can still be read and changed: a kept deposit is invoiced too", async () => {
    const [p, neverSaid] = [await bench.place(), await bench.place()];
    await say(p, COUPLE);
    for (const status of ["cancelled", "lost"]) {
      await bench.pool.query("UPDATE events SET status = $2 WHERE id = ANY($1::uuid[])", [[p.proposalEventId, neverSaid.proposalEventId], status]);
      expect([status, (await look(neverSaid)).body.data?.asks, (await read(neverSaid)).body.data]).toMatchObject([status, false, { asks: false, mayChange: true }]);
      expect((await look(p)).body.data).toMatchObject({ ...COUPLE, asks: false });
    }
    expect((await say(p, FIRM, 1)).body.data).toMatchObject({ ...FIRM, revision: 2, asks: false });
    expect((await write(neverSaid, FIRM)).body.data).toMatchObject({ ...FIRM, revision: 1 });
  });

  it("refuses a save made over words that were changed meanwhile, and says how they stand", async () => {
    const p = await bench.place();
    expect(await say(p, COUPLE, 3)).toMatchObject({ status: 409, body: { code: "BILL_TO_CHANGED", details: NOTHING } });
    await write(p, FIRM);
    const late = await say(p, COUPLE);
    expect(late).toMatchObject({ status: 409, body: { code: "BILL_TO_CHANGED", details: { ...FIRM, revision: 1, givenBy: "venue" } } });
    expect(late.text).not.toMatch(/Moira|updatedBy|known/u);
    expect((await say(p, COUPLE, 1)).body.data).toMatchObject({ ...COUPLE, revision: 2 });
    for (const revision of [0, 1, 9]) {
      expect([revision, await write(p, FIRM, revision)]).toMatchObject([revision, { status: 409, body: { code: "BILL_TO_CHANGED", details: { ...COUPLE, revision: 2, givenBy: "client", updatedBy: null } } }]);
    }
    expect((await read(p)).body.data).toMatchObject({ ...COUPLE, revision: 2 });
  });

  it("is saved once when the same save comes again after its answer was lost, and stays whose it was", async () => {
    const p = await bench.place();
    const first = await say(p, COUPLE);
    expect(await say(p, COUPLE)).toMatchObject({ status: 200, body: { data: first.body.data } });
    const second = await write(p, FIRM, 1);
    for (const revision of [0, 1, 2]) expect((await write(p, FIRM, revision, p.admin)).body.data).toEqual(second.body.data);
    expect((await say(p, FIRM, 1)).body.data).toMatchObject({ revision: 2, givenBy: "venue", updatedAt: second.body.data?.updatedAt });
    // One word apart is another save.
    for (const [at, over] of [{ name: "Example Events" }, { address: "1 Sample Street" }, { reference: null }].entries()) {
      expect((await write(p, { ...FIRM, ...over }, 2 + at)).body.data).toMatchObject({ ...over, revision: 3 + at });
    }
  });

  it("reads as never said once the words were taken out, goes on counting, and tells the office alone that something was there", async () => {
    const p = await bench.place();
    await write(p, FIRM);
    await say(p, COUPLE, 1);
    const taken = "2028-03-01T02:00:00.000Z";
    const takeOut = (): Promise<readonly string[]> => bench.db.transaction((tx) => clearBillTo(tx, eq(proposalBillTo.proposalId, p.proposalId), { at: new Date(taken), reason: "erasure" }));
    expect(await takeOut()).toEqual([p.proposalId]);
    const [seen, stands] = [{ ...NOTHING, revision: 3 }, { ...NOTHING, ...TO_THE_OFFICE, revision: 3, clearedAt: taken }];
    const client = await look(p);
    expect(client.body.data).toEqual(seen);
    expect(client.text).not.toMatch(/clear|2028|Anna|Sample/iu);
    expect((await read(p)).body.data).toEqual(stands);
    // Nothing of why goes to either page: that is for the log.
    expect((await read(p)).text).not.toMatch(/erasure/u);
    // What went once does not go again, and its day stays.
    expect(await takeOut()).toEqual([]);
    // Pages open since before, with the very words that went and with others, meet it as any other change; so does one that found nothing.
    for (const revision of [0, 1, 2]) {
      expect([revision, await say(p, COUPLE, revision)]).toMatchObject([revision, { status: 409, body: { code: "BILL_TO_CHANGED", details: seen } }]);
      expect([revision, await write(p, FIRM, revision)]).toMatchObject([revision, { status: 409, body: { code: "BILL_TO_CHANGED", details: stands } }]);
    }
    // Written down anew: the mark goes, and a page from before it still changes nothing.
    expect((await write(p, FIRM, 3)).body.data).toEqual({ ...NOTHING, ...TO_THE_OFFICE, ...FIRM, revision: 4, givenBy: "venue", updatedAt: expect.any(String), updatedBy: "Moira Manager" });
    for (const revision of [1, 2, 3]) expect([revision, (await say(p, COUPLE, revision)).status]).toEqual([revision, 409]);
    expect((await look(p)).body.data).toMatchObject({ ...FIRM, revision: 4 });
  });

  it("says that a former colleague wrote it down once that person has no account", async () => {
    const p = await bench.place();
    await write(p, FIRM);
    await bench.pool.query("DELETE FROM users WHERE id = $1", [p.ids.manager]);
    expect((await read(p)).body.data).toMatchObject({ ...FIRM, givenBy: "venue", updatedBy: "a former colleague" });
  });

  it("keeps the first of two saves made at once, the office's and the client's, and tells the second what stands", async () => {
    const p = await bench.place();
    // Two presses at the same moment, from both sides: one is kept, and the other is given it.
    const [ours, theirs] = await Promise.all([write(p, FIRM), say(p, COUPLE)]);
    expect([ours.status, theirs.status].sort()).toEqual([200, 409]);
    const [kept, told] = ours.status === 200 ? [ours, theirs] : [theirs, ours];
    expect(told.body.details).toMatchObject({ name: kept.body.data?.name, revision: 1, givenBy: kept.body.data?.givenBy });
    expect((await read(p)).body.data).toMatchObject({ name: kept.body.data?.name, revision: 1 });
    // One that waits behind another's, a later save this time.
    const { answer, waited } = await bench.asItLands(async (other) => {
      await other.query("SELECT 1 FROM proposals WHERE id = $1 FOR UPDATE", [p.proposalId]);
      await other.query("UPDATE proposal_bill_to SET name = 'Tom Example', given_by = 'client', updated_by = NULL, revision = 2 WHERE proposal_id = $1", [p.proposalId]);
    }, () => write(p, { ...FIRM, reference: "PO 78" }, 1));
    expect([waited, answer]).toMatchObject([true, { status: 409, body: { details: { name: "Tom Example", revision: 2, givenBy: "client" } } }]);
  });

  it("keeps nothing from a link that is closed, or for a proposal opened again, while the save was waiting", async () => {
    const [closed, reopened] = [await bench.place(), await bench.place()];
    const shut = await bench.asItLands(async (other) => {
      await other.query("SELECT 1 FROM proposals WHERE id = $1 FOR UPDATE", [closed.proposalId]);
      await other.query("UPDATE proposal_share_tokens SET revoked_at = now() WHERE proposal_id = $1", [closed.proposalId]);
    }, () => say(closed, COUPLE));
    expect([shut.waited, shut.answer]).toMatchObject([true, CLOSED]);
    const open = (save: () => Promise<Reply<unknown>>) => bench.asItLands((other) => other.query("UPDATE proposals SET status = 'sent' WHERE id = $1", [reopened.proposalId]), save);
    const said = await open(() => say(reopened, COUPLE));
    await bench.pool.query("UPDATE proposals SET status = 'accepted' WHERE id = $1", [reopened.proposalId]);
    const written = await open(() => write(reopened, COUPLE));
    expect([said, written]).toMatchObject([{ waited: true, answer: NOT_ACCEPTED }, { waited: true, answer: NOT_ACCEPTED }]);
    const filed = await bench.asItLands((other) => other.query("UPDATE proposals SET status = 'archived' WHERE id = $1", [reopened.proposalId]), () => say(reopened, COUPLE));
    expect(filed).toMatchObject({ waited: true, answer: ARCHIVED });
    expect([await rows(closed), await rows(reopened)]).toEqual([0, 0]);
  });

  it("offers the office the client's own address from the People Book, reads it and never writes it", async () => {
    const p = await bench.place();
    const [person, organisation, deal] = [randomUUID(), randomUUID(), randomUUID()];
    await bench.pool.query("INSERT INTO contacts (id, venue_id, name, postal_address) VALUES ($1, $2, 'Anna Example', E' 2 Sample Road \\n\\nExampletown')", [person, p.venueId]);
    await bench.pool.query("INSERT INTO client_accounts (id, venue_id, name, kind) VALUES ($1, $2, 'Example Events Ltd', 'organisation')", [organisation, p.venueId]);
    await bench.pool.query("INSERT INTO opportunities (id, venue_id, title, client_account_id, primary_contact_id) VALUES ($1, $2, 'TEST ONLY dinner', $3, $4)", [deal, p.venueId, organisation, person]);
    const known = async (): Promise<unknown> => (await read(p)).body.data?.known;
    const set = (table: "contacts" | "client_accounts" | "opportunities", id: string, change: string): Promise<unknown> => bench.pool.query(`UPDATE ${table} SET ${change} WHERE id = $1`, [id]);
    expect(await known()).toBeNull();
    await bench.pool.query("UPDATE proposals SET opportunity_id = $2 WHERE id = $1", [p.proposalId, deal]);
    const annas = { name: "Anna Example", address: "2 Sample Road\nExampletown" };
    expect(await known()).toEqual(annas);
    await set("client_accounts", organisation, "address = E'1 Sample Street\\nExampletown'");
    const theirs = { name: "Example Events Ltd", address: "1 Sample Street\nExampletown" };
    expect(await known()).toEqual(theirs);
    // Not to somebody who may not open the People Book, wherever the words are read from.
    const proposal = (await bench.db.select().from(proposals).where(eq(proposals.id, p.proposalId)))[0];
    if (proposal === undefined) throw new Error("the proposal is gone");
    const asRole = async (role: string): Promise<unknown> => (await officeBillTo(bench.db, proposal, { id: p.ids.staff, name: "Sam Staff", role, venueId: p.venueId, platformRole: "none" })).known;
    expect([await asRole("staff"), await asRole("client")]).toEqual([theirs, null]);
    // Written down by the office, nothing of it goes to the People Book; and the client's link never says that it is known.
    await write(p, COUPLE);
    expect(await known()).toEqual(theirs);
    expect((await look(p)).text).not.toMatch(/known|Sample Street/u);
    await set("client_accounts", organisation, "kind = 'household'");
    expect(await known()).toEqual(annas);
    await set("client_accounts", organisation, "kind = 'organisation', deleted_at = now()");
    expect(await known()).toEqual(annas);
    await set("contacts", person, "name = '+44 7700 900123', phone = '+44 7700 900123'");
    expect(await known()).toEqual({ ...annas, name: null });
    await set("contacts", person, "deleted_at = now()");
    expect(await known()).toBeNull();
    await set("contacts", person, "deleted_at = NULL");
    await set("opportunities", deal, "deleted_at = now()");
    expect(await known()).toBeNull();
  });

  it("changes nothing but its own row: not the proposal, its history, its agreement or its money", async () => {
    const p = await bench.place();
    const around = async (): Promise<unknown> => (await bench.pool.query(
      `SELECT to_jsonb(p) AS proposal, (SELECT count(*) FROM proposal_status_history h WHERE h.proposal_id = p.id) AS steps,
              (SELECT count(*) FROM proposal_contract_versions c WHERE c.proposal_id = p.id) AS agreements, (SELECT count(*) FROM payments m WHERE m.proposal_id = p.id) AS payments,
              (SELECT count(*) FROM general_audit_log a WHERE a.target_id = p.id::text) AS traces
       FROM proposals p WHERE p.id = $1`, [p.proposalId])).rows;
    const before = await around();
    expect([(await say(p, COUPLE)).status, (await write(p, FIRM, 1)).status]).toEqual([200, 200]);
    expect(await around()).toEqual(before);
  });

  it("takes thirty saves an hour from one connection, and reads on after that", async () => {
    const p = await bench.place();
    const server = Fastify();
    await server.register(rateLimit, { global: false });
    await server.register(proposalShareBillToRoutes, { db: bench.db, prefix: "/proposal-share" });
    try {
      const statuses: number[] = [];
      for (let press = 0; press < 31; press += 1) statuses.push((await server.inject({ method: "PUT", url: page(p), payload: { ...COUPLE, revision: 0 } })).statusCode);
      expect(statuses).toEqual([...Array.from({ length: 30 }, () => 200), 429]);
      expect((await server.inject({ method: "GET", url: page(p) })).statusCode).toBe(200);
    } finally {
      await server.close();
    }
  });

  describe("the table by itself", () => {
    const put = (p: Place, over: Record<string, unknown> = {}): Promise<QueryResult> => {
      const row = { proposal_id: p.proposalId, venue_id: p.venueId, name: "Anna Example", address: "2 Sample Road", reference: null, given_by: "client", updated_by: null, revision: 1, ...over };
      return bench.pool.query(`INSERT INTO proposal_bill_to (${Object.keys(row).join(", ")}) VALUES (${Object.keys(row).map((_, at) => `$${String(at + 1)}`).join(", ")})`, Object.values(row));
    };
    async function refusal(work: Promise<QueryResult>): Promise<{ readonly state: string | null; readonly by: string | null } | null> {
      try {
        await work;
        return null;
      } catch (error) {
        return { state: sqlStateOf(error) ?? null, by: error instanceof Error && "constraint" in error && typeof error.constraint === "string" ? error.constraint : null };
      }
    }

    it("has the columns the code reads, with their types and which of them can be empty", async () => {
      const { rows: columns } = await bench.pool.query<{ name: string; type: string; empty: boolean }>(
        `SELECT attname AS name, format_type(atttypid, atttypmod) AS type, NOT attnotnull AS empty
         FROM pg_attribute WHERE attrelid = 'proposal_bill_to'::regclass AND attnum > 0 AND NOT attisdropped ORDER BY attnum`);
      expect(columns).toEqual(getTableConfig(proposalBillTo).columns.map((column) => ({ name: column.name, type: column.getSQLType().replace("varchar", "character varying"), empty: !column.notNull })));
    });

    it("holds tidy words, whoever wrote them, for one proposal at its own venue", async () => {
      const p = await bench.place();
      const words = { state: "23514", by: "proposal_bill_to_words_check" };
      for (const field of ["name", "address", "reference"]) {
        for (const wrong of ["", " ", " A", "A ", "A\n", "\tA", "\rA"]) expect([field, wrong, await refusal(put(p, { [field]: wrong }))]).toEqual([field, wrong, words]);
      }
      expect(await refusal(put(p, { given_by: "nobody" }))).toEqual({ state: "23514", by: "proposal_bill_to_given_by_check" });
      for (const wrong of [{ given_by: "venue" }, { updated_by: p.ids.staff }]) expect([wrong, await refusal(put(p, wrong))]).toEqual([wrong, { state: "23514", by: "proposal_bill_to_by_whom_check" }]);
      expect(await refusal(put(p, { revision: 0 }))).toEqual({ state: "23514", by: "proposal_bill_to_revision_check" });
      const elsewhere = { state: "23503", by: "proposal_bill_to_proposal_venue_fk" };
      expect([await refusal(put(p, { venue_id: p.otherVenueId })), await refusal(put(p, { proposal_id: randomUUID() }))]).toEqual([elsewhere, elsewhere]);
      // Its words, or the mark that they went: never both, nor neither.
      const cleared = { state: "23514", by: "proposal_bill_to_cleared_check" };
      const empty = { name: null, address: null, given_by: null, cleared_at: "2028-03-01T02:00:00Z", cleared_for: "time" };
      for (const wrong of [{ name: null }, { address: null }, { given_by: null }, { cleared_for: "time" }, { cleared_at: "2028-03-01T02:00:00Z", cleared_for: "time" }, { ...empty, cleared_for: null }, { ...empty, cleared_at: null },
        { ...empty, name: "Anna Example" }, { ...empty, address: "2 Sample Road" }, { ...empty, reference: "PO 77" }, { ...empty, given_by: "client" }, { ...empty, updated_by: p.ids.staff }]) {
        expect([wrong, await refusal(put(p, wrong))]).toEqual([wrong, cleared]);
      }
      expect(await refusal(put(p, { ...empty, cleared_for: "asked" }))).toEqual({ state: "23514", by: "proposal_bill_to_cleared_for_check" });
      const gone = await bench.place();
      expect([await refusal(put(gone, empty)), await refusal(put(await bench.place(), { ...empty, cleared_for: "erasure" }))]).toEqual([null, null]);
      expect(await refusal(put(p, { address: "2 Sample Road\nExampletown", reference: "PO 77", given_by: "venue", updated_by: p.ids.staff }))).toBeNull();
      expect(await refusal(put(p))).toEqual({ state: "23505", by: "proposal_bill_to_pkey" });
    });

    it("goes with a proposal that is deleted", async () => {
      const p = await bench.place();
      const other = randomUUID();
      await bench.pool.query("INSERT INTO proposals (id, venue_id, title) VALUES ($1, $2, 'TEST ONLY supper')", [other, p.venueId]);
      expect([await refusal(put(p)), await refusal(put(p, { proposal_id: other }))]).toEqual([null, null]);
      await bench.pool.query("DELETE FROM proposals WHERE id = $1", [other]);
      expect([await rows({ ...p, proposalId: other }), await rows(p)]).toEqual([0, 1]);
    });
  });
});
