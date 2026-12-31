import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { SUPPLIER_PASSES_CHASED_DAYS, SupplierPassesToSendSchema, type SupplierPassesToSend } from "@omnitwin/types";
import { supplierCoordinationRoutes } from "../routes/supplier-coordination.js";
import { supplierPassEmailsRoutes } from "../routes/supplier-pass-emails.js";
import { PLATFORM_TARGET, openPeopleFixture, type PeopleFixture, type PeopleFixtureUser } from "./support/people-platform-fixture.js";
import { DAY_MS, clearPasses, emailedPass, passEvent, type PassEvent } from "./support/supplier-pass-fixture.js";

// ---------------------------------------------------------------------------
// The first screen's line for suppliers who have no page yet: which events it
// counts, and which it opens, on the migrated disposable database.
//
// Opt-in, disposable PostgreSQL only. Never consults DATABASE_URL or .env.
// ---------------------------------------------------------------------------

vi.mock("resend", () => ({ Resend: class { readonly emails = { send: () => Promise.reject(new Error("nothing is sent here")) }; } }));

describe.skipIf(PLATFORM_TARGET === undefined)("the suppliers who have no page yet, on the migrated disposable database", { timeout: 60_000 }, () => {
  let f: PeopleFixture;
  let e: PassEvent;

  beforeAll(async () => {
    f = await openPeopleFixture(async (server, db) => {
      await server.register(supplierCoordinationRoutes, { db, prefix: "/supplier-coordination" });
      await server.register(supplierPassEmailsRoutes, { db, prefix: "/supplier-coordination" });
    });
  }, 120_000);
  beforeEach(async () => { await clearPasses(f); e = await passEvent(f); }, 60_000);
  afterAll(async () => { if (f !== undefined) { await clearPasses(f); await f.close(); } }, 60_000);

  const call = (who: PeopleFixtureUser) => f.server.inject({ method: "GET", url: "/supplier-coordination/passes-to-send", headers: f.bearer(who) });
  async function toSend(who: PeopleFixtureUser = "staff"): Promise<SupplierPassesToSend> {
    const res = await call(who);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    return SupplierPassesToSendSchema.parse(res.json<{ data: unknown }>().data);
  }
  const NONE = { events: 0, soonest: null };
  const waiting = (): { events: number; soonest: string } => ({ events: 1, soonest: e.eventId });
  const change = (sql: string, values: readonly unknown[]): Promise<unknown> => f.pool.query(sql, [...values]);

  it("counts an event with a planned arrival of a firm on file that has no page, and opens the soonest", async () => {
    expect(await toSend()).toEqual(waiting());
    const sooner = await passEvent(f, { startsAt: new Date(Date.now() + 4 * DAY_MS), suppliers: e });
    expect(await toSend()).toEqual({ events: 2, soonest: sooner.eventId });
  });

  it("stops once the firm has one, by email or by hand, and starts again when theirs opens no more", async () => {
    const { packId } = await emailedPass(f, { ...e, title: "Clyde Catering", contact: null, to: "bookings@clyde.example", expiresAt: new Date(e.ends.getTime() + 7 * DAY_MS) });
    expect(await toSend()).toEqual(NONE);
    await change("UPDATE supplier_coordination_share_tokens SET token_prefix = 'by-hand' WHERE pack_id = $1", [packId]);
    expect(await toSend(), "a message copied by hand").toEqual(NONE);
    await change("UPDATE supplier_coordination_share_tokens SET expires_at = now() - interval '1 hour' WHERE pack_id = $1", [packId]);
    expect(await toSend(), "a link that has stopped").toEqual(waiting());
    await change("UPDATE supplier_coordination_share_tokens SET expires_at = NULL, revoked_at = now() WHERE pack_id = $1", [packId]);
    expect(await toSend(), "a link that was closed").toEqual(waiting());
    await change("UPDATE supplier_coordination_share_tokens SET revoked_at = NULL WHERE pack_id = $1", [packId]);
    await change("UPDATE supplier_coordination_packs SET status = 'revoked', revoked_at = now() WHERE id = $1", [packId]);
    expect(await toSend(), "a pass that was withdrawn").toEqual(waiting());
  });

  it("goes on counting an event whose firm has a page for another day alone", async () => {
    const later = await passEvent(f, { startsAt: new Date(Date.now() + 12 * DAY_MS), suppliers: e });
    expect(await toSend()).toEqual({ events: 2, soonest: e.eventId });
    await emailedPass(f, { ...later, title: "Clyde Catering", contact: null, to: "bookings@clyde.example", expiresAt: new Date(later.ends.getTime() + 7 * DAY_MS) });
    expect(await toSend()).toEqual(waiting());
  });

  it("goes on counting a firm whose email the service refused", async () => {
    await emailedPass(f, { ...e, title: "Clyde Catering", contact: null, to: "bookings@clyde.example", expiresAt: new Date(e.ends.getTime() + 7 * DAY_MS), error: "Invalid `to` field." });
    expect(await toSend()).toEqual(waiting());
  });

  it("knows the firm by its record, and by its name where the pass was made under that", async () => {
    const { packId } = await emailedPass(f, { ...e, title: "The kitchen", contact: null, to: "bookings@clyde.example", expiresAt: new Date(e.ends.getTime() + 7 * DAY_MS) });
    expect(await toSend(), "somebody else's page").toEqual(waiting());
    await change("UPDATE supplier_coordination_packs SET supplier_id = $2 WHERE id = $1", [packId, e.caterer]);
    expect(await toSend()).toEqual(NONE);
    await change("UPDATE supplier_coordination_packs SET supplier_id = NULL, title = ' clyde  CATERING' WHERE id = $1", [packId]);
    expect(await toSend()).toEqual(NONE);
  });

  it.each([
    ["the event is not going ahead", (on: PassEvent) => change("UPDATE events SET status = 'cancelled' WHERE id = $1", [on.eventId])],
    ["nobody has confirmed the event", (on: PassEvent) => change("UPDATE events SET status = 'proposed' WHERE id = $1", [on.eventId])],
    ["the event was deleted", (on: PassEvent) => change("UPDATE events SET deleted_at = now() WHERE id = $1", [on.eventId])],
    ["no plan is compiled, so no pass can be made", (on: PassEvent) => change("DELETE FROM handoff_packs WHERE event_id = $1", [on.eventId])],
    ["the only plan is one that no longer stands", (on: PassEvent) => change("UPDATE handoff_packs SET status = 'superseded' WHERE event_id = $1", [on.eventId])],
    ["nobody is on the Day Board", (on: PassEvent) => change("DELETE FROM booking_supplier_arrivals WHERE booking_id = $1", [on.bookingId])],
    ["the firm stands at the door already", (on: PassEvent) => change("UPDATE booking_supplier_arrivals SET arrived_at = now(), arrived_by_name = 'Isla' WHERE booking_id = $1", [on.bookingId])],
    ["the firm is not on file", (on: PassEvent) => change("UPDATE booking_supplier_arrivals SET supplier_name = 'Somebody new' WHERE booking_id = $1", [on.bookingId])],
    ["its booking was cancelled", (on: PassEvent) => change("UPDATE bookings SET status = 'cancelled' WHERE id = $1", [on.bookingId])],
  ])("does not count one where %s", async (_why, makeSo) => {
    await makeSo(e);
    expect(await toSend()).toEqual(NONE);
  });

  it("looks as far ahead as its days, and not at what is over", async () => {
    const at = async (starts: Date): Promise<SupplierPassesToSend> => {
      await change("UPDATE events SET starts_at = $2, ends_at = $3 WHERE id = $1", [e.eventId, starts, new Date(starts.getTime() + 9 * 3_600_000)]);
      return toSend();
    };
    expect(await at(new Date(Date.now() + SUPPLIER_PASSES_CHASED_DAYS * DAY_MS))).toEqual(waiting());
    expect(await at(new Date(Date.now() + (SUPPLIER_PASSES_CHASED_DAYS + 2) * DAY_MS))).toEqual(NONE);
    expect(await at(new Date(Date.now() - 2 * DAY_MS))).toEqual(NONE);
  });

  it("is told to whoever makes passes, of their own venue alone", async () => {
    for (const who of ["staff", "manager", "admin"] as const) expect(await toSend(who)).toEqual(waiting());
    expect(await toSend("otherStaff")).toEqual(NONE);
    for (const who of ["hallkeeper", "planner"] as const) expect((await call(who)).statusCode, who).toBe(403);
    expect((await f.server.inject({ method: "GET", url: "/supplier-coordination/passes-to-send" })).statusCode).toBe(401);
  });
});
