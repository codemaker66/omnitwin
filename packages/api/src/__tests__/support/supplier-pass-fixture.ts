import { randomUUID } from "node:crypto";
import type { PeopleFixture, PeopleFixtureUser } from "./people-platform-fixture.js";

// ---------------------------------------------------------------------------
// An event with an approved, compiled plan, a caterer and a band on file and
// their arrivals on the Day Board, on the people fixture's venue: what a
// supplier's pass is made from.
// ---------------------------------------------------------------------------

const HOUR = 3_600_000;
export const DAY_MS = 24 * HOUR;

export interface PassEvent {
  readonly eventId: string;
  readonly bookingId: string;
  readonly configId: string;
  readonly planId: string;
  readonly starts: Date;
  readonly ends: Date;
  /** Clyde Catering, on file with an address and a contact. */
  readonly caterer: string;
  /** The Ceilidh Collective, on file with a phone alone. */
  readonly band: string;
  readonly catererPart: string;
  readonly bandPart: string;
  readonly arrival: string;
}

async function one(f: PeopleFixture, text: string, values: readonly unknown[]): Promise<string> {
  const { rows } = await f.pool.query<{ id: string }>(`${text} RETURNING id`, [...values]);
  const [row] = rows;
  if (row === undefined) throw new Error("the fixture wrote nothing");
  return row.id;
}

/** Compiles the event's plan again: the newest one stands. */
export async function compilePlan(f: PeopleFixture, on: { readonly eventId: string; readonly configId: string }, version: number): Promise<string> {
  const snapshot = await one(f, "INSERT INTO configuration_sheet_snapshots (configuration_id, version, payload, source_hash) VALUES ($1, $2, '{}', $3)",
    [on.configId, version, randomUUID().replaceAll("-", "").padEnd(64, "0")]);
  return one(f, `INSERT INTO handoff_packs (event_id, config_id, snapshot_id, snapshot_hash, version, status, source_label, summary, compiled_at)
    VALUES ($1, $2, $3, $4, $5, 'compiled', 'Approved plan', 'Handoff', clock_timestamp())`, [on.eventId, on.configId, snapshot, "a".repeat(64), version]);
}

export async function passEvent(f: PeopleFixture, { startsAt, suppliers }: {
  /** Ten days from now when left out; null for an event with no day in the Diary. */
  readonly startsAt?: Date | null;
  /** The suppliers of an earlier event, for a second event of the same firms. */
  readonly suppliers?: Pick<PassEvent, "caterer" | "band">;
} = {}): Promise<PassEvent> {
  const starts = startsAt ?? new Date(Date.now() + 10 * DAY_MS);
  const ends = new Date(starts.getTime() + 9 * HOUR);
  const dated = startsAt !== null;
  const space = await one(f, `INSERT INTO spaces (venue_id, name, slug, width_m, length_m, height_m, floor_plan_outline, sort_order)
    VALUES ($1, 'Grand Hall', $2, 10, 10, 3, '[]', 0)`, [f.venueId, `grand-hall-${randomUUID().slice(0, 8)}`]);
  const eventId = await one(f, "INSERT INTO events (venue_id, name, status, starts_at, ends_at, guest_count, created_by) VALUES ($1, 'Baird wedding', 'confirmed', $2, $3, 120, $4)",
    [f.venueId, dated ? starts : null, dated ? ends : null, f.users.staff]);
  const bookingId = dated ? await one(f, `INSERT INTO bookings (venue_id, space_id, event_id, kind, status, title, starts_at, ends_at)
    VALUES ($1, $2, $3, 'ink', 'active', 'Baird wedding', $4, $5)`, [f.venueId, space, eventId, starts, ends]) : "";
  const configId = await one(f, "INSERT INTO configurations (venue_id, space_id, user_id, name, layout_style) VALUES ($1, $2, $3, 'Baird wedding', 'dinner-rounds')",
    [f.venueId, space, f.users.staff]);
  const planId = await compilePlan(f, { eventId, configId }, 1);
  const caterer = suppliers?.caterer ?? await one(f, "INSERT INTO suppliers (venue_id, name, category, contact_name, email, phone) VALUES ($1, 'Clyde Catering', 'catering', 'Rowan Kerr', 'bookings@clyde.example', '0141 496 0111')", [f.venueId]);
  const band = suppliers?.band ?? await one(f, "INSERT INTO suppliers (venue_id, name, category, contact_name, phone) VALUES ($1, 'The Ceilidh Collective', 'music', 'Ali Moss', '0141 496 0122')", [f.venueId]);
  const part = (supplier: string, category: string, title: string, detail: string, order: number): Promise<string> =>
    one(f, "INSERT INTO supplier_instructions (handoff_pack_id, supplier_id, category, title, detail, sort_order) VALUES ($1, $2, $3, $4, $5, $6)",
      [planId, supplier, category, title, detail, order]);
  const catererPart = await part(caterer, "catering", "Catering notes", "Two sittings, hot food by the service lift.", 0);
  const bandPart = await part(band, "music", "Band load-in", "Use the Saloon stair.", 1);
  const arrival = dated ? await one(f, `INSERT INTO booking_supplier_arrivals (venue_id, booking_id, supplier_name, category, arrives_at, entrance, contact, note)
    VALUES ($1, $2, 'Clyde Catering', 'caterer', $3, 'the side door', 'Ring Rowan on 07700 900444', 'Late last time')`, [f.venueId, bookingId, new Date(starts.getTime() - 3 * HOUR)]) : "";
  return { eventId, bookingId, configId, planId, starts, ends, caterer, band, catererPart, bandPart, arrival };
}

