import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { Client, Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PriceEstimateResponseSchema, PricingAdviceSchema, type PricingAdvice } from "@omnitwin/types";
import * as schema from "../db/schema.js";
import { pricingDeskRoutes } from "../routes/pricing-desk.js";
import { pricingRuleRoutes } from "../routes/pricing-rules.js";

// ---------------------------------------------------------------------------
// The Pricing desk on isolated PostgreSQL: the list with who changed each
// rate, suggestions from the venue's own record (never another venue's, never
// seed fixtures), dismissals that hold, a rate saved from a suggestion, and
// that rate charged instead of the everyday one on its date.
//
// Opt-in, isolated PostgreSQL only: a loopback database named
// venviewer_route_atomicity_test (CI serves it on 55476; a local private
// cluster may use its own port). Never consults DATABASE_URL or .env.
// ---------------------------------------------------------------------------

const testUrl = process.env["VENVIEWER_ROUTE_TEST_DATABASE_URL"];
if (testUrl !== undefined) {
  const parsed = new URL(testUrl);
  if (!["postgres:", "postgresql:"].includes(parsed.protocol)
    || parsed.hostname !== "127.0.0.1"
    || parsed.pathname !== "/venviewer_route_atomicity_test"
    || parsed.search !== "" || parsed.hash !== "") {
    throw new Error("Pricing desk tests require their explicit isolated loopback database");
  }
}

// The venue's and the hall's ids hold letters on purpose: the cases that
// spell an id in capitals need capitals to be a different text. An id of
// digits only is the same text in capitals, and those cases could not fail.
const VENUE = "47474747-4747-4747-8747-4747474747ab";
const OTHER_VENUE = "47474747-4747-4747-8747-474747474999";
const HALL = "48484848-4848-4848-8848-4848484848cd";
const SALOON = "48484848-4848-4848-8848-484848484802";
const OTHER_ROOM = "48484848-4848-4848-8848-484848484899";
const EVENING = "49494949-4949-4949-8949-494949494901";
const PAUSED = "49494949-4949-4949-8949-494949494902";
const RETIRED = "49494949-4949-4949-8949-494949494903";
const OTHER_RULE = "49494949-4949-4949-8949-494949494999";
const ADMIN = "50505050-5050-4050-8050-505050505001";
const MANAGER = "50505050-5050-4050-8050-505050505002";
const STAFF = "50505050-5050-4050-8050-505050505003";
const OTHER_MANAGER = "50505050-5050-4050-8050-505050505099";

const DAY = 86_400_000;

function headers(role: string, id: string, venueId: string = VENUE): { authorization: string } {
  return { authorization: `Bearer ${JSON.stringify({ id, email: `${role}@example.test`, role, platformRole: "none", venueId })}` };
}
const asManager = headers("manager", MANAGER);
const asAdmin = headers("admin", ADMIN);
const asSales = headers("sales", "50505050-5050-4050-8050-505050505004");

function isoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** The first Saturday at least eight months ahead, and every Saturday of
 *  the same month one and two years before it. */
function saturdays(): { readonly target: string; readonly next: string; readonly past: readonly string[] } {
  let ms = Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()) + 240 * DAY;
  while (new Date(ms).getUTCDay() !== 6) ms += DAY;
  const target = new Date(ms);
  const past: string[] = [];
  for (const back of [2, 1]) {
    const year = target.getUTCFullYear() - back;
    for (let day = 1; day <= 31; day += 1) {
      const date = new Date(Date.UTC(year, target.getUTCMonth(), day));
      if (date.getUTCMonth() !== target.getUTCMonth()) break;
      if (date.getUTCDay() === 6) past.push(isoDate(date.getTime()));
    }
  }
  return { target: isoDate(ms), next: isoDate(ms + 7 * DAY), past };
}

