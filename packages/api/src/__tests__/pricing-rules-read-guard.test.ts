import Fastify, { type FastifyInstance, type LightMyRequestResponse } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../db/client.js";
import { pricingRules, spaces, venues } from "../db/schema.js";
import { pricingRuleRoutes } from "../routes/pricing-rules.js";

// ---------------------------------------------------------------------------
// Who may read a price (Blake, 17 October 2026): pricing suggestions are
// advice, never automatic and never exposed; a visitor is asked for an
// enquiry and never shown a price. A dated rate saved from a suggestion is an
// active rule like any other, so the list, the single rule and the estimate
// are the venue's commercial team's alone (canManageCommercial: admin,
// manager, staff, sales; a platform admin too).
//
// Refusals run against a database that fails the test on any use, so each
// one is decided before a lookup and says nothing about what exists. The
// leak check runs against a database that WOULD hand over the dated rule, so
// a missing gate shows up as the rule in the body.
// ---------------------------------------------------------------------------

const VENUE = "61616161-6161-4161-8161-616161616161";
const OTHER_VENUE = "61616161-6161-4161-8161-616161616999";
const HALL = "62626262-6262-4262-8262-626262626201";
const DATED_RULE = "63636363-6363-4363-8363-636363636301";
const STANDING_RULE = "63636363-6363-4363-8363-636363636302";

/** The Saturday a suggestion raised, and the one after it. */
const RAISED_DATE = "2027-06-12";
const NEXT_SATURDAY = "2027-06-19";
const RAISED_NAME = "Grand Hall — Evening, Saturday 12 June 2027";

function rule(id: string, name: string, amount: string, dates: { readonly validFrom: string | null; readonly validTo: string | null }): Record<string, unknown> {
  return {
    id, venueId: VENUE, spaceId: HALL, name, type: "flat_rate", amount, currency: "GBP",
    minHours: null, minGuests: null, tiers: null, dayOfWeekModifiers: null, seasonalModifiers: null,
    validFrom: dates.validFrom, validTo: dates.validTo, isActive: true, appliesFrom: "19:00", appliesUntil: "00:30",
    deletedAt: null, createdAt: "2026-10-17T09:00:00.000Z", updatedAt: "2026-10-17T09:00:00.000Z",
  };
}

/** Accepted from an add_dated suggestion: active, one date, a raised amount. */
const DATED = rule(DATED_RULE, RAISED_NAME, "3150.00", { validFrom: RAISED_DATE, validTo: RAISED_DATE });
const STANDING = rule(STANDING_RULE, "Grand Hall — Evening", "2800.00", { validFrom: null, validTo: null });

function token(role: string, venueId: string | null = VENUE, platformRole = "none"): { authorization: string } {
  return { authorization: `Bearer ${JSON.stringify({ id: `u-${role}`, email: `${role}@example.test`, role, platformRole, venueId })}` };
}

/** A database that refuses to be used at all. */
function untouchable(): Database {
  const fail = (): never => { throw new Error("The database was touched before the gate refused"); };
  return new Proxy({}, { get: fail }) as Database;
}

/** A query builder that answers `rows` however it is chained. */
function answering(rows: readonly unknown[]): object {
  const chain: object = new Proxy(function chained() { /* a query builder */ }, {
    get(_target, property) {
      if (property === "then") return (resolve: (found: readonly unknown[]) => void) => { resolve(rows); };
      return () => chain;
    },
    apply: () => chain,
  });
  return chain;
}

/** A database holding one live venue, its hall, and its two evening rates. */
function stocked(): Database {
  const byTable = new Map<object, readonly unknown[]>([
    [venues, [{ id: VENUE }]],
    [spaces, [{ id: HALL }]],
    [pricingRules, [DATED, STANDING]],
  ]);
  const from = (table: object): object => answering(byTable.get(table) ?? []);
  return new Proxy({}, {
    get(_target, property) {
      if (property === "select") return () => ({ from });
      throw new Error(`A price read only selects; it touched ${String(property)}`);
    },
  }) as Database;
}

