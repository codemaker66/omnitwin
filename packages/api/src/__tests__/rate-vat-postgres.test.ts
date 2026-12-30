import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PriceEstimateResponseSchema, VAT_TREATMENTS, type VatTreatment, type VenueVat } from "@omnitwin/types";
import { pricingDeskRoutes } from "../routes/pricing-desk.js";
import { pricingRuleRoutes } from "../routes/pricing-rules.js";
import { ConfirmRuleBench, HOLD_DAY, type Place, type Reply } from "./helpers/confirm-rule-db.js";
import { paymentsTestUrl } from "./helpers/payments-db.js";

// ---------------------------------------------------------------------------
// The VAT of a rate on the price list (T-NNN), through the real routes on
// migrated PostgreSQL:
//
//   - a rate has the venue's usual VAT until somebody gives it its own, and
//     only whoever may write its price can do that;
//   - every place that compares two rates knows of it: what was seen when the
//     form was opened, a suggestion accepted twice, the record of a change;
//   - a page from before, which does not say it, leaves it as it is;
//   - it is told, with how the prices are written, to whoever reads the prices.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";

interface Rate { readonly id: string; readonly name: string; readonly amount: string; readonly vatTreatment: VatTreatment | null; readonly otherVat?: VatTreatment }
interface Desk { readonly rules: readonly (Rate & { readonly history: readonly { readonly summary: string }[] })[]; readonly vat: unknown }

const NUMBER = "GB123456789";
const registered = (basis: "included" | "added", usualTreatment: VatTreatment = "standard"): VenueVat => ({ basis, number: NUMBER, usualTreatment, wholeBookingOccasions: ["wedding"] });

