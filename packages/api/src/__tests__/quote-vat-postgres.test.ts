import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  QuoteVatStandsSchema, proposalVersionPayloadDigest,
  type ProposalPayments, type ProposalVersionPayload, type StaffContractVersion, type VatBasis, type VatTreatment, type VenueVat,
} from "@omnitwin/types";
import { ConfirmRuleBench, type Place, type Reply } from "./helpers/confirm-rule-db.js";
import { paymentsTestUrl } from "./helpers/payments-db.js";

// ---------------------------------------------------------------------------
// VAT on a quote (T-NNN), through the real routes on migrated PostgreSQL:
//
//   - the figures somebody read are held against the server's own, and what is
//     stored is that, or nothing;
//   - a venue that adds VAT takes no quote that says nothing of it, and every
//     other venue takes one as before;
//   - a quote being written and the venue's answer being changed wait for each
//     other: never the total of one answer over the lines of the other;
//   - a line added to a quote is counted with its VAT, in the same step;
//   - what is saved is what the client reads, signs and pays a share of.
//
// Every figure here is worked by hand.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";

type Registered = Exclude<VenueVat, { basis: "not_registered" }>;
const registered = (over: Partial<Registered> = {}): Registered => ({ basis: "included", number: "GB123456789", usualTreatment: "standard", wholeBookingOccasions: [], ...over });
const INCLUDED = registered();
const ADDED = registered({ basis: "added" });

interface Line { readonly description: string; readonly quantity: number; readonly unitAmountMinor: number; readonly vatTreatment?: VatTreatment }
interface Said { readonly basis: VatBasis; readonly vatMinor: number; readonly totalMinor: number }
/** A conference: the room exempt, lunch and a technician at 20%. £1,330.00. */
const DAY: readonly Line[] = [
  { description: "Meeting room", quantity: 1, unitAmountMinor: 45_000, vatTreatment: "exempt" },
  { description: "Lunch", quantity: 40, unitAmountMinor: 1_850, vatTreatment: "standard" },
  { description: "Technician", quantity: 4, unitAmountMinor: 3_500, vatTreatment: "standard" },
];
const unsaid = (lines: readonly Line[]): readonly Line[] => lines.map(({ vatTreatment: _word, ...line }) => line);
const DAY_INCLUDED: Said = { basis: "included", vatMinor: 14_666, totalMinor: 133_000 };
const DAY_ADDED: Said = { basis: "added", vatMinor: 17_600, totalMinor: 150_600 };

interface Made { readonly id: string; readonly subtotalMinor: number; readonly totalMinor: number; readonly vatBasis: VatBasis | null; readonly vatMinor: number | null; readonly lineItems: readonly (Line & { readonly lineTotalMinor: number; readonly vatRateBp: number | null; readonly vatMinor: number | null })[] }

