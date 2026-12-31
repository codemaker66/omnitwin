import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { SUPPLIER_ARRIVAL_RETENTION, SupplierPassBoardSchema } from "@omnitwin/types";
import { peopleRoutes } from "../routes/people.js";
import { supplierCoordinationRoutes } from "../routes/supplier-coordination.js";
import { clearLapsedSupplierContacts } from "../services/supplier-arrival-retention.js";
import { PLATFORM_TARGET, openPeopleFixture, type PeopleFixture } from "./support/people-platform-fixture.js";
import { DAY_MS, clearPasses, contactKept, emailedPass, nameOf, passEvent } from "./support/supplier-pass-fixture.js";

// ---------------------------------------------------------------------------
// How long it is kept whom a supplier's pass went to, and what an erasure of
// a person finds of it, on the migrated disposable database.
//
// Opt-in, disposable PostgreSQL only. Never consults DATABASE_URL or .env.
// ---------------------------------------------------------------------------

const LATE = SUPPLIER_ARRIVAL_RETENTION.daysAfterBooking + 1;
const IN_TIME = SUPPLIER_ARRIVAL_RETENTION.daysAfterBooking - 1;
const CLEARED = { contact: [null, null, null], recipient: "" } as const;

describe.skipIf(PLATFORM_TARGET === undefined)("whom a supplier's pass went to, on the migrated disposable database", { timeout: 60_000 }, () => {
  let f: PeopleFixture;
  beforeAll(async () => {
    f = await openPeopleFixture(async (server, db) => {
      await server.register(peopleRoutes, { db, prefix: "/people" });
      await server.register(supplierCoordinationRoutes, { db, prefix: "/supplier-coordination" });
    });
  }, 120_000);
  afterEach(async () => { await clearPasses(f); });
  afterAll(async () => { if (f !== undefined) await f.close(); }, 60_000);

  const daysAgo = (days: number): Date => new Date(Date.now() - days * DAY_MS);
  const clyde = { title: "Clyde Catering", contact: "Rowan Kerr", to: "rowan@clyde.example" } as const;

  it("is cleared by the night after a supplier's contact for the day is, and not the night before; that the pass was sent stays", async () => {
    // The day is the event's, as the Diary has it, whatever day the link stopped on.
    const [old, kept] = [await passEvent(f, { startsAt: daysAgo(LATE + 1) }), await passEvent(f, { startsAt: daysAgo(IN_TIME + 1) })];
    const oldPass = await emailedPass(f, { ...old, ...clyde, expiresAt: daysAgo(1) });
    const keptPass = await emailedPass(f, { ...kept, ...clyde, expiresAt: daysAgo(LATE) });
    // Of an event with no day, the day is the pass's own last one.
    const undated = await passEvent(f, { startsAt: null });
    const undatedOld = await emailedPass(f, { ...undated, ...clyde, expiresAt: daysAgo(LATE) });
    const undatedKept = await emailedPass(f, { ...undated, ...clyde, expiresAt: daysAgo(IN_TIME) });
    // Refused, the service's answer can quote the address.
    const refused = await emailedPass(f, { ...old, ...clyde, expiresAt: daysAgo(1), error: "422 validation_error: Invalid `to` field: rowan@clyde.example" });
    const all = [oldPass, keptPass, undatedOld, undatedKept, refused];
    const before = await Promise.all(all.map((pass) => contactKept(f, pass)));

    // The night reads the whole database, so another suite's rows may be counted with these.
    expect((await clearLapsedSupplierContacts(f.db, { dryRun: true })).passes).toBeGreaterThanOrEqual(3);
    expect(await Promise.all(all.map((pass) => contactKept(f, pass)))).toEqual(before);

    expect((await clearLapsedSupplierContacts(f.db)).passes).toBeGreaterThanOrEqual(3);
    for (const pass of [oldPass, undatedOld]) expect(await contactKept(f, pass)).toMatchObject({ ...CLEARED, title: "Clyde Catering", status: "sent", wentAt: true });
    expect(JSON.stringify(await contactKept(f, refused))).not.toContain("rowan@clyde.example");
    for (const pass of [keptPass, undatedKept]) {
      expect(await contactKept(f, pass)).toMatchObject({ contact: ["Rowan Kerr", "rowan@clyde.example", "07700 900111"], recipient: "rowan@clyde.example" });
    }
    // Nothing is left to clear a second time.
    expect(await clearLapsedSupplierContacts(f.db)).toMatchObject({ passes: 0 });

    const res = await f.server.inject({ method: "GET", url: `/supplier-coordination/events/${old.eventId}/passes?emails=true`, headers: f.bearer("staff") });
    const read = SupplierPassBoardSchema.parse(res.json<{ data: unknown }>().data).passes.find((pass) => pass.id === oldPass.packId);
    expect(read).toMatchObject({ title: "Clyde Catering", contactEmail: null, emailed: { to: null, sentByName: nameOf("staff"), email: { state: "sent" } } });
  });

  it("clears an address that the pass itself no longer has, but an earlier email of it went to", async () => {
    const old = await passEvent(f, { startsAt: daysAgo(LATE + 1) });
    const pass = await emailedPass(f, { ...old, ...clyde, expiresAt: daysAgo(LATE), wentTo: "wrong@clyde.example" });
    await f.pool.query("UPDATE supplier_coordination_packs SET contact_name = NULL, contact_email = NULL, contact_phone = NULL WHERE id = $1", [pass.packId]);
    expect((await clearLapsedSupplierContacts(f.db)).passes).toBeGreaterThanOrEqual(1);
    expect(await contactKept(f, pass)).toMatchObject(CLEARED);
  });

  it("is found by an erasure of the person, by their address and by their name, at their venue alone", async () => {
    const event = await passEvent(f);
    const byAddress = await emailedPass(f, { ...event, ...clyde, contact: "The kitchen", to: "Rowan@Clyde.example", expiresAt: event.ends });
    const byName = await emailedPass(f, { ...event, ...clyde, to: "bookings@clyde.example", expiresAt: event.ends });
    const sentThenCorrected = await emailedPass(f, { ...event, ...clyde, contact: "Ali Moss", to: "ali@clyde.example", wentTo: "rowan@clyde.example", expiresAt: event.ends });
    const another = await emailedPass(f, { ...event, title: "The Ceilidh Collective", contact: "Ali Moss", to: "ali@collective.example", expiresAt: event.ends });
    const there = { ...f, venueId: f.otherVenueId };
    const elsewhere = await emailedPass(f, { ...await passEvent(there), ...clyde, expiresAt: event.ends });
    const person = await f.addPerson({ name: "Rowan Kerr", emails: ["rowan@clyde.example"] });

    const res = await f.server.inject({ method: "POST", url: `/people/${person}/erase`, headers: f.bearer("admin") });
    expect(res.statusCode, res.body).toBe(200);

    for (const pass of [byAddress, byName]) expect(await contactKept(f, pass)).toMatchObject({ ...CLEARED, title: "Clyde Catering", status: "sent", wentAt: true });
    // The pass went to a colleague in the end, whose it still is.
    expect(await contactKept(f, sentThenCorrected)).toMatchObject({ contact: ["Ali Moss", "ali@clyde.example", "07700 900111"], recipient: "" });
    expect(await contactKept(f, another)).toMatchObject({ contact: ["Ali Moss", "ali@collective.example", "07700 900111"], recipient: "ali@collective.example" });
    expect(await contactKept(f, elsewhere)).toMatchObject({ contact: ["Rowan Kerr", "rowan@clyde.example", "07700 900111"], recipient: "rowan@clyde.example" });
  });
});