/** A database whose every read finds nothing. */
function empty(): Database {
  return answering([]) as Database;
}

async function serverWith(db: Database): Promise<FastifyInstance> {
  const server = Fastify();
  await server.register(pricingRuleRoutes, { db, prefix: "/venues/:venueId/pricing" });
  await server.ready();
  return server;
}

let refusing: FastifyInstance;
let stockedServer: FastifyInstance;
let emptyServer: FastifyInstance;

beforeAll(async () => {
  refusing = await serverWith(untouchable());
  stockedServer = await serverWith(stocked());
  emptyServer = await serverWith(empty());
});
afterAll(async () => {
  await refusing.close();
  await stockedServer.close();
  await emptyServer.close();
});

const LIST = `/venues/${VENUE}/pricing`;
const SINGLE = `/venues/${VENUE}/pricing/${DATED_RULE}`;
const ESTIMATE = `/venues/${VENUE}/pricing/estimate`;
const estimateFor = (eventDate: string): Record<string, unknown> => ({
  spaceId: HALL, eventDate, startTime: "19:00", endTime: "23:00", guestCount: 120,
});
const REFUSAL = { error: "The price list is kept by the venue's own team.", code: "FORBIDDEN" };

type Read = "list" | "single" | "estimate";
const READS: readonly Read[] = ["list", "single", "estimate"];

function read(server: FastifyInstance, which: Read, headers?: { authorization: string }): Promise<LightMyRequestResponse> {
  const auth = headers === undefined ? {} : { headers };
  if (which === "list") return server.inject({ method: "GET", url: LIST, ...auth });
  if (which === "single") return server.inject({ method: "GET", url: SINGLE, ...auth });
  return server.inject({ method: "POST", url: ESTIMATE, payload: estimateFor(RAISED_DATE), ...auth });
}

/** Everyone outside the venue's commercial team. */
const OUTSIDERS: readonly { readonly who: string; readonly headers: { authorization: string } }[] = [
  { who: "a signed-in client", headers: token("client", null) },
  { who: "a planner", headers: token("planner", null) },
  { who: "a client whose account names the venue", headers: token("client") },
  { who: "the venue's hallkeeper (decision 6b)", headers: token("hallkeeper") },
  { who: "the venue's caterer", headers: token("caterer") },
  { who: "another venue's staff", headers: token("staff", OTHER_VENUE) },
  { who: "another venue's manager", headers: token("manager", OTHER_VENUE) },
  { who: "another venue's sales", headers: token("sales", OTHER_VENUE) },
];

describe("reading a price signed out", () => {
  it.each(READS)("the %s asks who you are", async (which) => {
    const res = await read(refusing, which);
    expect(res.statusCode).toBe(401);
  });
});

describe("reading a price from outside the venue's commercial team", () => {
  for (const outsider of OUTSIDERS) {
    it.each(READS)(`refuses ${outsider.who} the %s, before any lookup`, async (which) => {
      const res = await read(refusing, which, outsider.headers);
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual(REFUSAL);
    });
  }

  it("never lets a dated rate's price reach anyone outside the team, even when the database would give it", async () => {
    const callers: readonly ({ authorization: string } | undefined)[] = [undefined, ...OUTSIDERS.map((outsider) => outsider.headers)];
    for (const headers of callers) {
      for (const which of READS) {
        const res = await read(stockedServer, which, headers);
        const label = `${headers?.authorization ?? "signed out"} ${which}`;
        expect([401, 403], label).toContain(res.statusCode);
        // Only the refusal: no rule, amount, date or name.
        expect(Object.keys(res.json<Record<string, unknown>>()).sort(), label).toEqual(["code", "error"]);
        for (const secret of [DATED_RULE, RAISED_DATE, "3150", RAISED_NAME, "validFrom", "amount", "total"]) {
          expect(res.body, `${label} leaked ${secret}`).not.toContain(secret);
        }
      }
    }
  });
});

