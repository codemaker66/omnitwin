import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import Fastify from "fastify";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { getTableConfig, PgDialect } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pricingRules } from "../db/schema.js";
import * as schema from "../db/schema.js";
import { pricingRuleRoutes } from "../routes/pricing-rules.js";
import { calculatePrice, type PricingRuleInput } from "../services/price-calculator.js";
import { replacesOf } from "../services/rate-replaces.js";
import {
  openSpineDatabaseBefore, platformTarget, proposal as proposalIn, venue as venueIn, type SpineDatabaseBefore, type SpineVenue,
} from "./helpers/event-spine-fixtures.js";

// ---------------------------------------------------------------------------
// What a dated rate takes the place of (migration *_dated_rate_replaces): two
// columns on the price list, held together by a check and to one venue by a
// key, and written for the rates of which it is certain.
//
// The suite writes price lists as they stood before it, one venue each: every
// kind that can be told apart by hand, and two hundred at random from a fixed
// seed. It works out what each day of two years costs by the rule as it was,
// written out below and not taken from the product, runs the real migrator, and
// asks the product what the same days cost. No penny may differ, and what was
// written must be what a person would read off the list, day by day.
//
// A database of its own on the platform test cluster; the shared platform
// database is only the door.
// ---------------------------------------------------------------------------

const target = platformTarget();
const TAG_END = "_dated_rate_replaces";

interface Listed {
  readonly name: string;
  readonly amount: number;
  readonly from?: string;
  readonly to?: string;
  readonly type?: "flat_rate" | "per_head";
  readonly evening?: boolean;
  /** The hall where nothing is said; "every" is a rate for every room of the venue. */
  readonly room?: "hall" | "saloon" | "every";
  readonly state?: "paused" | "retired";
  /** What the migration is to say of it: the name of a charge, or null for nothing. */
  readonly madeFor: string | null;
}