describe.skipIf(paymentsTestUrl === undefined)("the VAT of a rate, through the price list's routes on migrated PostgreSQL", () => {
  let bench: ConfirmRuleBench;
  let prices: FastifyInstance;
  beforeAll(async () => {
    bench = await ConfirmRuleBench.open("ratevat");
    prices = Fastify();
    await prices.register(pricingRuleRoutes, { db: bench.db, prefix: "/venues/:venueId/pricing" });
    await prices.register(pricingDeskRoutes, { db: bench.db, prefix: "/venues/:venueId/pricing-desk" });
    await prices.ready();
  }, 180_000);
  afterAll(async () => { await prices?.close(); await bench?.close(); });

  type Headers = Record<string, string>;
  async function call<T>(method: "GET" | "POST" | "PATCH", url: string, headers: Headers, payload?: Record<string, unknown>): Promise<Reply<T>> {
    const res = await prices.inject({ method, url, headers, ...(payload === undefined ? {} : { payload }) });
    return { status: res.statusCode, replay: undefined, text: res.body, body: res.body === "" ? {} : res.json() };
  }
  const list = (p: Place): string => `/venues/${p.venueId}/pricing`;
  const EVENING = { name: "Evening hire", type: "flat_rate", amount: 2800, appliesFrom: "19:00", appliesUntil: "00:30" } as const;
  const add = (p: Place, over: Record<string, unknown> = {}, headers: Headers = p.manager): Promise<Reply<Rate>> => call("POST", list(p), headers, { ...EVENING, spaceId: p.spaceId, ...over });
  const change = (p: Place, id: string, payload: Record<string, unknown>, headers: Headers = p.manager): Promise<Reply<Rate>> => call("PATCH", `${list(p)}/${id}`, headers, payload);
  const evening = async (p: Place, over: Record<string, unknown> = {}): Promise<string> => (await bench.must(add(p, over))).id;
  const stored = async (id: string): Promise<{ readonly amount: string; readonly vat: string | null } | undefined> =>
    (await bench.pool.query<{ amount: string; vat: string | null }>("SELECT amount::text, vat_treatment AS vat FROM pricing_rules WHERE id = $1", [id])).rows[0];
  const desk = (p: Place, headers: Headers = p.sales): Promise<Desk> => bench.must(call<Desk>("GET", `/venues/${p.venueId}/pricing-desk`, headers));
  /** The venue answers in Venue settings. */
  async function answer(p: Place, vat: VenueVat | null): Promise<void> {
    const url = `/venues/${p.venueId}/billing-details`;
    const { revision } = await bench.must(bench.call<{ revision: number }>("GET", url, p.admin));
    await bench.must(bench.call("PUT", url, p.admin, { legalName: "Example Rooms Ltd", billingAddress: null, companyNumber: null, billContact: null, vat, revision }));
  }

  it("is the venue's usual until it is given one of its own, each of the five, and can go back to it", async () => {
    const p = await bench.place();
    const made = await add(p);
    expect([made.status, made.body.data?.vatTreatment]).toEqual([201, null]);
    const id = made.body.data?.id ?? "";
    let was: VatTreatment | null = null;
    for (const treatment of [...VAT_TREATMENTS, null]) {
      const saved = await change(p, id, { vatTreatment: treatment, seen: { vatTreatment: was } });
      expect([saved.status, saved.body.data?.vatTreatment]).toEqual([200, treatment]);
      expect(await stored(id)).toEqual({ amount: "2800.00", vat: treatment });
      was = treatment;
      const another = await add(p, { name: `Another, ${String(treatment)}`, vatTreatment: treatment });
      expect([another.status, another.body.data?.vatTreatment]).toEqual([201, treatment]);
    }
    for (const wrong of ["luxury", "", 20, true]) expect((await change(p, id, { vatTreatment: wrong })).body.code).toBe("VALIDATION_ERROR");
    expect((await add(p, { vatTreatment: "luxury" })).body.code).toBe("VALIDATION_ERROR");
    expect((await stored(id))?.vat).toBeNull();
  });

  it("is on the rate's record, from what to what, and in the words of its history", async () => {
    const p = await bench.place();
    const id = await evening(p);
    await change(p, id, { vatTreatment: "exempt" });
    await change(p, id, { amount: 2900, vatTreatment: null });
    const { rows } = await bench.pool.query<{ metadata: { before: unknown; after: unknown } }>(
      "SELECT metadata FROM general_audit_log WHERE action = 'pricing_rule.updated' AND target_id = $1 ORDER BY created_at, id", [id]);
    expect(rows.map(({ metadata }) => metadata)).toMatchObject([
      { before: { vatTreatment: null }, after: { vatTreatment: "exempt" } },
      { before: { amount: "2800.00", vatTreatment: "exempt" }, after: { amount: "2900.00", vatTreatment: null } },
    ]);
    expect((await desk(p)).rules[0]?.history.map(({ summary }) => summary)).toEqual([
      "Changed \"Evening hire\": amount, VAT.", "Changed \"Evening hire\": VAT.", "Added \"Evening hire\".",
    ]);
  });

  it("is given only by whoever may write the venue's prices, and read by whoever quotes from them", async () => {
    const p = await bench.place();
    await answer(p, registered("added"));
    const id = await evening(p, { vatTreatment: "exempt" });
    for (const headers of [p.sales, p.staff]) {
      expect((await desk(p, headers)).rules.map(({ vatTreatment }) => vatTreatment)).toEqual(["exempt"]);
      expect([(await change(p, id, { vatTreatment: "zero" }, headers)).status, (await add(p, { vatTreatment: "zero" }, headers)).status]).toEqual([403, 403]);
    }
    const theirManager = { authorization: (p.otherAdmin["authorization"] ?? "").replace('"role":"admin"', '"role":"manager"') };
    for (const headers of [p.otherAdmin, theirManager, p.otherStaff, p.hallkeeper]) {
      const answers = [
        await change(p, id, { vatTreatment: "zero" }, headers), await add(p, { vatTreatment: "zero" }, headers),
        await call("GET", list(p), headers), await call("GET", `/venues/${p.venueId}/pricing-desk`, headers),
      ];
      expect(answers.map(({ status }) => status)).toEqual([403, 403, 403, 403]);
      for (const { text } of answers) expect(text).not.toMatch(/exempt|added|standard/u);
    }
    // Nor by way of their own venue's address.
    expect((await call("PATCH", `/venues/${p.otherVenueId}/pricing/${id}`, p.otherAdmin, { vatTreatment: "zero" })).status).toBe(404);
    expect((await stored(id))?.vat).toBe("exempt");
    expect((await change(p, id, { vatTreatment: "zero" }, p.admin)).status).toBe(200);
  });

  it("stays as it is when a page that does not know of it saves the rest", async () => {
    const p = await bench.place();
    const id = await evening(p, { vatTreatment: "reduced" });
    const { appliesFrom: _from, appliesUntil: _until, ...rest } = EVENING;
    for (const body of [{ amount: 2900, seen: { type: "flat_rate", amount: 2800 } }, { ...rest, amount: 3000, isActive: true }]) {
      expect((await change(p, id, body)).body.data).toMatchObject({ vatTreatment: "reduced" });
    }
    expect(await stored(id)).toEqual({ amount: "3000.00", vat: "reduced" });
  });

  it("is held to what was seen of it: a colleague's answer is not written over, and says what it is", async () => {
    const p = await bench.place();
    const id = await evening(p);
    expect((await change(p, id, { vatTreatment: "zero" }, p.admin)).status).toBe(200);
    const late = await change(p, id, { vatTreatment: "exempt", seen: { vatTreatment: null } });
    expect(late).toMatchObject({ status: 409, body: { code: "PRICING_RULE_CHANGED_SINCE_SEEN", details: { fields: ["vatTreatment"], rule: { vatTreatment: "zero" } } } });
    expect((await stored(id))?.vat).toBe("zero");
    // The same answer from both is one answer, and a price goes beside a colleague's VAT.
    expect((await change(p, id, { vatTreatment: "zero", seen: { vatTreatment: null } })).status).toBe(200);
    expect((await change(p, id, { amount: 2900, seen: { type: "flat_rate", amount: 2800 } })).status).toBe(200);
    expect(await stored(id)).toEqual({ amount: "2900.00", vat: "zero" });
    // What was seen of it is said with it, and only with it.
    for (const body of [{ vatTreatment: "exempt", seen: {} }, { amount: 3000, seen: { type: "flat_rate", amount: 2900, vatTreatment: "zero" } }]) {
      expect((await change(p, id, body)).body.code).toBe("VALIDATION_ERROR");
    }
  });

  it("is kept beside a price that a colleague saves at the same moment, and refused over a VAT they save", async () => {
    const p = await bench.place();
    for (const [theirs, status, after] of [
      ["amount = 2875", 200, { amount: "2875.00", vat: "exempt" }],
      ["vat_treatment = 'zero'", 409, { amount: "2800.00", vat: "zero" }],
    ] as const) {
      const id = await evening(p);
      const { answer: mine, waited } = await bench.asItLands(
        (client) => client.query(`UPDATE pricing_rules SET ${theirs} WHERE id = $1`, [id]),
        () => change(p, id, { vatTreatment: "exempt", seen: { vatTreatment: null } }));
      expect([theirs, waited, mine.status]).toEqual([theirs, true, status]);
      expect(await stored(id)).toEqual(after);
    }
  });

  describe("of a dated rate that follows a suggestion", () => {
    const following = (p: Place, id: string, over: Record<string, unknown> = {}, headers = p.manager): Promise<Reply<Rate>> =>
      add(p, { name: "Evening hire, 10 May 2031", amount: 3150, validFrom: HOLD_DAY, validTo: HOLD_DAY, adviceKey: `${id}:${HOLD_DAY}:raise`, ...over }, headers);

    it("is that of the rate it follows where the page does not say, and what the page says where it does", async () => {
      const p = await bench.place();
      const id = await evening(p, { vatTreatment: "exempt" });
      expect(await following(p, id)).toMatchObject({ status: 201, body: { data: { vatTreatment: "exempt" } } });
      const usual = await evening(p);
      expect(await following(p, usual)).toMatchObject({ status: 201, body: { data: { vatTreatment: null } } });
      const said = await evening(p, { vatTreatment: "exempt" });
      expect(await following(p, said, { vatTreatment: null })).toMatchObject({ status: 201, body: { data: { vatTreatment: null } } });
    });

    it("tells one acceptance from another: the same rate twice is one, with another VAT it is refused", async () => {
      const p = await bench.place();
      const id = await evening(p, { vatTreatment: "exempt" });
      const first = await following(p, id, { vatTreatment: "exempt" });
      expect(first.status).toBe(201);
      for (const vatTreatment of [null, "zero"]) {
        expect(await following(p, id, { vatTreatment }, p.admin)).toMatchObject({ status: 409, body: { code: "SUGGESTION_ALREADY_FOLLOWED" } });
      }
      for (const over of [{ vatTreatment: "exempt" }, {}]) {
        expect(await following(p, id, over, p.admin)).toMatchObject({ status: 200, body: { data: { id: first.body.data?.id, vatTreatment: "exempt" } } });
      }
    });
  });

  it("is told with how the prices are written: to the list's page always, to whoever writes a quote only where it is another", async () => {
    const p = await bench.place();
    const own = await evening(p, { name: "Dinner", vatTreatment: "exempt" });
    const named = await evening(p, { name: "Named", vatTreatment: "standard" });
    const usual = await evening(p, { name: "Usual" });
    const others = async (): Promise<Record<string, unknown>> => {
      const answered = await call<readonly Rate[]>("GET", list(p), p.sales);
      const rates = await bench.must(Promise.resolve(answered));
      expect(rates.map(({ id }) => id).sort()).toEqual([own, named, usual].sort());
      // Beside the rates stands what the desk is told, for an occasion that has every rate at one VAT.
      expect((answered.body as { readonly vat?: unknown }).vat).toEqual((await desk(p)).vat);
      return Object.fromEntries(rates.filter((rate) => "otherVat" in rate).map(({ name, otherVat }) => [name, otherVat]));
    };
    expect([(await desk(p)).vat, await others()]).toEqual([null, {}]);
    await answer(p, { basis: "not_registered" });
    expect([(await desk(p)).vat, await others()]).toEqual([{ basis: "not_registered" }, {}]);
    await answer(p, registered("included"));
    expect([(await desk(p)).vat, await others()]).toEqual([{ basis: "included", usualTreatment: "standard", wholeBookingOccasions: ["wedding"] }, { Dinner: "exempt" }]);
    // Whoever looks after several venues is told how the prices of the one they read are written, not those of their own.
    const operator = { authorization: (p.otherAdmin["authorization"] ?? "").replace('"platformRole":"none"', '"platformRole":"admin"') };
    expect((await desk(p, operator)).vat).toEqual({ basis: "included", usualTreatment: "standard", wholeBookingOccasions: ["wedding"] });
    // The usual changes: a rate that has none of its own goes with it, one that was given it by name stays.
    await answer(p, registered("added", "exempt"));
    expect([(await desk(p)).vat, await others()]).toEqual([{ basis: "added", usualTreatment: "exempt", wholeBookingOccasions: ["wedding"] }, { Named: "standard" }]);
    expect([(await stored(own))?.vat, (await stored(named))?.vat, (await stored(usual))?.vat]).toEqual(["exempt", "standard", null]);
    // The number stands on paper, and the price list has no word of it.
    for (const url of [`/venues/${p.venueId}/pricing-desk`, list(p)]) expect((await call("GET", url, p.sales)).text).not.toContain(NUMBER);
  });

  it("changes no figure: a worked price says how its prices are written once the venue has, and adds up as before", async () => {
    const p = await bench.place();
    await evening(p, { vatTreatment: "exempt", appliesFrom: null, appliesUntil: null });
    const enquiryId = await bench.enquiry(p, "Ada Client");
    const worked = async (): Promise<readonly unknown[]> => {
      const estimate = await bench.must(call("POST", `${list(p)}/estimate`, p.sales, { spaceId: p.spaceId, eventDate: HOLD_DAY, startTime: "19:00", endTime: "23:00", guestCount: 120 }));
      expect(PriceEstimateResponseSchema.parse(estimate)).toEqual(estimate);
      return [estimate, await bench.must(bench.call("GET", `/enquiries/${enquiryId}/quote`, p.sales))];
    };
    const before = await worked();
    for (const one of before) {
      expect(one).toMatchObject({ total: 2800 });
      expect(one).not.toHaveProperty("vatBasis");
    }
    for (const vat of [{ basis: "not_registered" }, registered("included"), registered("added")] as const) {
      await answer(p, vat);
      expect(await worked()).toEqual(before.map((one) => ({ ...(one as object), vatBasis: vat.basis })));
    }
  });
});
