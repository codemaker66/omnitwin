import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../db/client.js";
import { bookingRoutes } from "../routes/bookings.js";
import { proposalShareRoutes } from "../routes/proposals.js";
import { insertBoundBookings } from "../services/event-binding.js";
import { openPaymentsDatabase, paymentsTestUrl, seedAcceptedProposal, type AcceptedProposalFixture } from "./helpers/payments-db.js";

// ---------------------------------------------------------------------------
// What a client is booked for, on the page of their proposal: read from the
// Diary by the rule of the letter that tells them (services/client-booked.ts),
// through the real routes on migrated PostgreSQL.
//
// Opt-in, disposable PostgreSQL only. Never consults DATABASE_URL or .env.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";

interface Seen { readonly status: string; readonly booked?: readonly { readonly room: string; readonly day: string; readonly hours: string }[] }

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Saturday 5 December 2026, 18:00 in Glasgow, for five hours; each case has a week of its own. */
const FIRST = Date.parse("2026-12-05T18:00:00.000Z");
/** From there to Saturday 14 June 2031, 18:00 in Glasgow: a day still to come, whenever this is run. */
const TO_COME = (Date.parse("2031-06-14T17:00:00.000Z") - FIRST) / HOUR;

describe.skipIf(paymentsTestUrl === undefined)("what a client is booked for, on the page of their proposal", { timeout: 60_000 }, () => {
  let pool: Pool;
  let db: Database;
  let server: FastifyInstance;

  beforeAll(async () => {
    ({ pool, db } = await openPaymentsDatabase(`booked_${randomUUID()}`));
    server = Fastify();
    await server.register(bookingRoutes, { db, prefix: "/bookings" });
    await server.register(proposalShareRoutes, { db, prefix: "/proposal-share" });
    await server.ready();
  }, 180_000);

  afterAll(async () => {
    await server?.close();
    await pool?.end();
  });

  /** A venue of its own, with a proposal, its enquiry and the event both are for. */
  async function proposed(): Promise<AcceptedProposalFixture & { readonly event: string; readonly enquiryId: string; readonly room: string }> {
    const f = await seedAcceptedProposal(pool, { venueSlug: `th-${randomUUID().slice(0, 12)}` });
    if (f.proposalEventId === null) throw new Error("The proposal has no event");
    const { rows } = await pool.query<{ enquiry_id: string; space_id: string }>(
      "SELECT p.enquiry_id, e.space_id FROM proposals p JOIN enquiries e ON e.id = p.enquiry_id WHERE p.id = $1", [f.proposalId]);
    const [row] = rows;
    if (row === undefined) throw new Error("The proposal has no enquiry");
    await pool.query("UPDATE enquiries SET event_id = $1, state = 'approved' WHERE id = $2", [f.proposalEventId, row.enquiry_id]);
    return { ...f, event: f.proposalEventId, enquiryId: row.enquiry_id, room: row.space_id };
  }

  async function book(f: { readonly venueId: string; readonly room: string }, kind: "ink" | "hold", eventId: string | null, more: { readonly from?: number; readonly hours?: number } = {}): Promise<string> {
    const startsAt = new Date(FIRST + (more.from ?? 0) * HOUR);
    const [row] = await insertBoundBookings(db, [{
      venueId: f.venueId, spaceId: f.room, kind, title: "Autumn gala", eventId, startsAt, endsAt: new Date(startsAt.getTime() + (more.hours ?? 5) * HOUR),
      ...(kind === "hold" ? { rank: 1, decisionAt: new Date(FIRST - 10 * DAY), nextAction: "Call the client.", nextActionDueAt: new Date(FIRST - 12 * DAY) } : {}),
    }]);
    if (row === undefined) throw new Error("The booking was not made");
    return row.id;
  }
  const end = async (f: AcceptedProposalFixture, bookingId: string, to: "cancelled" | "released"): Promise<void> => {
    const moved = await server.inject({ method: "POST", url: `/bookings/${bookingId}/transition`, headers: f.staff, payload: { toState: to } });
    expect(moved.statusCode, moved.body).toBe(200);
  };
  const clientSees = async (f: AcceptedProposalFixture): Promise<Seen> => {
    const res = await server.inject({ method: "GET", url: `/proposal-share/${f.token}` });
    expect(res.statusCode, res.body).toBe(200);
    return res.json<{ data: Seen }>().data;
  };
  const booked = async (f: AcceptedProposalFixture) => (await clientSees(f)).booked;
  const EVENING = { room: "the Grand Hall", day: "Saturday 14 June 2031", hours: "18:00 to 23:00" };

  it("says the room, the day and the hours once a booking of theirs is confirmed, and nothing of a hold", async () => {
    const f = await proposed();
    expect(await booked(f)).toBeUndefined();
    const held = await book(f, "hold", f.event, { from: TO_COME });
    expect(await booked(f)).toBeUndefined();
    await end(f, held, "released");
    await book(f, "ink", f.event, { from: TO_COME });
    expect(await booked(f)).toEqual([EVENING]);
    // No letter was ever written to them: the page does not wait for one.
    expect((await pool.query("SELECT 1 FROM email_sends WHERE idempotency_key LIKE 'enquiry-%' || $1 || '%'", [f.enquiryId])).rowCount).toBe(0);
  });

  it("names two rooms, says the new day of one that is moved, and is gone once they are called off or over", async () => {
    const f = await proposed();
    const [hall, morning] = [await book(f, "ink", f.event, { from: TO_COME }), await book(f, "ink", f.event, { from: TO_COME - 9, hours: 3 })];
    expect(await booked(f)).toEqual([{ ...EVENING, hours: "09:00 to 12 noon" }, EVENING]);
    await pool.query("UPDATE bookings SET starts_at = starts_at + interval '7 days', ends_at = ends_at + interval '7 days' WHERE id = $1", [hall]);
    expect(await booked(f)).toEqual([{ ...EVENING, hours: "09:00 to 12 noon" }, { ...EVENING, day: "Saturday 21 June 2031" }]);
    await end(f, morning, "cancelled");
    await end(f, hall, "cancelled");
    expect(await booked(f)).toBeUndefined();
    const past = await proposed();
    await book(past, "ink", past.event, { from: -DAY / HOUR * 60 });
    expect(await booked(past)).toBeUndefined();
  });

  it("says nothing where nobody can say whose the booking is, where the proposal has no enquiry, or where it is for another event", async () => {
    const f = await proposed();
    await book(f, "ink", f.event, { from: TO_COME });
    await pool.query(`INSERT INTO enquiries (venue_id, space_id, name, email, state, event_id) SELECT venue_id, space_id, 'TEST ONLY second', 'second@example.invalid', 'approved', event_id FROM enquiries WHERE id = $1`, [f.enquiryId]);
    expect(await booked(f)).toBeUndefined();
    const none = await proposed();
    await book(none, "ink", none.event, { from: TO_COME });
    await pool.query("UPDATE proposals SET enquiry_id = NULL, opportunity_id = NULL WHERE id = $1", [none.proposalId]);
    expect(await booked(none)).toBeUndefined();
    const another = await proposed();
    const [event] = (await pool.query<{ id: string }>("INSERT INTO events (venue_id, name) VALUES ($1, 'TEST ONLY another') RETURNING id", [another.venueId])).rows;
    const id = await book(another, "ink", event?.id ?? null, { from: TO_COME });
    await pool.query("UPDATE bookings SET enquiry_id = $2 WHERE id = $1", [id, another.enquiryId]);
    expect(await booked(another)).toBeUndefined();
  });

  it("changes nothing of the proposal: the version keeps its words and its hash", async () => {
    const f = await proposed();
    const version = async (): Promise<unknown> => (await pool.query("SELECT version, payload, source_hash FROM proposal_versions WHERE proposal_id = $1 ORDER BY version", [f.proposalId])).rows;
    const [before, seen] = [await version(), await clientSees(f)];
    await book(f, "ink", f.event, { from: TO_COME });
    const { booked: said, ...now } = await clientSees(f);
    expect(said).toEqual([EVENING]);
    expect(now).toEqual(seen);
    expect(await version()).toEqual(before);
  });
});