/** One price list a venue, each written by hand. Every name and price is made up. */
const LISTS: Readonly<Record<string, readonly Listed[]>> = {
  "one charge, for one day of it, for a season, and for good from a day on": [
    { name: "Evening hire", amount: 100, madeFor: null },
    { name: "Evening hire, 24 December", amount: 150, from: "2027-12-24", to: "2027-12-24", madeFor: "Evening hire" },
    { name: "Evening hire, from 2028", amount: 120, from: "2028-01-01", madeFor: "Evening hire" },
  ],
  "a hire and a cleaning": [
    { name: "Evening hire", amount: 100, madeFor: null },
    { name: "Evening cleaning", amount: 30, madeFor: null },
    { name: "Evening hire, Hogmanay", amount: 200, from: "2027-12-31", to: "2027-12-31", madeFor: null },
  ],
  "a season, and a day in it": [
    { name: "Evening hire", amount: 100, madeFor: null },
    { name: "Evening hire, June", amount: 130, from: "2027-06-01", to: "2027-06-30", madeFor: "Evening hire" },
    { name: "Evening hire, 13 June", amount: 170, from: "2027-06-13", to: "2027-06-13", madeFor: null },
  ],
  "a charge that becomes another halfway through its dates": [
    { name: "Hire until midsummer", amount: 100, to: "2027-06-30", madeFor: null },
    { name: "Hire from midsummer", amount: 110, from: "2027-07-01", madeFor: null },
    { name: "Summer hire", amount: 140, from: "2027-06-15", to: "2027-07-15", madeFor: null },
    { name: "Early summer hire", amount: 135, from: "2027-05-01", to: "2027-05-31", madeFor: "Hire until midsummer" },
  ],
  "a charge that ends before it does": [
    { name: "Hire until 14 June", amount: 100, to: "2027-06-14", madeFor: null },
    { name: "June hire", amount: 140, from: "2027-06-01", to: "2027-06-30", madeFor: null },
  ],
  "one that was retired, on either side": [
    { name: "Hire", amount: 100, madeFor: null },
    { name: "Old hire", amount: 90, state: "retired", madeFor: null },
    { name: "Hire, 1 May", amount: 150, from: "2027-05-01", to: "2027-05-01", madeFor: "Hire" },
    { name: "Old hire, 2 May", amount: 140, from: "2027-05-02", to: "2027-05-02", state: "retired", madeFor: null },
  ],
  "one that is paused, on either side": [
    { name: "Hire", amount: 100, state: "paused", madeFor: null },
    { name: "Hire, 1 May", amount: 150, from: "2027-05-01", to: "2027-05-01", madeFor: "Hire" },
    { name: "Hire, 2 May", amount: 140, from: "2027-05-02", to: "2027-05-02", state: "paused", madeFor: "Hire" },
  ],
  "a second charge that is paused, and may come back": [
    { name: "Hire", amount: 100, madeFor: null },
    { name: "Cleaning", amount: 30, state: "paused", madeFor: null },
    { name: "Hire, 1 May", amount: 150, from: "2027-05-01", to: "2027-05-01", madeFor: null },
  ],
  "another room, another time, another way of charging": [
    { name: "Hall hire", amount: 100, madeFor: null },
    { name: "Saloon hire, 1 May", amount: 60, room: "saloon", from: "2027-05-01", to: "2027-05-01", madeFor: null },
    { name: "Evening hire, 1 May", amount: 70, evening: true, from: "2027-05-01", to: "2027-05-01", madeFor: null },
    { name: "Drinks, 1 May", amount: 5, type: "per_head", from: "2027-05-01", to: "2027-05-01", madeFor: null },
  ],
  "rates for every room, beside one room's own": [
    { name: "Hire", amount: 100, room: "every", madeFor: null },
    { name: "Hire, 1 May", amount: 150, room: "every", from: "2027-05-01", to: "2027-05-01", madeFor: "Hire" },
    { name: "Hall hire, 1 May", amount: 70, from: "2027-05-01", to: "2027-05-01", madeFor: null },
  ],
  "rates for every room, at another venue": [
    { name: "Hire", amount: 90, room: "every", madeFor: null },
    { name: "Hire, 2 May", amount: 160, room: "every", from: "2027-05-02", to: "2027-05-02", madeFor: "Hire" },
  ],
  "two for the same day": [
    { name: "Hire", amount: 100, madeFor: null },
    { name: "Hire, 1 May", amount: 150, from: "2027-05-01", to: "2027-05-01", madeFor: "Hire" },
    { name: "Extra staff, 1 May", amount: 45, from: "2027-05-01", to: "2027-05-01", madeFor: "Hire" },
  ],
  "a charge for dates that never meet its own": [
    { name: "Hire", amount: 100, madeFor: null },
    { name: "Hire, 2027", amount: 120, from: "2027-01-01", to: "2027-12-31", madeFor: "Hire" },
    { name: "Hire, 1 May 2028", amount: 150, from: "2028-05-01", to: "2028-05-01", madeFor: "Hire" },
  ],
};

const FIRST_DAY = "2027-01-01";
/** Every day of two years. */
const DAYS: readonly string[] = Array.from({ length: 731 }, (_, index) => new Date(Date.parse(`${FIRST_DAY}T00:00:00Z`) + index * 86_400_000).toISOString().slice(0, 10));
const GUESTS = 40;

/** A small generator with a fixed seed: the same lists on every machine. */
function numbers(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return Math.floor((state / 4_294_967_296) * below);
  };
}

/** A price list at random: a few charges, and rates for days, weeks and seasons of the two years. */
function randomList(next: (below: number) => number): Omit<Listed, "madeFor">[] {
  const some = 2 + next(6);
  return Array.from({ length: some }, (_, index) => {
    const start = next(DAYS.length);
    const end = Math.min(DAYS.length - 1, start + ([0, 0, 6, 30, 90, 364][next(6)] ?? 0));
    const shape = next(6);
    return {
      name: `Rate ${String(index)}`, amount: 10 + next(500),
      ...(shape < 2 ? {} : { from: DAYS[start] }),
      ...(shape < 2 || shape === 2 ? {} : { to: DAYS[end] }),
      ...(next(5) === 0 ? { type: "per_head" as const } : {}),
      ...(next(9) === 0 ? { state: "paused" as const } : next(9) === 0 ? { state: "retired" as const } : {}),
    };
  });
}

