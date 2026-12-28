import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { drizzle } from "drizzle-orm/node-postgres";
import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { expect } from "vitest";
import type { HallkeeperSheetV2, ManifestRowV2 } from "@omnitwin/types";
import * as schema from "../../db/schema.js";
import { approveSnapshot, createSnapshot } from "../../services/sheet-snapshot.js";
import { pdfPages, plainSpaces } from "./pdf-text.js";

// ---------------------------------------------------------------------------
// A venue with an approved setup sheet that has lines to change: twelve round
// tables in the middle of a room with their linen, and a lectern. Every row
// has a fresh id, so the suites share one disposable database. Used by the
// suites of the changed lines; it reads no settings and opens no connection.
// ---------------------------------------------------------------------------

type Db = ReturnType<typeof drizzle<typeof schema>>;

export const SHEET_BASE = "http://localhost:3000";
// Friday 16 and Saturday 17 October 2099: so far ahead that no clock chooses otherwise.
export const FRIDAY = "2099-10-16";
export const SATURDAY = "2099-10-17";
/** The note that the plan gives the tables. */
export const APPROVED_NOTE = "Keep the aisle to the stage clear";

/** Somebody signed in, as the tests' own sign-in reads it. */
export interface Person { readonly id: string; readonly name: string; readonly headers: { readonly authorization: string } }

export interface House {
  readonly venueId: string;
  readonly roomId: string;
  readonly manager: Person;
  readonly hallkeeper: Person;
}

/** What a press sends. */
export interface Press { readonly quantity: number; readonly read?: number; readonly note?: string; readonly why?: string; readonly version?: number; readonly rowKey?: string; readonly key?: string; readonly sheetEvent?: string | null }

