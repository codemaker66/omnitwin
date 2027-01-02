import type { PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { proposalVersionPayloadDigest, type ProposalVersionPayload, type QuoteSnapshot, type SaveVenueBillingDetails, type VenueBillingDetails } from "@omnitwin/types";
import { ConfirmRuleBench, type Place, type Reply } from "./helpers/confirm-rule-db.js";
import { paymentsTestUrl } from "./helpers/payments-db.js";
import { QUOTE_VAT_ADDED, QUOTE_VAT_INCLUDED } from "./helpers/quote-with-vat.js";

// ---------------------------------------------------------------------------
// Who the venue is on paper and how its prices stand with VAT (T-1162), through
// the real routes on migrated PostgreSQL:
//
//   - its administrators and managers save them; whoever writes its quotes
//     reads them; nobody else is told a word;
//   - a save over details somebody changed meanwhile is refused with the
//     details as they stand, also when two are pressed at once;
//   - a VAT answer that changes leaves a trace, without what stands on paper;
//   - a save and a quote being written wait for each other and never for good;
//   - a quote whose rows say its VAT keeps it in the version made of it.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";

const NONE: VenueBillingDetails = { legalName: null, billingAddress: null, companyNumber: null, billContact: null, vat: null, revision: 0, updatedAt: null, updatedBy: null };
const ON_PAPER = { legalName: "Example Rooms Ltd", billingAddress: "1 Example Street\nGlasgow\nG1 1AA", companyNumber: "SC123456", billContact: "bills@venue.example" };
const WITH_VAT = { basis: "included", number: "GB123456789", usualTreatment: "standard", wholeBookingOccasions: ["wedding"] } as const;
type Values = Omit<SaveVenueBillingDetails, "revision">;
const INCLUDED: Values = { ...ON_PAPER, vat: { ...WITH_VAT, wholeBookingOccasions: ["wedding"] } };
const ADDED: Values = { ...ON_PAPER, vat: { ...WITH_VAT, basis: "added", wholeBookingOccasions: ["wedding"] } };

describe.skipIf(paymentsTestUrl === undefined)("the venue's billing details, through their routes on migrated PostgreSQL", () => {
  let bench: ConfirmRuleBench;
  beforeAll(async () => { bench = await ConfirmRuleBench.open("billing"); }, 180_000);
  afterAll(async () => { await bench?.close(); });

  const url = (venueId: string): string => `/venues/${venueId}/billing-details`;
  const read = (p: Place, headers = p.staff): Promise<Reply<VenueBillingDetails>> => bench.call("GET", url(p.venueId), headers);
  const save = (p: Place, values: Values, revision = 0, headers = p.admin): Promise<Reply<VenueBillingDetails>> =>
    bench.call("PUT", url(p.venueId), headers, { ...values, revision });
  const traces = async (p: Place): Promise<readonly { readonly actor: string; readonly metadata: Record<string, unknown>; readonly text: string }[]> =>
    (await bench.pool.query<{ actor: string; metadata: Record<string, unknown>; text: string }>(
      `SELECT actor_user_id AS actor, metadata, to_jsonb(a)::text AS text FROM general_audit_log a
       WHERE action = 'venue_billing.vat_changed' AND target_type = 'venue' AND target_id = $1 ORDER BY created_at, id`, [p.venueId])).rows;
  const turnedAt = async (p: Place): Promise<Date | null | undefined> =>
    (await bench.pool.query<{ at: Date | null }>("SELECT vat_basis_changed_at AS at FROM venue_billing_details WHERE venue_id = $1", [p.venueId])).rows[0]?.at;

  it("are none until the venue writes them, and then say who saved them and when", async () => {
    const p = await bench.place();
    expect((await read(p)).body.data).toEqual(NONE);
    const made = await save(p, { ...INCLUDED, billingAddress: " 1 Example Street\r\n\r\nGlasgow \r\nG1 1AA\r\n", vat: { ...WITH_VAT, number: "gb 123 4567 89", wholeBookingOccasions: ["wedding"] } }, 0, p.manager);
    expect(made.status, made.text).toBe(200);
    expect(made.body.data).toEqual({ ...INCLUDED, revision: 1, updatedBy: "Moira Manager", updatedAt: expect.any(String) });
    expect(Math.abs(Date.parse(made.body.data?.updatedAt ?? "") - Date.now())).toBeLessThan(60_000);
    expect((await read(p)).body.data).toEqual(made.body.data);
  });

  it("can be kept a part at a time, taken away again, and never lose count", async () => {
    const p = await bench.place();
    const nameOnly: Values = { legalName: "Example Rooms Ltd", billingAddress: null, companyNumber: " ", billContact: "", vat: null };
    expect((await save(p, nameOnly)).body.data).toMatchObject({ legalName: "Example Rooms Ltd", companyNumber: null, billContact: null, vat: null, revision: 1 });
    expect((await save(p, { ...nameOnly, vat: { basis: "not_registered" } }, 1)).body.data).toMatchObject({ vat: { basis: "not_registered" }, revision: 2 });
    expect((await save(p, INCLUDED, 2)).body.data).toMatchObject({ ...INCLUDED, revision: 3 });
    const { revision: _revision, updatedAt: _at, updatedBy: _by, ...nothing } = NONE;
    expect((await save(p, nothing, 3)).body.data).toMatchObject({ ...nothing, revision: 4, updatedBy: "Isla Admin" });
    // Saving nothing over nothing leaves nothing behind.
    const other = await bench.place();
    expect((await save(other, nothing)).body.data).toEqual(NONE);
    expect((await bench.pool.query("SELECT 1 FROM venue_billing_details WHERE venue_id = $1", [other.venueId])).rowCount).toBe(0);
  });

  it("are saved by the venue's administrators and managers, read by whoever writes its quotes, and told to nobody else", async () => {
    const p = await bench.place();
    const kept = await save(p, INCLUDED);
    const client = { authorization: p.staff["authorization"]?.replace('"role":"staff"', '"role":"client"') ?? "" };
    const everyone = {
      staff: [p.staff, 200, 403], sales: [p.sales, 200, 403], manager: [p.manager, 200, 200], admin: [p.admin, 200, 200], "a platform administrator": [p.platformAdmin, 200, 200],
      hallkeeper: [p.hallkeeper, 403, 403], "a client with an account here": [client, 403, 403],
      "another venue's administrator": [p.otherAdmin, 404, 404], "another venue's staff": [p.otherStaff, 404, 404], nobody: [{}, 401, 401],
    } as const;
    for (const [who, [headers, reads, saves]] of Object.entries(everyone)) {
      const [seen, saved] = [await read(p, headers), await save(p, INCLUDED, 1, headers)];
      expect([who, seen.status, saved.status]).toEqual([who, reads, saves]);
      for (const answer of [seen, saved]) if (answer.status !== 200) expect([who, /Example|SC123456|GB\d/u.test(answer.text)]).toEqual([who, false]);
      if (reads === 404) expect([seen.body.code, saved.body.code]).toEqual(["VENUE_NOT_FOUND", "VENUE_NOT_FOUND"]);
    }
    expect((await read(p)).body.data).toEqual(kept.body.data);
    expect((await bench.call("GET", url(p.otherVenueId), p.otherAdmin)).body.data).toEqual(NONE);
  });

  it("refuse part of an answer, a number that is not written as one, and a save that does not say what it was begun from", async () => {
    const p = await bench.place();
    const bodies: readonly object[] = [
      {}, INCLUDED, { ...INCLUDED, revision: -1 }, { ...INCLUDED, revision: 0, bank: "made up" }, { ...INCLUDED, revision: 0, legalName: "x".repeat(201) },
      { ...INCLUDED, revision: 0, vat: { basis: "included" } }, { ...INCLUDED, revision: 0, vat: { ...WITH_VAT, number: "GB12345678" } },
      { ...INCLUDED, revision: 0, vat: { ...WITH_VAT, basis: "not_registered" } }, { ...INCLUDED, revision: 0, vat: { ...WITH_VAT, wholeBookingOccasions: ["A birthday"] } },
    ];
    for (const body of bodies) {
      const said = JSON.stringify(body);
      expect([said, (await bench.call("PUT", url(p.venueId), p.admin, body)).body.code]).toEqual([said, "VALIDATION_ERROR"]);
    }
    expect((await read(p)).body.data).toEqual(NONE);
    expect(await traces(p)).toEqual([]);
  });

  it("answer for a venue that is there and an address that is one, and are kept by nobody on the way", async () => {
    const p = await bench.place();
    for (const method of ["GET", "PUT"] as const) {
      expect((await bench.call(method, "/venues/nowhere/billing-details", p.admin, method === "PUT" ? { ...INCLUDED, revision: 0 } : undefined)).status).toBe(400);
    }
    for (const answer of [
      await bench.server.inject({ method: "GET", url: url(p.venueId), headers: p.staff }),
      await bench.server.inject({ method: "PUT", url: url(p.venueId), headers: p.admin, payload: { ...INCLUDED, revision: 0 } }),
    ]) expect([answer.statusCode, answer.headers["cache-control"]]).toEqual([200, "private, no-store"]);
    await bench.pool.query("UPDATE venues SET deleted_at = now() WHERE id = $1", [p.venueId]);
    expect(await save(p, ADDED, 1)).toMatchObject({ status: 404, body: { code: "VENUE_NOT_FOUND" } });
    expect(await read(p, p.platformAdmin)).toMatchObject({ status: 404 });
  });

  it("refuse a save made over details that were changed meanwhile, and say how they stand", async () => {
    const p = await bench.place();
    // Begun from details that are not there: nothing is kept, and that is said.
    expect(await save(p, INCLUDED, 3)).toMatchObject({ status: 409, body: { code: "BILLING_DETAILS_CHANGED", details: NONE } });
    expect((await read(p)).body.data).toEqual(NONE);
    await save(p, INCLUDED, 0, p.manager);
    for (const revision of [0, 2, 9]) {
      const late = await save(p, ADDED, revision);
      expect([revision, late.status, late.body.code]).toEqual([revision, 409, "BILLING_DETAILS_CHANGED"]);
      expect(late.body.details).toMatchObject({ ...INCLUDED, revision: 1, updatedBy: "Moira Manager" });
    }
    expect((await save(p, ADDED, 1)).body.data).toMatchObject({ ...ADDED, revision: 2, updatedBy: "Isla Admin" });
  });

  it("are saved once when the same save comes again after its answer was lost", async () => {
    const p = await bench.place();
    const first = await save(p, INCLUDED);
    expect(await save(p, INCLUDED)).toMatchObject({ status: 200, body: { data: first.body.data } });
    const second = await save(p, ADDED, 1);
    expect(await save(p, ADDED, 1, p.manager)).toMatchObject({ status: 200, body: { data: second.body.data } });
    expect(second.body.data).toMatchObject({ revision: 2, updatedBy: "Isla Admin" });
    expect(await traces(p)).toHaveLength(2);
  });

  it("say a former colleague saved them once that person has no account", async () => {
    const p = await bench.place();
    await save(p, INCLUDED, 0, p.manager);
    await bench.pool.query("DELETE FROM general_audit_log WHERE actor_user_id = $1", [p.ids.manager]);
    await bench.pool.query("DELETE FROM users WHERE id = $1", [p.ids.manager]);
    expect((await read(p)).body.data).toMatchObject({ ...INCLUDED, updatedBy: "a former colleague" });
  });

  it("leave a trace of each change to a VAT answer: who, from what to what, and nothing that stands on paper", async () => {
    const p = await bench.place();
    await save(p, { ...ON_PAPER, vat: null }, 0, p.manager);
    expect(await traces(p)).toEqual([]);
    await save(p, INCLUDED, 1, p.manager);
    expect(await turnedAt(p)).toBeNull();
    await save(p, { ...INCLUDED, legalName: "Another Example Ltd" }, 2);
    await save(p, ADDED, 3);
    const turned = await turnedAt(p);
    expect(turned).toBeInstanceOf(Date);
    await save(p, { ...ADDED, vat: { ...WITH_VAT, basis: "added", number: "GB987654321", wholeBookingOccasions: [] } }, 4);
    expect(await turnedAt(p)).toEqual(turned);
    const kept = await traces(p);
    const side = (basis: string | null, usualTreatment: string | null, wholeBookingOccasions: readonly string[]) => ({ basis, usualTreatment, wholeBookingOccasions });
    expect(kept.map(({ actor, metadata }) => ({ actor, ...metadata }))).toEqual([
      { actor: p.ids.manager, venueId: p.venueId, from: side(null, null, []), to: side("included", "standard", ["wedding"]), numberChanged: true },
      { actor: p.ids.admin, venueId: p.venueId, from: side("included", "standard", ["wedding"]), to: side("added", "standard", ["wedding"]), numberChanged: false },
      { actor: p.ids.admin, venueId: p.venueId, from: side("added", "standard", ["wedding"]), to: side("added", "standard", []), numberChanged: true },
    ]);
    for (const { text } of kept) expect(text).not.toMatch(/Example|SC123456|GB\d|bills@/u);
  });

  it("count since when prices are written another way from the answer's return, once it was taken back", async () => {
    const p = await bench.place();
    const hoursAgo = async (hours: number): Promise<void> => { await bench.pool.query("UPDATE venue_billing_details SET vat_basis_changed_at = now() - make_interval(hours => $2) WHERE venue_id = $1", [p.venueId, hours]); };
    const age = async (): Promise<number> => Math.round((Date.now() - ((await turnedAt(p))?.getTime() ?? Number.NaN)) / 3_600_000);
    // The first answer is no change, however long the rest had stood before it.
    await save(p, { ...ON_PAPER, vat: null });
    await save(p, INCLUDED, 1);
    expect(await turnedAt(p)).toBeNull();
    await save(p, { ...INCLUDED, vat: null }, 2);
    expect(await age()).toBe(0);
    await hoursAgo(3);
    // Another word on the paper changes nothing of it.
    await save(p, { ...INCLUDED, legalName: "Another Example Ltd", vat: null }, 3);
    expect(await age()).toBe(3);
    await save(p, ADDED, 4);
    expect(await age()).toBe(0);
  });

  const pidOf = async (client: PoolClient): Promise<number> => (await client.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]?.pid ?? -1;
  /** The connection that stands behind this one, once PostgreSQL itself says that one does. */
  async function waiterBehind(pid: number): Promise<number> {
    for (let tries = 0; tries < 200; tries += 1) {
      const { rows: [waiter] } = await bench.pool.query<{ pid: number }>("SELECT pid FROM pg_stat_activity WHERE $1::int = ANY(pg_blocking_pids(pid))", [pid]);
      if (waiter !== undefined) return waiter.pid;
      await new Promise((resolve) => { setTimeout(resolve, 25); });
    }
    throw new Error("nobody waits for that connection");
  }
  /** A connection of a colleague's own, with a transaction open while `work` goes on. */
  async function beside<T>(work: (theirs: PoolClient) => Promise<T>): Promise<T> {
    const theirs = await bench.pool.connect();
    try {
      await theirs.query("BEGIN");
      return await work(theirs);
    } finally {
      await theirs.query("ROLLBACK").catch(() => undefined);
      theirs.release();
    }
  }
  const theirRow = (theirs: PoolClient, p: Place, basis: string): Promise<unknown> => theirs.query(
    `INSERT INTO venue_billing_details (venue_id, legal_name, vat_basis, vat_number, usual_vat_treatment, updated_by) VALUES ($1, 'Example Rooms Ltd', $2, 'GB123456789', 'standard', $3)`,
    [p.venueId, basis, p.ids.manager]);

  it("keep the first of two first saves made at once, and tell the other what stands", async () => {
    const p = await bench.place();
    const late = await beside(async (theirs) => {
      await theirRow(theirs, p, "added");
      const mine = save(p, INCLUDED);
      await waiterBehind(await pidOf(theirs));
      await theirs.query("COMMIT");
      return mine;
    });
    expect([late.status, late.body.code]).toEqual([409, "BILLING_DETAILS_CHANGED"]);
    expect(late.body.details).toMatchObject({ vat: { basis: "added" }, revision: 1, updatedBy: "Moira Manager" });
    expect((await read(p)).body.data).toEqual(late.body.details);
    expect(await traces(p)).toEqual([]);
  });

  it("are saved where the other of two first saves was given up", async () => {
    const p = await bench.place();
    const mine = await beside(async (theirs) => {
      await theirRow(theirs, p, "added");
      const saving = save(p, INCLUDED);
      await waiterBehind(await pidOf(theirs));
      await theirs.query("ROLLBACK");
      return saving;
    });
    expect(mine.body.data).toMatchObject({ ...INCLUDED, revision: 1, updatedBy: "Isla Admin" });
  });

  it("keep the first of two later saves made at once, and tell the other what stands", async () => {
    const p = await bench.place();
    await save(p, INCLUDED);
    const late = await beside(async (theirs) => {
      await theirs.query("UPDATE venue_billing_details SET vat_basis = 'added', revision = 2 WHERE venue_id = $1", [p.venueId]);
      const mine = save(p, { ...INCLUDED, legalName: "Another Example Ltd" }, 1);
      await waiterBehind(await pidOf(theirs));
      await theirs.query("COMMIT");
      return mine;
    });
    expect(late).toMatchObject({ status: 409, body: { details: { legalName: "Example Rooms Ltd", vat: { basis: "added" }, revision: 2 } } });
  });

  // Whoever writes a quote takes these answers last, after the proposal and the
  // enquiry, and holds them. Here a transaction stands for it, step by step;
  // the quote's own route is held to the same in quote-vat-postgres.test.ts.
  describe("beside a quote being written from them", () => {
    const upToTheEnquiry = async (theirs: PoolClient, p: Place): Promise<void> => {
      await theirs.query("SELECT 1 FROM proposals WHERE id = $1 FOR UPDATE", [p.proposalId]);
      await theirs.query("SELECT 1 FROM enquiries WHERE id = $1 FOR UPDATE", [p.enquiryId]);
    };
    const statement = async (theirs: PoolClient, p: Place): Promise<string | undefined> =>
      (await theirs.query<{ basis: string }>("SELECT vat_basis AS basis FROM venue_billing_details WHERE venue_id = $1 FOR SHARE", [p.venueId])).rows[0]?.basis;
    const writeQuote = (theirs: PoolClient, p: Place): Promise<unknown> => theirs.query(
      `INSERT INTO quotes (venue_id, proposal_id, enquiry_id, name, subtotal_minor, total_minor, vat_basis, vat_minor, created_by) VALUES ($1, $2, $3, 'Autumn gala', 1200, 1200, 'included', 200, $4)`,
      [p.venueId, p.proposalId, p.enquiryId, p.ids.admin]);

    it("wait for a quote that read them first, which is stored whole under the old answer", async () => {
      const p = await bench.place();
      await save(p, INCLUDED);
      const saved = await beside(async (theirs) => {
        await upToTheEnquiry(theirs, p);
        expect(await statement(theirs, p)).toBe("included");
        const mine = save(p, ADDED, 1);
        await waiterBehind(await pidOf(theirs));
        expect(await statement(theirs, p)).toBe("included");
        await writeQuote(theirs, p);
        await theirs.query("COMMIT");
        return mine;
      });
      expect(saved.body.data).toMatchObject({ ...ADDED, revision: 2 });
      expect((await bench.pool.query("SELECT vat_basis FROM quotes WHERE proposal_id = $1", [p.proposalId])).rows).toEqual([{ vat_basis: "included" }]);
    });

    it("are waited for by a quote that comes to them second, which then reads the new answer", async () => {
      const p = await bench.place();
      await save(p, INCLUDED);
      await beside(async (holder) => {
        // The save stops at its trace, with its row already changed.
        await holder.query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE", [p.ids.admin]);
        const mine = save(p, ADDED, 1);
        const saving = await waiterBehind(await pidOf(holder));
        await beside(async (theirs) => {
          await upToTheEnquiry(theirs, p);
          const reading = statement(theirs, p);
          await waiterBehind(saving);
          await holder.query("COMMIT");
          expect(await reading).toBe("added");
        });
        expect((await mine).body.data).toMatchObject({ ...ADDED, revision: 2 });
      });
    });
  });

  describe("the VAT of a stored quote", () => {
    /** The quote's rows as whoever writes a quote with VAT would leave them. */
    async function store(p: Place, quote: QuoteSnapshot, status = "draft"): Promise<string> {
      const { rows: [made] } = await bench.pool.query<{ id: string }>(
        `INSERT INTO quotes (venue_id, proposal_id, name, status, subtotal_minor, total_minor, vat_basis, vat_minor) VALUES ($1, $2, 'Autumn gala', $3, $4, $5, $6, $7) RETURNING id`,
        [p.venueId, p.proposalId, status, quote.subtotalMinor, quote.totalMinor, quote.vat?.basis ?? null, quote.vat?.vatMinor ?? null]);
      for (const [index, line] of quote.lineItems.entries()) {
        await bench.pool.query(
          `INSERT INTO quote_line_items (quote_id, description, quantity, unit_amount_minor, line_total_minor, sort_order, vat_treatment, vat_rate_bp, vat_minor) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [made?.id, line.description, line.quantity, line.unitAmountMinor, line.lineTotalMinor, index, line.vat?.treatment ?? null, line.vat?.rateBasisPoints ?? null, line.vat?.vatMinor ?? null]);
      }
      return made?.id ?? "";
    }
    /** A version saved from a page of before, which says nothing of VAT and gives its lines' sum for the total. */
    const version = (p: Place, quoteId: string, quote: QuoteSnapshot, over: Partial<QuoteSnapshot> = {}): Promise<Reply<unknown>> => {
      const { vat: _vat, ...said } = quote;
      return bench.call("POST", `/proposals/${p.proposalId}/versions`, p.staff, {
        schemaVersion: "venviewer.proposal-version.v1", title: "Autumn gala", clientMessage: null, configurationId: null, layoutRevision: null, capacityNote: null,
        quote: { ...said, quoteId, totalMinor: said.subtotalMinor, lineItems: said.lineItems.map(({ vat: _line, ...line }) => line), ...over },
      });
    };
    const newest = async (p: Place): Promise<{ readonly quote: ProposalVersionPayload["quote"]; readonly hashed: boolean } | undefined> => {
      const { rows: [row] } = await bench.pool.query<{ payload: ProposalVersionPayload; hash: string }>(
        "SELECT payload, source_hash AS hash FROM proposal_versions WHERE proposal_id = $1 ORDER BY version DESC LIMIT 1", [p.proposalId]);
      return row === undefined ? undefined : { quote: row.payload.quote, hashed: proposalVersionPayloadDigest(row.payload) === row.hash };
    };
    const open = async (): Promise<Place> => {
      const p = await bench.place({ status: "sent" });
      await bench.pool.query("UPDATE proposals SET status = 'draft' WHERE id = $1", [p.proposalId]);
      return p;
    };

    it("is kept in the version made of it, on the quote and on each line, whichever way its prices are written", async () => {
      const p = await open();
      for (const quote of [QUOTE_VAT_INCLUDED, QUOTE_VAT_ADDED]) {
        const quoteId = await store(p, quote);
        const saved = await version(p, quoteId, quote);
        expect(saved.status, saved.text).toBe(201);
        expect(await newest(p)).toEqual({ quote: { ...quote, quoteId }, hashed: true });
      }
    });

    it("is not a word where its rows say none, so such a version reads and hashes as ever", async () => {
      const p = await open();
      const { vat: _vat, ...plain } = QUOTE_VAT_INCLUDED;
      const quote: QuoteSnapshot = { ...plain, lineItems: plain.lineItems.map(({ vat: _line, ...line }) => line) };
      const quoteId = await store(p, quote);
      expect((await version(p, quoteId, quote)).status).toBe(201);
      const kept = await newest(p);
      expect(kept).toEqual({ quote: { ...quote, quoteId }, hashed: true });
      expect(JSON.stringify(kept)).not.toMatch(/vat/iu);
    });

    it("is never taken from what is sent, and a quote whose rows do not agree with each other makes no version, and says why", async () => {
      const p = await open();
      const before = await newest(p);
      const quoteId = await store(p, QUOTE_VAT_INCLUDED);
      const said = { vat: { basis: "included", vatMinor: 14_666 }, lineItems: QUOTE_VAT_INCLUDED.lineItems } as const;
      // Figures that name no saved quote are nobody's sum.
      expect(await version(p, quoteId, QUOTE_VAT_INCLUDED, { ...said, quoteId: null })).toMatchObject({ status: 422, body: { code: "QUOTE_VAT_NOT_TAKEN" } });
      // A page that says the whole total of a quote with VAT on top, and not a word of it, is held to the lines' sum.
      const added = await store(p, QUOTE_VAT_ADDED);
      expect(await version(p, added, QUOTE_VAT_ADDED, { totalMinor: QUOTE_VAT_ADDED.totalMinor })).toMatchObject({ status: 422, body: { code: "QUOTE_MISMATCH" } });
      await bench.pool.query("UPDATE quote_line_items SET vat_treatment = NULL, vat_rate_bp = NULL, vat_minor = NULL WHERE quote_id = $1 AND sort_order = 1", [quoteId]);
      for (const over of [{}, said]) expect(await version(p, quoteId, QUOTE_VAT_INCLUDED, over)).toMatchObject({ status: 422, body: { code: "QUOTE_VAT_NOT_WHOLE" } });
      expect(await newest(p)).toEqual(before);
    });
  });
});
