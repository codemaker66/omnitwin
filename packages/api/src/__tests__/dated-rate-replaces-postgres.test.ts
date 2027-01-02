import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import type { PoolClient } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { RateReplaces } from "@omnitwin/types";
import { enquiryRoutes } from "../routes/enquiries.js";
import { pricingDeskRoutes } from "../routes/pricing-desk.js";
import { pricingRuleRoutes } from "../routes/pricing-rules.js";
import { enquiry as enquiryIn, openSpineDatabase, platformTarget, venue as venueIn, type SpineDatabase, type SpineVenue } from "./helpers/event-spine-fixtures.js";

// ---------------------------------------------------------------------------
// Saying which charge a dated rate takes the place of (T-947), through the
// routes, on a database with its real keys and its real locks: what is kept
// and answered, what is refused and in which words, what an evening then
// comes to, and two managers who act at the same moment.
//
// A database of its own on the platform test cluster. Every name and price
// here is made up.
// ---------------------------------------------------------------------------

const target = platformTarget();
const HOGMANAY = "2027-12-31";
const CANNOT = "RATE_CANNOT_REPLACE";

interface Rate {
  readonly id: string;
  readonly name: string;
  readonly replaces: RateReplaces | null;
  readonly history?: readonly { readonly summary: string }[];
}