describe("reading a price inside the venue's commercial team", () => {
  it.each(["admin", "manager", "staff", "sales"])("%s at the venue reads the list, the dated rate included", async (role) => {
    const res = await read(stockedServer, "list", token(role));
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    const listed = res.json<{ data: { id: string; amount: string; validFrom: string | null; validTo: string | null; isActive: boolean }[] }>().data;
    expect(listed.find((found) => found.id === DATED_RULE)).toMatchObject({
      amount: "3150.00", validFrom: RAISED_DATE, validTo: RAISED_DATE, isActive: true,
    });
  });

  it.each(["staff", "sales"])("%s at the venue reads the dated rule and is charged it on its date", async (role) => {
    const single = await read(stockedServer, "single", token(role));
    expect(single.statusCode).toBe(200);
    expect(single.headers["cache-control"]).toBe("private, no-store");
    expect(single.json<{ data: { validFrom: string | null } }>().data.validFrom).toBe(RAISED_DATE);

    const raised = await stockedServer.inject({ method: "POST", url: ESTIMATE, headers: token(role), payload: estimateFor(RAISED_DATE) });
    expect(raised.statusCode).toBe(200);
    expect(raised.headers["cache-control"]).toBe("private, no-store");
    expect(raised.json<{ data: { total: number } }>().data.total).toBe(3150);
    const everyday = await stockedServer.inject({ method: "POST", url: ESTIMATE, headers: token(role), payload: estimateFor(NEXT_SATURDAY) });
    expect(everyday.json<{ data: { total: number } }>().data.total).toBe(2800);
  });

  it("lets a platform admin read every venue's prices", async () => {
    const platformAdmin = token("client", null, "admin");
    for (const which of READS) {
      const res = await read(stockedServer, which, platformAdmin);
      expect(res.statusCode, which).toBe(200);
    }
  });

  it("still answers a missing venue with 404 once the caller may read", async () => {
    for (const which of READS) {
      const res = await read(emptyServer, which, token("sales"));
      expect(res.statusCode, which).toBe(404);
      expect(res.json<{ code: string }>().code).toBe("NOT_FOUND");
    }
  });

  it("checks the request's shape only for those it may answer", async () => {
    const badVenue = await refusing.inject({ method: "GET", url: "/venues/not-a-uuid/pricing", headers: token("sales") });
    expect(badVenue.statusCode).toBe(400);
    const badBody = await emptyServer.inject({ method: "POST", url: ESTIMATE, headers: token("sales"), payload: { spaceId: HALL } });
    expect(badBody.statusCode).toBe(400);
    const outsiderBadBody = await refusing.inject({ method: "POST", url: ESTIMATE, headers: token("client", null), payload: { spaceId: HALL } });
    expect(outsiderBadBody.statusCode).toBe(403);
  });
});

