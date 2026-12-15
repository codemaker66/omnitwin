import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { BoundedActionSchema } from "@omnitwin/types";
import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "../db/schema.js";
import { actionLogRoutes } from "../routes/action-log.js";
import {
  DIETARY_NOTE_DAYS_AFTER_EVENT,
  DIETARY_NOTE_DAYS_WITHOUT_EVENT,
  removeLapsedDietaryNotes,
} from "../services/dietary-retention.js";
import { logHasPieceNote, pieceNotesHeld, removeLapsedPieceNotes } from "../services/piece-note-retention.js";
import {
  DEEPEST_LEVELS,
  GENERATED_SECRET,
  generatedObjectAction,
  marks,
  marksAfterRemoval,
  noteBelow,
  notesHeld,
  recordedObjectActions,
  table,
  withoutWhatTheRemovalTakes,
} from "./helpers/planner-object-actions.js";

// ---------------------------------------------------------------------------
// Retention for guests' allergy notes (fix-first item 18), on Goal 12's
// migrated disposable cluster: the JSON paths, the event anchor and the
// one-pass redaction of layouts and sheets are database behaviour a mock cannot
// prove. The cluster is shared by the platform suites, so these cases assert
// on their own rows, never on totals.
//
// Release audit people-privacy-1 and -3: a client's own layout is dated by
// the bookings made from its enquiry, and the action log never keeps a note,
// whether it arrives through the log's write route or was stored before it.
//
// Never loads .env or falls back to DATABASE_URL.
// ---------------------------------------------------------------------------