describe.skipIf(target === undefined)("what a dated rate takes the place of, through the routes", () => {
  let spine: SpineDatabase;
  let server: FastifyInstance;
  let house: SpineVenue;
  let hire = "";
  let cleaning = "";

  beforeAll(async () => {
    spine = await openSpineDatabase("dated_rate_routes");
    server = Fastify();
    await server.register(pricingRuleRoutes, { db: spine.db, prefix: "/venues/:venueId/pricing" });
    await server.register(pricingDeskRoutes, { db: spine.db, prefix: "/venues/:venueId/pricing-desk" });
    await server.register(enquiryRoutes, { db: spine.db, prefix: "/enquiries" });
    await server.ready();
  }, 180_000);
  afterAll(async () => { await server?.close(); await spine?.close(); }, 120_000);

  const as = (venue: SpineVenue): { authorization: string } => ({ authorization: `Bearer ${JSON.stringify({ ...venue.admin, email: "admin@example.test" })}` });
  const send = (method: "GET" | "POST" | "PATCH" | "DELETE", path = "", payload?: Record<string, unknown>, venue = house) => server.inject({
    method, url: `/venues/${venue.venueId}/pricing${path}`, headers: as(venue), ...(payload === undefined ? {} : { payload }),
  });
  const evening = (name: string, amount: number, more: Record<string, unknown> = {}): Record<string, unknown> =>
    ({ name, type: "flat_rate", amount, spaceId: house.rooms.hall, appliesFrom: "19:00", appliesUntil: "00:30", ...more });
  const onHogmanay = (more: Record<string, unknown> = {}): Record<string, unknown> =>
    evening("Evening hire, Hogmanay", 4000, { validFrom: HOGMANAY, validTo: HOGMANAY, ...more });
  async function add(payload: Record<string, unknown>, venue = house): Promise<Rate> {
    const res = await send("POST", "", payload, venue);
    expect(res.statusCode, res.body).toBe(201);
    return res.json<{ data: Rate }>().data;
  }
  const inPlaceOf = (ruleId: string): RateReplaces => ({ kind: "rate", ruleId });
  const NONE: RateReplaces = { kind: "none" };

  /** What an evening in the hall comes to, and the lines it is made of. */
  async function costs(date = HOGMANAY): Promise<{ readonly total: number; readonly lines: readonly string[] }> {
    const res = await send("POST", "/estimate", { spaceId: house.rooms.hall, eventDate: date, startTime: "19:00", endTime: "23:00", guestCount: 120 });
    expect(res.statusCode, res.body).toBe(200);
    const { total, lineItems } = res.json<{ data: { total: number; lineItems: { ruleName: string }[] } }>().data;
    return { total, lines: lineItems.map((line) => line.ruleName).sort() };
  }
  async function deskRates(venue = house): Promise<{ readonly rules: readonly Rate[]; readonly retired: readonly Rate[] }> {
    const res = await server.inject({ method: "GET", url: `/venues/${venue.venueId}/pricing-desk`, headers: as(venue) });
    expect(res.statusCode).toBe(200);
    return res.json<{ data: { rules: Rate[]; retired: Rate[] } }>().data;
  }
  const said = async (id: string): Promise<RateReplaces | null | undefined> => {
    const { rules, retired } = await deskRates();
    return [...rules, ...retired].find((rate) => rate.id === id)?.replaces;
  };
  const lastWords = async (id: string): Promise<string | undefined> => {
    const { rules, retired } = await deskRates();
    return [...rules, ...retired].find((rate) => rate.id === id)?.history?.[0]?.summary;
  };

  beforeEach(async () => {
    house = await venueIn(spine.pool, "prices");
    hire = (await add(evening("Evening hire", 2800))).id;
    cleaning = (await add(evening("Evening cleaning", 300))).id;
  });

  it("keeps each of the three answers, prices the evening by it, and says it wherever a rate is read", async () => {
    expect(await costs()).toEqual({ total: 3100, lines: ["Evening cleaning", "Evening hire"] });
    const answers = [
      [inPlaceOf(hire), 4300, ["Evening cleaning", "Evening hire, Hogmanay"]],
      [inPlaceOf(cleaning), 6800, ["Evening hire", "Evening hire, Hogmanay"]],
      [NONE, 7100, ["Evening cleaning", "Evening hire", "Evening hire, Hogmanay"]],
      [null, 4000, ["Evening hire, Hogmanay"]],
    ] as const;
    const rate = await add(onHogmanay());
    expect(rate.replaces).toBeNull();
    for (const [replaces, total, lines] of answers) {
      const changed = await send("PATCH", `/${rate.id}`, { replaces });
      expect(changed.statusCode, changed.body).toBe(200);
      expect(changed.json<{ data: Rate }>().data.replaces).toEqual(replaces);
      expect(await costs()).toEqual({ total, lines });
      // The day after is the everyday evening, whatever is said of Hogmanay.
      expect((await costs("2028-01-01")).total).toBe(3100);
      const [list, one] = [await send("GET"), await send("GET", `/${rate.id}`)];
      expect(list.json<{ data: Rate[] }>().data.find((entry) => entry.id === rate.id)?.replaces).toEqual(replaces);
      expect(one.json<{ data: Rate }>().data.replaces).toEqual(replaces);
      expect(await said(rate.id)).toEqual(replaces);
      // How it is kept is the database's own; it is said in one field.
      for (const body of [changed.body, list.body, one.body]) expect(body).not.toMatch(/replacesKind|replacesRuleId|replaces_/u);
    }
    const added = await add(onHogmanay({ name: "Piper, Hogmanay", replaces: NONE }));
    expect(added.replaces).toEqual(NONE);
  });

  it("works a quote for an enquiry by the same rule as the estimate", async () => {
    const day = (name: string, amount: number, more: Record<string, unknown> = {}): Record<string, unknown> => ({ name, type: "flat_rate", amount, spaceId: house.rooms.hall, ...more });
    const dayHire = (await add(day("Day hire", 1500))).id;
    await add(day("Day cleaning", 200));
    await add(day("Day hire, Hogmanay", 2500, { validFrom: HOGMANAY, validTo: HOGMANAY, replaces: inPlaceOf(dayHire) }));
    const asked = await enquiryIn(spine.pool, house.venueId);
    await spine.pool.query("UPDATE enquiries SET preferred_date = $2, estimated_guests = 120, space_id = $3 WHERE id = $1", [asked, HOGMANAY, house.rooms.hall]);
    const quote = await server.inject({ method: "GET", url: `/enquiries/${asked}/quote`, headers: as(house) });
    expect(quote.statusCode, quote.body).toBe(200);
    expect(quote.json<{ data: { total: number } }>().data.total).toBe(2700);
  });

  it("takes a page from before it could be said: nothing on a new rate, and what is kept stays when it changes one", async () => {
    const rate = await add(onHogmanay());
    expect(rate.replaces).toBeNull();
    expect((await costs()).total).toBe(4000);
    expect((await send("PATCH", `/${rate.id}`, { replaces: inPlaceOf(hire) })).statusCode).toBe(200);
    // The old page sends what it saw of the fields it knows, and no more.
    const old = await send("PATCH", `/${rate.id}`, { amount: 4100, seen: { type: "flat_rate", amount: 4000 } });
    expect(old.statusCode, old.body).toBe(200);
    expect(old.json<{ data: Rate }>().data.replaces).toEqual(inPlaceOf(hire));
    expect((await costs()).total).toBe(4400);
    expect(await lastWords(rate.id)).toBe('Changed "Evening hire, Hogmanay": amount.');
  });

  it("refuses a charge that it cannot stand in for, says why, and saves nothing of the rest", async () => {
    const other = await venueIn(spine.pool, "another house");
    const elsewhere = (await add({ name: "Their evening hire", type: "flat_rate", amount: 100 }, other)).id;
    const retired = (await add(evening("Old evening hire", 2500))).id;
    expect((await send("DELETE", `/${retired}`)).statusCode).toBe(204);
    const saloon = (await add(evening("Saloon evening", 900, { spaceId: house.rooms.saloon }))).id;
    const morning = (await add(evening("Morning hire", 700, { appliesFrom: "09:00", appliesUntil: "13:00" }))).id;
    const perHead = (await add(evening("Supper", 45, { type: "per_head" }))).id;
    const sameDay = (await add(onHogmanay({ name: "Piper, Hogmanay", replaces: NONE }))).id;
    const summer = (await add(evening("Summer hire", 3000, { validFrom: "2027-06-01", validTo: "2027-08-31", replaces: inPlaceOf(hire) }))).id;
    const rate = await add(onHogmanay({ replaces: inPlaceOf(hire) }));
    const notHere = "The charge it was to take the place of is not on this price list. Nothing was saved.";
    const refusals: readonly (readonly [string, string])[] = [
      [rate.id, "A rate cannot take the place of itself. Nothing was saved."],
      [saloon, "“Saloon evening” is for another room, so this rate cannot take its place. Nothing was saved."],
      [morning, "“Morning hire” is for another time of day, so this rate cannot take its place. Nothing was saved."],
      [perHead, "“Supper” is charged another way, so this rate cannot take its place. Nothing was saved."],
      [sameDay, "“Piper, Hogmanay” is not for more dates than this rate, so this rate cannot take its place. Nothing was saved."],
      [summer, "“Summer hire” is for none of this rate's dates, so this rate cannot take its place. Nothing was saved."],
      [retired, "“Old evening hire” has been retired, so this rate cannot take its place. Nothing was saved."],
      // Another house's rate is said to be no more than an id that nobody has.
      [elsewhere, notHere],
      [randomUUID(), notHere],
    ];
    const count = async (): Promise<number> => (await spine.pool.query("SELECT 1 FROM pricing_rules WHERE venue_id = $1", [house.venueId])).rowCount ?? 0;
    const before = await count();
    for (const [ruleId, words] of refusals) {
      const change = await send("PATCH", `/${rate.id}`, { amount: 9999, replaces: inPlaceOf(ruleId) });
      expect([change.statusCode, change.json()], words).toEqual([409, { error: words, code: CANNOT }]);
      if (ruleId === rate.id) continue;
      const create = await send("POST", "", onHogmanay({ name: "Another", replaces: inPlaceOf(ruleId) }));
      expect([create.statusCode, create.json()], words).toEqual([409, { error: words, code: CANNOT }]);
    }
    expect(await count()).toBe(before);
    expect(await said(rate.id)).toEqual(inPlaceOf(hire));
    expect((await send("GET", `/${rate.id}`)).json<{ data: { amount: string } }>().data.amount).toBe("4000.00");
  });

  it("holds a charge to the rate as it will be kept, and names it in whichever letters it is spelt", async () => {
    const saloonHire = (await add(evening("Saloon evening", 900, { spaceId: house.rooms.saloon }))).id;
    const rate = await add(onHogmanay({ replaces: inPlaceOf(hire) }));
    // Moved to the saloon and made for the saloon's hire, in one save.
    const moved = await send("PATCH", `/${rate.id}`, { spaceId: house.rooms.saloon, replaces: inPlaceOf(saloonHire.toUpperCase()) });
    expect(moved.statusCode, moved.body).toBe(200);
    expect(moved.json<{ data: Rate }>().data.replaces).toEqual(inPlaceOf(saloonHire));
    // Its dates taken away as it names a charge: it is then for as many dates as that is.
    const undated = await send("PATCH", `/${rate.id}`, { spaceId: house.rooms.hall, validFrom: null, validTo: null, replaces: inPlaceOf(hire) });
    expect(undated.statusCode).toBe(409);
    expect(undated.json<{ error: string }>().error).toContain("not for more dates than this rate");
  });

  // The charge it was made for may go, or come to be about something else, whatever names it. Those days are as they
  // would be if nobody had said: never the day's rate on top of the everyday one, and never a line lost.
  it("never refuses a change to the charge that a rate names, and goes by the older rule on the days it is not there", async () => {
    const rate = await add(onHogmanay({ replaces: inPlaceOf(hire) }));
    expect(await costs()).toEqual({ total: 4300, lines: ["Evening cleaning", "Evening hire, Hogmanay"] });
    const alone = { total: 4000, lines: ["Evening hire, Hogmanay"] };

    expect((await send("DELETE", `/${hire}`)).statusCode).toBe(204);
    expect(await costs()).toEqual(alone);
    expect(await said(rate.id)).toEqual(inPlaceOf(hire));
    // A change of its price is not refused for a charge that has gone, nor is the same thing said again.
    expect((await send("PATCH", `/${rate.id}`, { amount: 4000, replaces: inPlaceOf(hire) })).statusCode).toBe(200);
    expect((await send("POST", `/${hire}/restore`, {})).statusCode).toBe(200);
    expect((await costs()).total).toBe(4300);

    for (const [change, back] of [
      [{ isActive: false }, { isActive: true }],
      [{ validTo: "2027-12-30" }, { validTo: null }],
      [{ spaceId: house.rooms.saloon }, { spaceId: house.rooms.hall }],
      [{ appliesFrom: "18:00" }, { appliesFrom: "19:00" }],
    ]) {
      expect((await send("PATCH", `/${hire}`, change)).statusCode).toBe(200);
      const days = await costs();
      expect(days.lines).toContain("Evening hire, Hogmanay");
      expect(days.lines).not.toContain("Evening cleaning");
      expect((await send("PATCH", `/${hire}`, back)).statusCode).toBe(200);
      expect((await costs()).total).toBe(4300);
    }
  });

  it("brings a retired rate back with what it said, though the charge has gone since", async () => {
    const rate = await add(onHogmanay({ replaces: inPlaceOf(hire) }));
    expect((await send("DELETE", `/${rate.id}`)).statusCode).toBe(204);
    expect((await costs()).total).toBe(3100);
    expect(await said(rate.id)).toEqual(inPlaceOf(hire));
    expect((await send("DELETE", `/${hire}`)).statusCode).toBe(204);
    const back = await send("POST", `/${rate.id}/restore`, {});
    expect(back.statusCode, back.body).toBe(200);
    expect(back.json<{ data: Rate }>().data.replaces).toEqual(inPlaceOf(hire));
    expect((await costs()).total).toBe(4000);
  });

  it("writes in the record what it now takes the place of, by the name that charge had", async () => {
    const rate = await add(onHogmanay({ replaces: inPlaceOf(hire) }));
    expect(await lastWords(rate.id)).toBe('Added "Evening hire, Hogmanay". It takes the place of Evening hire.');
    const change = async (payload: Record<string, unknown>): Promise<string | undefined> => {
      expect((await send("PATCH", `/${rate.id}`, payload)).statusCode).toBe(200);
      return lastWords(rate.id);
    };
    expect(await change({ replaces: inPlaceOf(cleaning) })).toBe('Changed "Evening hire, Hogmanay". It now takes the place of Evening cleaning.');
    expect(await change({ amount: 4200, replaces: NONE })).toBe('Changed "Evening hire, Hogmanay": amount. It now takes no charge\'s place, and is added on its dates.');
    expect(await change({ replaces: inPlaceOf(hire) })).toBe('Changed "Evening hire, Hogmanay". It now takes the place of Evening hire.');
    expect(await change({ replaces: inPlaceOf(hire) })).toBe('Saved "Evening hire, Hogmanay" with no change.');
    expect(await change({ replaces: null })).toBe('Changed "Evening hire, Hogmanay". Which charge it takes the place of is no longer said.');
    const kept = await spine.pool.query<{ metadata: { before: unknown; after: unknown; changedFields: unknown } }>(
      "SELECT metadata FROM general_audit_log WHERE target_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1", [rate.id]);
    expect(kept.rows[0]?.metadata).toMatchObject({ changedFields: ["replaces"], before: { replaces: inPlaceOf(hire) }, after: { replaces: null } });
  });

  it("answers a save over something a colleague has said since with what they said, and takes the same save twice", async () => {
    const rate = await add(onHogmanay());
    const mine = { replaces: inPlaceOf(hire), seen: { replaces: null } };
    expect((await send("PATCH", `/${rate.id}`, mine)).statusCode).toBe(200);
    // Pressed again, or sent again when no answer came.
    expect((await send("PATCH", `/${rate.id}`, mine)).statusCode).toBe(200);
    expect(await lastWords(rate.id)).toBe('Saved "Evening hire, Hogmanay" with no change.');
    const theirs = await send("PATCH", `/${rate.id}`, { replaces: NONE, seen: { replaces: null } });
    expect(theirs.statusCode).toBe(409);
    expect(theirs.json()).toMatchObject({ code: "PRICING_RULE_CHANGED_SINCE_SEEN", details: { fields: ["replaces"], rule: { id: rate.id, replaces: inPlaceOf(hire) } } });
    expect(theirs.body).not.toMatch(/replacesKind|replacesRuleId/u);
    expect(await said(rate.id)).toEqual(inPlaceOf(hire));
  });

  it("writes on a rate added from a suggestion the rate that the suggestion is about", async () => {
    const adviceKey = `${hire}:${HOGMANAY}:raise`;
    // A page from before it could be said names no charge, and nor need it.
    const accepted = await send("POST", "", onHogmanay({ adviceKey }));
    expect(accepted.statusCode, accepted.body).toBe(201);
    const rate = accepted.json<{ data: Rate }>().data;
    expect(rate.replaces).toEqual(inPlaceOf(hire));
    expect(await lastWords(rate.id)).toBe('Added "Evening hire, Hogmanay", from a suggestion. It takes the place of Evening hire.');
    expect((await costs()).total).toBe(4300);
    // Again, from that page and from one that says it: the same rate.
    for (const more of [{}, { replaces: inPlaceOf(hire) }]) {
      const again = await send("POST", "", onHogmanay({ adviceKey, ...more }));
      expect([again.statusCode, again.json<{ data: Rate }>().data.id]).toEqual([200, rate.id]);
    }
    // Said to be something else, it is another rate, and the one that stands is named.
    const other = await send("POST", "", onHogmanay({ adviceKey, replaces: NONE }));
    expect([other.statusCode, other.json<{ code: string }>().code]).toEqual([409, "SUGGESTION_ALREADY_FOLLOWED"]);

    // What the person says in the form stands before what the suggestion is about.
    const nextDay = { validFrom: "2028-01-01", validTo: "2028-01-01" };
    const chosen = await add(onHogmanay({ ...nextDay, adviceKey: `${hire}:2028-01-01:raise`, replaces: inPlaceOf(cleaning) }));
    expect(chosen.replaces).toEqual(inPlaceOf(cleaning));
    // A form changed so that the two no longer go together, and a suggestion for a rate retired meanwhile: nobody has said, and it is saved.
    const saloon = await add(onHogmanay({ spaceId: house.rooms.saloon, adviceKey: `${hire}:2028-01-02:raise` }));
    expect(saloon.replaces).toBeNull();
    expect((await send("DELETE", `/${hire}`)).statusCode).toBe(204);
    const late = await add(onHogmanay({ adviceKey: `${hire}:2028-01-03:raise` }));
    expect(late.replaces).toBeNull();
  });

  /** Someone else's work held open in the database, until `then` has been seen to wait for it. */
  async function whileHeld<T>(work: (client: PoolClient) => Promise<unknown>, then: () => Promise<T>, meanwhile?: () => Promise<void>): Promise<T> {
    const client = await spine.pool.connect();
    try {
      await client.query("BEGIN");
      await work(client);
      const [{ pid } = { pid: 0 }] = (await client.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows;
      const answer = then();
      const deadline = Date.now() + 10_000;
      for (;;) {
        const waiting = await spine.pool.query("SELECT 1 FROM pg_stat_activity WHERE $1 = ANY (pg_blocking_pids(pid))", [pid]);
        if ((waiting.rowCount ?? 0) > 0) break;
        if (Date.now() > deadline) throw new Error("Nothing came to wait for what is held");
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      await meanwhile?.();
      await client.query("COMMIT");
      return await answer;
    } finally {
      await client.query("ROLLBACK").catch(() => undefined);
      client.release();
    }
  }

  it("lets one of two managers retire the charge while the other names it, and is right whichever comes first", async () => {
    const retire = "UPDATE pricing_rules SET deleted_at = now(), is_active = false WHERE id = $1";
    const rate = await add(onHogmanay());
    // It is being retired: whoever names it waits, and is told.
    const words = { error: "“Evening hire” has been retired, so this rate cannot take its place. Nothing was saved.", code: CANNOT };
    const named = await whileHeld((client) => client.query(retire, [hire]), () => send("PATCH", `/${rate.id}`, { replaces: inPlaceOf(hire) }));
    expect([named.statusCode, named.json()]).toEqual([409, words]);
    expect(await said(rate.id)).toBeNull();
    const created = await whileHeld((client) => client.query(retire, [cleaning]), () => send("POST", "", onHogmanay({ name: "Another", replaces: inPlaceOf(cleaning) })));
    expect(created.statusCode).toBe(409);
    // It is being named: whoever retires it waits, and it is retired. The day goes by the older rule.
    for (const id of [hire, cleaning]) expect((await send("POST", `/${id}/restore`, {})).statusCode).toBe(200);
    const retired = await whileHeld(async (client) => {
      await client.query("SELECT 1 FROM pricing_rules WHERE id = ANY ($1::uuid[]) ORDER BY id FOR UPDATE", [[rate.id, hire]]);
      await client.query("UPDATE pricing_rules SET replaces_kind = 'rate', replaces_rule_id = $2 WHERE id = $1", [rate.id, hire]);
    }, () => send("DELETE", `/${hire}`));
    expect(retired.statusCode).toBe(204);
    expect(await said(rate.id)).toEqual(inPlaceOf(hire));
    expect(await costs()).toEqual({ total: 4000, lines: ["Evening hire, Hogmanay"] });
  });

  it("never leaves two managers who each name the other's rate waiting for each other", async () => {
    const day = await add(onHogmanay());
    const season = await add(evening("December hire", 3200, { validFrom: "2027-12-01", validTo: "2027-12-31", replaces: inPlaceOf(hire) }));
    for (let round = 0; round < 25; round += 1) {
      const [good, bad] = await Promise.all([
        send("PATCH", `/${day.id}`, { replaces: round % 2 === 0 ? inPlaceOf(season.id) : null }),
        send("PATCH", `/${season.id}`, { replaces: inPlaceOf(day.id) }),
      ]);
      expect([good.statusCode, bad.statusCode], `${good.body} ${bad.body}`).toEqual([200, 409]);
    }
    expect(await said(season.id)).toEqual(inPlaceOf(hire));
    // Whichever of the two is asked for, the first by its id is held before the other is waited for.
    const [first, second] = [day.id, season.id].sort();
    for (const [rate, charge] of [[first, second], [second, first]] as const) {
      const answer = await whileHeld(
        (client) => client.query("SELECT 1 FROM pricing_rules WHERE id = $1 FOR UPDATE", [second]),
        () => send("PATCH", `/${rate ?? ""}`, { replaces: inPlaceOf(charge ?? "") }),
        async () => {
          const free = await spine.pool.query("SELECT id FROM pricing_rules WHERE id = $1 FOR UPDATE SKIP LOCKED", [first]);
          expect(free.rowCount, `${rate === first ? "the first" : "the second"} is changed`).toBe(0);
        },
      );
      expect([200, 409]).toContain(answer.statusCode);
    }
  });
});