export function sheetFixtures({ db, pool, server }: { readonly db: Db; readonly pool: Pool; readonly server: () => FastifyInstance }) {
  async function person(venueId: string | null, role: string, name: string): Promise<Person> {
    const id = randomUUID();
    const email = `${id}@venue.test`;
    await db.insert(schema.users).values({ id, venueId, name, email, role });
    return { id, name, headers: { authorization: `Bearer ${JSON.stringify({ id, email, name, role, venueId, platformRole: "none" })}` } };
  }

  async function house(): Promise<House> {
    const venueId = randomUUID(), roomId = randomUUID();
    await db.insert(schema.venues).values({ id: venueId, name: "Synthetic changed-lines venue", slug: venueId, address: "Test only" });
    await db.insert(schema.spaces).values({ id: roomId, venueId, name: "Saloon", slug: `saloon-${roomId}`, widthM: "20", lengthM: "20", heightM: "4",
      floorPlanOutline: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }] });
    return { venueId, roomId, manager: await person(venueId, "manager", "Synthetic Ailsa"), hallkeeper: await person(venueId, "hallkeeper", "Synthetic Graham") };
  }

  async function event(h: House, values: Partial<typeof schema.events.$inferInsert> = {}): Promise<string> {
    const id = randomUUID();
    await db.insert(schema.events).values({ id, venueId: h.venueId, createdBy: h.manager.id, name: "Synthetic dinner", status: "confirmed", ...values });
    return id;
  }

  /** A confirmed evening in the room, 18:00 to 23:00. */
  async function book(h: House, eventId: string, day = FRIDAY, values: Partial<typeof schema.bookings.$inferInsert> = {}): Promise<string> {
    const id = randomUUID();
    await db.insert(schema.bookings).values({ id, venueId: h.venueId, spaceId: h.roomId, eventId, kind: "ink", status: "active", title: "Synthetic dinner",
      startsAt: new Date(`${day}T18:00:00.000Z`), endsAt: new Date(`${day}T23:00:00.000Z`), ...values });
    return id;
  }

  /** A layout with twelve tables, their linen and a lectern, linked to the events. */
  async function layout(h: House, eventIds: readonly string[], values: Partial<typeof schema.configurations.$inferInsert> = {}): Promise<{ readonly id: string; readonly tables: string; readonly lectern: string }> {
    const id = randomUUID(), tableId = randomUUID(), lecternId = randomUUID();
    const tables = `Round table ${tableId.slice(0, 8)}`, lectern = `Lectern ${lecternId.slice(0, 8)}`;
    await db.insert(schema.configurations).values({ id, venueId: h.venueId, spaceId: h.roomId, userId: h.manager.id, name: "Synthetic layout", slug: id, layoutStyle: "dinner-rounds", guestCount: 120, ...values });
    await db.insert(schema.assetDefinitions).values([
      { id: tableId, name: tables, category: "table", widthM: "1.8", depthM: "1.8", heightM: "0.75", collisionType: "box" },
      { id: lecternId, name: lectern, category: "stage", widthM: "0.6", depthM: "0.6", heightM: "1.2", collisionType: "box" },
    ]);
    await db.insert(schema.assetAccessories).values({ parentAssetId: tableId, name: `Tablecloth ${tableId.slice(0, 8)}`, category: "decor", quantityPerParent: 1, phase: "dress", afterDepth: 1 });
    // Close together in the middle, so that they are one line of the sheet.
    await db.insert(schema.placedObjects).values([
      ...Array.from({ length: 12 }, (_, index) => ({
        configurationId: id, assetDefinitionId: tableId, positionX: (index * 0.05).toFixed(3), positionY: "0", positionZ: "0",
        metadata: { notes: APPROVED_NOTE }, coordinateWriteToken: randomUUID(),
      })),
      { configurationId: id, assetDefinitionId: lecternId, positionX: "0", positionY: "0", positionZ: "0.5", metadata: {}, coordinateWriteToken: randomUUID() },
    ]);
    for (const eventId of eventIds) await db.insert(schema.eventConfigurationLinks).values({ eventId, configurationId: id, linkType: "source_configuration" });
    return { id, tables, lectern };
  }

  /** Approved as the office approves it: a version is made of the layout as it stands, and that version is approved. */
  async function approve(h: House, configId: string): Promise<{ readonly id: string; readonly version: number }> {
    const { snapshot } = await createSnapshot(db, { configId, createdBy: h.manager.id, baseUrl: SHEET_BASE });
    await approveSnapshot(db, snapshot.id, h.manager.id);
    return { id: snapshot.id, version: snapshot.version };
  }

  /** The plan taken back and drawn on, as the office does before it is approved again: everything stands a little elsewhere. */
  async function redraw(configId: string): Promise<void> {
    await db.update(schema.configurations).set({ reviewStatus: "draft", approvedAt: null, approvedBy: null }).where(eq(schema.configurations.id, configId));
    await pool.query("UPDATE placed_objects SET position_z = position_z + 0.01, coordinate_write_token = gen_random_uuid() WHERE configuration_id = $1", [configId]);
  }

  /** An approved sheet for one Friday evening, with the keys of its two lines. */
  async function evening() {
    const h = await house();
    const eventId = await event(h);
    const bookingId = await book(h, eventId);
    const plan = await layout(h, [eventId]);
    const snapshot = await approve(h, plan.id);
    const sheet = await open(h.manager, plan.id, eventId);
    return { h, eventId, bookingId, plan, snapshot, table: rowNamed(sheet, plan.tables).key, lectern: rowNamed(sheet, plan.lectern).key };
  }

  async function open(who: Person, configId: string, eventId?: string): Promise<HallkeeperSheetV2> {
    const response = await server().inject({ method: "GET", url: `/hallkeeper/${configId}/v2${eventId === undefined ? "" : `?eventId=${eventId}`}`, headers: who.headers });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<{ data: HallkeeperSheetV2 }>().data;
  }

  async function printed(who: Person, configId: string, eventId?: string): Promise<string> {
    const response = await server().inject({ method: "GET", url: `/hallkeeper/${configId}/sheet${eventId === undefined ? "" : `?eventId=${eventId}`}`, headers: who.headers });
    expect(response.statusCode).toBe(200);
    return paperText(response.rawPayload);
  }

  async function printedDay(who: Person, venueId: string, date = FRIDAY): Promise<string> {
    const response = await server().inject({ method: "GET", url: `/hallkeeper/venues/${venueId}/days/${date}/sheet`, headers: who.headers });
    expect(response.statusCode).toBe(200);
    return paperText(response.rawPayload);
  }

  /** One press on the tables' line, unless it names another. */
  async function change(who: Person, on: { readonly plan: { readonly id: string }; readonly eventId: string; readonly table: string }, press: Press) {
    const response = await server().inject({
      method: "POST", url: `/hallkeeper/${on.plan.id}/line-changes?eventId=${on.eventId}`,
      headers: { ...who.headers, "idempotency-key": press.key ?? randomUUID() },
      payload: { version: press.version ?? 1, forEvent: on.eventId, rowKey: press.rowKey ?? on.table, read: press.read ?? 0, quantity: press.quantity,
        ...(press.note === undefined ? {} : { note: press.note }), ...(press.why === undefined ? {} : { why: press.why }) },
    });
    const body = response.json<{ data?: { change: number; sheet: HallkeeperSheetV2 | null }; error?: string; code?: string; details?: unknown }>();
    return { status: response.statusCode, replay: response.headers["idempotency-replay"], ...body };
  }

  /** The approved version, its layout and what is placed in it, as PostgreSQL holds them. */
  async function stored(configId: string): Promise<string> {
    const text = async (query: string): Promise<unknown> => (await pool.query(query, [configId])).rows;
    return JSON.stringify([
      await text("SELECT s::text AS row FROM configuration_sheet_snapshots s WHERE configuration_id = $1 ORDER BY version"),
      await text("SELECT c::text AS row FROM configurations c WHERE id = $1"),
      await text("SELECT p::text AS row FROM placed_objects p WHERE configuration_id = $1 ORDER BY id"),
      await text("SELECT r::text AS row FROM configuration_layout_revisions r WHERE configuration_id = $1 ORDER BY id"),
      await text("SELECT l::text AS row FROM event_configuration_links l WHERE configuration_id = $1 ORDER BY id"),
    ]);
  }

  const changesHeld = async (configId: string): Promise<number> =>
    Number((await pool.query<{ n: string }>("SELECT count(*) AS n FROM sheet_line_changes WHERE configuration_id = $1", [configId])).rows[0]?.n);

  return { person, house, event, book, layout, approve, redraw, evening, open, printed, printedDay, change, stored, changesHeld };
}

/** The line of this name; the test stops when the sheet has none, or more than one. */
export function rowNamed(sheet: HallkeeperSheetV2, name: string): ManifestRowV2 {
  const rows = sheet.phases.flatMap((phase) => phase.zones.flatMap((zone) => zone.rows)).filter((row) => row.name === name);
  const [row] = rows;
  if (row === undefined || rows.length !== 1) throw new Error(`the sheet has ${String(rows.length)} lines of ${name}`);
  return row;
}

/** A PDF's words in reading order, each run of spaces as one. */
export function paperText(pdf: Buffer): string {
  return plainSpaces(pdfPages(pdf).flat().map((line) => line.text).join(" ")).replace(/\s+/gu, " ");
}
