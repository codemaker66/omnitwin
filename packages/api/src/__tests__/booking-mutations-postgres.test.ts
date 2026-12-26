import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { Pool, type PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  BOOKING_CHANGED_SINCE_SEEN,
  BookingChangedSinceSeenSchema,
  DiaryCommandSchema,
  deriveBookingState,
  type BookingSeen,
  type UpdateBookingInput,
} from "@omnitwin/types";
import * as schema from "../db/schema.js";
import { bookingRoutes } from "../routes/bookings.js";
import {
  bookingMutationStateDigest,
  createBookingCore,
  transitionBookingCore,
  updateBookingCore,
  type BookingMutationResult,
  type MutationActor,
} from "../services/booking-mutations.js";
import { executeDiaryCommand, realDiaryCommandDeps } from "../services/diary-commands.js";
import { insertBoundBookings } from "../services/event-binding.js";

// Never load .env or fall back to DATABASE_URL. This is Goal 12's migrated,
// disposable local cluster; each test owns a separate venue and its rows.
const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1" || parsed.port !== "55477"
    || parsed.pathname !== "/venviewer_platform_test" || parsed.search || parsed.hash) {
    throw new Error("Booking mutation tests require the explicit disposable platform database");
  }
}

describe.skipIf(target === undefined)("booking mutation concurrency on migrated PostgreSQL", () => {
  const applicationName = `booking_mutations_${randomUUID()}`;
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    pool = new Pool({ connectionString: target, application_name: applicationName, max: 8,
      options: "-c statement_timeout=10000 -c lock_timeout=8000" });
    expect((await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name)
      .toBe("venviewer_platform_test");
    db = drizzle(pool, { schema });
  });
  afterAll(async () => { await pool?.end(); });

  async function fixture(kind: "internal_block" | "hold" | "ink" = "internal_block", count = 1) {
    const venueId = randomUUID(), spaceId = randomUUID(), userId = randomUUID();
    await db.insert(schema.venues).values({ id: venueId, name: "TEST ONLY booking concurrency", slug: venueId, address: "Disposable fixture" });
    await db.insert(schema.spaces).values({ id: spaceId, venueId, name: "Room", slug: "room", widthM: "10", lengthM: "10", heightM: "3",
      floorPlanOutline: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }] });
    await db.insert(schema.users).values({ id: userId, venueId, name: "Fixture admin", email: `${userId}@booking.invalid`, role: "admin" });
    const actor: MutationActor = { id: userId, venueId, role: "admin", platformRole: "none" };
    const ids = Array.from({ length: count }, () => randomUUID()).sort();
    // Holds and inks are written with their events, as every writer does (the bind).
    const rows = await insertBoundBookings(db, ids.map((id, index) => ({
      id, venueId, spaceId, kind, title: `Fixture booking ${String(index)}`, createdBy: userId,
      startsAt: new Date("2030-01-10T10:00:00.000Z"), endsAt: new Date("2030-01-10T12:00:00.000Z"),
      ...(kind === "hold" ? { rank: index + 1, ownerUserId: userId, nextAction: "Confirm the fixture",
        decisionAt: new Date("2030-01-01T10:00:00.000Z"), nextActionDueAt: new Date("2030-01-01T09:00:00.000Z") } : {}),
    })));
    return { actor, venueId, spaceId, rows: rows.sort((left, right) => left.id.localeCompare(right.id)) };
  }
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  function first(f: Fixture) {
    const row = f.rows[0];
    if (row === undefined) throw new Error("Missing fixture booking");
    return row;
  }
  async function blocked(count: number) {
    await expect.poll(async () => Number((await pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'",
      [applicationName],
    )).rows[0]?.count), { timeout: 5000 }).toBe(count);
  }
  async function withLockedBooking(id: string, run: (client: PoolClient) => Promise<void>) {
    const client = await pool.connect();
    await client.query("BEGIN");
    try {
      await client.query("SELECT id FROM bookings WHERE id = $1 FOR UPDATE", [id]);
      await run(client);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  }
  async function stored(id: string) {
    const [row] = await db.select().from(schema.bookings).where(eq(schema.bookings.id, id));
    if (row === undefined) throw new Error("Missing stored fixture booking");
    return row;
  }

  it("preserves both concurrent partial updates instead of restoring stale fields", async () => {
    const f = await fixture(), row = first(f);
    await withLockedBooking(row.id, async (client) => {
      const updates = Promise.all([
        updateBookingCore(db, f.actor, row.id, { title: "Renamed booking" }),
        updateBookingCore(db, f.actor, row.id, { notes: "New operational note" }),
      ]);
      await blocked(2);
      await client.query("COMMIT");
      expect((await updates).map(result => result.ok)).toEqual([true, true]);
      expect(await stored(row.id)).toMatchObject({ title: "Renamed booking", notes: "New operational note" });
    });
  });

  it.each(["released", "deleted"] as const)("does not edit a booking that became %s while waiting", async (state) => {
    const f = await fixture(), row = first(f);
    await withLockedBooking(row.id, async (client) => {
      const update = updateBookingCore(db, f.actor, row.id, { notes: "Must not be written" });
      await blocked(1);
      if (state === "released") await client.query("UPDATE bookings SET status = 'released' WHERE id = $1", [row.id]);
      else await client.query("UPDATE bookings SET deleted_at = now() WHERE id = $1", [row.id]);
      await client.query("COMMIT");
      expect(await update).toMatchObject({ ok: false, status: state === "released" ? 409 : 404 });
      expect((await stored(row.id)).notes).toBeNull();
    });
  });

  it("rejects a transition whose room/time basis changed before its ladder lock", async () => {
    const f = await fixture("hold"), row = first(f);
    await withLockedBooking(row.id, async (client) => {
      const transition = transitionBookingCore(db, f.actor, row.id, { toState: "released" });
      await blocked(1);
      await client.query("UPDATE bookings SET starts_at = starts_at + interval '30 minutes', ends_at = ends_at + interval '30 minutes' WHERE id = $1", [row.id]);
      await client.query("COMMIT");
      expect(await transition).toMatchObject({ ok: false, status: 409, code: "BOOKING_STATE_CHANGED" });
      expect((await stored(row.id)).status).toBe("active");
      expect(await db.select().from(schema.bookingStatusHistory).where(eq(schema.bookingStatusHistory.bookingId, row.id))).toEqual([]);
    });
  });

  it("keeps concurrent hold exits and partial edits deadlock-free with a correct surviving ladder", async () => {
    const f = await fixture("hold", 3);
    const [a, b, c] = f.rows;
    if (a === undefined || b === undefined || c === undefined) throw new Error("Missing ladder");
    await withLockedBooking(a.id, async (client) => {
      const changes = Promise.all([
        transitionBookingCore(db, f.actor, a.id, { toState: "released" }),
        transitionBookingCore(db, f.actor, b.id, { toState: "released" }),
        updateBookingCore(db, f.actor, c.id, { notes: "Keep this note" }),
      ]);
      await blocked(2);
      await client.query("COMMIT");
      expect((await changes).map(result => result.ok)).toEqual([true, true, true]);
      expect(await stored(c.id)).toMatchObject({ status: "active", rank: 1, notes: "Keep this note" });
    });
  });

  it("goes again when PostgreSQL ends the change of a hold's time to break a deadlock", async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    const f = await fixture("hold", 2);
    const [a, b] = f.rows;
    if (a === undefined || b === undefined) throw new Error("Missing ladder");
    // PostgreSQL looks for a ring once a wait has lasted so long, and ends the one that looks: this change, on a
    // connection of its own, looks after 3 s, which leaves a busy machine time to close the ring first.
    const waiting = new Pool({ connectionString: target, application_name: applicationName, max: 2, options: "-c deadlock_timeout=3s" });
    const deadlocks = async (): Promise<number> => Number((await pool.query<{ count: string }>(
      "SELECT deadlocks::text AS count FROM pg_stat_database WHERE datname = current_database()")).rows[0]?.count);
    const before = await deadlocks();
    try {
      await withLockedBooking(b.id, async (client) => {
        await client.query("SET LOCAL deadlock_timeout = '20s'");
        // It takes the live holds of the room by id: the first, and then it waits for the second.
        const change = updateBookingCore(drizzle(waiting, { schema }), f.actor, a.id, { startsAt: "2030-01-10T10:30:00.000Z" });
        await blocked(1);
        await client.query("SELECT id FROM bookings WHERE id = $1 FOR UPDATE", [a.id]);
        await client.query("COMMIT");
        expect(await change).toMatchObject({ ok: true, status: 200 });
      });
    } finally {
      await waiting.end();
    }
    expect((await stored(a.id)).startsAt).toEqual(new Date("2030-01-10T10:30:00.000Z"));
    await expect.poll(deadlocks, { timeout: 15_000 }).toBeGreaterThan(before);
  }, 40_000);

  it("asks to try again, never an error of the server, when a deadlock ends a change each time it goes", async () => {
    const f = await fixture("hold"), row = first(f);
    let goes = 0;
    const losing = Object.assign(Object.create(db) as typeof db, {
      transaction: () => {
        goes += 1;
        return Promise.reject(new Error("Failed query", { cause: Object.assign(new Error("deadlock detected"), { code: "40P01" }) }));
      },
    });
    const changed = { ok: false, status: 409, code: "BOOKING_STATE_CHANGED" };
    expect(await updateBookingCore(losing, f.actor, row.id, { notes: "Not kept" })).toMatchObject(changed);
    expect(goes).toBe(3);
    expect(await transitionBookingCore(losing, f.actor, row.id, { toState: "released" })).toMatchObject(changed);
    expect(await createBookingCore(losing, f.actor, { venueId: f.venueId, spaceId: f.spaceId, kind: "internal_block", title: "Floor polish",
      startsAt: "2030-01-11T10:00:00.000Z", endsAt: "2030-01-11T12:00:00.000Z" }))
      .toMatchObject({ ok: false, status: 409, code: "RETRY", error: "Someone else changed this at the same moment. Please try again." });
    expect(goes).toBe(5);
    expect(await stored(row.id)).toMatchObject({ status: "active", notes: null });
  });

  it("leaves the old ladder untouched if its target moved to another room while waiting", async () => {
    const f = await fixture("hold", 2), row = first(f);
    const otherSpaceId = randomUUID();
    await db.insert(schema.spaces).values({ id: otherSpaceId, venueId: f.venueId, name: "Other room", slug: "other",
      widthM: "10", lengthM: "10", heightM: "3", floorPlanOutline: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }] });
    await withLockedBooking(row.id, async (client) => {
      const transition = transitionBookingCore(db, f.actor, row.id, { toState: "released" });
      await blocked(1);
      await client.query("UPDATE bookings SET space_id = $1 WHERE id = $2", [otherSpaceId, row.id]);
      await client.query("COMMIT");
      expect(await transition).toMatchObject({ ok: false, status: 409, code: "BOOKING_STATE_CHANGED" });
      expect(await stored(row.id)).toMatchObject({ status: "active", spaceId: otherSpaceId });
      const survivor = f.rows[1];
      if (survivor === undefined) throw new Error("Missing survivor");
      expect((await stored(survivor.id)).rank).toBe(2);
      expect(await db.select().from(schema.bookingStatusHistory).where(eq(schema.bookingStatusHistory.bookingId, row.id))).toEqual([]);
    });
  });

  it("keeps ink exclusion failures recoverable inside an owning transaction", async () => {
    const f = await fixture("ink"), row = first(f);
    const [other] = await insertBoundBookings(db, [{ venueId: f.venueId, spaceId: f.spaceId,
      kind: "ink", title: "Other ink", startsAt: new Date("2030-01-10T13:00:00.000Z"), endsAt: new Date("2030-01-10T15:00:00.000Z") }]);
    if (other === undefined) throw new Error("Missing other booking");
    await db.transaction(async tx => {
      expect(await updateBookingCore(tx, f.actor, row.id, { startsAt: other.startsAt.toISOString(), endsAt: other.endsAt.toISOString() }))
        .toMatchObject({ ok: false, status: 409, code: "INK_SLOT_TAKEN" });
      expect(await updateBookingCore(tx, f.actor, row.id, { notes: "Transaction remains usable" })).toMatchObject({ ok: true });
    });
    expect(await stored(row.id)).toMatchObject({ startsAt: row.startsAt, endsAt: row.endsAt, notes: "Transaction remains usable" });
  });

  it("checks the prepared semantic digest after a blocked read, including changes without a timestamp bump", async () => {
    const f = await fixture(), row = first(f);
    const precondition = { expectedStateDigest: bookingMutationStateDigest(row) };
    await withLockedBooking(row.id, async (client) => {
      const update = updateBookingCore(db, f.actor, row.id, { title: "Unapproved title" }, precondition);
      await blocked(1);
      await client.query("UPDATE bookings SET notes = 'New evidence' WHERE id = $1", [row.id]);
      await client.query("COMMIT");
      expect(await update).toMatchObject({ ok: false, status: 409, code: "BOOKING_STATE_CHANGED" });
      expect(await stored(row.id)).toMatchObject({ title: row.title, notes: "New evidence" });
    });
  });

  it("applies a current prepared state and rejects its reuse after the resulting change", async () => {
    const f = await fixture(), row = first(f);
    const precondition = { expectedStateDigest: bookingMutationStateDigest(row) };
    expect(await updateBookingCore(db, f.actor, row.id, { notes: "Approved note" }, precondition)).toMatchObject({ ok: true });
    expect(await updateBookingCore(db, f.actor, row.id, { title: "A different action" }, precondition))
      .toMatchObject({ ok: false, status: 409, code: "BOOKING_STATE_CHANGED" });
    expect(await stored(row.id)).toMatchObject({ title: row.title, notes: "Approved note" });
  });

  it("rolls a successful update back with the enclosing decision transaction", async () => {
    const f = await fixture(), row = first(f);
    await expect(db.transaction(async tx => {
      expect(await updateBookingCore(tx, f.actor, row.id, { notes: "Must roll back" })).toMatchObject({ ok: true });
      throw new Error("Dependent release failed");
    })).rejects.toThrow("Dependent release failed");
    expect((await stored(row.id)).notes).toBeNull();
  });

  it.each(["hallkeeper", "foreign_admin"])("retains the %s access boundary with a valid prepared digest", async (role) => {
    const f = await fixture(), row = first(f);
    const actor = role === "hallkeeper" ? { ...f.actor, role } : { ...f.actor, venueId: randomUUID() };
    expect(await updateBookingCore(db, actor, row.id, { notes: "Forbidden" }, { expectedStateDigest: bookingMutationStateDigest(row) }))
      .toMatchObject({ ok: false, status: 403 });
    expect((await stored(row.id)).notes).toBeNull();
  });

  it.each(["sales", "manager"])("refuses %s an edit or a confirmation since the office alone inks a time (goal 19 D2, 10 October 2026)", async (role) => {
    const f = await fixture("hold"), row = first(f);
    const actor: MutationActor = { ...f.actor, role };
    expect(await updateBookingCore(db, actor, row.id, { notes: "The client called back" })).toMatchObject({ ok: false, status: 403 });
    expect(await transitionBookingCore(db, actor, row.id, { toState: "ink" })).toMatchObject({ ok: false, status: 403 });
    expect(await stored(row.id)).toMatchObject({ kind: "hold", notes: null });
  });

  it("keeps the hallkeeper a reader and sales inside its own venue", async () => {
    const f = await fixture("hold"), row = first(f);
    expect(await transitionBookingCore(db, { ...f.actor, role: "hallkeeper" }, row.id, { toState: "ink" }))
      .toMatchObject({ ok: false, status: 403 });
    expect(await updateBookingCore(db, { ...f.actor, role: "sales", venueId: randomUUID() }, row.id, { notes: "Forbidden" }))
      .toMatchObject({ ok: false, status: 403 });
    expect(await stored(row.id)).toMatchObject({ kind: "hold", notes: null });
  });

  it("clears a hold rank on promotion to ink and records the transition", async () => {
    const f = await fixture("hold"), row = first(f);
    expect(await transitionBookingCore(db, f.actor, row.id, { toState: "ink" })).toMatchObject({ ok: true });
    expect(await stored(row.id)).toMatchObject({ kind: "ink", status: "active", rank: null });
    expect(await db.select().from(schema.bookingStatusHistory).where(eq(schema.bookingStatusHistory.bookingId, row.id)))
      .toEqual([expect.objectContaining({ fromState: "hold", toState: "ink" })]);
  });

  // --- What the person saw (the owner's decision of 5 December 2026) --------
  // A write says what the person saw of each field it changes; a field stored
  // as neither that nor what it sets was changed by someone else since, and
  // the whole write is refused with the booking as it stands.

  const NOTE_SEEN = "Doors at 18:00";
  const LATER_DOORS = "Doors at 18:30";
  const WITH_CAKE = "Doors at 18:00\nCake by the south door";

  async function withNote(f: Fixture, note: string) {
    const row = first(f);
    await db.update(schema.bookings).set({ notes: note }).where(eq(schema.bookings.id, row.id));
    return stored(row.id);
  }
  function refusedOver(result: BookingMutationResult) {
    if (result.ok) throw new Error("The write went ahead over a change it had not seen");
    expect(result).toMatchObject({ status: 409, code: BOOKING_CHANGED_SINCE_SEEN });
    return BookingChangedSinceSeenSchema.parse(result.details);
  }
  function standing(row: Awaited<ReturnType<typeof stored>>): BookingSeen {
    return { state: deriveBookingState(row.kind, row.status), spaceId: row.spaceId, eventId: row.eventId,
      startsAt: row.startsAt.toISOString(), endsAt: row.endsAt.toISOString() };
  }
  async function history(id: string) {
    const rows = await db.select().from(schema.bookingStatusHistory).where(eq(schema.bookingStatusHistory.bookingId, id));
    return rows;
  }

  it.each([
    ["the later doors saved first", LATER_DOORS, WITH_CAKE],
    ["the cake saved first", WITH_CAKE, LATER_DOORS],
  ])("refuses a note saved over a colleague's newer one (%s), naming it and answering with the note as saved", async (_order, saved, stale) => {
    const f = await fixture(), row = await withNote(f, NOTE_SEEN);
    expect(await updateBookingCore(db, f.actor, row.id, { notes: saved, seen: { notes: NOTE_SEEN } })).toMatchObject({ ok: true });
    const refusal = refusedOver(await updateBookingCore(db, f.actor, row.id, { notes: stale, seen: { notes: NOTE_SEEN } }));
    expect(refusal.fields).toEqual(["notes"]);
    expect(refusal.booking).toMatchObject({ id: row.id, notes: saved });
    expect((await stored(row.id)).notes).toBe(saved);
  });

  it("writes one of two notes that waited on the same lock and tells the other what was saved", async () => {
    const f = await fixture(), row = await withNote(f, NOTE_SEEN);
    await withLockedBooking(row.id, async (client) => {
      const saves = Promise.all([LATER_DOORS, WITH_CAKE].map((notes) =>
        updateBookingCore(db, f.actor, row.id, { notes, seen: { notes: NOTE_SEEN } })));
      await blocked(2);
      await client.query("COMMIT");
      const results = await saves;
      expect(results.filter((result) => result.ok)).toHaveLength(1);
      const kept = (await stored(row.id)).notes;
      expect([LATER_DOORS, WITH_CAKE]).toContain(kept);
      const refused = results.find((result) => !result.ok);
      if (refused === undefined) throw new Error("Both notes were written");
      expect(refusedOver(refused).booking.notes).toBe(kept);
    });
  });

  it("judges against a third person's save in between, and lets a save through once the note is back to what it saw", async () => {
    const f = await fixture(), row = await withNote(f, NOTE_SEEN);
    const piper = "Doors at 18:30, piper at 18:45";
    expect(await updateBookingCore(db, f.actor, row.id, { notes: LATER_DOORS, seen: { notes: NOTE_SEEN } })).toMatchObject({ ok: true });
    expect(await updateBookingCore(db, f.actor, row.id, { notes: piper, seen: { notes: LATER_DOORS } })).toMatchObject({ ok: true });
    expect(refusedOver(await updateBookingCore(db, f.actor, row.id, { notes: WITH_CAKE, seen: { notes: NOTE_SEEN } })).booking.notes).toBe(piper);
    // Someone who saw the piper's note puts the first one back: what the
    // first person saw is what is stored again, and their save loses nothing.
    expect(await updateBookingCore(db, f.actor, row.id, { notes: NOTE_SEEN, seen: { notes: piper } })).toMatchObject({ ok: true });
    expect(await updateBookingCore(db, f.actor, row.id, { notes: WITH_CAKE, seen: { notes: NOTE_SEEN } })).toMatchObject({ ok: true });
    expect((await stored(row.id)).notes).toBe(WITH_CAKE);
  });

  it("still saves two people changing two different fields at once when each says what it saw", async () => {
    const f = await fixture(), row = await withNote(f, NOTE_SEEN);
    await withLockedBooking(row.id, async (client) => {
      const updates = Promise.all([
        updateBookingCore(db, f.actor, row.id, { title: "Renamed booking", seen: { title: row.title } }),
        updateBookingCore(db, f.actor, row.id, { notes: LATER_DOORS, seen: { notes: NOTE_SEEN } }),
      ]);
      await blocked(2);
      await client.query("COMMIT");
      expect((await updates).map((result) => result.ok)).toEqual([true, true]);
      expect(await stored(row.id)).toMatchObject({ title: "Renamed booking", notes: LATER_DOORS });
    });
  });

  it("lets a save through when the field already holds what it sets", async () => {
    const f = await fixture(), row = await withNote(f, NOTE_SEEN);
    expect(await updateBookingCore(db, f.actor, row.id, { notes: LATER_DOORS, seen: { notes: NOTE_SEEN } })).toMatchObject({ ok: true });
    expect(await updateBookingCore(db, f.actor, row.id, { notes: LATER_DOORS, seen: { notes: NOTE_SEEN } })).toMatchObject({ ok: true });
    expect((await stored(row.id)).notes).toBe(LATER_DOORS);
  });

  it("saves a change from a page that says nothing of what it saw as it did before", async () => {
    const f = await fixture(), row = await withNote(f, NOTE_SEEN);
    expect(await updateBookingCore(db, f.actor, row.id, { notes: LATER_DOORS, seen: { notes: NOTE_SEEN } })).toMatchObject({ ok: true });
    expect(await updateBookingCore(db, f.actor, row.id, { notes: WITH_CAKE })).toMatchObject({ ok: true });
    expect((await stored(row.id)).notes).toBe(WITH_CAKE);
  });

  it("moves a booking back on Undo when nobody has moved it since", async () => {
    const f = await fixture(), row = first(f);
    const before = { spaceId: row.spaceId, startsAt: "2030-01-10T10:00:00.000Z", endsAt: "2030-01-10T12:00:00.000Z" };
    const after = { spaceId: row.spaceId, startsAt: "2030-01-10T14:00:00.000Z", endsAt: "2030-01-10T16:00:00.000Z" };
    expect(await updateBookingCore(db, f.actor, row.id, { ...after, seen: before })).toMatchObject({ ok: true });
    expect(await updateBookingCore(db, f.actor, row.id, { ...before, seen: after })).toMatchObject({ ok: true });
    expect(await stored(row.id)).toMatchObject({ startsAt: new Date(before.startsAt), endsAt: new Date(before.endsAt) });
  });

  it("refuses a move over an evening someone else has shortened since, although the start already is what the move sets, and changes nothing (T-1000)", async () => {
    const f = await fixture(), row = first(f);
    const hours = (start: string, end: string) => ({ startsAt: `2030-01-10T${start}:00.000Z`, endsAt: `2030-01-10T${end}:00.000Z` });
    const shown = { spaceId: row.spaceId, ...hours("18:00", "22:00") };
    await db.update(schema.bookings).set({ startsAt: new Date(shown.startsAt), endsAt: new Date(shown.endsAt) }).where(eq(schema.bookings.id, row.id));
    // A colleague makes it start an hour later, so the evening is an hour shorter.
    const shorter = hours("19:00", "22:00");
    expect(await updateBookingCore(db, f.actor, row.id, { startsAt: shorter.startsAt, seen: { startsAt: shown.startsAt } })).toMatchObject({ ok: true });
    const before = await stored(row.id);
    // Someone who still sees 18:00 to 22:00 moves it an hour later, keeping its length.
    const refusal = refusedOver(await updateBookingCore(db, f.actor, row.id, { spaceId: row.spaceId, ...hours("19:00", "23:00"), seen: shown }));
    expect(refusal.fields).toEqual(["startsAt"]);
    expect(refusal.booking).toMatchObject({ id: row.id, ...shorter });
    expect(await stored(row.id)).toEqual(before);
  });

  it("takes the same move sent twice, its first answer lost, and leaves the booking where the first put it (T-1000)", async () => {
    const f = await fixture(), row = first(f);
    const shown = { spaceId: row.spaceId, startsAt: "2030-01-10T10:00:00.000Z", endsAt: "2030-01-10T12:00:00.000Z" };
    const move = { spaceId: row.spaceId, startsAt: "2030-01-10T11:00:00.000Z", endsAt: "2030-01-10T13:00:00.000Z", seen: shown };
    expect(await updateBookingCore(db, f.actor, row.id, move)).toMatchObject({ ok: true });
    expect(await updateBookingCore(db, f.actor, row.id, move)).toMatchObject({ ok: true });
    expect(await stored(row.id)).toMatchObject({ startsAt: new Date(move.startsAt), endsAt: new Date(move.endsAt) });
  });

  it("never lets Undo move a booking that someone else has moved since, and changes nothing", async () => {
    const f = await fixture(), row = first(f);
    const otherRoom = randomUUID();
    await db.insert(schema.spaces).values({ id: otherRoom, venueId: f.venueId, name: "Other room", slug: "other",
      widthM: "10", lengthM: "10", heightM: "3", floorPlanOutline: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }] });
    const before = { spaceId: row.spaceId, startsAt: "2030-01-10T10:00:00.000Z", endsAt: "2030-01-10T12:00:00.000Z" };
    const after = { spaceId: row.spaceId, startsAt: "2030-01-10T14:00:00.000Z", endsAt: "2030-01-10T16:00:00.000Z" };
    expect(await updateBookingCore(db, f.actor, row.id, { ...after, seen: before })).toMatchObject({ ok: true });
    // A colleague moves it to the other room, from where the first move left it.
    expect(await updateBookingCore(db, f.actor, row.id, { spaceId: otherRoom, seen: { spaceId: row.spaceId } })).toMatchObject({ ok: true });
    // Undo of the first move: back to where it was, from where it was left.
    const refusal = refusedOver(await updateBookingCore(db, f.actor, row.id, { ...before, seen: after }));
    expect(refusal.fields).toEqual(["spaceId"]);
    expect(refusal.booking).toMatchObject({ spaceId: otherRoom, startsAt: after.startsAt });
    expect(await stored(row.id)).toMatchObject({ spaceId: otherRoom, startsAt: new Date(after.startsAt), endsAt: new Date(after.endsAt) });
  });

  it("refuses a release pressed on hours someone else has changed since, leaving the ladder and its history as they were", async () => {
    const f = await fixture("hold", 2), row = first(f);
    const seen = standing(row);
    expect(await updateBookingCore(db, f.actor, row.id, { startsAt: "2030-01-10T11:00:00.000Z", endsAt: "2030-01-10T13:00:00.000Z" }))
      .toMatchObject({ ok: true });
    const refusal = refusedOver(await transitionBookingCore(db, f.actor, row.id, { toState: "released", seen }));
    expect(refusal.fields).toEqual(["startsAt", "endsAt"]);
    expect(refusal.booking).toMatchObject({ state: "hold", startsAt: "2030-01-10T11:00:00.000Z" });
    expect((await stored(row.id)).status).toBe("active");
    const survivor = f.rows[1];
    if (survivor === undefined) throw new Error("Missing survivor");
    expect((await stored(survivor.id)).rank).toBe(2);
    expect(await history(row.id)).toEqual([]);
  });

  it("tells a release whose hours were changed while it waited for its locks, with the booking as it stands", async () => {
    const f = await fixture("hold", 2), row = first(f);
    const seen = standing(row);
    await withLockedBooking(row.id, async (client) => {
      const transition = transitionBookingCore(db, f.actor, row.id, { toState: "released", seen });
      await blocked(1);
      await client.query("UPDATE bookings SET starts_at = starts_at + interval '30 minutes', ends_at = ends_at + interval '30 minutes' WHERE id = $1", [row.id]);
      await client.query("COMMIT");
      const refusal = refusedOver(await transition);
      expect(refusal.fields).toEqual(["startsAt", "endsAt"]);
      expect(refusal.booking.startsAt).toBe("2030-01-10T10:30:00.000Z");
    });
    expect((await stored(row.id)).status).toBe("active");
    expect(await history(row.id)).toEqual([]);
  });

  it("judges a step again under its locks: a date given to its next action while it waits refuses it, though its standing, room and hours are as they were", async () => {
    // Only the judgement under the lock can see it: the step's own check of
    // what it was based on looks at the standing, room and hours alone.
    const f = await fixture();
    const [prospect] = await insertBoundBookings(db, [{ venueId: f.venueId, spaceId: f.spaceId, kind: "prospect", title: "Interest only",
      createdBy: f.actor.id, startsAt: new Date("2030-04-10T10:00:00.000Z"), endsAt: new Date("2030-04-10T12:00:00.000Z"),
      nextAction: "Call on Tuesday" }]);
    if (prospect === undefined) throw new Error("Missing interest-only booking");
    const hold = { decisionAt: "2030-03-20T10:00:00.000Z", nextActionDueAt: "2030-03-18T10:00:00.000Z", rank: 1 };
    const pressedOn: BookingSeen = { ...standing(prospect), decisionAt: null, nextActionDueAt: null, rank: null };
    await withLockedBooking(prospect.id, async (client) => {
      const step = transitionBookingCore(db, f.actor, prospect.id, { toState: "hold", hold, seen: pressedOn });
      await blocked(1);
      await client.query("UPDATE bookings SET next_action_due_at = '2030-03-17T09:00:00Z' WHERE id = $1", [prospect.id]);
      await client.query("COMMIT");
      const refusal = refusedOver(await step);
      expect(refusal.fields).toEqual(["nextActionDueAt"]);
      expect(refusal.booking.nextActionDueAt).toBe("2030-03-17T09:00:00.000Z");
    });
    expect(await stored(prospect.id)).toMatchObject({ kind: "prospect", nextActionDueAt: new Date("2030-03-17T09:00:00.000Z") });
    expect(await history(prospect.id)).toEqual([]);
  });

  it("tells a release whose booking went to another room while it waited for the ladder, with the booking as it stands", async () => {
    const f = await fixture("hold", 2), row = first(f);
    const otherSpaceId = randomUUID();
    await db.insert(schema.spaces).values({ id: otherSpaceId, venueId: f.venueId, name: "Other room", slug: "other",
      widthM: "10", lengthM: "10", heightM: "3", floorPlanOutline: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }] });
    const seen = standing(row);
    await withLockedBooking(row.id, async (client) => {
      const transition = transitionBookingCore(db, f.actor, row.id, { toState: "released", seen });
      await blocked(1);
      await client.query("UPDATE bookings SET space_id = $1 WHERE id = $2", [otherSpaceId, row.id]);
      await client.query("COMMIT");
      const refusal = refusedOver(await transition);
      expect(refusal.fields).toEqual(["spaceId"]);
      expect(refusal.booking.spaceId).toBe(otherSpaceId);
    });
    const survivor = f.rows[1];
    if (survivor === undefined) throw new Error("Missing survivor");
    expect((await stored(survivor.id)).rank).toBe(2);
    expect(await history(row.id)).toEqual([]);
  });

  it("refuses an administrator's release of a hold someone else has confirmed since", async () => {
    const f = await fixture("hold"), row = first(f);
    const seen = standing(row);
    expect(await transitionBookingCore(db, f.actor, row.id, { toState: "ink", seen })).toMatchObject({ ok: true });
    const refusal = refusedOver(await transitionBookingCore(db, f.actor, row.id, { toState: "released", seen }));
    expect(refusal.fields).toEqual(["state"]);
    expect(refusal.booking).toMatchObject({ state: "ink" });
    expect(await stored(row.id)).toMatchObject({ kind: "ink", status: "active" });
    expect(await history(row.id)).toEqual([expect.objectContaining({ fromState: "hold", toState: "ink" })]);
  });

  it("answers a coordinator's release of a hold confirmed elsewhere since as a change, before the step's own rules", async () => {
    const f = await fixture("hold"), row = first(f);
    const seen = standing(row);
    expect(await transitionBookingCore(db, f.actor, row.id, { toState: "ink", seen })).toMatchObject({ ok: true });
    const staff: MutationActor = { ...f.actor, role: "staff" };
    expect(refusedOver(await transitionBookingCore(db, staff, row.id, { toState: "released", seen })).fields).toEqual(["state"]);
    expect(await stored(row.id)).toMatchObject({ kind: "ink", status: "active" });
  });

  it("judges a step to provisional again under the lock: a next action changed while it waits refuses it", async () => {
    const f = await fixture();
    const [prospect] = await insertBoundBookings(db, [{ venueId: f.venueId, spaceId: f.spaceId, kind: "prospect", title: "Interest only",
      createdBy: f.actor.id, startsAt: new Date("2030-03-10T10:00:00.000Z"), endsAt: new Date("2030-03-10T12:00:00.000Z"),
      nextAction: "Call on Tuesday" }]);
    if (prospect === undefined) throw new Error("Missing interest-only booking");
    const hold = { decisionAt: "2030-02-20T10:00:00.000Z", nextAction: "Call on Monday", nextActionDueAt: "2030-02-18T10:00:00.000Z", rank: 1 };
    const seen: BookingSeen = { ...standing(prospect), decisionAt: null, nextAction: "Call on Tuesday", nextActionDueAt: null, rank: null };
    await withLockedBooking(prospect.id, async (client) => {
      const step = transitionBookingCore(db, f.actor, prospect.id, { toState: "hold", hold, seen });
      await blocked(1);
      await client.query("UPDATE bookings SET next_action = 'Call on Wednesday: away until then' WHERE id = $1", [prospect.id]);
      await client.query("COMMIT");
      expect(refusedOver(await step).fields).toEqual(["nextAction"]);
    });
    expect(await stored(prospect.id)).toMatchObject({ kind: "prospect", nextAction: "Call on Wednesday: away until then" });
    expect(await history(prospect.id)).toEqual([]);
  });

  it("makes interest only provisional without writing over a next action someone else has changed since", async () => {
    const f = await fixture();
    const [prospect] = await insertBoundBookings(db, [{ venueId: f.venueId, spaceId: f.spaceId, kind: "prospect", title: "Interest only",
      createdBy: f.actor.id, startsAt: new Date("2030-02-10T10:00:00.000Z"), endsAt: new Date("2030-02-10T12:00:00.000Z"),
      nextAction: "Call on Tuesday" }]);
    if (prospect === undefined) throw new Error("Missing interest-only booking");
    const wednesday = "Call on Wednesday: away until then";
    const seen: BookingSeen = { ...standing(prospect), decisionAt: null, nextAction: "Call on Tuesday", nextActionDueAt: null, rank: null };
    const hold = { decisionAt: "2030-01-20T10:00:00.000Z", nextAction: "Call on Tuesday", nextActionDueAt: "2030-01-18T10:00:00.000Z", rank: 1 };
    expect(await updateBookingCore(db, f.actor, prospect.id, { nextAction: wednesday, seen: { nextAction: "Call on Tuesday" } }))
      .toMatchObject({ ok: true });
    const refusal = refusedOver(await transitionBookingCore(db, f.actor, prospect.id, { toState: "hold", hold, seen }));
    expect(refusal.fields).toEqual(["nextAction"]);
    expect(await stored(prospect.id)).toMatchObject({ kind: "prospect", nextAction: wednesday });
    // Pressed again on what is there now, it goes ahead and keeps the new words.
    expect(await transitionBookingCore(db, f.actor, prospect.id, { toState: "hold", hold: { ...hold, nextAction: wednesday },
      seen: { ...seen, nextAction: wednesday } })).toMatchObject({ ok: true });
    expect(await stored(prospect.id)).toMatchObject({ kind: "hold", nextAction: wednesday });
  });

  it("refuses a stale note alike through the request, the keyed request and the live channel's command, and records the command's refusal", async () => {
    const f = await fixture(), row = await withNote(f, NOTE_SEEN);
    expect(await updateBookingCore(db, f.actor, row.id, { notes: LATER_DOORS, seen: { notes: NOTE_SEEN } })).toMatchObject({ ok: true });
    const stale = { notes: WITH_CAKE, seen: { notes: NOTE_SEEN } };
    const server = Fastify();
    await server.register(bookingRoutes, { db, prefix: "/bookings" });
    await server.ready();
    try {
      // A signed-in person in a test carries no address.
      const authorization = `Bearer ${JSON.stringify({ ...f.actor, email: "fixture" })}`;
      const replies = [
        await server.inject({ method: "PATCH", url: `/bookings/${row.id}`, headers: { authorization }, payload: stale }),
        await server.inject({ method: "PATCH", url: `/bookings/${row.id}`, headers: { authorization, "idempotency-key": randomUUID() }, payload: stale }),
      ];
      for (const reply of replies) {
        expect(reply.statusCode).toBe(409);
        const body = reply.json<{ code: string; details: unknown }>();
        expect(body.code).toBe(BOOKING_CHANGED_SINCE_SEEN);
        expect(BookingChangedSinceSeenSchema.parse(body.details)).toMatchObject({ fields: ["notes"], booking: { notes: LATER_DOORS } });
      }
      // A write saying what it saw of other fields than it changes is refused as malformed.
      const mismatched = await server.inject({ method: "PATCH", url: `/bookings/${row.id}`, headers: { authorization },
        payload: { notes: WITH_CAKE, seen: { title: row.title } } });
      expect(mismatched.statusCode).toBe(400);
      expect(mismatched.json<unknown>()).toMatchObject({ code: "VALIDATION_ERROR", details: [expect.objectContaining({ path: ["seen"] })] });

      const command = DiaryCommandSchema.parse({ kind: "booking.update", commandId: randomUUID(), bookingId: row.id, payload: stale });
      const sent = await executeDiaryCommand(db, f.actor, f.venueId, command, realDiaryCommandDeps(db));
      expect(sent.changed).toBeNull();
      expect(sent.ack).toMatchObject({ outcome: "rejected", replay: false, status: 409, code: BOOKING_CHANGED_SINCE_SEEN });
      expect(BookingChangedSinceSeenSchema.parse(sent.ack.details)).toMatchObject({ fields: ["notes"], booking: { notes: LATER_DOORS } });
      const [recorded] = await db.select().from(schema.diaryCommands).where(eq(schema.diaryCommands.commandId, command.commandId));
      expect(recorded).toMatchObject({ outcome: "rejected", statusCode: 409, errorCode: BOOKING_CHANGED_SINCE_SEEN });
      // Sent again after a lost answer, the refusal is replayed by its code,
      // without the booking: the page reads the booking itself.
      const again = await executeDiaryCommand(db, f.actor, f.venueId, command, realDiaryCommandDeps(db));
      expect(again.ack).toMatchObject({ outcome: "rejected", replay: true, status: 409, code: BOOKING_CHANGED_SINCE_SEEN });
      expect(again.ack.details).toBeUndefined();
    } finally {
      await server.close();
    }
    expect((await stored(row.id)).notes).toBe(LATER_DOORS);
  });

  it("refuses a step on a booking moved since alike through the request and the live channel's command", async () => {
    const f = await fixture("hold"), row = first(f);
    const seen = standing(row);
    expect(await updateBookingCore(db, f.actor, row.id, { startsAt: "2030-01-10T11:00:00.000Z", endsAt: "2030-01-10T13:00:00.000Z" }))
      .toMatchObject({ ok: true });
    const server = Fastify();
    await server.register(bookingRoutes, { db, prefix: "/bookings" });
    await server.ready();
    try {
      const authorization = `Bearer ${JSON.stringify({ ...f.actor, email: "fixture" })}`;
      const reply = await server.inject({ method: "POST", url: `/bookings/${row.id}/transition`, headers: { authorization },
        payload: { toState: "released", seen } });
      expect(reply.statusCode).toBe(409);
      expect(BookingChangedSinceSeenSchema.parse(reply.json<{ details: unknown }>().details))
        .toMatchObject({ fields: ["startsAt", "endsAt"], booking: { startsAt: "2030-01-10T11:00:00.000Z" } });
      const command = DiaryCommandSchema.parse({ kind: "booking.transition", commandId: randomUUID(), bookingId: row.id,
        payload: { toState: "released", seen } });
      const sent = await executeDiaryCommand(db, f.actor, f.venueId, command, realDiaryCommandDeps(db));
      expect(sent.ack).toMatchObject({ outcome: "rejected", status: 409, code: BOOKING_CHANGED_SINCE_SEEN });
      expect(BookingChangedSinceSeenSchema.parse(sent.ack.details).fields).toEqual(["startsAt", "endsAt"]);
    } finally {
      await server.close();
    }
    expect((await stored(row.id)).status).toBe("active");
    expect(await history(row.id)).toEqual([]);
  });

  it("refuses a step on a booking moved to another event since, and a standing named without its event, through the request", async () => {
    const f = await fixture("hold", 2);
    const [row, other] = f.rows;
    if (row === undefined || other === undefined || other.eventId === null) throw new Error("Missing fixture bookings");
    const seen = standing(row);
    expect(await updateBookingCore(db, f.actor, row.id, { eventId: other.eventId })).toMatchObject({ ok: true });
    const server = Fastify();
    await server.register(bookingRoutes, { db, prefix: "/bookings" });
    await server.ready();
    try {
      const authorization = `Bearer ${JSON.stringify({ ...f.actor, email: "fixture" })}`;
      const refused = await server.inject({ method: "POST", url: `/bookings/${row.id}/transition`, headers: { authorization },
        payload: { toState: "released", seen } });
      expect(refused.statusCode).toBe(409);
      expect(BookingChangedSinceSeenSchema.parse(refused.json<{ details: unknown }>().details))
        .toMatchObject({ fields: ["eventId"], booking: { eventId: other.eventId } });
      // A standing that leaves out its event is refused as malformed.
      const { eventId: _event, ...withoutEvent } = seen;
      const malformed = await server.inject({ method: "POST", url: `/bookings/${row.id}/transition`, headers: { authorization },
        payload: { toState: "released", seen: withoutEvent } });
      expect(malformed.statusCode).toBe(400);
      expect(malformed.json<unknown>()).toMatchObject({ code: "VALIDATION_ERROR", details: [expect.objectContaining({ path: ["seen"] })] });
    } finally {
      await server.close();
    }
    expect((await stored(row.id)).status).toBe("active");
  });

  it("refuses a decision date on a booking that is no longer a hold, sent with no word of what was seen, and leaves the date as it was", async () => {
    const f = await fixture("hold"), row = first(f);
    expect(await transitionBookingCore(db, f.actor, row.id, { toState: "ink", seen: standing(row) })).toMatchObject({ ok: true });
    expect(await updateBookingCore(db, f.actor, row.id, { decisionAt: "2030-01-08T10:00:00.000Z" })).toMatchObject({
      ok: false, status: 400, code: "VALIDATION_ERROR", details: [expect.objectContaining({ path: ["decisionAt"] })],
    });
    expect(await stored(row.id)).toMatchObject({ kind: "ink", decisionAt: new Date("2030-01-01T10:00:00.000Z") });
  });

  it("judges an extension on the standing, room, event and hours it assumed, and refuses one pressed on a hold confirmed elsewhere since", async () => {
    const f = await fixture("hold"), row = first(f);
    const server = Fastify();
    await server.register(bookingRoutes, { db, prefix: "/bookings" });
    await server.ready();
    try {
      const authorization = `Bearer ${JSON.stringify({ ...f.actor, email: "fixture" })}`;
      const extended = await server.inject({ method: "PATCH", url: `/bookings/${row.id}`, headers: { authorization },
        payload: { decisionAt: "2030-01-05T10:00:00.000Z", seen: { decisionAt: "2030-01-01T10:00:00.000Z", ...standing(row) } } });
      expect(extended.statusCode).toBe(200);
      expect((await stored(row.id)).decisionAt).toEqual(new Date("2030-01-05T10:00:00.000Z"));

      // Confirmed elsewhere; an extension from a page that still shows the hold.
      const held = await stored(row.id);
      expect(await transitionBookingCore(db, f.actor, row.id, { toState: "ink", seen: standing(held) })).toMatchObject({ ok: true });
      const refused = await server.inject({ method: "PATCH", url: `/bookings/${row.id}`, headers: { authorization },
        payload: { decisionAt: "2030-01-08T10:00:00.000Z", seen: { decisionAt: "2030-01-05T10:00:00.000Z", ...standing(held) } } });
      expect(refused.statusCode).toBe(409);
      expect(BookingChangedSinceSeenSchema.parse(refused.json<{ details: unknown }>().details))
        .toMatchObject({ fields: ["state"], booking: { state: "ink", decisionAt: "2030-01-05T10:00:00.000Z" } });
    } finally {
      await server.close();
    }
    expect(await stored(row.id)).toMatchObject({ kind: "ink", decisionAt: new Date("2030-01-05T10:00:00.000Z") });
  });

  // --- Generated sessions ----------------------------------------------------
  // Two or three people on one booking. Each opens it (from a board that reads
  // again live, or one whose copy is old), changes a field after a pause, and
  // saves; told it changed, each chooses as the drawer offers: theirs, mine or
  // both. Every write is placed in the order the database serialised it (the
  // clock read under the booking's lock) and must replace only a value its
  // writer saw or one it is setting: no value anyone saved is ever gone unless
  // a person who could see it chose so.

  type Shown = { title: string; notes: string | null; nextAction: string | null; startsAt: string; endsAt: string };
  type ShownField = keyof Shown;
  type Change = Partial<Pick<Shown, "title" | "startsAt" | "endsAt">> & { notes?: string; nextAction?: string };
  const SHOWN_FIELDS: readonly ShownField[] = ["title", "notes", "nextAction", "startsAt", "endsAt"];
  type Choice = "theirs" | "mine" | "both";
  interface Step {
    readonly field: "title" | "notes" | "nextAction" | "hours";
    readonly replace: boolean;
    readonly halfHours: number;
    readonly openPause: number;
    readonly typePause: number;
    readonly undo: boolean;
    readonly choices: readonly Choice[];
  }
  interface Plan { readonly who: string; readonly live: boolean; readonly steps: readonly Step[] }
  interface Written { readonly at: bigint; readonly who: string; readonly change: Change; readonly seen: BookingSeen }

  function seeded(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
      state = (state + 0x6d2b79f5) >>> 0;
      let mixed = state;
      mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
      mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
      return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
    };
  }
  function shownOf(row: { title: string; notes: string | null; nextAction: string | null; startsAt: Date | string; endsAt: Date | string }): Shown {
    return { title: row.title, notes: row.notes, nextAction: row.nextAction,
      startsAt: new Date(row.startsAt).toISOString(), endsAt: new Date(row.endsAt).toISOString() };
  }
  function seenOf(shown: Shown, change: Change): BookingSeen {
    const seen: BookingSeen = {};
    if (change.title !== undefined) seen.title = shown.title;
    if (change.notes !== undefined) seen.notes = shown.notes;
    if (change.nextAction !== undefined) seen.nextAction = shown.nextAction;
    if (change.startsAt !== undefined) seen.startsAt = shown.startsAt;
    if (change.endsAt !== undefined) seen.endsAt = shown.endsAt;
    return seen;
  }
  function textChange(field: "title" | "notes" | "nextAction", value: string): Change {
    return field === "title" ? { title: value } : field === "notes" ? { notes: value } : { nextAction: value };
  }
  function drawPlans(random: () => number): Plan[] {
    const fields = ["title", "notes", "nextAction", "hours"] as const;
    const choices = ["theirs", "mine", "both"] as const;
    const pick = <T,>(items: readonly T[]): T => {
      const item = items[Math.floor(random() * items.length)];
      if (item === undefined) throw new Error("Nothing to pick");
      return item;
    };
    const people = 2 + Math.floor(random() * 2);
    return Array.from({ length: people }, (_, person) => ({
      who: `p${String(person)}`,
      live: random() < 0.5,
      steps: Array.from({ length: 1 + Math.floor(random() * 2) }, () => ({
        field: pick(fields),
        replace: random() < 0.2,
        halfHours: pick([-2, -1, 1, 2]),
        openPause: Math.floor(random() * 12),
        typePause: Math.floor(random() * 12),
        undo: random() < 0.4,
        choices: [pick(choices), pick(choices), pick(choices)],
      })),
    }));
  }
  const sleep = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

  async function saveInOrder(actor: MutationActor, id: string, patch: UpdateBookingInput) {
    return db.transaction(async (tx) => {
      const result = await updateBookingCore(tx, actor, id, patch);
      if (!result.ok) return { result, at: null };
      // Read under the booking's lock, which this transaction holds until it
      // commits: the next write to the booking reads a later clock.
      const clock = await tx.execute<{ at: string }>(sql`SELECT (extract(epoch FROM clock_timestamp()) * 1000000)::bigint::text AS at`);
      const at = clock.rows[0]?.at;
      if (at === undefined) throw new Error("No clock read");
      return { result, at: BigInt(at) };
    });
  }

  async function generatedSession(plans: readonly Plan[], index: number): Promise<{ losses: string[]; refusals: number }> {
    const f = await fixture("hold"), row = first(f);
    const initial = shownOf(await stored(row.id));
    const written: Written[] = [];
    let refusals = 0;

    async function act(plan: Plan): Promise<void> {
      let board = initial;
      for (const [n, step] of plan.steps.entries()) {
        await sleep(step.openPause);
        if (plan.live) board = shownOf(await stored(row.id));
        // The drawer's copy is the board's when it opens, and stays so.
        const opened = board;
        await sleep(step.typePause);
        const token = `${plan.who}s${String(n)}`;
        const shift = (iso: string) => new Date(Date.parse(iso) + step.halfHours * 1_800_000).toISOString();
        let change: Change = step.field === "hours"
          ? { startsAt: shift(opened.startsAt), endsAt: shift(opened.endsAt) }
          : textChange(step.field, step.replace ? token : `${opened[step.field] ?? ""} ${token}`.trim());
        let shown = opened;
        for (const choice of [...step.choices, null]) {
          const seen = seenOf(shown, change);
          const { result, at } = await saveInOrder(f.actor, row.id, { ...change, seen });
          if (result.ok && at !== null) {
            written.push({ at, who: plan.who, change, seen });
            board = shownOf(result.booking);
            if (step.field === "hours" && step.undo) {
              await sleep(step.typePause);
              const back: Change = { startsAt: opened.startsAt, endsAt: opened.endsAt };
              const undo = await saveInOrder(f.actor, row.id, { ...back, seen: seenOf(board, back) });
              if (undo.result.ok && undo.at !== null) {
                written.push({ at: undo.at, who: plan.who, change: back, seen: seenOf(board, back) });
                board = shownOf(undo.result.booking);
              } else if (!undo.result.ok) {
                // Undo says so and changes nothing.
                refusals += 1;
                board = shownOf(refusedOver(undo.result).booking);
              }
            }
            break;
          }
          refusals += 1;
          const theirs = shownOf(refusedOver(result).booking);
          board = theirs;
          shown = theirs;
          if (choice === null || choice === "theirs") break;
          if (choice === "both" && step.field !== "hours") change = textChange(step.field, `${theirs[step.field] ?? ""} ${token}`.trim());
        }
      }
    }
    await Promise.all(plans.map(act));

    const held: Shown = { ...initial };
    const losses: string[] = [];
    for (const write of [...written].sort((left, right) => (left.at < right.at ? -1 : left.at > right.at ? 1 : 0))) {
      for (const field of SHOWN_FIELDS) {
        const value = write.change[field];
        if (value === undefined) continue;
        const before = held[field];
        if (before !== value && before !== write.seen[field]) {
          losses.push(`session ${String(index)}: ${write.who} replaced ${field} ${JSON.stringify(before)}, having seen ${JSON.stringify(write.seen[field])}`);
        }
        held[field] = value;
      }
    }
    // Every write was counted: the model ends where the table does.
    expect(shownOf(await stored(row.id))).toEqual(held);
    return { losses, refusals };
  }

  // A hold decided on after its booking has begun is decided on too late. The
  // fixture's holds run 10:00 to 12:00 on 10 January 2030, decided 1 January.
  const DECIDES = new Date("2030-01-01T10:00:00.000Z");

  it("refuses a hold carried to before its decision date, naming both dates, and saves nothing", async () => {
    const f = await fixture("hold"), row = first(f);
    const carried = await updateBookingCore(db, f.actor, row.id, { startsAt: "2029-12-20T10:00:00.000Z", endsAt: "2029-12-20T12:00:00.000Z" });
    expect(carried).toEqual({
      ok: false, status: 400, code: "DECISION_AFTER_START",
      error: "The booking would start at 10:00 on Thursday 20 December 2029, before its decision date, 10:00 on Tuesday 1 January 2030. Give it an earlier decision date first. Nothing was saved.",
      details: [{ path: ["decisionAt"], message: expect.stringContaining("before its decision date") }],
    });
    expect((await stored(row.id)).startsAt.toISOString()).toBe("2030-01-10T10:00:00.000Z");
    // To the very moment it is decided, and with an earlier date given in the same save, it may go.
    expect(await updateBookingCore(db, f.actor, row.id, { startsAt: DECIDES.toISOString(), endsAt: "2030-01-01T12:00:00.000Z" })).toMatchObject({ ok: true });
    expect(await updateBookingCore(db, f.actor, row.id, {
      startsAt: "2029-12-20T10:00:00.000Z", endsAt: "2029-12-20T12:00:00.000Z", decisionAt: "2029-12-14T12:00:00.000Z",
    })).toMatchObject({ ok: true });
  });

  it("names the two dates by the venue's own clock", async () => {
    const f = await fixture("hold"), row = first(f);
    await db.update(schema.venues).set({ timezone: "America/New_York" }).where(eq(schema.venues.id, f.venueId));
    const carried = await updateBookingCore(db, f.actor, row.id, { startsAt: "2029-12-20T02:00:00.000Z", endsAt: "2029-12-20T04:00:00.000Z" });
    expect(carried).toMatchObject({ ok: false, code: "DECISION_AFTER_START",
      error: expect.stringContaining("21:00 on Wednesday 19 December 2029, before its decision date, 05:00 on Tuesday 1 January 2030.") });
  });

  it("refuses a decision date given after the start, on an edit and with a step, at its own field", async () => {
    const f = await fixture("hold"), row = first(f);
    const late = "2030-01-10T10:01:00.000Z";
    const words = "The decision date, 10:01 on Thursday 10 January 2030, is after the booking starts, 10:00 on Thursday 10 January 2030. Choose an earlier decision date. Nothing was saved.";
    expect(await updateBookingCore(db, f.actor, row.id, { decisionAt: late }))
      .toEqual({ ok: false, status: 400, code: "DECISION_AFTER_START", error: words, details: [{ path: ["decisionAt"], message: words }] });
    expect((await stored(row.id)).decisionAt).toEqual(DECIDES);

    await db.update(schema.bookings).set({ kind: "prospect", rank: null }).where(eq(schema.bookings.id, row.id));
    expect(await transitionBookingCore(db, f.actor, row.id, { toState: "hold", hold: { decisionAt: late } }))
      .toEqual({ ok: false, status: 400, code: "DECISION_AFTER_START", error: words, details: [{ path: ["hold", "decisionAt"], message: words }] });
    expect(await stored(row.id)).toMatchObject({ kind: "prospect", decisionAt: DECIDES });
  });

  it("leaves a hold stored with a late decision date as it is, until one of its two dates is changed", async () => {
    const f = await fixture("hold"), row = first(f);
    const late = new Date("2030-01-12T10:00:00.000Z");
    await db.update(schema.bookings).set({ decisionAt: late }).where(eq(schema.bookings.id, row.id));
    // A note, a new end, another room's worth of detail: nothing to do with the two dates.
    expect(await updateBookingCore(db, f.actor, row.id, { notes: "Rang on Monday", decisionAt: late.toISOString() })).toMatchObject({ ok: true });
    expect(await updateBookingCore(db, f.actor, row.id, { endsAt: "2030-01-10T13:00:00.000Z" })).toMatchObject({ ok: true });
    // A day later still starts before it: judged now, and refused.
    expect(await updateBookingCore(db, f.actor, row.id, { startsAt: "2030-01-11T10:00:00.000Z", endsAt: "2030-01-11T13:00:00.000Z" }))
      .toMatchObject({ ok: false, code: "DECISION_AFTER_START" });
    // Put right, it is an ordinary hold again.
    expect(await updateBookingCore(db, f.actor, row.id, { decisionAt: "2030-01-09T10:00:00.000Z" })).toMatchObject({ ok: true });
  });

  it("moves interest and a confirmed booking past an old decision date without a word: nobody decides on them", async () => {
    for (const kind of ["prospect", "ink"] as const) {
      const f = await fixture("ink"), row = first(f);
      await db.update(schema.bookings).set({ kind, decisionAt: DECIDES }).where(eq(schema.bookings.id, row.id));
      expect(await updateBookingCore(db, f.actor, row.id, { startsAt: "2029-12-20T10:00:00.000Z", endsAt: "2029-12-20T12:00:00.000Z" }), kind).toMatchObject({ ok: true });
    }
  });

  it("keeps every value anyone saved unless a person who saw it chose to replace it, across generated sessions", async () => {
    const random = seeded(20261205);
    const sessions = 150;
    const losses: string[] = [];
    let sessionsWithLoss = 0;
    let refusals = 0;
    for (let index = 0; index < sessions; index += 1) {
      const outcome = await generatedSession(drawPlans(random), index);
      if (outcome.losses.length > 0) sessionsWithLoss += 1;
      losses.push(...outcome.losses);
      refusals += outcome.refusals;
    }
    expect(`${String(losses.length)} values replaced unseen, in ${String(sessionsWithLoss)} of ${String(sessions)} sessions`,
      losses.slice(0, 10).join("\n")).toBe(`0 values replaced unseen, in 0 of ${String(sessions)} sessions`);
    // The sessions met each other: some saves were refused and chosen over.
    expect(refusals).toBeGreaterThan(0);
  }, 240_000);
});