const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1" || parsed.port !== "55477"
    || parsed.pathname !== "/venviewer_platform_test" || parsed.search || parsed.hash) {
    throw new Error("Dietary retention tests require the explicit disposable platform database");
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = new Date("2031-03-01T12:00:00.000Z");
const NOTE = "Table 4: severe sesame allergy";

function daysBefore(days: number): Date {
  return new Date(NOW.getTime() - days * DAY_MS);
}

function metadataWith(note: string): Record<string, unknown> {
  return { instructions: { dietary: { vegetarian: 12, vegan: 0, glutenFree: 3, nutFree: 0, halal: 0, kosher: 0, otherAllergies: note }, accessNotes: "Side door" } };
}

// Where the planner writes a piece's note, kind by kind: the members leading
// to it in an action's payload or inverse, any item of a list written 0.
const NotePathSchema = z.array(z.union([z.string(), z.literal(0)]));
const PlannerNotePlacesSchema = z.object({
  kinds: z.record(z.string(), z.object({ payload: z.array(NotePathSchema), inverse: z.array(NotePathSchema) })),
});
type NotePath = z.infer<typeof NotePathSchema>;

/** A payload or inverse holding `note` at each of `paths` and nothing else,
 *  or null for no paths. Members are set as own entries, never assigned. */
function holdingAt(paths: readonly NotePath[], note: string): unknown {
  const put = (node: unknown, path: NotePath): unknown => {
    const [step, ...rest] = path;
    if (step === undefined) return note;
    if (step === 0) {
      const list: unknown[] = Array.isArray(node) ? [...(node as unknown[])] : [];
      list[0] = put(list[0], rest);
      return list;
    }
    const record = typeof node === "object" && node !== null && !Array.isArray(node) ? node as Record<string, unknown> : {};
    return { ...record, [step]: put(record[step], rest) };
  };
  return paths.length === 0 ? null : paths.reduce<unknown>((value, path) => put(value, path), undefined);
}

function occurrences(text: string, part: string): number {
  return text.split(part).length - 1;
}

describe.skipIf(target === undefined)("dietary note retention on migrated PostgreSQL", () => {
  const APP_NAME = `dietary_retention_${randomUUID()}`;
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let venueId: string;
  let spaceId: string;
  let server: FastifyInstance;

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    pool = new Pool({ connectionString: target, application_name: APP_NAME, max: 4,
      options: "-c statement_timeout=10000 -c lock_timeout=8000" });
    expect((await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name)
      .toBe("venviewer_platform_test");
    db = drizzle(pool, { schema });
    venueId = randomUUID();
    spaceId = randomUUID();
    await db.insert(schema.venues).values({ id: venueId, name: "TEST ONLY retention", slug: venueId, address: "Disposable fixture" });
    await db.insert(schema.spaces).values({ id: spaceId, venueId, name: "Grand Hall", slug: "grand-hall", widthM: "10", lengthM: "21", heightM: "8",
      floorPlanOutline: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 21 }, { x: 0, y: 21 }] });
    server = Fastify();
    await server.register(actionLogRoutes, { db, prefix: "/configurations/:configId/actions" });
    await server.ready();
  });
  afterAll(async () => { await server?.close(); await pool?.end(); });

  /** A layout with the note, an event sheet copying it, and optionally
   *  dated events and a legacy public PDF address (from before PR #130).
   *  `allergyNote` is the note the layout and its sheet hold ("" for none). */
  async function layout(options: { events?: readonly Date[]; updatedAt?: Date; pdf?: boolean; ownerId?: string; allergyNote?: string } = {}) {
    const configId = randomUUID();
    const updatedAt = options.updatedAt ?? daysBefore(5);
    const allergyNote = options.allergyNote ?? NOTE;
    await db.insert(schema.configurations).values({
      id: configId, venueId, spaceId, userId: options.ownerId ?? null, name: "Wedding layout", layoutStyle: "dinner-rounds",
      metadata: metadataWith(allergyNote), updatedAt,
    });
    for (const endsAt of options.events ?? []) {
      const eventId = randomUUID();
      await db.insert(schema.events).values({ id: eventId, venueId, name: "Wedding", startsAt: new Date(endsAt.getTime() - 6 * 3600_000), endsAt });
      await db.insert(schema.eventConfigurationLinks).values({ eventId, configurationId: configId, linkType: "source_configuration" });
    }
    const sheetId = randomUUID();
    await db.insert(schema.configurationSheetSnapshots).values({
      id: sheetId, configurationId: configId, version: 1, payload: metadataWith(allergyNote), sourceHash: "a".repeat(64),
      pdfUrl: options.pdf === true ? `https://files.example.test/sheets/${configId}/v1-${"a".repeat(64)}.pdf` : null,
    });
    return { configId, sheetId, updatedAt };
  }

  async function stored(f: { configId: string; sheetId: string }) {
    const [config] = await db.select().from(schema.configurations).where(eq(schema.configurations.id, f.configId));
    const [sheet] = await db.select().from(schema.configurationSheetSnapshots).where(eq(schema.configurationSheetSnapshots.id, f.sheetId));
    if (config === undefined || sheet === undefined) throw new Error("fixture rows missing");
    return { config, sheet };
  }

  it(`removes the note from the layout and its sheets ${String(DIETARY_NOTE_DAYS_AFTER_EVENT)} days after the event, and keeps the counts`, async () => {
    const f = await layout({ events: [daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT + 1)] });
    const result = await removeLapsedDietaryNotes(db, { now: NOW });
    expect(result.layouts).toBeGreaterThanOrEqual(1);
    const { config, sheet } = await stored(f);
    expect(config.metadata).toEqual(metadataWith(""));
    expect(sheet.payload).toEqual(metadataWith(""));
    // Nobody edited the layout: its updated time stands.
    expect(config.updatedAt.getTime()).toBe(f.updatedAt.getTime());
  });

  it("keeps the note while the event is recent, or while any linked event is still ahead", async () => {
    const recent = await layout({ events: [daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT - 1)] });
    const rebooked = await layout({ events: [daysBefore(200), new Date(NOW.getTime() + 20 * DAY_MS)] });
    await removeLapsedDietaryNotes(db, { now: NOW });
    for (const f of [recent, rebooked]) {
      const { config, sheet } = await stored(f);
      expect(config.metadata).toEqual(metadataWith(NOTE));
      expect(sheet.payload).toEqual(metadataWith(NOTE));
    }
  });

  it(`removes the note from a layout with no event ${String(DIETARY_NOTE_DAYS_WITHOUT_EVENT)} days after it last changed, not before`, async () => {
    const old = await layout({ updatedAt: daysBefore(DIETARY_NOTE_DAYS_WITHOUT_EVENT + 1) });
    const current = await layout({ updatedAt: daysBefore(30) });
    await removeLapsedDietaryNotes(db, { now: NOW });
    expect((await stored(old)).config.metadata).toEqual(metadataWith(""));
    expect((await stored(current)).config.metadata).toEqual(metadataWith(NOTE));
  });

  it("clears a legacy sheet's copy and its old public PDF address in one pass", async () => {
    // Sheets issued before PR #130 named a pre-rendered public PDF. Sheets are
    // no longer stored, so the pass redacts the copy and drops the address
    // together, with no storage step to wait on.
    const f = await layout({ events: [daysBefore(60)], pdf: true });
    expect((await stored(f)).sheet.pdfUrl).not.toBeNull();
    await removeLapsedDietaryNotes(db, { now: NOW });
    const { config, sheet } = await stored(f);
    expect(config.metadata).toEqual(metadataWith(""));
    expect(sheet.payload).toEqual(metadataWith(""));
    expect(sheet.pdfUrl).toBeNull();
  });

  it("keeps the note while an enquiry filed with the layout has a preferred date ahead", async () => {
    // A layout reused for next year's dinner (its last event long past), and
    // one enquired about more than two years out and not touched since.
    const reused = await layout({ events: [daysBefore(400)] });
    const farAhead = await layout({ updatedAt: daysBefore(DIETARY_NOTE_DAYS_WITHOUT_EVENT + 10) });
    const lapsed = await layout({ updatedAt: daysBefore(DIETARY_NOTE_DAYS_WITHOUT_EVENT + 10) });
    const enquiry = (configurationId: string, preferredDate: string) => ({
      venueId, spaceId, configurationId, name: "TEST ONLY", email: "test-only@example.test", preferredDate,
    });
    await db.insert(schema.enquiries).values([
      enquiry(reused.configId, "2031-09-12"),
      enquiry(farAhead.configId, "2031-03-20"),
      // A preferred date long gone keeps nothing.
      enquiry(lapsed.configId, "2029-01-01"),
    ]);
    const rehearsal = await removeLapsedDietaryNotes(db, { now: NOW, dryRun: true });
    await removeLapsedDietaryNotes(db, { now: NOW });
    for (const f of [reused, farAhead]) {
      const { config, sheet } = await stored(f);
      expect(config.metadata).toEqual(metadataWith(NOTE));
      expect(sheet.payload).toEqual(metadataWith(NOTE));
    }
    expect((await stored(lapsed)).config.metadata).toEqual(metadataWith(""));
    expect(rehearsal.layouts).toBeGreaterThanOrEqual(1);
  });

  async function person(role: string, personVenueId: string | null = null): Promise<string> {
    const id = randomUUID();
    await db.insert(schema.users).values({ id, email: `${id}@example.test`, name: `TEST ONLY ${role}`, role, venueId: personVenueId });
    return id;
  }

  interface BookingFixture {
    readonly endsAt: Date;
    readonly kind?: "hold" | "ink";
    readonly status?: "active" | "released";
    readonly deleted?: boolean;
  }

  /** A client's own layout, filed with an enquiry first asked for a date
   *  long gone, and the bookings made from that enquiry, each bound to its
   *  event as the Diary binds them. No event link: the events route refuses
   *  to link a client's layout (CONFIGURATION_OWNER_IS_CUSTOMER). */
  async function clientLayout(bookings: readonly BookingFixture[]) {
    const f = await layout({ ownerId: await person("client") });
    const [enquiry] = await db.insert(schema.enquiries).values({
      venueId, spaceId, configurationId: f.configId, name: "TEST ONLY", email: "test-only@example.test",
      preferredDate: daysBefore(200).toISOString().slice(0, 10),
    }).returning({ id: schema.enquiries.id });
    if (enquiry === undefined) throw new Error("enquiry fixture missing");
    for (const booking of bookings) {
      const eventId = randomUUID();
      const startsAt = new Date(booking.endsAt.getTime() - 5 * 3600_000);
      await db.insert(schema.events).values({ id: eventId, venueId, name: "TEST ONLY dinner", startsAt, endsAt: booking.endsAt });
      await db.insert(schema.bookings).values({
        venueId, spaceId, eventId, enquiryId: enquiry.id, kind: booking.kind ?? "hold", status: booking.status ?? "active",
        title: "TEST ONLY booking", startsAt, endsAt: booking.endsAt, deletedAt: booking.deleted === true ? daysBefore(1) : null,
      });
    }
    return f;
  }

  it(`removes a client layout's note ${String(DIETARY_NOTE_DAYS_AFTER_EVENT)} days after the booking made from its enquiry, not before`, async () => {
    const lapsed = await clientLayout([{ endsAt: daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT + 1) }]);
    const recent = await clientLayout([{ endsAt: daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT - 1) }]);
    // The latest live booking decides: a confirmed dinner long past, and a
    // later hold since released, is a dinner long past.
    const inkThenReleased = await clientLayout([
      { endsAt: daysBefore(40), kind: "ink" },
      { endsAt: daysBefore(10), status: "released" },
    ]);
    const rehearsal = await removeLapsedDietaryNotes(db, { now: NOW, dryRun: true });
    expect(rehearsal.layouts).toBeGreaterThanOrEqual(2);
    expect((await stored(lapsed)).config.metadata).toEqual(metadataWith(NOTE));

    await removeLapsedDietaryNotes(db, { now: NOW });
    for (const f of [lapsed, inkThenReleased]) {
      const { config, sheet } = await stored(f);
      expect(config.metadata).toEqual(metadataWith(""));
      expect(sheet.payload).toEqual(metadataWith(""));
    }
    const kept = await stored(recent);
    expect(kept.config.metadata).toEqual(metadataWith(NOTE));
    expect(kept.sheet.payload).toEqual(metadataWith(NOTE));
  });

  it("never dates a client layout by a released or deleted booking", async () => {
    // Neither became the event, so the layout has no dated event and keeps
    // the note for the 24 months after it last changed.
    const released = await clientLayout([{ endsAt: daysBefore(60), status: "released" }]);
    const deleted = await clientLayout([{ endsAt: daysBefore(60), deleted: true }]);
    await removeLapsedDietaryNotes(db, { now: NOW });
    for (const f of [released, deleted]) {
      expect((await stored(f)).config.metadata).toEqual(metadataWith(NOTE));
    }
  });

  it("keeps a linked layout's note while its event's live booking is still recent", async () => {
    // An event whose own dates lag a move: the booking says when it is.
    const f = await layout({ events: [daysBefore(200)] });
    const [link] = await db.select({ eventId: schema.eventConfigurationLinks.eventId }).from(schema.eventConfigurationLinks)
      .where(eq(schema.eventConfigurationLinks.configurationId, f.configId));
    if (link === undefined) throw new Error("link fixture missing");
    const endsAt = daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT - 5);
    await db.insert(schema.bookings).values({
      venueId, spaceId, eventId: link.eventId, kind: "hold", title: "TEST ONLY moved hold",
      startsAt: new Date(endsAt.getTime() - 5 * 3600_000), endsAt,
    });
    await removeLapsedDietaryNotes(db, { now: NOW });
    expect((await stored(f)).config.metadata).toEqual(metadataWith(NOTE));
  });

  function authorization(user: { id: string; role: string; venueId: string | null }): { authorization: string } {
    return { authorization: `Bearer ${JSON.stringify({ ...user, email: `${user.id}@example.test` })}` };
  }

  function detailsAction(note: string, before: string): Record<string, unknown> {
    return {
      id: randomUUID(), actor: { kind: "operator", ref: "test-only" }, intent: "event.details.update",
      payload: metadataWith(note), inverse: metadataWith(before), provenance: { surface: "planner" }, ts: "2031-02-27T10:00:00.000Z",
    };
  }

  it("stores no allergy note through the log's write route, and the nightly pass blanks any stored before", async () => {
    const ownerId = await person("client");
    const staffId = await person("staff", venueId);
    // Inside its retention period: the layout keeps its note, its log never does.
    const f = await layout({ ownerId });
    const owner = { id: ownerId, role: "client", venueId: null };
    const staff = { id: staffId, role: "staff", venueId };

    const saved = detailsAction("SECRET-NEW coeliac, seat 12", "SECRET-OLD shellfish");
    const placed: Record<string, unknown> = { ...detailsAction("", ""), intent: "object.place", payload: { label: "Round table" }, inverse: null };
    const post = await server.inject({
      method: "POST", url: `/configurations/${f.configId}/actions`, headers: authorization(owner),
      payload: { batchId: randomUUID(), revision: 1, actions: [saved, placed] },
    });
    expect(post.statusCode).toBe(200);
    const redacted = { instructions: { dietary: { vegetarian: 12, vegan: 0, glutenFree: 3, nutFree: 0, halal: 0, kosher: 0, otherAllergies: "", otherAllergiesRedacted: true }, accessNotes: "Side door" } };
    const [ingested] = await db.select().from(schema.actionLog).where(eq(schema.actionLog.id, String(saved["id"])));
    expect(ingested?.payload).toEqual(redacted);
    expect(ingested?.inverse).toEqual(redacted);
    const [untouched] = await db.select().from(schema.actionLog).where(eq(schema.actionLog.id, String(placed["id"])));
    expect(untouched?.payload).toEqual({ label: "Round table" });
    expect(untouched?.inverse).toBeNull();

    // Rows stored before the route redacted: the note in a payload with no
    // inverse, and in an inverse alone.
    const legacy = [randomUUID(), randomUUID()];
    const legacyRow = (id: string, payload: unknown, inverse: unknown) => ({
      id, configurationId: f.configId, batchId: randomUUID(), revision: 1, submittedBy: ownerId,
      actor: { kind: "operator", ref: "test-only" }, intent: "event.details.update", payload, inverse,
      provenance: { surface: "planner" }, recordedTs: daysBefore(3),
    });
    await db.insert(schema.actionLog).values([
      legacyRow(legacy[0] ?? "", metadataWith("SECRET-LEGACY sesame"), null),
      legacyRow(legacy[1] ?? "", metadataWith(""), metadataWith("SECRET-LEGACY nuts")),
    ]);
    const before = await db.select().from(schema.actionLog).where(inArray(schema.actionLog.id, legacy));

    const rehearsal = await removeLapsedDietaryNotes(db, { now: NOW, dryRun: true });
    expect(rehearsal.actionLog).toBeGreaterThanOrEqual(2);
    expect(await db.select().from(schema.actionLog).where(inArray(schema.actionLog.id, legacy))).toEqual(before);

    const pass = await removeLapsedDietaryNotes(db, { now: NOW });
    expect(pass.actionLog).toBeGreaterThanOrEqual(2);
    const after = await db.select().from(schema.actionLog).where(inArray(schema.actionLog.id, legacy));
    const byId = new Map(after.map((row) => [row.id, row]));
    expect(byId.get(legacy[0] ?? "")?.payload).toEqual(redacted);
    expect(byId.get(legacy[0] ?? "")?.inverse).toBeNull();
    // A note already blank is left as it was; only the one holding text is marked.
    expect(byId.get(legacy[1] ?? "")?.payload).toEqual(metadataWith(""));
    expect(byId.get(legacy[1] ?? "")?.inverse).toEqual(redacted);
    // The row stays: same order, intent, clocks and submitter.
    for (const row of before) {
      const current = byId.get(row.id);
      expect(current && { ...current, payload: null, inverse: null }).toEqual({ ...row, payload: null, inverse: null });
    }
    // The layout's own copy is inside its period and stays.
    expect((await stored(f)).config.metadata).toEqual(metadataWith(NOTE));

    // What the change history reads, as the owner and as the venue's staff.
    for (const reader of [owner, staff]) {
      const read = await server.inject({ method: "GET", url: `/configurations/${f.configId}/actions?limit=100`, headers: authorization(reader) });
      expect(read.statusCode).toBe(200);
      expect(read.body).not.toContain("SECRET-");
      expect(read.json<{ data: { entries: unknown[] } }>().data.entries).toHaveLength(4);
    }

    // A second pass changes nothing more.
    await removeLapsedDietaryNotes(db, { now: NOW });
    expect(await db.select().from(schema.actionLog).where(inArray(schema.actionLog.id, legacy))).toEqual(after);
  });

  /** A layout's pieces and every copy of their notes: the piece, its save
   *  history, an issued sheet's plan and rows, the log and a setup task. */
  async function pieceNotes(f: { configId: string }, note: string) {
    const assetId = randomUUID();
    await db.insert(schema.assetDefinitions).values({ id: assetId, name: "TEST ONLY round", category: "table", widthM: "1.8", depthM: "1.8", heightM: "0.75" });
    const [piece] = await db.insert(schema.placedObjects).values({
      configurationId: f.configId, assetDefinitionId: assetId, positionX: "1", positionY: "0", positionZ: "1",
      coordinateWriteToken: randomUUID(), metadata: { notes: note, displayLabel: "Table 5" },
    }).returning({ id: schema.placedObjects.id });
    if (piece === undefined) throw new Error("piece fixture missing");
    await db.insert(schema.configurationLayoutRevisions).values({ configurationId: f.configId, revision: 1, source: "authenticated_batch",
      payload: { objects: [{ id: piece.id, metadata: { notes: note, displayLabel: "Table 5" } }] } });
    const sheetId = randomUUID();
    await db.insert(schema.configurationSheetSnapshots).values({ id: sheetId, configurationId: f.configId, version: 2, sourceHash: "b".repeat(64),
      payload: { floorPlan: { objects: [{ objectId: piece.id, label: "Table 5", note }] },
        phases: [{ phase: "setup", zones: [{ zone: "main", rows: [{ key: "round", qty: 1, notes: note }] }] }] } });
    const logId = randomUUID();
    await db.insert(schema.actionLog).values({ id: logId, configurationId: f.configId, batchId: randomUUID(), revision: 1, submittedBy: randomUUID(),
      actor: { kind: "operator" }, intent: "object.update", provenance: { surface: "planner" }, recordedTs: daysBefore(40),
      payload: { label: "Edit note", added: [], removed: [], updated: [{ id: piece.id, before: { notes: "" }, after: { notes: note } }] },
      inverse: { label: "Edit note", added: [], removed: [], updated: [{ id: piece.id, before: { notes: note }, after: { notes: "" } }] } });
    const [pack] = await db.insert(schema.handoffPacks).values({ configId: f.configId, snapshotId: sheetId, snapshotHash: "b".repeat(64),
      sourceLabel: "TEST ONLY", summary: "TEST ONLY pack" }).returning({ id: schema.handoffPacks.id });
    if (pack === undefined) throw new Error("pack fixture missing");
    const [task] = await db.insert(schema.opsTasks).values({ handoffPackId: pack.id, kind: "setup", title: "Set 1 x Round",
      detail: `Place in Main during Setup. Notes: ${note}` }).returning({ id: schema.opsTasks.id });
    if (task === undefined) throw new Error("task fixture missing");
    return { pieceId: piece.id, sheetId, logId, taskId: task.id };
  }

  async function pieceCopies(f: { configId: string }, ids: { pieceId: string; sheetId: string; logId: string; taskId: string }) {
    const [piece] = await db.select().from(schema.placedObjects).where(eq(schema.placedObjects.id, ids.pieceId));
    const [revision] = await db.select().from(schema.configurationLayoutRevisions).where(eq(schema.configurationLayoutRevisions.configurationId, f.configId));
    const [sheet] = await db.select().from(schema.configurationSheetSnapshots).where(eq(schema.configurationSheetSnapshots.id, ids.sheetId));
    const [logged] = await db.select().from(schema.actionLog).where(eq(schema.actionLog.id, ids.logId));
    const [task] = await db.select().from(schema.opsTasks).where(eq(schema.opsTasks.id, ids.taskId));
    return { piece, revision, sheet, logged, task };
  }

  it("removes a piece's note from every copy on the layout's date, keeps its label, and records it once", async () => {
    const lapsed = await layout({ events: [daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT + 1)] });
    const recent = await layout({ events: [daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT - 1)] });
    const lapsedIds = await pieceNotes(lapsed, "SECRET-PIECE seat 4 peanut");
    const recentIds = await pieceNotes(recent, "SECRET-PIECE seat 9 sesame");
    const before = await pieceCopies(lapsed, lapsedIds);

    const rehearsal = await removeLapsedDietaryNotes(db, { now: NOW, dryRun: true });
    expect(rehearsal.pieceNotes.layouts).toBeGreaterThanOrEqual(1);
    expect(await pieceCopies(lapsed, lapsedIds)).toEqual(before);

    const pass = await removeLapsedDietaryNotes(db, { now: NOW });
    expect(pass.pieceNotes.layouts).toBeGreaterThanOrEqual(1);
    const after = await pieceCopies(lapsed, lapsedIds);
    expect(after.piece?.metadata).toEqual({ displayLabel: "Table 5" });
    expect(after.revision?.payload).toEqual({ objects: [{ id: lapsedIds.pieceId, metadata: { displayLabel: "Table 5" } }] });
    expect(after.sheet?.payload).toEqual({ floorPlan: { objects: [{ objectId: lapsedIds.pieceId, label: "Table 5" }] },
      phases: [{ phase: "setup", zones: [{ zone: "main", rows: [{ key: "round", qty: 1, notes: "" }] }] }] });
    // The version a printed copy checks against is unchanged.
    expect(after.sheet?.sourceHash).toBe("b".repeat(64));
    expect(after.task?.detail).toBe("Place in Main during Setup.");
    expect(JSON.stringify(after)).not.toContain("SECRET-PIECE");
    expect(JSON.stringify(after.logged)).toContain("notesRedacted");

    const audit = await db.select().from(schema.generalAuditLog).where(eq(schema.generalAuditLog.targetId, lapsed.configId));
    expect(audit).toHaveLength(1);
    expect(audit[0]?.action).toBe("retention.piece_notes_removed");
    expect(audit[0]?.metadata).toEqual({ pieces: 1, revisions: 1, sheets: 1, actionLog: 1, opsTasks: 1 });
    expect(JSON.stringify(audit)).not.toContain("SECRET-PIECE");

    // Inside its period, every copy stays.
    expect(JSON.stringify(await pieceCopies(recent, recentIds))).toContain("SECRET-PIECE seat 9 sesame");

    // A second pass finds nothing and records nothing more.
    await removeLapsedDietaryNotes(db, { now: NOW });
    expect(await pieceCopies(lapsed, lapsedIds)).toEqual(after);
    expect(await db.select().from(schema.generalAuditLog).where(eq(schema.generalAuditLog.targetId, lapsed.configId))).toHaveLength(1);
  });

  /** A row of a layout's log as the write route stores it. */
  function logRow(configurationId: string, action: { intent: string; payload: unknown; inverse: unknown }, tool = "planner") {
    return {
      id: randomUUID(), configurationId, batchId: randomUUID(), revision: 1, submittedBy: randomUUID(),
      actor: { kind: "operator" }, intent: action.intent, payload: action.payload, inverse: action.inverse,
      provenance: { surface: "planner", tool }, recordedTs: daysBefore(40),
    };
  }

  async function loggedRows(ids: readonly string[]) {
    return db.select().from(schema.actionLog).where(inArray(schema.actionLog.id, [...ids])).orderBy(schema.actionLog.ordinal);
  }

  async function auditRows(configurationId: string) {
    return db.select().from(schema.generalAuditLog).where(eq(schema.generalAuditLog.targetId, configurationId));
  }

  it("removes the notes of pieces deleted, placed, rearranged and restored from the log as the planner records them", async () => {
    const lapsed = await layout({ events: [daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT + 1)] });
    const recorded = recordedObjectActions("SECRET-PIECE Table 5: nut allergy");
    // The first night meets rows the old pass half did: an edit it marked
    // beside a removed piece whose note it could not reach, and a record it
    // marked above a note.
    const halfMarkedEdit = { id: "local-8", before: { notesRedacted: true }, after: { notesRedacted: true } };
    const removedPiece = { object: table("local-7", { notes: "SECRET-PIECE Table 7: vegan", label: "Table 7" }), index: 0 };
    const halfDone = logRow(lapsed.configId, {
      intent: "object.batch",
      payload: { label: "Rearrange items", added: [], removed: [removedPiece], updated: [halfMarkedEdit], selectionBefore: [], selectionAfter: [] },
      inverse: { label: "Rearrange items", added: [removedPiece], removed: [], updated: [halfMarkedEdit], selectionBefore: [], selectionAfter: [] },
    });
    const markedAbove = logRow(lapsed.configId, {
      intent: "object.update", payload: { notesRedacted: true, object: { id: "local-9", notes: "SECRET-PIECE seat 2" } }, inverse: null,
    });
    const pieceRows = [...Object.values(recorded).map((action) => logRow(lapsed.configId, action)), halfDone, markedAbove];
    // Another layout kind than the time machine's restore: its notes are not a piece's.
    const layoutRow = logRow(lapsed.configId, { intent: "layout.rename", payload: { label: "Rename layout", notes: "KEEP the layout's own notes" },
      inverse: { label: "Rename layout", notes: "" } });
    // Not a piece's note: an Event details save's accessibility notes; and an undo.
    const details = logRow(lapsed.configId, {
      intent: "event.details.update",
      payload: { instructions: { accessibility: { notes: "KEEP step-free route by the side door" } } },
      inverse: { instructions: { accessibility: { notes: "" } } },
    }, "event-details");
    const undo = logRow(lapsed.configId, { intent: "history.undo", payload: { label: "Delete 6ft Round Table" },
      inverse: { intent: "history.redo", label: "Delete 6ft Round Table" } });
    const ids = [...pieceRows, layoutRow, details, undo].map((row) => row.id);
    await db.insert(schema.actionLog).values([...pieceRows, layoutRow, details, undo]);
    const before = await loggedRows(ids);

    await removeLapsedDietaryNotes(db, { now: NOW, dryRun: true });
    expect(await loggedRows(ids)).toEqual(before);

    await removeLapsedDietaryNotes(db, { now: NOW });
    const after = await loggedRows(ids);
    expect(JSON.stringify(after)).not.toContain("SECRET-PIECE");
    const pieceIds = new Set<string>(pieceRows.map((row) => row.id));
    for (const [index, row] of after.entries()) {
      const was = before[index];
      if (!pieceIds.has(row.id)) {
        expect(row).toEqual(was);
        continue;
      }
      // Nothing else in an action changes: ids, indexes, positions, order, labels, the row itself.
      expect(withoutWhatTheRemovalTakes(row.payload)).toEqual(withoutWhatTheRemovalTakes(was?.payload));
      expect(withoutWhatTheRemovalTakes(row.inverse)).toEqual(withoutWhatTheRemovalTakes(was?.inverse));
      expect({ ...row, payload: null, inverse: null }).toEqual({ ...was, payload: null, inverse: null });
      // Each record that held a note is marked where the note was, and an
      // earlier pass's marks stay.
      expect(marks(row.payload) + marks(row.inverse)).toBe(marksAfterRemoval(was?.payload) + marksAfterRemoval(was?.inverse));
    }
    // The first row is the deleted piece's (recordedObjectActions' order).
    expect(after.find((row) => row.id === pieceRows[0]?.id)?.payload).toMatchObject({
      removed: [{ object: { id: "local-1", label: "Table 5", notesRedacted: true }, index: 0 }],
    });
    // The half-done row: the piece is marked now, the edit as the old pass left it.
    const halfDoneAfter = after.find((row) => row.id === halfDone.id);
    expect(halfDoneAfter?.payload).toMatchObject({
      removed: [{ object: { id: "local-7", label: "Table 7", notesRedacted: true }, index: 0 }], updated: [halfMarkedEdit],
    });
    expect(halfDoneAfter?.inverse).toMatchObject({ updated: [halfMarkedEdit] });
    expect(after.find((row) => row.id === markedAbove.id)?.payload).toEqual({ notesRedacted: true, object: { id: "local-9", notesRedacted: true } });
    // The Event details row keeps its accessibility notes, the other layout kind its notes.
    expect(JSON.stringify(after)).toContain("KEEP step-free route");
    expect(JSON.stringify(after)).toContain("KEEP the layout's own notes");
    // The pass's own filter no longer finds the layout.
    expect(await db.select({ id: schema.configurations.id }).from(schema.configurations)
      .where(and(eq(schema.configurations.id, lapsed.configId), pieceNotesHeld(schema.configurations.id)))).toEqual([]);
    const audit = await auditRows(lapsed.configId);
    expect(audit.map((row) => row.metadata)).toEqual([{ pieces: 0, revisions: 0, sheets: 0, actionLog: pieceRows.length, opsTasks: 0 }]);

    // A second pass writes nothing.
    await removeLapsedDietaryNotes(db, { now: NOW });
    expect(await loggedRows(ids)).toEqual(after);
    expect(await auditRows(lapsed.configId)).toEqual(audit);
  });

  it("leaves no row of a lapsed layout that its own filter finds, on generated object actions of any shape", async () => {
    const lapsed = await layout({ events: [daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT + 1)] });
    const generated = Array.from({ length: 320 }, (_, index) => ({ name: `seed ${String(index + 1)}`, ...generatedObjectAction(index + 1) }));
    // And a note as deep as the write route takes one: its own schema takes
    // these and refuses one level more.
    const deepNote = `${GENERATED_SECRET} as deep as the route takes`;
    const envelope = (payload: unknown) => ({ id: randomUUID(), actor: { kind: "operator", ref: "test-only" }, intent: "object.batch",
      payload, inverse: null, provenance: { surface: "planner" }, ts: "2031-02-27T10:00:00.000Z" });
    for (const through of ["records", "lists"] as const) {
      expect(BoundedActionSchema.safeParse(envelope(noteBelow(deepNote, DEEPEST_LEVELS, through))).success, through).toBe(true);
      expect(BoundedActionSchema.safeParse(envelope(noteBelow(deepNote, DEEPEST_LEVELS + 1, through))).success, through).toBe(false);
    }
    const deep = [
      { name: "deep through records", shape: "deep", intent: "object.batch", payload: noteBelow(deepNote, DEEPEST_LEVELS, "records"), inverse: null },
      { name: "deep through lists", shape: "deep", intent: "object.remove", payload: noteBelow(deepNote, DEEPEST_LEVELS, "lists"), inverse: null },
      { name: "deep in the inverse only", shape: "deep", intent: "object.place", payload: { label: "Place 6ft Round Table" },
        inverse: noteBelow(deepNote, DEEPEST_LEVELS, "records") },
    ] as const;
    const cases = [...generated, ...deep];
    const rows = cases.map((item) => logRow(lapsed.configId, item, item.name));
    const ids = rows.map((row) => row.id);
    const nameOf = new Map<string, string>(rows.map((row, index) => [row.id, cases[index]?.name ?? "unnamed"]));
    await db.insert(schema.actionLog).values(rows);
    const found = async () => (await db.select({ id: schema.actionLog.id }).from(schema.actionLog)
      .where(and(eq(schema.actionLog.configurationId, lapsed.configId), logHasPieceNote))).map((row) => row.id);
    const before = await loggedRows(ids);
    const holding = new Set(await found());
    // Not vacuous: the filter finds rows of every shape, each deep one, and not every row.
    for (const shape of ["planner", "flat", "tree"] as const) {
      expect(rows.some((row, index) => cases[index]?.shape === shape && holding.has(row.id)), shape).toBe(true);
    }
    expect(rows.filter((row, index) => cases[index]?.shape === "deep" && !holding.has(row.id)).map((row) => nameOf.get(row.id))).toEqual([]);
    expect(holding.size).toBeLessThan(rows.length);

    const pass = await removeLapsedPieceNotes(db, [lapsed.configId], false);
    expect(pass).toEqual({ layouts: 1, pieces: 0, revisions: 0, sheets: 0, actionLog: holding.size, opsTasks: 0 });

    // The invariant: after the pass the filter finds no row of the layout.
    expect((await found()).map((id) => nameOf.get(id))).toEqual([]);
    const after = await loggedRows(ids);
    expect(JSON.stringify(after)).not.toContain(GENERATED_SECRET);
    for (const [index, row] of after.entries()) {
      const was = before[index];
      const seed = nameOf.get(row.id) ?? "unnamed";
      if (!holding.has(row.id)) {
        expect(row, seed).toEqual(was);
        continue;
      }
      expect(withoutWhatTheRemovalTakes(row.payload), seed).toEqual(withoutWhatTheRemovalTakes(was?.payload));
      expect(withoutWhatTheRemovalTakes(row.inverse), seed).toEqual(withoutWhatTheRemovalTakes(was?.inverse));
      expect(notesHeld(row.payload) + notesHeld(row.inverse), seed).toBe(0);
      expect(marks(row.payload) + marks(row.inverse), seed).toBe(marksAfterRemoval(was?.payload) + marksAfterRemoval(was?.inverse));
    }

    // Idempotent: a second pass finds nothing and writes nothing.
    expect(await removeLapsedPieceNotes(db, [lapsed.configId], false))
      .toEqual({ layouts: 0, pieces: 0, revisions: 0, sheets: 0, actionLog: 0, opsTasks: 0 });
    expect(await loggedRows(ids)).toEqual(after);
    expect(await auditRows(lapsed.configId)).toHaveLength(1);
  });

  it("leaves no piece's note in the change history at any place, in any kind, the planner writes one", async () => {
    // The planner's side: the web app's action-log contract test holds this
    // file to what the planner really sends, one of every kind with a note on
    // every piece. Each kind that carries a note is stored here with one at
    // each of its places, through the log's write route, and the nightly pass
    // runs as on a night, over the whole database. The layout and its sheet
    // hold no allergy note, so only its change history can bring the pass to it.
    const file: unknown = JSON.parse(readFileSync(new URL("../../../web/src/__tests__/fixtures/planner-note-places.json", import.meta.url), "utf8"));
    const noted = Object.entries(PlannerNotePlacesSchema.parse(file).kinds)
      .filter(([, places]) => places.payload.length + places.inverse.length > 0);
    expect(noted.length).toBeGreaterThan(0);

    const secret = "SECRET-PLANNER-PLACES Table 5, seat 4: severe peanut allergy";
    const lapsed = await layout({ events: [daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT + 1)], allergyNote: "" });
    const staff = { id: await person("staff", venueId), role: "staff", venueId };
    const actions = noted.map(([intent, places]) => ({
      id: randomUUID(), actor: { kind: "operator", ref: "test-only" }, intent,
      payload: holdingAt(places.payload, secret) ?? {},
      inverse: holdingAt(places.inverse, secret),
      provenance: { surface: "planner" }, ts: "2031-02-27T10:00:00.000Z",
    }));
    const post = await server.inject({
      method: "POST", url: `/configurations/${lapsed.configId}/actions`, headers: authorization(staff),
      payload: { batchId: randomUUID(), revision: 1, actions },
    });
    expect(post.statusCode).toBe(200);
    const ids = actions.map((action) => action.id);
    // Stored as sent: each kind's row holds a note at every place recorded for it.
    expect(Object.fromEntries((await loggedRows(ids)).map((row) => [row.intent, occurrences(JSON.stringify([row.payload, row.inverse]), secret)])))
      .toEqual(Object.fromEntries(noted.map(([intent, places]) => [intent, places.payload.length + places.inverse.length])));
    const holding = async () => (await db.execute<{ intent: string }>(sql`select a.intent from action_log a
      where a.configuration_id = ${lapsed.configId} and position(${secret} in a::text) > 0`)).rows.map((row) => row.intent).sort();
    expect(await holding()).toEqual(noted.map(([intent]) => intent).sort());

    // The pass's own filter finds every kind that carries the note.
    const found = await db.select({ intent: schema.actionLog.intent }).from(schema.actionLog)
      .where(and(eq(schema.actionLog.configurationId, lapsed.configId), logHasPieceNote));
    expect(found.map((row) => row.intent).sort()).toEqual(noted.map(([intent]) => intent).sort());

    await removeLapsedDietaryNotes(db, { now: NOW });

    // No row of the layout holds the note anywhere, in any column, and each
    // was rewritten once.
    expect(await holding()).toEqual([]);
    expect(await loggedRows(ids)).toHaveLength(ids.length);
    const audit = (await auditRows(lapsed.configId)).filter((row) => row.action === "retention.piece_notes_removed");
    expect(audit.map((row) => row.metadata)).toEqual([{ pieces: 0, revisions: 0, sheets: 0, actionLog: noted.length, opsTasks: 0 }]);
  });

  /** Wait until `count` connections of this suite are waiting on a lock. */
  async function lockWaits(count: number): Promise<void> {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const waiting = await pool.query<{ n: number }>(
        "select count(*)::int as n from pg_stat_activity where application_name = $1 and wait_event_type = 'Lock'", [APP_NAME]);
      if ((waiting.rows[0]?.n ?? 0) >= count) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error(`fewer than ${String(count)} connections ever waited on a lock`);
  }

  it("rewrites and counts a layout's logged notes once when two passes run at once", async () => {
    const lapsed = await layout({ events: [daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT + 1)] });
    // The notes are only in the change history.
    const rows = Object.values(recordedObjectActions("SECRET-TWICE Table 5: nut allergy")).map((action) => logRow(lapsed.configId, action));
    const ids = rows.map((row) => row.id);
    await db.insert(schema.actionLog).values(rows);
    const before = await loggedRows(ids);

    // A third connection holds the rows, so both passes are under way and
    // waiting on them before either can finish: they overlap.
    const gate = await pool.connect();
    const passes: Promise<unknown>[] = [];
    try {
      await gate.query("begin");
      await gate.query("select id from action_log where configuration_id = $1 for update", [lapsed.configId]);
      const both = Promise.all([removeLapsedPieceNotes(db, [lapsed.configId], false), removeLapsedPieceNotes(db, [lapsed.configId], false)]);
      passes.push(both);
      await lockWaits(2);
      await gate.query("commit");
      const [first, second] = await both;
      expect(first.actionLog + second.actionLog).toBe(rows.length);
      expect(first.layouts + second.layouts).toBe(1);
    } finally {
      await gate.query("rollback").catch(() => undefined);
      gate.release();
      await Promise.allSettled(passes);
    }

    const audit = await auditRows(lapsed.configId);
    expect(audit.map((row) => row.metadata)).toEqual([{ pieces: 0, revisions: 0, sheets: 0, actionLog: rows.length, opsTasks: 0 }]);
    const after = await loggedRows(ids);
    expect(JSON.stringify(after)).not.toContain("SECRET-TWICE");
    for (const [index, row] of after.entries()) {
      const was = before[index];
      expect(marks(row.payload) + marks(row.inverse)).toBe(marksAfterRemoval(was?.payload) + marksAfterRemoval(was?.inverse));
    }
  });

  it("changes nothing on a dry run, and nothing more on a second pass", async () => {
    const f = await layout({ events: [daysBefore(90)] });
    const rehearsal = await removeLapsedDietaryNotes(db, { now: NOW, dryRun: true });
    expect(rehearsal.dryRun).toBe(true);
    expect(rehearsal.layouts).toBeGreaterThanOrEqual(1);
    expect((await stored(f)).config.metadata).toEqual(metadataWith(NOTE));

    await removeLapsedDietaryNotes(db, { now: NOW });
    const after = await stored(f);
    await removeLapsedDietaryNotes(db, { now: NOW });
    const again = await stored(f);
    expect(again.config.metadata).toEqual(metadataWith(""));
    expect(again.sheet).toEqual(after.sheet);
  });
});