/** How many days it names, where an open end is further off than any other. */
function spanOf(rate: Omit<Listed, "madeFor">): number {
  const day = (date: string): number => Date.parse(`${date}T00:00:00Z`) / 86_400_000;
  return (rate.to === undefined ? 1e9 : day(rate.to)) - (rate.from === undefined ? -1e9 : day(rate.from));
}
const isThereOn = (rate: Omit<Listed, "madeFor">, date: string): boolean => (rate.from ?? "") <= date && date <= (rate.to ?? "9999");
const together = (one: Omit<Listed, "madeFor">, other: Omit<Listed, "madeFor">): boolean =>
  (one.room ?? "hall") === (other.room ?? "hall") && (one.type ?? "flat_rate") === (other.type ?? "flat_rate") && (one.evening ?? false) === (other.evening ?? false);

/** The rule as it was, a day at a time: of the rates of one room, time and way
 *  of charging, those for the fewest dates are charged, and no other. */
function costBefore(list: readonly Omit<Listed, "madeFor">[], date: string, room: "hall" | "saloon", evening: boolean): readonly string[] {
  const there = list.filter((rate) => rate.state === undefined && isThereOn(rate, date) && [room, "every"].includes(rate.room ?? "hall") && (rate.evening ?? false) === evening);
  return there.filter((rate) => !there.some((other) => together(rate, other) && spanOf(other) < spanOf(rate)))
    .map((rate) => `${rate.name}: ${String(rate.amount * (rate.type === "per_head" ? GUESTS : 1))}`).sort();
}

/** What a person would read off the list: on every one of its days the same
 *  one other rate for more dates, and never a second. Before the first of the
 *  days and after the last stand for every day outside them. */
function madeForByTheList(list: readonly Omit<Listed, "madeFor">[], rate: Omit<Listed, "madeFor">): string | null {
  if (rate.state === "retired" || (rate.from === undefined && rate.to === undefined)) return null;
  const others = list.filter((other) => other !== rate && other.state !== "retired" && together(rate, other) && spanOf(other) > spanOf(rate));
  const found = ["1900-01-01", ...DAYS, "2100-01-01"].filter((date) => isThereOn(rate, date))
    .map((date) => others.filter((other) => isThereOn(other, date)).map((other) => other.name).join(" and "));
  const [only, ...more] = [...new Set(found)];
  return more.length > 0 || only === undefined || only === "" || only.includes(" and ") ? null : only;
}

type Row = typeof pricingRules.$inferSelect;
const priced = (rows: readonly Row[]): PricingRuleInput[] => rows.filter((row) => row.isActive && row.deletedAt === null).map((row) => ({
  id: row.id, replaces: replacesOf(row), name: row.name, type: row.type as PricingRuleInput["type"], amount: Number(row.amount), currency: row.currency,
  minHours: null, minGuests: null, tiers: null, dayOfWeekModifiers: null, seasonalModifiers: null, validFrom: row.validFrom, validTo: row.validTo,
  isActive: row.isActive, spaceId: row.spaceId, appliesFrom: row.appliesFrom, appliesUntil: row.appliesUntil,
}));

const PRICING = getTableConfig(pricingRules);