describe.skipIf(paymentsTestUrl === undefined)("VAT on a quote, through its routes on migrated PostgreSQL", { timeout: 60_000 }, () => {
  let bench: ConfirmRuleBench;
  beforeAll(async () => { bench = await ConfirmRuleBench.open("quote_vat"); }, 180_000);
  afterAll(async () => { await bench?.close(); });

  /** The venue's answer as it stands from now on. */
  async function state(p: Place, vat: VenueVat | null): Promise<void> {
    const now = await bench.must(bench.call<{ readonly revision: number }>("GET", `/venues/${p.venueId}/billing-details`, p.admin));
    await bench.must(bench.call("PUT", `/venues/${p.venueId}/billing-details`, p.admin, { legalName: null, billingAddress: null, companyNumber: null, billContact: null, vat, revision: now.revision }));
  }
  /** A venue that stands so, with its proposal back in hand and no quote yet. */
  async function open(vat: VenueVat | null, options: Parameters<ConfirmRuleBench["place"]>[0] = {}): Promise<Place> {
    const p = await bench.place({ status: "sent", ...options });
    await bench.pool.query("UPDATE proposals SET status = 'draft' WHERE id = $1", [p.proposalId]);
    if (vat !== null) await state(p, vat);
    return p;
  }
  const write = (p: Place, lineItems: readonly Line[], vat?: Said, over: Record<string, unknown> = {}): Promise<Reply<Made>> =>
    bench.call("POST", "/quotes", p.staff, { venueId: p.venueId, proposalId: p.proposalId, name: "Autumn gala quote", lineItems, ...(vat === undefined ? {} : { vat }), ...over });
  const stored = async (p: Place): Promise<number> => (await bench.pool.query("SELECT 1 FROM quotes WHERE venue_id = $1", [p.venueId])).rowCount ?? -1;
  const words = (made: Made | undefined): unknown => made === undefined ? undefined
    : { basis: made.vatBasis, vat: made.vatMinor, lines: made.subtotalMinor, total: made.totalMinor, of: made.lineItems.map((line) => [line.vatTreatment, line.vatRateBp, line.vatMinor]) };

  describe("the total that was read", () => {
    it("is stored with the VAT of each line, either way the venue's prices are written", async () => {
      const included = await open(INCLUDED);
      const one = await write(included, DAY, DAY_INCLUDED);
      expect(one.status, one.text).toBe(201);
      expect(words(one.body.data)).toEqual({ basis: "included", vat: 14_666, lines: 133_000, total: 133_000, of: [["exempt", 0, 0], ["standard", 2000, 12_333], ["standard", 2000, 2_333]] });
      const added = await open(ADDED);
      const other = await write(added, DAY, DAY_ADDED);
      expect(words(other.body.data)).toEqual({ basis: "added", vat: 17_600, lines: 133_000, total: 150_600, of: [["exempt", 0, 0], ["standard", 2000, 14_800], ["standard", 2000, 2_800]] });
      // Read back, it says the same.
      expect(words((await bench.call<Made>("GET", `/quotes/${other.body.data?.id ?? ""}`, added.staff)).body.data)).toEqual(words(other.body.data));
    });

    it("is the lines' VAT added up, to the penny", async () => {
      const p = await open(ADDED);
      const three = Array.from({ length: 3 }, (): Line => ({ description: "Place", quantity: 1, unitAmountMinor: 1_013, vatTreatment: "standard" }));
      expect(await write(p, three, { basis: "added", vatMinor: 608, totalMinor: 3_647 })).toMatchObject({ status: 409, body: { code: "QUOTE_TOTAL_CHANGED", details: { vatMinor: 609, totalMinor: 3_648 } } });
      expect((await write(p, three, { basis: "added", vatMinor: 609, totalMinor: 3_648 })).status).toBe(201);
    });

    it("is refused where it is not the server's, which says its own, and nothing is written", async () => {
      const p = await open(ADDED);
      for (const vat of [{ ...DAY_ADDED, totalMinor: 1 }, { ...DAY_ADDED, vatMinor: 0, totalMinor: 133_000 }, { ...DAY_ADDED, vatMinor: 17_599, totalMinor: 150_599 }]) {
        const refused = await write(p, DAY, vat);
        expect([refused.status, refused.body.code]).toEqual([409, "QUOTE_TOTAL_CHANGED"]);
        // As the page reads it.
        expect(QuoteVatStandsSchema.parse(refused.body.details)).toEqual({ vat: ADDED, since: null, vatMinor: 17_600, totalMinor: 150_600 });
      }
      expect(await stored(p)).toBe(0);
      expect((await write(p, DAY, DAY_ADDED)).status).toBe(201);
      // The right total, and a penny out in how much of it is VAT.
      const other = await open(INCLUDED);
      expect(await write(other, DAY, { ...DAY_INCLUDED, vatMinor: 14_667 })).toMatchObject({ status: 409, body: { code: "QUOTE_TOTAL_CHANGED", details: { vatMinor: 14_666, totalMinor: 133_000 } } });
      expect(await stored(other)).toBe(0);
    });

    it("is refused where the venue's prices stand another way now, and says how, since when", async () => {
      const p = await open(INCLUDED);
      await state(p, ADDED);
      const refused = await write(p, DAY, DAY_INCLUDED);
      expect([refused.status, refused.body.code]).toEqual([409, "VENUE_VAT_CHANGED"]);
      const stands = QuoteVatStandsSchema.parse(refused.body.details);
      expect(stands).toEqual({ vat: ADDED, since: expect.any(String), vatMinor: null, totalMinor: null });
      expect(Math.abs(Date.parse(stands.since ?? "") - Date.now())).toBeLessThan(60_000);
      await state(p, { basis: "not_registered" });
      expect(await write(p, DAY, DAY_ADDED)).toMatchObject({ status: 409, body: { code: "VENUE_VAT_CHANGED", details: { vat: { basis: "not_registered" } } } });
      await state(p, null);
      expect(await write(p, unsaid(DAY), { basis: "not_registered", vatMinor: 0, totalMinor: 133_000 })).toMatchObject({ status: 409, body: { code: "VENUE_VAT_CHANGED", details: { vat: null } } });
      expect(await stored(p)).toBe(0);
    });

    it("keeps of a venue that is not registered that it is not, and no word on a line", async () => {
      const p = await open({ basis: "not_registered" });
      const made = await write(p, unsaid(DAY), { basis: "not_registered", vatMinor: 0, totalMinor: 133_000 });
      expect(words(made.body.data)).toEqual({ basis: "not_registered", vat: 0, lines: 133_000, total: 133_000, of: [[null, null, null], [null, null, null], [null, null, null]] });
    });

    it("may be nought, may have a hundred lines, and is refused by name where it is the VAT that takes it over the ceiling", async () => {
      const p = await open(ADDED);
      const line = (unitAmountMinor: number): Line => ({ description: "Season", quantity: 1, unitAmountMinor, vatTreatment: "standard" });
      expect(words((await write(p, [line(0)], { basis: "added", vatMinor: 0, totalMinor: 0 })).body.data)).toMatchObject({ vat: 0, total: 0, of: [["standard", 2000, 0]] });
      expect((await write(p, Array.from({ length: 100 }, () => line(1_013)), { basis: "added", vatMinor: 20_300, totalMinor: 121_600 })).status).toBe(201);
      const over = await write(p, [line(100_000_000)], { basis: "added", vatMinor: 20_000_000, totalMinor: 100_000_000 });
      expect([over.status, over.body.code, over.body.error])
        .toEqual([422, "QUOTE_TOTAL_EXCEEDS_LIMIT", "With its VAT this quote comes to more than £1,000,000, the most a quote can be. Nothing was saved."]);
      const lines = await write(p, [line(100_000_000), line(1)], { basis: "added", vatMinor: 0, totalMinor: 100_000_000 });
      expect([lines.status, lines.body.error]).toEqual([422, "Quote total exceeds the supported ceiling"]);
      await state(p, INCLUDED);
      expect((await write(p, [line(100_000_000)], { basis: "included", vatMinor: 16_666_667, totalMinor: 100_000_000 })).status).toBe(201);
    });
  });

  describe("a quote that says nothing of VAT, as a page of before sends it", () => {
    it("is written as ever where the prices are with VAT, where nobody has said and where the venue is not registered", async () => {
      for (const vat of [null, INCLUDED, { basis: "not_registered" } as const]) {
        const p = await open(vat);
        const made = await write(p, unsaid(DAY));
        expect([vat?.basis, made.status, words(made.body.data)])
          .toEqual([vat?.basis, 201, { basis: null, vat: null, lines: 133_000, total: 133_000, of: [[null, null, null], [null, null, null], [null, null, null]] }]);
      }
    });

    it("is refused where the venue adds VAT, in words that keep what was written", async () => {
      const p = await open(ADDED);
      const refused = await write(p, unsaid(DAY));
      expect([refused.status, refused.body.code, refused.body.error])
        .toEqual([409, "QUOTE_VAT_NOT_STATED", "This page is older than the venue's VAT settings, so its total could be too low. Nothing is saved. Copy what you wrote, then reload the page."]);
      expect(refused.body.details).toEqual({ vat: ADDED, since: null, vatMinor: null, totalMinor: null });
      expect(await stored(p)).toBe(0);
    });

    it("may not say it of its lines alone", async () => {
      const p = await open(INCLUDED);
      for (const [lines, vat] of [[DAY, undefined], [unsaid(DAY), DAY_INCLUDED], [DAY.slice(0, 1).concat(unsaid(DAY.slice(1))), DAY_INCLUDED]] as const) {
        expect((await write(p, lines, vat)).body.code).toBe("VALIDATION_ERROR");
      }
      expect(await stored(p)).toBe(0);
    });
  });

  // Pricing an enquiry works it: it gets its event with its first quote, and none with a quote that is refused.
  it("leaves nothing behind of a quote it refuses, not the event its enquiry would have had", async () => {
    const p = await open(ADDED);
    const enquiryId = await bench.enquiry(p, "Ruaridh Example");
    const eventOf = async (): Promise<string | null | undefined> => (await bench.pool.query<{ e: string | null }>("SELECT event_id AS e FROM enquiries WHERE id = $1", [enquiryId])).rows[0]?.e;
    const events = async (): Promise<unknown> => (await bench.pool.query("SELECT count(*)::int AS n FROM events WHERE venue_id = $1", [p.venueId])).rows[0];
    const before = await events();
    const on = { proposalId: null, enquiryId };
    expect((await write(p, DAY, { ...DAY_ADDED, totalMinor: 1 }, on)).status).toBe(409);
    expect([await eventOf(), await events()]).toEqual([null, before]);
    expect((await write(p, DAY, DAY_ADDED, on)).status).toBe(201);
    expect(await eventOf()).toEqual(expect.any(String));
  });

  describe("beside the venue's answer being changed", () => {
    const pidOf = async (client: PoolClient): Promise<number> => (await client.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]?.pid ?? -1;
    /** The connection that stands behind this one, once PostgreSQL itself says that one does. */
    async function waiterBehind(pid: number): Promise<number> {
      for (let tries = 0; tries < 400; tries += 1) {
        const { rows: [waiter] } = await bench.pool.query<{ pid: number }>("SELECT pid FROM pg_stat_activity WHERE $1::int = ANY(pg_blocking_pids(pid))", [pid]);
        if (waiter !== undefined) return waiter.pid;
        await new Promise((resolve) => { setTimeout(resolve, 25); });
      }
      throw new Error("nobody waits for that connection");
    }
    /** Holds the account of whoever acts, so that what they are writing stops where it says who wrote it. */
    async function heldUp<T>(userId: string, work: (holder: PoolClient) => Promise<T>): Promise<T> {
      const holder = await bench.pool.connect();
      try {
        await holder.query("BEGIN");
        await holder.query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE", [userId]);
        return await work(holder);
      } finally {
        await holder.query("ROLLBACK").catch(() => undefined);
        holder.release();
      }
    }

    it("is written whole by the answer it read, and the change waits for it", async () => {
      const p = await open(INCLUDED);
      const [made, turned] = await heldUp(p.ids.staff, async (holder) => {
        const quote = write(p, DAY, DAY_INCLUDED);
        const writing = await waiterBehind(await pidOf(holder));
        const change = state(p, ADDED);
        await waiterBehind(writing);
        await holder.query("COMMIT");
        return Promise.all([quote, change]);
      });
      expect(turned).toBeUndefined();
      expect([made.status, words(made.body.data)]).toMatchObject([201, { basis: "included", vat: 14_666, total: 133_000 }]);
      expect(await write(p, DAY, DAY_INCLUDED)).toMatchObject({ status: 409, body: { code: "VENUE_VAT_CHANGED" } });
    });

    it("waits for a change that came first, and is then refused by the new answer with nothing written", async () => {
      const p = await open(INCLUDED);
      const made = await heldUp(p.ids.admin, async (holder) => {
        // The change stops at its trace, with the row already another.
        const change = state(p, ADDED);
        const changing = await waiterBehind(await pidOf(holder));
        const quote = write(p, DAY, DAY_INCLUDED);
        await waiterBehind(changing);
        await holder.query("COMMIT");
        await change;
        return quote;
      });
      expect([made.status, made.body.code]).toEqual([409, "VENUE_VAT_CHANGED"]);
      expect(made.body.details).toMatchObject({ vat: { basis: "added" } });
      expect(await stored(p)).toBe(0);
    });

    it("meets no deadlock however many quotes and changes come at once, and every quote kept is whole", async () => {
      const p = await open(INCLUDED);
      const answers = await Promise.all([
        ...Array.from({ length: 24 }, (_, n) => n % 2 === 0 ? write(p, DAY, DAY_INCLUDED, { enquiryId: p.enquiryId }) : write(p, DAY, DAY_ADDED, { enquiryId: p.enquiryId })),
        (async () => {
          for (let n = 0; n < 24; n += 1) await state(p, n % 2 === 0 ? ADDED : INCLUDED);
          return null;
        })(),
      ]);
      const quotes = answers.filter((answer) => answer !== null);
      for (const answer of quotes) expect([201, 409]).toContain(answer.status);
      const { rows } = await bench.pool.query<{ basis: string; vat: number; total: number; lines: number; n: number }>(
        `SELECT q.vat_basis AS basis, q.vat_minor AS vat, q.total_minor AS total, sum(l.vat_minor)::int AS lines, count(*)::int AS n
         FROM quotes q JOIN quote_line_items l ON l.quote_id = q.id WHERE q.venue_id = $1 GROUP BY q.id`, [p.venueId]);
      expect(rows).toHaveLength(quotes.filter((answer) => answer.status === 201).length);
      for (const row of rows) expect(row).toEqual(row.basis === "added" ? { basis: "added", vat: 17_600, total: 150_600, lines: 17_600, n: 3 } : { basis: "included", vat: 14_666, total: 133_000, lines: 14_666, n: 3 });
    });
  });

  describe("a line added to a quote by its own route", () => {
    const add = (p: Place, quoteId: string, line: Line): Promise<Reply<Made>> => bench.call("POST", `/quotes/${quoteId}/line-items`, p.staff, line);
    const PIPER: Line = { description: "Piper", quantity: 1, unitAmountMinor: 1_013, vatTreatment: "standard" };

    it("is counted with its VAT, whichever way the quote is written", async () => {
      for (const [vat, said, expected] of [
        [INCLUDED, DAY_INCLUDED, { basis: "included", vat: 14_835, lines: 134_013, total: 134_013, last: ["standard", 2000, 169] }],
        [ADDED, DAY_ADDED, { basis: "added", vat: 17_803, lines: 134_013, total: 151_816, last: ["standard", 2000, 203] }],
      ] as const) {
        const p = await open(vat);
        const { id } = await bench.must(write(p, DAY, said));
        const more = await add(p, id, PIPER);
        expect(more.status, more.text).toBe(201);
        const { of, ...figures } = words((await bench.call<Made>("GET", `/quotes/${id}`, p.staff)).body.data) as { of: unknown[] };
        expect({ ...figures, last: of[3] }).toEqual(expected);
        // And a version can be made of it.
        expect((await version(p, id)).status).toBe(201);
      }
    });

    it("has to say how it stands exactly where the others do", async () => {
      const p = await open(INCLUDED);
      const said = await bench.must(write(p, DAY, DAY_INCLUDED));
      const plain = await bench.must(write(p, unsaid(DAY)));
      const { vatTreatment: _word, ...bare } = PIPER;
      expect(await add(p, said.id, bare)).toMatchObject({ status: 422, body: { code: "LINE_VAT_NOT_STATED" } });
      expect(await add(p, plain.id, PIPER)).toMatchObject({ status: 422, body: { code: "LINE_VAT_NOT_TAKEN" } });
      expect((await add(p, plain.id, bare)).status).toBe(201);
      expect((await bench.pool.query("SELECT quote_id AS id, count(*)::int AS n FROM quote_line_items WHERE quote_id = ANY($1) GROUP BY 1 ORDER BY 2", [[said.id, plain.id]])).rows)
        .toEqual([{ id: said.id, n: 3 }, { id: plain.id, n: 4 }]);
    });

    it("is refused where it is its VAT that takes the quote over the ceiling, and where the quote's own VAT does not add up", async () => {
      const p = await open(ADDED);
      const season = await bench.must(write(p, [{ ...PIPER, unitAmountMinor: 80_000_000 }], { basis: "added", vatMinor: 16_000_000, totalMinor: 96_000_000 }));
      const over = await add(p, season.id, { ...PIPER, unitAmountMinor: 4_000_000 });
      expect([over.status, over.body.code, over.body.error]).toEqual([422, "QUOTE_TOTAL_EXCEEDS_LIMIT", expect.stringMatching(/^With its VAT this quote/u)]);
      const { id } = await bench.must(write(p, DAY, DAY_ADDED));
      await bench.pool.query("UPDATE quote_line_items SET vat_treatment = NULL, vat_rate_bp = NULL, vat_minor = NULL WHERE quote_id = $1 AND sort_order = 1", [id]);
      expect(await add(p, id, PIPER)).toMatchObject({ status: 422, body: { code: "QUOTE_VAT_NOT_WHOLE" } });
    });
  });

  /** A version of a stored quote, as the desk saves one: its figures are the quote's own answer. */
  async function version(p: Place, quoteId: string, over: Record<string, unknown> = {}): Promise<Reply<{ readonly version: number }>> {
    const { data } = (await bench.call<Made>("GET", `/quotes/${quoteId}`, p.staff)).body;
    if (data === undefined) throw new Error("no such quote");
    return bench.call("POST", `/proposals/${p.proposalId}/versions`, p.staff, {
      schemaVersion: "venviewer.proposal-version.v1", title: "Autumn gala", clientMessage: null, configurationId: null, layoutRevision: null, capacityNote: null,
      quote: {
        quoteId, currency: "GBP", subtotalMinor: data.subtotalMinor, totalMinor: data.totalMinor,
        lineItems: data.lineItems.map(({ description, quantity, unitAmountMinor, lineTotalMinor, vatTreatment, vatRateBp, vatMinor }) => ({
          description, quantity, unitAmountMinor, lineTotalMinor,
          ...((vatTreatment ?? null) === null ? {} : { vat: { treatment: vatTreatment, rateBasisPoints: vatRateBp, vatMinor } }),
        })),
        ...(data.vatBasis === null ? {} : { vat: { basis: data.vatBasis, vatMinor: data.vatMinor } }),
        ...over,
      },
    });
  }
  const newest = async (p: Place): Promise<ProposalVersionPayload> => {
    const { rows: [row] } = await bench.pool.query<{ payload: ProposalVersionPayload; hash: string }>("SELECT payload, source_hash AS hash FROM proposal_versions WHERE proposal_id = $1 ORDER BY version DESC LIMIT 1", [p.proposalId]);
    if (row === undefined) throw new Error("no version");
    expect(proposalVersionPayloadDigest(row.payload)).toBe(row.hash);
    return row.payload;
  };

  describe("a version made of it", () => {
    it("keeps the quote's own VAT, whatever the page says of it", async () => {
      const p = await open(ADDED);
      const { id } = await bench.must(write(p, DAY, DAY_ADDED));
      expect((await version(p, id)).status).toBe(201);
      const kept = (await newest(p)).quote;
      expect(kept).toMatchObject({ quoteId: id, subtotalMinor: 133_000, totalMinor: 150_600, vat: { basis: "added", vatMinor: 17_600 } });
      expect(kept?.lineItems.map((line) => line.vat)).toEqual([{ treatment: "exempt", rateBasisPoints: 0, vatMinor: 0 }, { treatment: "standard", rateBasisPoints: 2000, vatMinor: 14_800 }, { treatment: "standard", rateBasisPoints: 2000, vatMinor: 2_800 }]);
      // Another word on a line is not taken: the saved quote stands.
      const other = kept?.lineItems.map((line, index) => index === 0 ? { ...line, vat: { treatment: "zero", rateBasisPoints: 0, vatMinor: 0 } } : line);
      expect((await version(p, id, { lineItems: other })).status).toBe(201);
      expect((await newest(p)).quote).toEqual(kept);
    });

    it("is refused where the figures name no saved quote, and says what is wrong where only its VAT is", async () => {
      const p = await open(ADDED);
      const before = await newest(p);
      const { id } = await bench.must(write(p, DAY, DAY_ADDED));
      expect(await version(p, id, { quoteId: null })).toMatchObject({ status: 422, body: { code: "QUOTE_VAT_NOT_TAKEN" } });
      expect(await version(p, id, { quoteId: randomUUID() })).toMatchObject({ status: 422, body: { code: "QUOTE_MISMATCH" } });
      const { quote } = await (async () => { await version(p, id); return newest(p); })();
      const whole = { lineItems: quote?.lineItems, vat: quote?.vat, totalMinor: quote?.totalMinor };
      await bench.pool.query("UPDATE quote_line_items SET vat_treatment = NULL, vat_rate_bp = NULL, vat_minor = NULL WHERE quote_id = $1 AND sort_order = 1", [id]);
      expect(await version(p, id, whole)).toMatchObject({ status: 422, body: { code: "QUOTE_VAT_NOT_WHOLE", error: "What this quote says of its VAT does not add up, so nothing can be made of it. Write the quote again. Nothing was saved." } });
      expect(before.quote).not.toHaveProperty("vat");
    });
  });

  it("is what the client accepts and signs, what a share is taken of, what the venue holds money against, and what the deal is worth", async () => {
    const p = await open(ADDED);
    const { rows: [deal] } = await bench.pool.query<{ id: string }>(
      "INSERT INTO opportunities (venue_id, title, stage, estimated_value_minor, currency) VALUES ($1, 'Autumn gala', 'qualified', 0, 'GBP') RETURNING id", [p.venueId]);
    await bench.pool.query("UPDATE proposals SET opportunity_id = $2, enquiry_id = NULL WHERE id = $1", [p.proposalId, deal?.id]);
    const { id } = await bench.must(write(p, DAY, DAY_ADDED));
    const saved = await bench.must(version(p, id));
    expect((await bench.pool.query("SELECT estimated_value_minor AS worth FROM opportunities WHERE id = $1", [deal?.id])).rows).toEqual([{ worth: 150_600 }]);

    const { token } = await bench.must(bench.call<{ readonly token: string }>("POST", `/proposals/${p.proposalId}/share-token`, p.staff, { version: saved.version }));
    await bench.must(bench.call("POST", `/proposal-share/${token}/approve`, {}, { version: saved.version, authorName: "Ada Client" }));
    const contract = await bench.must(bench.call<StaffContractVersion>("POST", `/proposals/${p.proposalId}/contract`, p.staff, { terms: "1. The deposit is 25%.", version: saved.version }));
    expect(contract.document.quote).toMatchObject({ totalMinor: 150_600, vat: { basis: "added", vatMinor: 17_600 } });

    const share = await bench.askFor(p, { version: saved.version, basis: "percent", percentBasisPoints: 2_500 });
    expect(share.amountMinor).toBe(37_650);
    await bench.record(p, share.id, 30_000);
    const held = await bench.must(bench.call<ProposalPayments>("GET", `/proposals/${p.proposalId}/payments`, p.staff));
    expect([held.heldMinor, held.acceptedTotalMinor]).toEqual([30_000, 150_600]);

    // A quote written straight for a deal, with no proposal, says the same of what that is worth.
    const { rows: [straight] } = await bench.pool.query<{ id: string }>(
      "INSERT INTO opportunities (venue_id, title, stage, estimated_value_minor, currency) VALUES ($1, 'Winter dinner', 'qualified', 0, 'GBP') RETURNING id", [p.venueId]);
    expect((await write(p, DAY, DAY_ADDED, { proposalId: undefined, opportunityId: straight?.id })).status).toBe(201);
    expect((await bench.pool.query("SELECT estimated_value_minor AS worth FROM opportunities WHERE id = $1", [straight?.id])).rows).toEqual([{ worth: 150_600 }]);
  });

  describe("what the desk, the deal and the client's page are told", () => {
    const desk = async (p: Place): Promise<{ readonly latestTotalMinor: number | null; readonly latestVatUnstated: string | null }> =>
      bench.must(bench.call("GET", `/proposals/${p.proposalId}`, p.staff));

    it("marks a figure that says nothing of VAT only at a venue that is registered, by how that writes its prices now, whatever its usual VAT is", async () => {
      const p = await open(null);
      const { id } = await bench.must(write(p, unsaid(DAY)));
      expect((await version(p, id)).status).toBe(201);
      const marks: unknown[] = [];
      const answers: readonly (VenueVat | null)[] = [null, { basis: "not_registered" }, INCLUDED, ADDED, registered({ basis: "added", usualTreatment: "reduced" }), registered({ basis: "added", usualTreatment: "exempt" })];
      for (const vat of answers) {
        await state(p, vat);
        marks.push((await desk(p)).latestVatUnstated);
      }
      expect(marks).toEqual([null, null, "included", "added", "added", "added"]);
      // One saved while the venue was not registered says nothing of it either.
      await state(p, { basis: "not_registered" });
      const none = await bench.must(write(p, unsaid(DAY), { basis: "not_registered", vatMinor: 0, totalMinor: 133_000 }));
      expect((await version(p, none.id)).status).toBe(201);
      const after: unknown[] = [];
      for (const vat of [{ basis: "not_registered" }, null, INCLUDED, ADDED] as const) {
        await state(p, vat);
        after.push((await desk(p)).latestVatUnstated);
      }
      expect(after).toEqual([null, null, "included", "added"]);
      await state(p, ADDED);
      const said = await bench.must(write(p, DAY, DAY_ADDED));
      expect((await version(p, said.id)).status).toBe(201);
      expect(await desk(p)).toMatchObject({ latestTotalMinor: 150_600, latestVatUnstated: null });
      const listed = await bench.server.inject({ method: "GET", url: "/proposals/desk?limit=50&offset=0", headers: p.staff });
      expect(listed.json<{ data: unknown[] }>().data).toEqual([expect.objectContaining({ id: p.proposalId, latestVatUnstated: null })]);
      // A version with no quote has no figure to say it of.
      await bench.must(bench.call("POST", `/proposals/${p.proposalId}/versions`, p.staff, {
        schemaVersion: "venviewer.proposal-version.v1", title: "Autumn gala", clientMessage: null, configurationId: null, layoutRevision: null, capacityNote: null, quote: null,
      }));
      expect(await desk(p)).toMatchObject({ latestTotalMinor: null, latestVatUnstated: null });
    });

    it("tells an organisation's page to say the sum before VAT, and no other page, and never who they are", async () => {
      const page = async (kind: "organisation" | "household" | null, vat: Registered, said: Said, lines = DAY): Promise<{ readonly text: string; readonly before: unknown }> => {
        const p = await open(vat);
        const account = kind === null ? null : (await bench.pool.query<{ id: string }>("INSERT INTO client_accounts (venue_id, name, kind) VALUES ($1, 'Brodick Example Ltd', $2) RETURNING id", [p.venueId, kind])).rows[0]?.id;
        const { rows: [deal] } = await bench.pool.query<{ id: string }>("INSERT INTO opportunities (venue_id, title, client_account_id) VALUES ($1, 'Autumn gala', $2) RETURNING id", [p.venueId, account]);
        await bench.pool.query("UPDATE proposals SET opportunity_id = $2, enquiry_id = NULL WHERE id = $1", [p.proposalId, deal?.id]);
        const { id } = await bench.must(write(p, lines, said));
        const saved = await bench.must(version(p, id));
        const { token } = await bench.must(bench.call<{ readonly token: string }>("POST", `/proposals/${p.proposalId}/share-token`, p.staff, { version: saved.version }));
        const answer = await bench.call<{ readonly payload?: { readonly saysBeforeVat?: true }; readonly saysBeforeVat?: true }>("GET", `/proposal-share/${token}`);
        expect(answer.status).toBe(200);
        return { text: answer.text, before: answer.body.data?.saysBeforeVat };
      };
      const organisation = await page("organisation", ADDED, DAY_ADDED);
      expect(organisation.before).toBe(true);
      expect(organisation.text).not.toMatch(/Brodick|organisation|clientAccount/u);
      expect((await page("household", ADDED, DAY_ADDED)).before).toBeUndefined();
      expect((await page(null, INCLUDED, DAY_INCLUDED)).before).toBeUndefined();
      // Nothing on it carries VAT, so there is no sum before it to say.
      expect((await page("organisation", INCLUDED, { basis: "included", vatMinor: 0, totalMinor: 45_000 }, DAY.slice(0, 1))).before).toBeUndefined();
    });
  });
});