/** A pass that was emailed, as the press leaves it, for an event of any day: its parts are not what is asked of it. */
export async function emailedPass(f: PeopleFixture, on: Pick<PassEvent, "eventId" | "planId"> & {
  readonly title: string; readonly contact: string | null; readonly to: string; readonly expiresAt: Date; readonly wentTo?: string; readonly error?: string;
}): Promise<{ readonly packId: string; readonly emailKey: string }> {
  const packId = await one(f, `INSERT INTO supplier_coordination_packs
      (venue_id, handoff_pack_id, event_id, title, contact_name, contact_email, contact_phone, status, source_snapshot_hash, source_digest, source_label, created_by, issued_at, expires_at)
    SELECT c.venue_id, h.id, h.event_id, $2, $3, $4, '07700 900111', 'issued', repeat('a', 64), repeat('b', 64), 'Approved plan', $5, now(), $6
    FROM handoff_packs h JOIN configurations c ON c.id = h.config_id WHERE h.id = $1`, [on.planId, on.title, on.contact, on.to, f.users.staff, on.expiresAt]);
  const linkId = await one(f, "INSERT INTO supplier_coordination_share_tokens (pack_id, token_hash, token_prefix, created_by, expires_at) VALUES ($1, $2, 'mail-abc', $3, $4)",
    [packId, `${randomUUID()}${randomUUID()}`.replaceAll("-", ""), f.users.staff, on.expiresAt]);
  const emailKey = `supplier-pass-emailed:${packId}:${linkId}`;
  await one(f, "INSERT INTO email_sends (idempotency_key, recipient, subject, status, sent_at, last_error) VALUES ($1, $2, 'Your brief', $3, now(), $4)",
    [emailKey, on.wentTo ?? on.to, on.error === undefined ? "sent" : "failed", on.error ?? null]);
  return { packId, emailKey };
}

/** What is kept of whom a pass went to. */
export async function contactKept(f: PeopleFixture, pass: { readonly packId: string; readonly emailKey: string }): Promise<{
  readonly title: string; readonly contact: readonly (string | null)[]; readonly recipient: string; readonly status: string; readonly wentAt: boolean; readonly error: string | null;
}> {
  const { rows: [row] } = await f.pool.query<{ title: string; name: string | null; email: string | null; phone: string | null; recipient: string; status: string; went: boolean; error: string | null }>(
    `SELECT p.title, p.contact_name AS name, p.contact_email AS email, p.contact_phone AS phone, e.recipient, e.status, e.sent_at IS NOT NULL AS went, e.last_error AS error
     FROM supplier_coordination_packs p, email_sends e WHERE p.id = $1 AND e.idempotency_key = $2`, [pass.packId, pass.emailKey]);
  if (row === undefined) throw new Error("the pass or its email's record has gone");
  return { title: row.title, contact: [row.name, row.email, row.phone], recipient: row.recipient, status: row.status, wentAt: row.went, error: row.error };
}

/** Everything a pass left behind at the fixture's venues, children first, so that the fixture can remove the rest. */
export async function clearPasses(f: PeopleFixture): Promise<void> {
  const venues = [[f.venueId, f.otherVenueId]];
  for (const statement of [
    "DELETE FROM email_sends WHERE idempotency_key LIKE 'supplier-pass-emailed:%' AND split_part(idempotency_key, ':', 2)::uuid IN (SELECT id FROM supplier_coordination_packs WHERE venue_id = ANY($1::uuid[]))",
    "DELETE FROM supplier_acknowledgements WHERE pack_id IN (SELECT id FROM supplier_coordination_packs WHERE venue_id = ANY($1::uuid[]))",
    "DELETE FROM general_audit_log WHERE target_id IN (SELECT id::text FROM supplier_coordination_packs WHERE venue_id = ANY($1::uuid[]))",
    "DELETE FROM supplier_coordination_packs WHERE venue_id = ANY($1::uuid[])",
    "DELETE FROM handoff_packs WHERE config_id IN (SELECT id FROM configurations WHERE venue_id = ANY($1::uuid[]))",
    "DELETE FROM configurations WHERE venue_id = ANY($1::uuid[])",
    "DELETE FROM booking_supplier_arrivals WHERE venue_id = ANY($1::uuid[])",
    "DELETE FROM bookings WHERE venue_id = ANY($1::uuid[])",
    "DELETE FROM events WHERE venue_id = ANY($1::uuid[])",
    "DELETE FROM suppliers WHERE venue_id = ANY($1::uuid[])",
  ]) await f.pool.query(statement, venues);
}

export const nameOf = (who: PeopleFixtureUser): string => `People Book ${who}`;