describe("an estimate for a day and times that exist", () => {
  const ask = (
    server: FastifyInstance, asked: Record<string, unknown>, headers = token("sales"),
  ): Promise<LightMyRequestResponse> =>
    server.inject({ method: "POST", url: ESTIMATE, headers, payload: { ...estimateFor(RAISED_DATE), ...asked } });

  /** Refused as a malformed body is, with one issue that names the field. */
  function expectRefused(res: LightMyRequestResponse, field: string): void {
    expect(res.statusCode, res.body).toBe(400);
    const body = res.json<{ error: string; code: string; details: { path: string[] }[] }>();
    expect(body).toMatchObject({ error: "Validation failed", code: "VALIDATION_ERROR" });
    expect(body.details.map((issue) => issue.path)).toEqual([[field]]);
  }

  const NOT_ON_THE_CALENDAR = ["2027-02-30", "2027-02-29", "2027-13-01", "2027-00-10", "0000-06-12"];
  const NOT_ON_THE_CLOCK = ["24:01", "24:30", "25:00", "19:60", "10:75", "99:99", "00:60", "124:00", "24:000"];

  it.each(NOT_ON_THE_CALENDAR)("refuses a day that is not on the calendar, naming the field, before any lookup: %s", async (eventDate) => {
    expectRefused(await ask(refusing, { eventDate }), "eventDate");
  });

  // 24:00 is an end only: no event starts at the end of its own day.
  it.each([...NOT_ON_THE_CLOCK, "24:00"])("refuses a time that is not on the clock: a start at %s", async (startTime) => {
    expectRefused(await ask(refusing, { startTime, endTime: "23:59" }), "startTime");
  });

  it.each(NOT_ON_THE_CLOCK)("refuses a time that is not on the clock: an end at %s", async (endTime) => {
    expectRefused(await ask(refusing, { startTime: "09:00", endTime }), "endTime");
  });

  // The office's ribbon asks for an event that ends at midnight as 24:00.
  it.each([
    { eventDate: RAISED_DATE, total: 3150 },
    { eventDate: NEXT_SATURDAY, total: 2800 },
  ])("prices an evening that ends at midnight: $eventDate", async ({ eventDate, total }) => {
    const res = await ask(stockedServer, { eventDate, startTime: "19:00", endTime: "24:00" });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<{ data: { total: number } }>().data.total).toBe(total);
  });

  // The evening slot's own hours, 19:00 to 00:30. The raised rate holds on its
  // Saturday alone, so that is its first day and its last: the whole evening
  // that begins on it is raised, and the two evenings beside it are not.
  it.each([
    { eventDate: "2027-06-11", endTime: "00:30", ruleName: "Grand Hall — Evening", amount: 2800 },
    { eventDate: RAISED_DATE, endTime: "00:30", ruleName: RAISED_NAME, amount: 3150 },
    { eventDate: RAISED_DATE, endTime: "00:00", ruleName: RAISED_NAME, amount: 3150 },
    { eventDate: "2027-06-13", endTime: "00:30", ruleName: "Grand Hall — Evening", amount: 2800 },
    { eventDate: NEXT_SATURDAY, endTime: "00:30", ruleName: "Grand Hall — Evening", amount: 2800 },
  ])("prices an evening past midnight on the day it starts: $eventDate, 19:00 to $endTime, £$amount", async ({ eventDate, endTime, ruleName, amount }) => {
    const res = await ask(stockedServer, { eventDate, startTime: "19:00", endTime });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<{ data: unknown }>().data).toMatchObject({
      lineItems: [{ ruleName, description: "Flat rate", amount }], total: amount,
    });
  });

  it("answers an evening that ends by 06:00 the next morning, with no line when no slot holds it", async () => {
    const res = await ask(stockedServer, { startTime: "20:00", endTime: "06:00" });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<{ data: unknown }>().data).toMatchObject({ lineItems: [], total: 0 });
  });

  it("refuses midnight to midnight, which may be no time at all or a whole day", async () => {
    const res = await ask(stockedServer, { startTime: "00:00", endTime: "00:00" });
    expect(res.statusCode, res.body).toBe(400);
  });

  it("prices the last minute of the day and a leap day", async () => {
    const res = await ask(stockedServer, { eventDate: "2028-02-29", startTime: "19:00", endTime: "23:59" });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<{ data: { total: number } }>().data.total).toBe(2800);
  });

  it("tells somebody who may not read prices nothing about the times they sent", async () => {
    const res = await ask(refusing, { startTime: "25:00" }, token("client", null));
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual(REFUSAL);
  });

  it.each(["19:00", "20:00", "06:01"])("still says when the start is not before the end: 20:00 to %s", async (endTime) => {
    const res = await ask(stockedServer, { startTime: "20:00", endTime });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({
      error: "The end must be later than the start, or by 06:00 the next morning", code: "VALIDATION_ERROR",
    });
  });
});