describe.skipIf(target === undefined)("the migration of what a dated rate takes the place of, over price lists of every kind", () => {
  let before: SpineDatabaseBefore;
  /** Each list by its label, with the venue it was written for. */
  const written = new Map<string, { readonly venue: SpineVenue; readonly list: readonly Omit<Listed, "madeFor">[] }>();
  const touched = "2026-10-01T09:00:00.000Z";
  let papers: readonly unknown[] = [];
  const records = async (): Promise<string> => (await before.pool.query<{ count: string }>("SELECT count(*) FROM general_audit_log")).rows[0]?.count ?? "";
  let recordsBefore = "";

  async function rowsOf(venueId: string): Promise<Row[]> {
    return drizzle(before.pool, { schema }).select().from(pricingRules).where(eq(pricingRules.venueId, venueId)).orderBy(pricingRules.createdAt, pricingRules.name);
  }

  /** Everything that a client may have been sent, or that was saved to send: whole rows, every column. */
  async function sentAndSaved(): Promise<readonly unknown[]> {
    const read = async (table: string): Promise<unknown[]> => (await before.pool.query<Record<string, unknown>>(`SELECT * FROM ${table} ORDER BY id`)).rows;
    return [await read("quotes"), await read("quote_line_items"), await read("proposals"), await read("proposal_versions"), await read("proposal_templates")];
  }

  beforeAll(async () => {
    before = await openSpineDatabaseBefore("dated_rate_replaces", TAG_END);
    const write = async (label: string, list: readonly Omit<Listed, "madeFor">[]): Promise<void> => {
      const venue = await venueIn(before.pool, "price list");
      for (const rate of list) {
        // The release before names its columns, and has none for what a rate replaces.
        await before.pool.query(`INSERT INTO pricing_rules (venue_id, space_id, name, type, amount, currency, valid_from, valid_to, is_active, applies_from, applies_until, deleted_at, created_at, updated_at)
          VALUES ($1, $2, $3, $4, $5, 'GBP', $6, $7, $8, $9, $10, $11, $12, $12)`, [
          venue.venueId, rate.room === "every" ? null : venue.rooms[rate.room ?? "hall"], rate.name, rate.type ?? "flat_rate", rate.amount.toFixed(2), rate.from ?? null, rate.to ?? null,
          rate.state === undefined, rate.evening === true ? "19:00" : null, rate.evening === true ? "00:30" : null, rate.state === "retired" ? touched : null, touched]);
      }
      written.set(label, { venue, list });
    };
    for (const [label, list] of Object.entries(LISTS)) await write(label, list);
    const next = numbers(947);
    for (let index = 0; index < 200; index += 1) await write(`at random, ${String(index)}`, randomList(next));

    // A quote, a proposal and a template made from the hire, the cleaning and the rate for Hogmanay, all gone out or kept.
    const home = written.get("a hire and a cleaning");
    if (home === undefined) throw new Error("The list is not written");
    const { venueId } = home.venue;
    const rates = await before.pool.query<{ id: string; name: string; amount: string }>("SELECT id, name, amount FROM pricing_rules WHERE venue_id = $1 ORDER BY name", [venueId]);
    const sent = await proposalIn(before.pool, venueId, "sent");
    const lines = rates.rows.map((rate) => ({ description: rate.name, quantity: 1, unitAmountMinor: Number(rate.amount) * 100, lineTotalMinor: Number(rate.amount) * 100 }));
    const total = lines.reduce((sum, line) => sum + line.lineTotalMinor, 0);
    await before.pool.query("INSERT INTO proposal_versions (proposal_id, version, payload, source_hash) VALUES ($1, 1, $2::jsonb, $3)", [sent, JSON.stringify({ lines, total }), "a".repeat(64)]);
    const quote = randomUUID();
    await before.pool.query("INSERT INTO quotes (id, venue_id, proposal_id, name, status, subtotal_minor, total_minor) VALUES ($1, $2, $3, 'Hogmanay', 'issued', $4, $4)", [quote, venueId, sent, total]);
    for (const [index, rate] of rates.rows.entries()) {
      await before.pool.query("INSERT INTO quote_line_items (quote_id, pricing_rule_id, description, unit_amount_minor, line_total_minor, sort_order) VALUES ($1, $2, $3, $4, $4, $5)",
        [quote, rate.id, rate.name, Number(rate.amount) * 100, index]);
    }
    await before.pool.query("INSERT INTO proposal_templates (venue_id, name, message, lines) VALUES ($1, 'Hogmanay evening', 'Thank you for asking.', $2::jsonb)",
      [venueId, JSON.stringify(rates.rows.map((rate) => ({ kind: "price_list", pricingRuleId: rate.id, name: rate.name, ruleType: "flat_rate", quantity: 1 })))]);
    papers = await sentAndSaved();
    recordsBefore = await records();
    await before.migrateToHead();
  }, 300_000);
  afterAll(async () => { await before?.close(); }, 120_000);

  it.each(Object.keys(LISTS))("says what each rate was made for only where it is certain: %s", async (label) => {
    const list = LISTS[label] ?? [];
    const rows = await rowsOf(written.get(label)?.venue.venueId ?? "");
    const nameOf = (id: string): string => rows.find((row) => row.id === id)?.name ?? "a rate of another venue";
    const said = new Map(rows.map((row) => {
      const replaces = replacesOf(row);
      return [row.name, replaces === null ? null : replaces.kind === "none" ? "none" : nameOf(replaces.ruleId)] as const;
    }));
    expect(Object.fromEntries(said)).toEqual(Object.fromEntries(list.map((rate) => [rate.name, rate.madeFor])));
    // What the cases say by hand is what the list says day by day, which is what the lists at random are held to.
    expect(list.map((rate) => madeForByTheList(list, rate))).toEqual(list.map((rate) => rate.madeFor));
  });

  it("says the same of two hundred price lists at random, some of every answer", async () => {
    let certain = 0;
    let unsaid = 0;
    for (const [label, { venue, list }] of written) {
      const rows = await rowsOf(venue.venueId);
      for (const rate of list) {
        const row = rows.find((one) => one.name === rate.name);
        const replaces = row === undefined ? null : replacesOf(row);
        const named = replaces?.kind === "rate" ? rows.find((one) => one.id === replaces.ruleId)?.name ?? "a rate of another venue" : null;
        const expected = madeForByTheList(list, rate);
        expect(named, `${label}: ${rate.name}`).toBe(expected);
        if (expected !== null) certain += 1;
        else if (rate.from !== undefined || rate.to !== undefined) unsaid += 1;
      }
    }
    expect(certain).toBeGreaterThan(100);
    expect(unsaid).toBeGreaterThan(100);
  });

  it("moves no price on any day of two years, on any of the lists", async () => {
    let charged = 0;
    for (const [label, { venue, list }] of written) {
      const rules = priced(await rowsOf(venue.venueId));
      for (const date of DAYS) {
        for (const [room, evening] of label.startsWith("at random") ? [["hall", false]] as const : [["hall", false], ["hall", true], ["saloon", false]] as const) {
          // An evening is asked for without the rates that have no time of day, which would be charged beside its own.
          const asked = calculatePrice({
            rules: rules.filter((rule) => (rule.appliesFrom !== null) === evening), spaceId: venue.rooms[room], eventDate: date,
            startTime: evening ? "19:00" : "10:00", endTime: evening ? "23:00" : "16:00", guestCount: GUESTS,
          });
          const after = asked.lineItems.map((line) => `${line.ruleName}: ${String(line.amount)}`).sort();
          const costs = costBefore(list, date, room, evening);
          if (after.join() !== costs.join()) expect(after, `${label}, ${date}, ${room}`).toEqual(costs);
          charged += costs.length;
        }
      }
    }
    expect(charged).toBeGreaterThan(100_000);
  });

  it("changes nothing else of a rate, and leaves no record of a change that nobody made", async () => {
    const rows = await before.pool.query<{ count: string }>("SELECT count(*) FROM pricing_rules WHERE updated_at <> $1 OR created_at <> $1", [touched]);
    expect(rows.rows).toEqual([{ count: "0" }]);
    expect(await records()).toBe(recordsBefore);
  });

  it("leaves a quote, a proposal and a template that were made before as they were, then and when somebody says what the rate was made for", async () => {
    expect(papers.map((rows) => (rows as unknown[]).length)).toEqual([1, 3, 1, 1, 1]);
    expect(await sentAndSaved()).toEqual(papers);
    const home = written.get("a hire and a cleaning");
    if (home === undefined) throw new Error("The list is not written");
    const rows = await rowsOf(home.venue.venueId);
    const [hire, hogmanay] = ["Evening hire", "Evening hire, Hogmanay"].map((name) => rows.find((row) => row.name === name));
    if (hire === undefined || hogmanay === undefined) throw new Error("The rates are not written");
    const server = Fastify();
    await server.register(pricingRuleRoutes, { db: drizzle(before.pool, { schema }), prefix: "/venues/:venueId/pricing" });
    try {
      const changed = await server.inject({
        method: "PATCH", url: `/venues/${home.venue.venueId}/pricing/${hogmanay.id}`, payload: { replaces: { kind: "rate", ruleId: hire.id } },
        headers: { authorization: `Bearer ${JSON.stringify({ ...home.venue.admin, email: "admin@example.test" })}` },
      });
      expect(changed.statusCode, changed.body).toBe(200);
      const evening = calculatePrice({
        rules: priced(await rowsOf(home.venue.venueId)), spaceId: home.venue.rooms.hall, eventDate: "2027-12-31", startTime: "10:00", endTime: "16:00", guestCount: GUESTS,
      });
      expect(evening.total).toBe(230);
      expect(await sentAndSaved()).toEqual(papers);
    } finally {
      await server.close();
      await before.pool.query("UPDATE pricing_rules SET replaces_kind = NULL, replaces_rule_id = NULL WHERE id = $1", [hogmanay.id]);
    }
  });

  it("lets the release before this one read, add, change and retire a rate as it does", async () => {
    const venue = await venueIn(before.pool, "the release before");
    const named = PRICING.columns.map((column) => column.name).filter((name) => !name.startsWith("replaces_")).map((name) => `"${name}"`).join(", ");
    const added = await before.pool.query<{ id: string }>(`INSERT INTO pricing_rules (venue_id, space_id, name, type, amount, valid_from, valid_to)
      VALUES ($1, $2, 'Hire', 'flat_rate', '100.00', NULL, NULL), ($1, $2, 'Hire, 1 May', 'flat_rate', '150.00', '2027-05-01', '2027-05-01') RETURNING id`, [venue.venueId, venue.rooms.hall]);
    const [hire, day] = added.rows.map((row) => row.id);
    // Both empty: nobody has said. One already said is left as it is by a change that does not know of it.
    expect((await rowsOf(venue.venueId)).map(replacesOf)).toEqual([null, null]);
    await before.pool.query("UPDATE pricing_rules SET replaces_kind = 'rate', replaces_rule_id = $2 WHERE id = $1", [day, hire]);
    await before.pool.query("UPDATE pricing_rules SET amount = '160.00', valid_to = '2027-05-02', updated_at = now() WHERE id = $1", [day]);
    expect(replacesOf((await rowsOf(venue.venueId)).find((row) => row.id === day) ?? { replacesKind: null, replacesRuleId: null })).toEqual({ kind: "rate", ruleId: hire });
    await before.pool.query("UPDATE pricing_rules SET deleted_at = now(), is_active = false WHERE id = $1", [hire]);
    expect((await before.pool.query(`SELECT ${named} FROM pricing_rules WHERE venue_id = $1`, [venue.venueId])).rowCount).toBe(2);
  });

  it("cannot hold a contradiction, itself, another venue's rate or an id that nobody has", async () => {
    const [one, other] = [await venueIn(before.pool, "one house"), await venueIn(before.pool, "another house")];
    const add = async (venue: SpineVenue, name: string): Promise<string> => (await before.pool.query<{ id: string }>(
      "INSERT INTO pricing_rules (venue_id, name, type, amount) VALUES ($1, $2, 'flat_rate', '100.00') RETURNING id", [venue.venueId, name])).rows[0]?.id ?? "";
    const [hire, day, elsewhere] = [await add(one, "Hire"), await add(one, "Hire, 1 May"), await add(other, "Hire")];
    const says = async (kind: string | null, ruleId: string | null): Promise<string> => {
      try {
        await before.pool.query("UPDATE pricing_rules SET replaces_kind = $2, replaces_rule_id = $3 WHERE id = $1", [day, kind, ruleId]);
        return "kept";
      } catch (error) {
        return (error as { constraint?: string }).constraint ?? String(error);
      }
    };
    expect(await says("rate", hire)).toBe("kept");
    expect(await says("none", null)).toBe("kept");
    expect(await says(null, null)).toBe("kept");
    const contradicts = "pricing_rules_replaces_check";
    expect([await says("rate", null), await says("none", hire), await says(null, hire), await says("both", hire), await says("both", null), await says("rate", day)])
      .toEqual([contradicts, contradicts, contradicts, contradicts, contradicts, contradicts]);
    const notOurs = "pricing_rules_replaces_venue_fk";
    expect([await says("rate", elsewhere), await says("rate", randomUUID())]).toEqual([notOurs, notOurs]);
    // A named charge is retired, which keeps its row; taken out altogether it would leave a name of nothing.
    expect(await says("rate", hire)).toBe("kept");
    await expect(before.pool.query("DELETE FROM pricing_rules WHERE id = $1", [hire])).rejects.toMatchObject({ constraint: notOurs });
    // Neither can the rate that names it move to another house.
    await expect(before.pool.query("UPDATE pricing_rules SET venue_id = $2 WHERE id = $1", [day, other.venueId])).rejects.toMatchObject({ constraint: notOurs });
  });

  it("holds what the schema declares", async () => {
    const columns = await before.pool.query(`SELECT column_name, data_type, character_maximum_length, is_nullable, column_default FROM information_schema.columns
      WHERE table_name = 'pricing_rules' AND column_name LIKE 'replaces%' ORDER BY 1`);
    expect(columns.rows).toEqual([
      { column_name: "replaces_kind", data_type: "character varying", character_maximum_length: 8, is_nullable: "YES", column_default: null },
      { column_name: "replaces_rule_id", data_type: "uuid", character_maximum_length: null, is_nullable: "YES", column_default: null },
    ]);
    // The schema's own check, put on beside the migration's, reads the same to PostgreSQL.
    const check = PRICING.checks.find((one) => one.name === "pricing_rules_replaces_check");
    if (check === undefined) throw new Error("The schema declares no check");
    const client = await before.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(`ALTER TABLE pricing_rules ADD CONSTRAINT as_declared CHECK (${new PgDialect().sqlToQuery(check.value.inlineParams()).sql})`);
      const read = await client.query<{ name: string; definition: string }>(`SELECT conname AS name, pg_get_constraintdef(oid) AS definition FROM pg_constraint
        WHERE conrelid = 'pricing_rules'::regclass AND conname IN ('as_declared', 'pricing_rules_replaces_check', 'pricing_rules_replaces_venue_fk', 'pricing_rules_id_venue_unique') ORDER BY 1`);
      const definitions = Object.fromEntries(read.rows.map((row) => [row.name, row.definition]));
      expect(definitions["as_declared"]).toBe(definitions["pricing_rules_replaces_check"]);
      expect(definitions["pricing_rules_replaces_venue_fk"]).toBe("FOREIGN KEY (replaces_rule_id, venue_id) REFERENCES pricing_rules(id, venue_id)");
      expect(definitions["pricing_rules_id_venue_unique"]).toBe("UNIQUE (id, venue_id)");
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });
});