describe.skipIf(testUrl === undefined)("the Pricing desk on isolated PostgreSQL", () => {
  let pool: Pool;
  let server: FastifyInstance;
  const fixtureSchema = `pricing_desk_${randomUUID().replaceAll("-", "")}`;
  const tables: PgTable[] = [
    schema.venues, schema.spaces, schema.users, schema.pricingRules, schema.generalAuditLog, schema.bookings,
    schema.bookingStatusHistory, schema.enquiries, schema.opportunities, schema.quotes, schema.quoteLineItems,
    schema.venueBillingDetails,
  ];
  const dates = saturdays();

  beforeAll(async () => {
    pool = new Pool({ connectionString: testUrl, application_name: fixtureSchema, max: 4, options: `-c search_path=${fixtureSchema}` });
    await pool.query(`CREATE SCHEMA "${fixtureSchema}"`);
    for (const table of tables) {
      const config = getTableConfig(table);
      const columns = config.columns.map((column) => {
        let defaultSql = "";
        if (column.name === "id") defaultSql = " primary key default gen_random_uuid()";
        else if (column.name === "created_at" || column.name === "updated_at") defaultSql = " default now()";
        return `"${column.name}" ${column.getSQLType()}${defaultSql}`;
      });
      await pool.query(`CREATE TABLE "${config.name}" (${columns.join(", ")})`);
    }
    const db = drizzle(pool, { schema });
    server = Fastify();
    await server.register(pricingRuleRoutes, { db, prefix: "/venues/:venueId/pricing" });
    await server.register(pricingDeskRoutes, { db, prefix: "/venues/:venueId/pricing-desk" });
    await server.ready();
  }, 120_000);

  beforeEach(async () => {
    await pool.query(`TRUNCATE ${tables.map((table) => `"${getTableConfig(table).name}"`).join(", ")}`);
    await pool.query(`INSERT INTO venues (id, name, slug, timezone) VALUES
      ($1, 'Trades Hall', 'trades-hall', 'Europe/London'), ($2, 'Other venue', 'other-venue', 'Europe/London')`, [VENUE, OTHER_VENUE]);
    await pool.query(`INSERT INTO spaces (id, venue_id, name, slug, sort_order) VALUES
      ($1, $3, 'Grand Hall', 'grand-hall', 0), ($2, $4, 'Other room', 'other-room', 0)`, [HALL, OTHER_ROOM, VENUE, OTHER_VENUE]);
    await pool.query(`INSERT INTO users (id, email, name, role, platform_role, venue_id) VALUES
      ($1, 'admin@example.test', 'Moira Stewart', 'admin', 'none', $5),
      ($2, 'manager@example.test', 'Callum Reid', 'manager', 'none', $5),
      ($3, 'staff@example.test', 'Ailsa Grant', 'staff', 'none', $5),
      ($4, 'other@example.test', 'Other Person', 'manager', 'none', $6)`, [ADMIN, MANAGER, STAFF, OTHER_MANAGER, VENUE, OTHER_VENUE]);
    const rule = `INSERT INTO pricing_rules (id, venue_id, space_id, name, type, amount, currency, is_active, applies_from, applies_until, deleted_at, created_at)
      VALUES ($1, $2, $3, $4, 'flat_rate', $5, 'GBP', $6, '19:00', '00:30', $7, $8)`;
    await pool.query(rule, [EVENING, VENUE, HALL, "Grand Hall — Evening", "2800.00", true, null, new Date("2026-01-01T09:00:00Z")]);
    await pool.query(rule, [PAUSED, VENUE, HALL, "Grand Hall — Late licence", "400.00", false, null, new Date("2026-01-02T09:00:00Z")]);
    await pool.query(rule, [RETIRED, VENUE, HALL, "Grand Hall — Old evening", "2500.00", false, new Date("2026-03-01T09:00:00Z"), new Date("2025-01-01T09:00:00Z")]);
    await pool.query(rule, [OTHER_RULE, OTHER_VENUE, OTHER_ROOM, "Other room — Evening", "900.00", true, null, new Date("2026-01-01T09:00:00Z")]);
  });

  afterAll(async () => {
    await server?.close();
    await pool?.query(`DROP SCHEMA IF EXISTS "${fixtureSchema}" CASCADE`);
    await pool?.end();
  });

  /** An evening in the Grand Hall, 19:00 to 23:00 UTC (always the evening in Glasgow). */
  async function booking(date: string, kind: "hold" | "ink", options: { readonly fixture?: string; readonly venueId?: string; readonly spaceId?: string; readonly createdAt?: Date } = {}): Promise<void> {
    const start = new Date(`${date}T19:00:00Z`);
    await pool.query(`INSERT INTO bookings (venue_id, space_id, kind, status, title, starts_at, ends_at, joint_flag, rank, fixture_source, created_at)
      VALUES ($1, $2, $3, 'active', 'Evening', $4, $5, false, $6, $7, $8)`, [
      options.venueId ?? VENUE, options.spaceId ?? HALL, kind, start, new Date(start.getTime() + 4 * 3_600_000),
      kind === "hold" ? 1 : null, options.fixture ?? null, options.createdAt ?? new Date(start.getTime() - 400 * DAY),
    ]);
  }

  /** Every past Saturday of the target's month sold, and a 2nd option on the target. */
  async function hotSeason(): Promise<void> {
    for (const date of dates.past) await booking(date, "ink");
    await booking(dates.target, "hold", { createdAt: new Date(Date.now() - 10 * DAY) });
    await booking(dates.target, "hold", { createdAt: new Date(Date.now() - 5 * DAY) });
  }

  async function advice(): Promise<PricingAdvice> {
    const res = await server.inject({ method: "GET", url: `/venues/${VENUE}/pricing-desk/advice`, headers: asManager });
    expect(res.statusCode).toBe(200);
    const parsed = PricingAdviceSchema.safeParse(res.json<{ data: unknown }>().data);
    if (!parsed.success) throw new Error(parsed.error.message);
    return parsed.data;
  }

  it("lists the venue's rates, in use and paused, with who changed each and when", async () => {
    const changed = await server.inject({ method: "PATCH", url: `/venues/${VENUE}/pricing/${EVENING}`, headers: asManager, payload: { amount: 2900 } });
    expect(changed.statusCode).toBe(200);
    const res = await server.inject({ method: "GET", url: `/venues/${VENUE}/pricing-desk`, headers: asSales });
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    const desk = res.json<{ data: {
      rules: { id: string; amount: string; history: { by: string | null; summary: string; action: string }[] }[];
      retired: { id: string }[]; rooms: { name: string }[]; setters: string[]; canSetPrices: boolean;
    } }>().data;
    expect(desk.rules.map((rule) => rule.id)).toEqual([EVENING, PAUSED]);
    expect(desk.rules[0]?.amount).toBe("2900.00");
    expect(desk.rules[0]?.history).toEqual([{ action: "updated", at: expect.any(String) as string, by: "Callum Reid", summary: "Changed \"Grand Hall — Evening\": amount." }]);
    expect(desk.rules[1]?.history).toEqual([]);
    expect(desk.retired.map((rule) => rule.id)).toEqual([RETIRED]);
    expect(desk.rooms.map((room) => room.name)).toEqual(["Grand Hall"]);
    // The way forward for anyone who cannot set a price: who can, by name.
    expect(desk.setters).toEqual(["Callum Reid", "Moira Stewart"]);
    expect(desk.canSetPrices).toBe(false);

    const asManagerDesk = await server.inject({ method: "GET", url: `/venues/${VENUE}/pricing-desk`, headers: asManager });
    expect(asManagerDesk.json<{ data: { canSetPrices: boolean } }>().data.canSetPrices).toBe(true);
  });

  it("shows each rate its own last five changes, newest first, however often another rate has changed since", async () => {
    // One rate changed 5,001 times, every one of them after the others last did.
    await pool.query(`INSERT INTO general_audit_log (actor_user_id, action, target_type, target_id, summary, created_at)
      SELECT $1::uuid, 'pricing_rule.updated', 'pricing_rule', $2, 'Evening, change ' || n, timestamptz '2026-06-01T09:00:00Z' + n * interval '1 second'
      FROM generate_series(1, 5001) AS n`, [MANAGER, EVENING]);
    // Another changed seven times before that, the last two at one moment, which their ids put in order.
    await pool.query(`INSERT INTO general_audit_log (id, actor_user_id, action, target_type, target_id, summary, created_at)
      SELECT ('51515151-5151-4151-8151-51515151510' || n)::uuid, $1::uuid, 'pricing_rule.updated', 'pricing_rule', $2, 'Late licence, change ' || n,
        timestamptz '2026-02-01T09:00:00Z' + least(n, 6) * interval '1 day'
      FROM generate_series(1, 7) AS n`, [ADMIN, PAUSED]);
    // A newer record of a kind the desk has no word for takes none of its five places.
    const record = "INSERT INTO general_audit_log (action, target_type, target_id, summary, created_at) VALUES ($1, 'pricing_rule', $2, $3, $4)";
    await pool.query(record, ["pricing_rule.counted", PAUSED, "Counted", new Date("2026-03-01T09:00:00Z")]);
    await pool.query(record, ["pricing_rule.deleted", RETIRED, "Deleted the old evening.", new Date("2026-03-01T09:00:00Z")]);
    await pool.query(record, ["pricing_rule.updated", OTHER_RULE, "Another venue's change", new Date("2026-07-01T09:00:00Z")]);

    const res = await server.inject({ method: "GET", url: `/venues/${VENUE}/pricing-desk`, headers: asSales });
    expect(res.statusCode).toBe(200);
    interface Rate { id: string; history: { action: string; at: string; by: string | null; summary: string }[] }
    const { rules, retired } = res.json<{ data: { rules: Rate[]; retired: Rate[] } }>().data;
    const historyOf = (rates: readonly Rate[], id: string) => rates.find((rate) => rate.id === id)?.history;
    expect(historyOf(rules, EVENING)?.map((entry) => entry.summary)).toEqual([5001, 5000, 4999, 4998, 4997].map((n) => `Evening, change ${String(n)}`));
    expect(historyOf(rules, PAUSED)).toEqual([[7, 7], [6, 7], [5, 6], [4, 5], [3, 4]].map(([n, day]) => (
      { action: "updated", at: `2026-02-0${String(day)}T09:00:00.000Z`, by: "Moira Stewart", summary: `Late licence, change ${String(n)}` })));
    expect(historyOf(retired, RETIRED)).toEqual([{ action: "deleted", at: "2026-03-01T09:00:00.000Z", by: null, summary: "Deleted the old evening." }]);
    expect(res.body).not.toContain("Another venue's change");
  });

  it("never shows another venue's rates or people", async () => {
    const res = await server.inject({ method: "GET", url: `/venues/${OTHER_VENUE}/pricing-desk`, headers: headers("manager", OTHER_MANAGER, OTHER_VENUE) });
    const desk = res.json<{ data: { rules: { id: string }[]; setters: string[] } }>().data;
    expect(desk.rules.map((rule) => rule.id)).toEqual([OTHER_RULE]);
    expect(desk.setters).toEqual(["Other Person"]);
    const crossed = await server.inject({ method: "GET", url: `/venues/${VENUE}/pricing-desk`, headers: headers("manager", OTHER_MANAGER, OTHER_VENUE) });
    expect(crossed.statusCode).toBe(403);
  });

  it("suggests a higher rate for a hot date from the venue's own record, and changes nothing", async () => {
    await hotSeason();
    const before = await pool.query<{ amount: string }>("SELECT amount FROM pricing_rules WHERE id = $1", [EVENING]);
    const found = await advice();
    const item = found.items.find((entry) => entry.date === dates.target);
    expect(item?.kind).toBe("raise");
    expect(item?.ruleId).toBe(EVENING);
    expect(item?.lowMinor ?? 0).toBeGreaterThan(280_000);
    expect(item?.reasons.some((reason) => reason.text.startsWith("A 2nd option is pencilled"))).toBe(true);
    expect(found.recordsBegin).toBe(dates.past[0]);
    // Advice only: the rate is as it was.
    const after = await pool.query<{ amount: string }>("SELECT amount FROM pricing_rules WHERE id = $1", [EVENING]);
    expect(after.rows).toEqual(before.rows);
  });

  it("judges on a date the rates that stand on it: the date's own, and the charge beside the one it was made for", async () => {
    await hotSeason();
    const [cleaning, day] = [randomUUID(), randomUUID()];
    const add = `INSERT INTO pricing_rules (id, venue_id, space_id, name, type, amount, currency, is_active, applies_from, applies_until, valid_from, valid_to, replaces_kind, replaces_rule_id, created_at)
      VALUES ($1, $2, $3, $4, 'flat_rate', $5, 'GBP', true, '19:00', '00:30', $6, $6, $7, $8, now())`;
    await pool.query(add, [cleaning, VENUE, HALL, "Grand Hall — Evening cleaning", "300.00", null, null, null]);
    await pool.query(add, [day, VENUE, HALL, "Grand Hall — Evening, the day", "2800.00", dates.target, "rate", EVENING]);
    const judged = async (): Promise<readonly string[]> => (await advice()).items.filter((entry) => entry.date === dates.target).map((entry) => entry.ruleId).sort();
    expect(await judged()).toEqual([cleaning, day].sort());
    await pool.query("UPDATE pricing_rules SET replaces_kind = NULL, replaces_rule_id = NULL WHERE id = $1", [day]);
    expect(await judged()).toEqual([day]);
  });

  // £3,000 before VAT and £3,000 with it in are not one price: beside each
  // other they would show a rise of a fifth that nobody asked for.
  it("sets what clients accepted beside the list only where both are written the same way with VAT, and counts the rest", async () => {
    await hotSeason();
    const lastYear = dates.past.at(-1);
    for (const [vatBasis, unitMinor] of [[null, 300_000], ["included", 348_000], ["not_registered", 312_000], ["added", 290_000]] as const) {
      for (let line = 0; line < 2; line += 1) {
        const [enquiry, quote] = [randomUUID(), randomUUID()];
        await pool.query("INSERT INTO enquiries (id, venue_id, state, preferred_date) VALUES ($1, $2, 'approved', $3)", [enquiry, VENUE, lastYear]);
        await pool.query("INSERT INTO quotes (id, venue_id, enquiry_id, status, vat_basis) VALUES ($1, $2, $3, 'accepted', $4)", [quote, VENUE, enquiry, vatBasis]);
        await pool.query("INSERT INTO quote_line_items (quote_id, pricing_rule_id, unit_amount_minor) VALUES ($1, $2, $3)", [quote, EVENING, unitMinor]);
      }
    }
    const stands = async (venueId: string, basis: string | null, changedAt: string | null): Promise<void> => {
      await pool.query("DELETE FROM venue_billing_details WHERE venue_id = $1", [venueId]);
      await pool.query("INSERT INTO venue_billing_details (venue_id, vat_basis, vat_basis_changed_at) VALUES ($1, $2, $3)", [venueId, basis, changedAt]);
    };
    const reads = async (): Promise<unknown> => {
      const found = await advice();
      const sold = found.items.find((entry) => entry.date === dates.target)?.reasons.find((reason) => reason.text.includes("last year it sold at"));
      return [found.basis.acceptedQuoteLines, found.basis.linesOtherVat, /sold at (\S+) on average \((\d)/u.exec(sold?.text ?? "")?.slice(1)];
    };
    // Nobody has said how the list stands: it is read as what the client pays.
    await stands(OTHER_VENUE, "added", "2026-11-01T09:00:00Z");
    expect(await reads()).toEqual([6, 2, ["£3,200", "6"]]);
    // It has always been before VAT: so were the lines that say nothing.
    await stands(VENUE, "added", null);
    expect(await reads()).toEqual([4, 4, ["£2,950", "4"]]);
    // It was changed: nobody can tell how a line that says nothing was meant.
    await stands(VENUE, "added", "2026-11-01T09:00:00Z");
    expect(await reads()).toEqual([2, 6, ["£2,900", "2"]]);
    await stands(VENUE, "included", "2026-11-01T09:00:00Z");
    expect(await reads()).toEqual([4, 4, ["£3,300", "4"]]);
  });

  it("ignores seed fixtures and other venues' bookings", async () => {
    await hotSeason();
    // One real hold the week after, and a fixture hold beside it that would
    // make it a 2nd option if it were counted.
    await booking(dates.next, "hold");
    await booking(dates.next, "hold", { fixture: "seed" });
    await booking(dates.next, "hold", { venueId: OTHER_VENUE, spaceId: OTHER_ROOM });
    const found = await advice();
    expect(found.items.filter((entry) => entry.date === dates.next)).toEqual([]);
  });

  it("keeps a dismissal until it is brought back", async () => {
    await hotSeason();
    const key = `${EVENING}:${dates.target}:raise`;
    const dismissed = await server.inject({ method: "POST", url: `/venues/${VENUE}/pricing-desk/advice/dismissals`, headers: asManager, payload: { key } });
    expect(dismissed.statusCode).toBe(201);
    const without = await advice();
    expect(without.items.some((entry) => entry.key === key)).toBe(false);
    expect(without.dismissed).toBe(1);
    const audit = await pool.query<{ actor_user_id: string; summary: string }>(
      "SELECT actor_user_id, summary FROM general_audit_log WHERE target_type = 'pricing_advice'",
    );
    expect(audit.rows).toEqual([{ actor_user_id: MANAGER, summary: `Dismissed a suggestion for "Grand Hall — Evening" on ${dates.target}.` }]);

    const back = await server.inject({ method: "DELETE", url: `/venues/${VENUE}/pricing-desk/advice/dismissals/${key}`, headers: asManager });
    expect(back.statusCode).toBe(200);
    expect((await advice()).items.some((entry) => entry.key === key)).toBe(true);
  });

  it("will not dismiss a suggestion for another venue's rate", async () => {
    const res = await server.inject({
      method: "POST", url: `/venues/${VENUE}/pricing-desk/advice/dismissals`, headers: asManager,
      payload: { key: `${OTHER_RULE}:${dates.target}:raise` },
    });
    expect(res.statusCode).toBe(404);
    expect((await pool.query("SELECT 1 FROM general_audit_log")).rowCount).toBe(0);
  });

  it("saves a rate for the date from a suggestion, records that it followed one, and charges it instead of the everyday rate", async () => {
    const key = `${EVENING}:${dates.target}:raise`;
    const created = await server.inject({
      method: "POST", url: `/venues/${VENUE}/pricing`, headers: asManager,
      payload: {
        name: `Grand Hall — Evening, ${dates.target}`, type: "flat_rate", amount: 3150, spaceId: HALL,
        appliesFrom: "19:00", appliesUntil: "00:30", validFrom: dates.target, validTo: dates.target, adviceKey: key,
      },
    });
    expect(created.statusCode).toBe(201);
    const id = created.json<{ data: { id: string } }>().data.id;
    const audit = await pool.query<{ summary: string; metadata: Record<string, unknown> }>(
      "SELECT summary, metadata FROM general_audit_log WHERE target_type = 'pricing_rule' AND target_id = $1", [id],
    );
    expect(audit.rows[0]?.summary).toBe(`Added "Grand Hall — Evening, ${dates.target}", from a suggestion. It takes the place of Grand Hall — Evening.`);
    expect(audit.rows[0]?.metadata).toMatchObject({ followedAdvice: key });

    // Sales reads prices it cannot set; null is someone signed out.
    const estimate = (date: string, as: { authorization: string } | null = asSales) => server.inject({
      method: "POST", url: `/venues/${VENUE}/pricing/estimate`,
      payload: { spaceId: HALL, eventDate: date, startTime: "19:00", endTime: "23:00", guestCount: 120 },
      ...(as === null ? {} : { headers: as }),
    });
    expect((await estimate(dates.target)).json<{ data: { total: number } }>().data.total).toBe(3150);
    expect((await estimate(dates.next)).json<{ data: { total: number } }>().data.total).toBe(2800);

    // The raised rate is advice the venue followed, never a price shown
    // outside its team: no one signed out, no client, no other venue.
    const client = { authorization: `Bearer ${JSON.stringify({ id: randomUUID(), email: "client@example.test", role: "client", platformRole: "none", venueId: null })}` };
    const outsiders = [null, client, headers("manager", OTHER_MANAGER, OTHER_VENUE)];
    for (const as of outsiders) {
      const refused = await estimate(dates.target, as);
      expect(refused.statusCode).toBe(as === null ? 401 : 403);
      expect(refused.body).not.toContain("3150");
      for (const url of [`/venues/${VENUE}/pricing`, `/venues/${VENUE}/pricing/${id}`]) {
        const read = await server.inject({ method: "GET", url, ...(as === null ? {} : { headers: as }) });
        expect(read.statusCode, url).toBe(as === null ? 401 : 403);
        expect(read.body).not.toContain(dates.target);
        expect(read.body).not.toContain("3150");
      }
    }
  });

  // One rate from one suggestion. Accepting a suggestion adds a rate for its
  // date; the same suggestion accepted again, by a second press or by a
  // colleague, would add a second rate, and both would be charged.
  const suggestion = `${EVENING}:${dates.target}:raise`;
  function accept(who: { authorization: string }, change: Record<string, unknown> = {}, venueId: string = VENUE) {
    return server.inject({
      method: "POST", url: `/venues/${venueId}/pricing`, headers: who,
      payload: {
        name: `Grand Hall — Evening, ${dates.target}`, type: "flat_rate", amount: 3150, spaceId: HALL,
        appliesFrom: "19:00", appliesUntil: "00:30", validFrom: dates.target, validTo: dates.target, adviceKey: suggestion,
        ...change,
      },
    });
  }
  /** The rates on the list for the suggestion's date alone. */
  async function ratesForTheDate(): Promise<readonly { id: string; amount: string }[]> {
    return (await pool.query<{ id: string; amount: string }>(
      "SELECT id, amount FROM pricing_rules WHERE valid_from = $1 AND deleted_at IS NULL ORDER BY created_at, id", [dates.target],
    )).rows;
  }
  /** What an evening in the Grand Hall on the suggestion's date comes to. */
  async function eveningTotal(): Promise<number> {
    const res = await server.inject({
      method: "POST", url: `/venues/${VENUE}/pricing/estimate`, headers: asSales,
      payload: { spaceId: HALL, eventDate: dates.target, startTime: "19:00", endTime: "23:00", guestCount: 120 },
    });
    expect(res.statusCode).toBe(200);
    return res.json<{ data: { total: number } }>().data.total;
  }
  const idOf = (res: Awaited<ReturnType<typeof accept>>): string => res.json<{ data: { id: string } }>().data.id;

  /**
   * Two requests held inside the database before either can finish, so
   * neither can have seen what the other wrote: a table both must read or
   * write is locked from a third connection until both are waiting, then let
   * go. The waits are read from a fourth connection outside any transaction,
   * so each look is fresh: inside one transaction PostgreSQL answers
   * pg_stat_activity from the first look it took.
   */
  async function bothHeldThenLetGo<A, B>(one: () => Promise<A>, other: () => Promise<B>): Promise<readonly [A, B]> {
    const gate = new Client({ connectionString: testUrl, options: `-c search_path=${fixtureSchema}` });
    const watcher = new Client({ connectionString: testUrl });
    await gate.connect();
    await watcher.connect();
    try {
      await gate.query("BEGIN");
      await gate.query("LOCK TABLE general_audit_log IN ACCESS EXCLUSIVE MODE");
      const both = Promise.all([one(), other()]);
      const waiting = async (): Promise<number> => Number((await watcher.query<{ count: string }>(
        "SELECT count(*) FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'", [fixtureSchema],
      )).rows[0]?.count ?? 0);
      const deadline = Date.now() + 8_000;
      while (await waiting() < 2) {
        if (Date.now() > deadline) throw new Error(`only ${String(await waiting())} of the two requests reached the database`);
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      await gate.query("COMMIT");
      return await both;
    } finally {
      await gate.query("ROLLBACK").catch(() => undefined);
      await gate.end();
      await watcher.end();
    }
  }

  it("adds one rate when a colleague accepts a suggestion already accepted, and answers with the rate that stands", async () => {
    const first = await accept(asManager);
    expect(first.statusCode).toBe(201);
    const second = await accept(asAdmin);
    expect(await eveningTotal()).toBe(3150);
    expect(await ratesForTheDate()).toEqual([{ id: idOf(first), amount: "3150.00" }]);
    expect(second.statusCode).toBe(200);
    expect(idOf(second)).toBe(idOf(first));
    // The record says once that the rate was added, by the first.
    const added = await pool.query<{ actor_user_id: string }>(
      "SELECT actor_user_id FROM general_audit_log WHERE action = 'pricing_rule.created' AND target_id = $1", [idOf(first)],
    );
    expect(added.rows).toEqual([{ actor_user_id: MANAGER }]);
    // Another suggestion, for the week after, is its own rate.
    const other = await accept(asAdmin, {
      name: `Grand Hall — Evening, ${dates.next}`, validFrom: dates.next, validTo: dates.next, adviceKey: `${EVENING}:${dates.next}:raise`,
    });
    expect(other.statusCode).toBe(201);
    expect(idOf(other)).not.toBe(idOf(first));
  });

  it("adds one rate when two managers accept the same suggestion at the same moment", async () => {
    const [one, other] = await bothHeldThenLetGo(() => accept(asManager), () => accept(asAdmin));
    expect(await eveningTotal()).toBe(3150);
    expect(await ratesForTheDate()).toHaveLength(1);
    expect([one.statusCode, other.statusCode].sort()).toEqual([200, 201]);
    expect(idOf(one)).toBe(idOf(other));
    expect((await pool.query("SELECT 1 FROM general_audit_log WHERE action = 'pricing_rule.created'")).rowCount).toBe(1);
  });

  // PostgreSQL reads an id the same however its letters are cased, so the
  // routes do too: one venue's suggestion is held as one, a room's id in
  // capitals is the same room, and the estimate prices it.
  it("adds one rate when a platform administrator spells the venue's id in capitals and a manager does not, at the same moment", async () => {
    const asPlatform = { authorization: `Bearer ${JSON.stringify({ id: randomUUID(), email: "platform@example.test", role: "admin", platformRole: "admin", venueId: null })}` };
    const [one, other] = await bothHeldThenLetGo(() => accept(asManager), () => accept(asPlatform, {}, VENUE.toUpperCase()));
    expect(await eveningTotal()).toBe(3150);
    expect(await ratesForTheDate()).toHaveLength(1);
    expect([one.statusCode, other.statusCode].sort()).toEqual([200, 201]);
    expect(idOf(one)).toBe(idOf(other));
  });

  it("takes a room's or the venue's id in capitals as the same id: a repeat is the same rate, and the estimate prices the room", async () => {
    const first = await accept(asManager);
    expect(first.statusCode).toBe(201);
    const repeat = await accept(asAdmin, { spaceId: HALL.toUpperCase() });
    expect(repeat.statusCode, repeat.body).toBe(200);
    expect(idOf(repeat)).toBe(idOf(first));
    expect(await ratesForTheDate()).toEqual([{ id: idOf(first), amount: "3150.00" }]);

    for (const [venueId, spaceId] of [[VENUE, HALL.toUpperCase()], [VENUE.toUpperCase(), HALL]] as const) {
      const priced = await server.inject({
        method: "POST", url: `/venues/${venueId}/pricing/estimate`, headers: asSales,
        payload: { spaceId, eventDate: dates.target, startTime: "19:00", endTime: "23:00", guestCount: 120 },
      });
      expect(priced.statusCode, `${venueId} ${spaceId}: ${priced.body}`).toBe(200);
      expect(priced.json<{ data: unknown }>().data).toMatchObject({
        lineItems: [{ ruleName: `Grand Hall — Evening, ${dates.target}`, amount: 3150 }], total: 3150,
      });
    }
  });

  it("refuses a second acceptance that asks for a different price, names the rate that stands, and adds nothing", async () => {
    const first = await accept(asManager);
    expect(first.statusCode).toBe(201);
    const dearer = await accept(asAdmin, { amount: 3300 });
    expect(dearer.statusCode).toBe(409);
    expect(dearer.json()).toEqual({
      error: `“Grand Hall — Evening, ${dates.target}” is already on the price list from this suggestion, so nothing was added. Change that rate if it should be different.`,
      code: "SUGGESTION_ALREADY_FOLLOWED",
    });
    // A second press for the rate as it stands is still answered with it.
    expect((await accept(asManager)).statusCode).toBe(200);
    // Any other field a person sets makes it a different rate too.
    for (const change of [{ name: "Grand Hall — Evening, raised" }, { isActive: false }, { appliesUntil: "23:30" }, { dayOfWeekModifiers: { saturday: 1.1 } }]) {
      expect((await accept(asAdmin, change)).statusCode, JSON.stringify(change)).toBe(409);
    }
    expect(await ratesForTheDate()).toEqual([{ id: idOf(first), amount: "3150.00" }]);
    expect(await eveningTotal()).toBe(3150);
  });

  function retire(id: string, who: { authorization: string } = asManager) {
    return server.inject({ method: "DELETE", url: `/venues/${VENUE}/pricing/${id}`, headers: who });
  }
  /** The Pricing desk's Undo of a deleted rate. */
  function undo(id: string, who: { authorization: string } = asManager) {
    return server.inject({ method: "POST", url: `/venues/${VENUE}/pricing/${id}/restore`, headers: who, payload: {} });
  }
  const NOT_BROUGHT_BACK = {
    error: `“Grand Hall — Evening, ${dates.target}” is on the price list from the same suggestion, so this rate was not brought back. Change that rate if it should be different.`,
    code: "SUGGESTION_ALREADY_FOLLOWED",
  };

  it("adds a rate again from a suggestion whose earlier rate was retired", async () => {
    const first = await accept(asManager);
    const retired = await retire(idOf(first));
    expect(retired.statusCode).toBe(204);
    expect(await eveningTotal()).toBe(2800);
    const again = await accept(asAdmin);
    expect(again.statusCode).toBe(201);
    expect(idOf(again)).not.toBe(idOf(first));
    expect(await ratesForTheDate()).toEqual([{ id: idOf(again), amount: "3150.00" }]);
    expect(await eveningTotal()).toBe(3150);

    // The first rate's Undo, pressed in a tab still open from before, would
    // put the suggestion on the list twice and both would be charged: it is
    // refused with the rate that stands named, and the first stays deleted.
    const undone = await undo(idOf(first));
    expect(undone.statusCode, undone.body).toBe(409);
    expect(undone.json()).toEqual(NOT_BROUGHT_BACK);
    expect(await ratesForTheDate()).toEqual([{ id: idOf(again), amount: "3150.00" }]);
    expect(await eveningTotal()).toBe(3150);
    expect((await pool.query("SELECT 1 FROM general_audit_log WHERE action = 'pricing_rule.restored'")).rowCount).toBe(0);

    // Once the rate that stands is deleted too, the first comes back.
    expect((await retire(idOf(again), asAdmin)).statusCode).toBe(204);
    const back = await undo(idOf(first));
    expect(back.statusCode, back.body).toBe(200);
    expect(await ratesForTheDate()).toEqual([{ id: idOf(first), amount: "3150.00" }]);
    expect(await eveningTotal()).toBe(3150);
  });

  it("brings back one rate when the Undo of two deleted rates from one suggestion is pressed at the same moment", async () => {
    const first = await accept(asManager);
    expect((await retire(idOf(first))).statusCode).toBe(204);
    const second = await accept(asAdmin);
    expect(second.statusCode).toBe(201);
    expect((await retire(idOf(second), asAdmin)).statusCode).toBe(204);
    expect(await eveningTotal()).toBe(2800);

    const [one, other] = await bothHeldThenLetGo(() => undo(idOf(first)), () => undo(idOf(second), asAdmin));
    expect([one.statusCode, other.statusCode].sort()).toEqual([200, 409]);
    expect([one, other].find((res) => res.statusCode === 409)?.json()).toEqual(NOT_BROUGHT_BACK);
    expect(await ratesForTheDate()).toHaveLength(1);
    expect(await eveningTotal()).toBe(3150);
    expect((await pool.query("SELECT 1 FROM general_audit_log WHERE action = 'pricing_rule.restored'")).rowCount).toBe(1);
  });

  it("still adds two rates that follow no suggestion: they are two charges, as before", async () => {
    const sent = { adviceKey: undefined };
    expect((await accept(asManager, sent)).statusCode).toBe(201);
    expect((await accept(asAdmin, sent)).statusCode).toBe(201);
    expect(await ratesForTheDate()).toHaveLength(2);
    expect(await eveningTotal()).toBe(6300);
  });

  // No screen sends a currency, so a rate held in another one can only have
  // been written straight through the API. The estimate stays a pound figure.
  it("gives an estimate in pounds on a price list that holds a rate in another currency: that rate is never added, and is named", async () => {
    await pool.query("INSERT INTO spaces (id, venue_id, name, slug, sort_order) VALUES ($1, $2, 'Saloon', 'saloon', 1)", [SALOON, VENUE]);
    const euroRate = `INSERT INTO pricing_rules (venue_id, space_id, name, type, amount, currency, is_active, created_at)
      VALUES ($1, $2, $3, $4, $5, 'EUR', true, $6)`;
    // Another room's rate, and the venue's oldest: it does not name the currency.
    await pool.query(euroRate, [VENUE, SALOON, "Saloon hire", "flat_rate", "900.00", new Date("2020-01-01T09:00:00Z")]);
    // A venue-wide price a head, which holds for an evening in the Grand Hall.
    await pool.query(euroRate, [VENUE, null, "Dinner", "per_head", "50.00", new Date("2020-01-02T09:00:00Z")]);

    const res = await server.inject({
      method: "POST", url: `/venues/${VENUE}/pricing/estimate`, headers: asSales,
      payload: { spaceId: HALL, eventDate: dates.next, startTime: "19:00", endTime: "23:00", guestCount: 120 },
    });
    expect(res.statusCode).toBe(200);
    const estimate = PriceEstimateResponseSchema.safeParse(res.json<{ data: unknown }>().data);
    if (!estimate.success) throw new Error(estimate.error.message);
    expect(estimate.data).toEqual({
      lineItems: [{ ruleName: "Grand Hall — Evening", description: "Flat rate", amount: 2800 }],
      subtotal: 2800, modifiers: [], total: 2800, currency: "GBP",
      otherCurrencyRates: [{ ruleName: "Dinner", currency: "EUR" }],
    });
  });

  // A rate is saved only with what its columns hold: ten digits of pounds
  // and whole pence for the amount, whole numbers for the least hours and guests,
  // and pounds as the currency. Past those PostgreSQL itself refuses the row,
  // so the route says no first, with the field named and the reason in the
  // words the Pricing desk shows.
  const PRICE_TOO_HIGH = "A price can be at most £1,000,000.";
  const POUNDS_ONLY = "Prices are in pounds (GBP). No other currency can be saved.";
  const TOO_MUCH: readonly (readonly [Record<string, unknown>, string])[] = [
    [{ amount: 100_000_000 }, `amount: ${PRICE_TOO_HIGH}`],
    [{ amount: 1_000_000.01 }, `amount: ${PRICE_TOO_HIGH}`],
    // The column would keep £1.13; a repeat of the same £1.125 would then be
    // judged a different price.
    [{ amount: 1.125 }, "amount: A price is in pounds and pence: at most two figures after the point."],
    // A tier's price is a price: the estimate charged £10,000,000 that the
    // proposal's price list could not read.
    [{ type: "tiered", tiers: [{ upTo: 100, amount: 10_000_000 }] }, `tiers: ${PRICE_TOO_HIGH}`],
    [{ type: "per_hour", minHours: 3_000_000_000 }, "minHours: The least hours a rate charges for can be at most 168, one week."],
    [{ type: "per_head", minGuests: 3_000_000_000 }, "minGuests: The least guests a rate charges for can be at most 10,000."],
    [{ currency: "USD" }, `currency: ${POUNDS_ONLY}`],
    [{ currency: "EUR" }, `currency: ${POUNDS_ONLY}`],
  ];

  function refusedFields(res: { statusCode: number; body: string }, about: string): readonly string[] {
    expect(res.statusCode, `${about}: ${res.body}`).toBe(400);
    const body = JSON.parse(res.body) as { code?: string; details?: readonly { path?: readonly (string | number)[]; message?: string }[] };
    expect(body.code, about).toBe("VALIDATION_ERROR");
    return (body.details ?? []).map((issue) => `${String(issue.path?.[0])}: ${String(issue.message)}`);
  }

  it("refuses a new rate its columns could not hold, naming the field, and writes nothing", async () => {
    for (const [fields, field] of TOO_MUCH) {
      const res = await server.inject({
        method: "POST", url: `/venues/${VENUE}/pricing`, headers: asManager,
        payload: { name: "Too much", type: "flat_rate", amount: 100, spaceId: HALL, ...fields },
      });
      expect(refusedFields(res, JSON.stringify(fields))).toEqual([field]);
    }
    expect((await pool.query("SELECT 1 FROM pricing_rules WHERE name = 'Too much'")).rowCount).toBe(0);
    expect((await pool.query("SELECT 1 FROM general_audit_log")).rowCount).toBe(0);
  });

  it("keeps the most a price can be, £1,000,000, exactly as sent", async () => {
    const res = await server.inject({
      method: "POST", url: `/venues/${VENUE}/pricing`, headers: asManager,
      payload: { name: "Whole venue, a week", type: "per_hour", amount: 1_000_000, minHours: 168, minGuests: 10_000 },
    });
    expect(res.statusCode, res.body).toBe(201);
    const stored = await pool.query<{ amount: string; currency: string; min_hours: number; min_guests: number }>(
      "SELECT amount, currency, min_hours, min_guests FROM pricing_rules WHERE name = 'Whole venue, a week'",
    );
    expect(stored.rows).toEqual([{ amount: "1000000.00", currency: "GBP", min_hours: 168, min_guests: 10_000 }]);
  });

  it("refuses a change a rate's columns could not hold, naming the field, and leaves the rate as it was", async () => {
    const stored = () => pool.query("SELECT amount, currency, min_hours, min_guests, type, updated_at FROM pricing_rules WHERE id = $1", [EVENING]);
    const before = (await stored()).rows;
    for (const [fields, field] of TOO_MUCH) {
      const res = await server.inject({ method: "PATCH", url: `/venues/${VENUE}/pricing/${EVENING}`, headers: asManager, payload: fields });
      expect(refusedFields(res, JSON.stringify(fields))).toEqual([field]);
    }
    expect((await stored()).rows).toEqual(before);
    expect((await pool.query("SELECT 1 FROM general_audit_log")).rowCount).toBe(0);
  });

  it("changes a rate that is held in another currency without putting it into pounds unasked, and puts it into pounds when asked", async () => {
    const EURO_RATE = "49494949-4949-4949-8949-494949494950";
    await pool.query(`INSERT INTO pricing_rules (id, venue_id, space_id, name, type, amount, currency, is_active)
      VALUES ($1, $2, $3, 'Dinner', 'per_head', '50.00', 'EUR', false)`, [EURO_RATE, VENUE, HALL]);
    const patch = (payload: Record<string, unknown>) =>
      server.inject({ method: "PATCH", url: `/venues/${VENUE}/pricing/${EURO_RATE}`, headers: asManager, payload });
    const held = async () => (await pool.query<{ amount: string; currency: string; is_active: boolean }>(
      "SELECT amount, currency, is_active FROM pricing_rules WHERE id = $1", [EURO_RATE])).rows[0];

    expect((await patch({ amount: 55 })).statusCode).toBe(200);
    expect(await held()).toEqual({ amount: "55.00", currency: "EUR", is_active: false });
    expect((await patch({ currency: "GBP" })).statusCode).toBe(200);
    expect(await held()).toEqual({ amount: "55.00", currency: "GBP", is_active: false });
  });

  it("refuses a saved rate whose dates would run backwards", async () => {
    const dated = await server.inject({
      method: "PATCH", url: `/venues/${VENUE}/pricing/${EVENING}`, headers: asManager, payload: { validTo: "2027-01-31" },
    });
    expect(dated.statusCode).toBe(200);
    const backwards = await server.inject({
      method: "PATCH", url: `/venues/${VENUE}/pricing/${EVENING}`, headers: asManager, payload: { validFrom: "2027-02-01" },
    });
    expect(backwards.statusCode).toBe(400);
    const stored = await pool.query<{ valid_from: string | null }>("SELECT valid_from::text FROM pricing_rules WHERE id = $1", [EVENING]);
    expect(stored.rows[0]?.valid_from).toBeNull();
  });

  describe("a change held to what was seen of the rate", () => {
    interface Refusal {
      readonly error: string;
      readonly code: string;
      readonly details: { readonly fields: readonly string[]; readonly rule: Readonly<Record<string, unknown>> };
    }
    const patch = (as: { authorization: string }, payload: Record<string, unknown>, rule = EVENING) =>
      server.inject({ method: "PATCH", url: `/venues/${VENUE}/pricing/${rule}`, headers: as, payload });
    /** The colleague's change, saved while the rate stood open here. */
    async function meanwhile(payload: Record<string, unknown>): Promise<void> {
      const saved = await patch(asAdmin, payload);
      expect(saved.statusCode, saved.body).toBe(200);
    }
    async function stored(): Promise<Readonly<Record<string, string | null>> | undefined> {
      const { rows } = await pool.query<Record<string, string | null>>(`SELECT name, type, amount::text, applies_from::text, applies_until::text,
        valid_from::text, valid_to::text FROM pricing_rules WHERE id = $1`, [EVENING]);
      return rows[0];
    }
    /** How often the person who had it open is on record as having changed it. */
    const recorded = async () => (await pool.query("SELECT 1 FROM general_audit_log WHERE actor_user_id = $1", [MANAGER])).rowCount;
    const asOpened = { type: "flat_rate", amount: 2800 };

    it("refuses a price over one a colleague has saved since, writes nothing, and answers with the rate as it stands", async () => {
      await meanwhile({ amount: 2875 });
      const refused = await patch(asManager, { amount: 2950, seen: asOpened });
      expect(refused.statusCode, refused.body).toBe(409);
      expect(refused.json<Refusal>()).toMatchObject({
        error: "This rate was changed elsewhere after it was opened here, so nothing was saved.",
        code: "PRICING_RULE_CHANGED_SINCE_SEEN",
        details: { fields: ["amount"], rule: { id: EVENING, name: "Grand Hall — Evening", amount: "2875.00", updatedAt: expect.any(String) as string } },
      });
      expect(await stored()).toMatchObject({ amount: "2875.00" });
      expect(await recorded()).toBe(0);

      // Sent again with the colleague's price in front of the person, it is saved over it.
      const again = await patch(asManager, { amount: 2950, seen: { type: "flat_rate", amount: 2875 } });
      expect(again.statusCode, again.body).toBe(200);
      expect(await stored()).toMatchObject({ amount: "2950.00" });
      expect(await recorded()).toBe(1);
    });

    it("refuses a price whose way of charging has changed under it", async () => {
      await meanwhile({ type: "per_hour" });
      const refused = await patch(asManager, { amount: 2950, seen: asOpened });
      expect(refused.statusCode, refused.body).toBe(409);
      expect(refused.json<Refusal>().details.fields).toEqual(["type"]);
      expect(await stored()).toMatchObject({ type: "per_hour", amount: "2800.00" });
    });

    it("saves what is unchanged since, what a colleague has set to the same, and what stands beside their change to something else", async () => {
      expect((await patch(asManager, { amount: 2900, seen: asOpened })).statusCode).toBe(200);
      // The same press arriving again, or a colleague who had the same thought: the price is already the one asked for.
      expect((await patch(asManager, { amount: 2900, seen: asOpened })).statusCode).toBe(200);
      await meanwhile({ name: "Grand Hall, evenings" });
      expect((await patch(asManager, { amount: 2950, seen: { type: "flat_rate", amount: 2900 } })).statusCode).toBe(200);
      expect(await stored()).toMatchObject({ name: "Grand Hall, evenings", amount: "2950.00" });
    });

    it("lets one of two prices sent at the same moment through, and refuses the other", async () => {
      const [mine, theirs] = await bothHeldThenLetGo(
        () => patch(asManager, { amount: 2950, seen: asOpened }), () => patch(asAdmin, { amount: 2875, seen: asOpened }),
      );
      expect([mine.statusCode, theirs.statusCode].sort((a, b) => a - b)).toEqual([200, 409]);
      expect(await stored()).toMatchObject({ amount: mine.statusCode === 200 ? "2950.00" : "2875.00" });
    });

    it("keeps a colleague's end of the hours beside the start set here, and refuses a start they have moved", async () => {
      await meanwhile({ appliesUntil: "01:00" });
      const start = await patch(asManager, { appliesFrom: "18:30", seen: { appliesFrom: "19:00:00", appliesUntil: "00:30:00" } });
      expect(start.statusCode, start.body).toBe(200);
      expect(await stored()).toMatchObject({ applies_from: "18:30:00", applies_until: "01:00:00" });

      await meanwhile({ appliesFrom: null, appliesUntil: null });
      const late = await patch(asManager, { appliesFrom: "18:00", seen: { appliesFrom: "18:30", appliesUntil: "01:00" } });
      expect(late.statusCode, late.body).toBe(409);
      expect(late.json<Refusal>().details.fields).toEqual(["appliesFrom"]);
      expect(await stored()).toMatchObject({ applies_from: null, applies_until: null });
    });

    it("keeps a colleague's last date beside a first one it goes with, and says it is what stands in the way of one it does not", async () => {
      await meanwhile({ validTo: "2027-05-31" });
      const seen = { validFrom: null, validTo: null };
      const past = await patch(asManager, { validFrom: "2027-06-01", seen });
      expect(past.statusCode, past.body).toBe(409);
      expect(past.json<Refusal>().details).toMatchObject({ fields: ["validTo"], rule: { validTo: "2027-05-31" } });
      expect(await stored()).toMatchObject({ valid_from: null, valid_to: "2027-05-31" });
      expect((await patch(asManager, { validFrom: "2027-05-01", seen })).statusCode).toBe(200);
      expect(await stored()).toMatchObject({ valid_from: "2027-05-01", valid_to: "2027-05-31" });

      // A first date past the last one as the person saw it is their own to put right.
      const own = await patch(asManager, { validFrom: "2027-06-02", seen: { validFrom: "2027-05-01", validTo: "2027-05-31" } });
      expect(own.statusCode, own.body).toBe(400);
    });

    it("refuses a change that says too little of what was seen, or more than it changes", async () => {
      for (const seen of [{ amount: 2800 }, { type: "flat_rate" }, { ...asOpened, name: "Grand Hall — Evening" }, {}]) {
        const res = await patch(asManager, { amount: 2950, seen });
        expect(refusedFields(res, JSON.stringify(seen))).toEqual(["seen: Say what was seen of exactly the fields this changes, and of what each is read with."]);
      }
      expect(await stored()).toMatchObject({ amount: "2800.00" });
    });

    it("writes a change that says nothing of it as before, for a page opened before the release", async () => {
      await meanwhile({ amount: 2875 });
      expect((await patch(asManager, { amount: 2950 })).statusCode).toBe(200);
      expect(await stored()).toMatchObject({ amount: "2950.00" });
    });

    it("says that a rate has left the price list when it was retired meanwhile", async () => {
      const gone = await patch(asManager, { amount: 2950, seen: { type: "flat_rate", amount: 2500 } }, RETIRED);
      expect(gone.statusCode).toBe(404);
      expect(gone.json<Refusal>().error).toBe("This rate is no longer on the price list, so nothing was saved.");
    });
  });
});