describe.skipIf(target === undefined)("the migration of what a dated rate takes the place of: its locks", () => {
  it("holds the price list and no other table more strongly than a write does, and waits five seconds at most for it", async () => {
    const before = await openSpineDatabaseBefore("dated_rate_locks", TAG_END);
    const client = await before.pool.connect();
    try {
      const venue = await venueIn(client, "price list");
      await client.query("INSERT INTO pricing_rules (venue_id, name, type, amount) VALUES ($1, 'Hire', 'flat_rate', '100.00')", [venue.venueId]);
      const folder = resolve(import.meta.dirname, "../../drizzle");
      const [file, ...others] = (await readdir(folder)).filter((name) => name.endsWith(`${TAG_END}.sql`));
      if (file === undefined || others.length > 0) throw new Error(`Exactly one *${TAG_END} migration is expected`);
      const limit = async (): Promise<string> => (await client.query<{ value: string }>("SELECT current_setting('lock_timeout') AS value")).rows[0]?.value ?? "";
      const session = await limit();
      const limits: string[] = [];
      await client.query("BEGIN");
      for (const statement of (await readFile(join(folder, file), "utf8")).split("--> statement-breakpoint")) {
        await client.query(statement);
        limits.push(await limit());
      }
      const held = await client.query<{ name: string }>(`SELECT DISTINCT c.relname AS name FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
        WHERE l.pid = pg_backend_pid() AND l.granted AND c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace
          AND l.mode IN ('ShareUpdateExclusiveLock', 'ShareLock', 'ShareRowExclusiveLock', 'ExclusiveLock', 'AccessExclusiveLock')`);
      await client.query("ROLLBACK");
      expect(held.rows).toEqual([{ name: "pricing_rules" }]);
      expect(session).not.toBe("5s");
      expect(limits).toEqual(["5s", "5s", "5s", "5s", session]);
    } finally {
      client.release();
      await before.close();
    }
  }, 180_000);
});
