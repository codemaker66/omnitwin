import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { connect, createServer, type Socket } from "node:net";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { BoundedActionSchema } from "@omnitwin/types";
import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "../db/schema.js";
import { actionLogRoutes } from "../routes/action-log.js";
import { adminRoutes } from "../routes/admin.js";
import {
  DIETARY_NOTE_DAYS_AFTER_EVENT,
  DIETARY_NOTE_DAYS_WITHOUT_EVENT,
  allergyFailureSentences,
  removeLapsedDietaryNotes,
} from "../services/dietary-retention.js";
import {
  logHasPieceNote,
  PIECE_NOTE_BATCH,
  PIECE_NOTE_WRITE_CHARS,
  pieceNotesHeld,
  removeLapsedPieceNotes,
  RETENTION_LOCK_TIMEOUT_MS,
} from "../services/piece-note-retention.js";
import { sqlStateOf } from "../utils/sql-state.js";
import { describeFailure } from "../observability/failure-name.js";
import { runScheduledCleanup } from "../scripts/run-cleanup.js";
import { DIETARY_LINE, dietaryLine } from "../services/supplier-pass-lines.js";
import { readPlanDietaryFacts } from "../services/plan-dietary-facts.js";
import type { UploadObjectStore } from "../services/cleanup.js";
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

/** The one address this suite accepts, and the one the outage case's listener passes on to. */
const TEST_HOST = "127.0.0.1";
const TEST_PORT = 55477;
const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== TEST_HOST || parsed.port !== String(TEST_PORT)
    || parsed.pathname !== "/venviewer_platform_test" || parsed.search || parsed.hash) {
    throw new Error("Dietary retention tests require the explicit disposable platform database");
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = new Date("2031-03-01T12:00:00.000Z");
const NOTE = "Table 4: severe sesame allergy";
// These nights hold no uploads; the job still has to be told where objects live.
const noUploadObjects: UploadObjectStore = { remove: () => Promise.resolve(false) };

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
    expect(audit[0]?.metadata).toEqual({ pieces: 1, revisions: 1, sheets: 1, actionLog: 1, opsTasks: 1, changedLines: 0, gangways: 0 });
    expect(JSON.stringify(audit)).not.toContain("SECRET-PIECE");

    // Inside its period, every copy stays.
    expect(JSON.stringify(await pieceCopies(recent, recentIds))).toContain("SECRET-PIECE seat 9 sesame");

    // A second pass finds nothing and records nothing more.
    await removeLapsedDietaryNotes(db, { now: NOW });
    expect(await pieceCopies(lapsed, lapsedIds)).toEqual(after);
    expect(await db.select().from(schema.generalAuditLog).where(eq(schema.generalAuditLog.targetId, lapsed.configId))).toHaveLength(1);
  });

  it("finds a layout whose only words are why the venue refused one of its gangways, and takes them on the same date", async () => {
    const WHY = "SECRET-GANGWAY a wheelchair comes past table 5";
    const lapsed = await layout({ events: [daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT + 1)], allergyNote: "" });
    const recent = await layout({ events: [daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT - 1)], allergyNote: "" });
    // Nothing else about either would bring the pass to it.
    const found = () => db.select({ id: schema.configurations.id }).from(schema.configurations)
      .where(and(inArray(schema.configurations.id, [lapsed.configId, recent.configId]), pieceNotesHeld(schema.configurations.id)));
    expect(await found()).toEqual([]);
    for (const f of [lapsed, recent]) {
      await db.insert(schema.gangwayDecisions).values({
        venueId, configurationId: f.configId, snapshotId: f.sheetId, version: 1, number: 1, placeId: "gangway:zMin:table-5+wall:zMin",
        widthM: 0.7, centreX: 1, centreZ: 1, decision: "denied", note: WHY, decidedBy: randomUUID(), pressKey: randomUUID(),
      });
    }
    const decisions = async (f: { readonly configId: string }) =>
      (await db.select({ decision: schema.gangwayDecisions.decision, note: schema.gangwayDecisions.note, gone: schema.gangwayDecisions.wordsRemovedAt })
        .from(schema.gangwayDecisions).where(eq(schema.gangwayDecisions.configurationId, f.configId)))
        .map(({ gone, ...row }) => ({ ...row, gone: gone !== null }));

    await removeLapsedDietaryNotes(db, { now: NOW, dryRun: true });
    expect(await decisions(lapsed)).toEqual([{ decision: "denied", note: WHY, gone: false }]);
    await removeLapsedDietaryNotes(db, { now: NOW });
    expect(await decisions(lapsed)).toEqual([{ decision: "denied", note: null, gone: true }]);
    expect(await decisions(recent)).toEqual([{ decision: "denied", note: WHY, gone: false }]);
    const audit = await db.select().from(schema.generalAuditLog).where(eq(schema.generalAuditLog.targetId, lapsed.configId));
    expect(audit.map((row) => [row.action, row.metadata])).toEqual([["retention.piece_notes_removed",
      { pieces: 0, revisions: 0, sheets: 0, actionLog: 0, opsTasks: 0, changedLines: 0, gangways: 1 }]]);
    expect(JSON.stringify(audit)).not.toContain("SECRET-GANGWAY");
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
    expect(audit.map((row) => row.metadata)).toEqual([{ pieces: 0, revisions: 0, sheets: 0, actionLog: pieceRows.length, opsTasks: 0, changedLines: 0, gangways: 0 }]);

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
    expect(pass).toEqual({ layouts: 1, pieces: 0, revisions: 0, sheets: 0, actionLog: holding.size, opsTasks: 0, changedLines: 0, gangways: 0, failed: 0, failedStates: [] });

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
      .toEqual({ layouts: 0, pieces: 0, revisions: 0, sheets: 0, actionLog: 0, opsTasks: 0, changedLines: 0, gangways: 0, failed: 0, failedStates: [] });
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
    expect(audit.map((row) => row.metadata)).toEqual([{ pieces: 0, revisions: 0, sheets: 0, actionLog: noted.length, opsTasks: 0, changedLines: 0, gangways: 0 }]);
  });

  /** Wait until `count` connections of this suite are waiting on a lock, each in a statement that holds `words`. */
  async function lockWaits(count: number, words = ""): Promise<void> {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const waiting = await pool.query<{ n: number }>(
        "select count(*)::int as n from pg_stat_activity where application_name = $1 and wait_event_type = 'Lock' and position($2 in query) > 0", [APP_NAME, words]);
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
    expect(audit.map((row) => row.metadata)).toEqual([{ pieces: 0, revisions: 0, sheets: 0, actionLog: rows.length, opsTasks: 0, changedLines: 0, gangways: 0 }]);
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

  // -------------------------------------------------------------------------
  // A layout whose rewrite fails, and a layout read a batch at a time.
  // -------------------------------------------------------------------------

  /** Make the database itself refuse to rewrite the piece-note rows of one
   *  layout's change history, with a message that quotes the row (as a
   *  database's own message can). Returns what drops the refusal again. */
  async function refuseLoggedRewrites(configurationId: string): Promise<() => Promise<void>> {
    if (!/^[0-9a-f-]{36}$/u.test(configurationId)) throw new Error("not a layout id");
    const name = `retention_refuse_${configurationId.replaceAll("-", "_")}`;
    await pool.query(`create function ${name}() returns trigger language plpgsql as $$
      begin raise exception 'SECRET-REFUSED %', old.payload::text using errcode = 'P0001'; end $$`);
    await pool.query(`create trigger ${name} before update on action_log for each row
      when (old.configuration_id = '${configurationId}' and old.intent like 'object.%') execute function ${name}()`);
    return async () => {
      await pool.query(`drop trigger if exists ${name} on action_log`);
      await pool.query(`drop function if exists ${name}()`);
    };
  }

  /** A layout's allergy note in its change history, as an Event details save logs it. */
  async function loggedAllergyNote(f: { configId: string }, note: string): Promise<string> {
    const row = logRow(f.configId, { intent: "event.details.update", payload: metadataWith(note), inverse: metadataWith("") }, "event-details");
    await db.insert(schema.actionLog).values(row);
    return row.id;
  }

  it("lets a layout whose piece notes cannot be rewritten fail alone: the others' notes and every allergy note still go", async () => {
    const three: { f: Awaited<ReturnType<typeof layout>>; copies: Awaited<ReturnType<typeof pieceNotes>>; allergyLogId: string }[] = [];
    for (const n of [1, 2, 3]) {
      const f = await layout({ events: [daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT + n)] });
      three.push({ f, copies: await pieceNotes(f, `SECRET-LONE seat ${String(n)}`), allergyLogId: await loggedAllergyNote(f, `SECRET-LONE allergy ${String(n)}`) });
    }
    const [first, failing, last] = three;
    if (first === undefined || failing === undefined || last === undefined) throw new Error("fixtures missing");
    const before = await pieceCopies(failing.f, failing.copies);

    const drop = await refuseLoggedRewrites(failing.f.configId);
    const ran: { pass: Awaited<ReturnType<typeof removeLapsedDietaryNotes>> | null } = { pass: null };
    try {
      ran.pass = await removeLapsedDietaryNotes(db, { now: NOW });
    } finally {
      await drop();
    }
    const pass = ran.pass;
    if (pass === null) throw new Error("the pass returned nothing");

    // One layout failed, said by its SQLSTATE and nothing else.
    expect({ failed: pass.pieceNotes.failed, failedStates: pass.pieceNotes.failedStates }).toEqual({ failed: 1, failedStates: ["P0001"] });
    expect(JSON.stringify(pass)).not.toMatch(/SECRET|[0-9a-f]{8}-[0-9a-f]{4}-/u);
    // The other layouts' piece notes went; the failing layout is exactly as it was.
    for (const { f, copies } of [first, last]) {
      expect(JSON.stringify(await pieceCopies(f, copies))).not.toContain("SECRET-LONE seat");
    }
    expect(await pieceCopies(failing.f, failing.copies)).toEqual(before);
    // The allergy note went from every lapsed layout, sheet and logged change, the failing layout's included.
    for (const { f, allergyLogId } of three) {
      const { config, sheet } = await stored(f);
      expect(config.metadata).toEqual(metadataWith(""));
      expect(sheet.payload).toEqual(metadataWith(""));
      expect(JSON.stringify(await loggedRows([allergyLogId]))).not.toContain("SECRET-LONE allergy");
    }
    // Staff can find the layout: one audit row with its SQLSTATE and nothing else.
    const failedRows = (await auditRows(failing.f.configId)).filter((row) => row.action === "retention.piece_notes_failed");
    expect(failedRows.map((row) => row.metadata)).toEqual([{ sqlState: "P0001" }]);

    // The next night, with the refusal gone, the failing layout's notes go too.
    const again = await removeLapsedDietaryNotes(db, { now: NOW });
    expect(again.pieceNotes.failed).toBe(0);
    expect(JSON.stringify(await pieceCopies(failing.f, failing.copies))).not.toContain("SECRET-LONE seat");
    expect((await auditRows(failing.f.configId)).map((row) => row.action).sort())
      .toEqual(["retention.piece_notes_failed", "retention.piece_notes_removed"]);
  });

  it("ends the scheduled clean-up as a failure after every pass, logging the failing layout's SQLSTATE and nothing that names it", async () => {
    // The scheduled job runs at the real time, so these layouts lapse by the real date.
    const realDaysBefore = (days: number): Date => new Date(Date.now() - days * DAY_MS);
    const kept = await layout({ events: [realDaysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT + 2)] });
    const failing = await layout({ events: [realDaysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT + 3)] });
    const keptCopies = await pieceNotes(kept, "SECRET-NIGHT seat 1");
    await pieceNotes(failing, "SECRET-NIGHT seat 2");

    const drop = await refuseLoggedRewrites(failing.configId);
    const lines: string[] = [];
    const outcome: { failure: unknown } = { failure: null };
    try {
      await runScheduledCleanup(db, noUploadObjects, (line) => { lines.push(line); });
    } catch (error) {
      outcome.failure = error;
    } finally {
      await drop();
    }

    expect(lines).toContain("[cleanup] 1 layout(s) failed their piece-note removal (SQLSTATE P0001); the next night tries them again");
    // Every pass after the note pass still ran, and the night still failed.
    for (const later of ["remembered allergy note", "24-month", "supplier arrival", "engagement event", "web vital sample"]) {
      expect(lines.some((line) => line.includes(later)), later).toBe(true);
    }
    expect(outcome.failure).not.toBeNull();
    // Counts and the SQLSTATE only: no id, no note, no database message.
    expect(`${lines.join("\n")}\n${describeFailure(outcome.failure)}`).not.toMatch(/SECRET|[0-9a-f]{8}-[0-9a-f]{4}-/u);
    // And the work around the failing layout was done.
    expect(JSON.stringify(await pieceCopies(kept, keptCopies))).not.toContain("SECRET-NIGHT");
    expect((await stored(failing)).config.metadata).toEqual(metadataWith(""));
  });

  /** The way to the test database as a pooler gives it while the server behind it restarts: it takes connections,
   *  and closes one that asks to begin a transaction for as long as `state.refusing`. All else passes unchanged. */
  async function pooler(): Promise<{ url: string; state: { refusing: boolean; refused: number }; close: () => Promise<void> }> {
    if (target === undefined) throw new Error("Explicit test database required");
    const state = { refusing: true, refused: 0 };
    const open = new Set<Socket>();
    const listener = createServer((near) => {
      const far = connect({ host: TEST_HOST, port: TEST_PORT });
      for (const socket of [near, far]) {
        open.add(socket);
        socket.on("error", () => undefined);
        socket.on("close", () => { open.delete(socket); near.destroy(); far.destroy(); });
      }
      far.pipe(near);
      near.on("data", (chunk: Buffer) => {
        if (state.refusing && chunk.includes("begin\0")) {
          state.refused += 1;
          near.destroy();
        } else {
          far.write(chunk);
        }
      });
    });
    await new Promise<void>((resolve) => { listener.listen(0, TEST_HOST, () => { resolve(); }); });
    const address = listener.address();
    if (address === null || typeof address === "string") throw new Error("the pooler has no port");
    const url = new URL(target);
    url.port = String(address.port);
    return { url: url.href, state, close: async () => {
      for (const socket of open) socket.destroy();
      await new Promise<void>((resolve) => { listener.close(() => { resolve(); }); });
    } };
  }

  /** The scheduled job as the workflow starts it, in a process of its own: its exit code, and all it said. */
  async function nightlyJob(databaseUrl: string): Promise<{ code: number | null; said: string }> {
    const job = spawn(process.execPath, ["--import", "tsx", "src/scripts/run-cleanup.ts"], {
      cwd: fileURLToPath(new URL("../..", import.meta.url)),
      env: { PATH: process.env["PATH"], SystemRoot: process.env["SystemRoot"], DATABASE_URL: databaseUrl },
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 45_000,
    });
    const said: string[] = [];
    for (const stream of [job.stdout, job.stderr]) stream.on("data", (chunk: Buffer) => { said.push(chunk.toString("utf8")); });
    const code = await new Promise<number | null>((resolve, reject) => {
      job.on("error", reject);
      job.on("close", (exit) => { resolve(exit); });
    });
    return { code, said: said.join("") };
  }

  it("ends the scheduled job red when the database refuses every BEGIN, even if the job stops without a word, and green the night after", async () => {
    // The job runs at the real time, so these layouts lapse by the real date.
    const due: Awaited<ReturnType<typeof layout>>[] = [];
    for (const days of [1, 2, 3]) {
      due.push(await layout({ events: [new Date(Date.now() - (DIETARY_NOTE_DAYS_AFTER_EVENT + days) * DAY_MS)] }));
    }
    const through = await pooler();
    try {
      // Each refused BEGIN costs the driver one of its ten connections. With none left the job waits for one that
      // never comes, nothing else keeps its process alive, and it ends there, with no failure to log.
      const outage = await nightlyJob(through.url);
      expect({ code: outage.code, finished: outage.said.includes("[cleanup] Done") }, outage.said).toEqual({ code: 1, finished: false });
      expect(through.state.refused).toBeGreaterThan(0);
      for (const f of due) {
        const { config, sheet } = await stored(f);
        expect({ layout: config.metadata, sheet: sheet.payload }).toEqual({ layout: metadataWith(NOTE), sheet: metadataWith(NOTE) });
      }

      through.state.refusing = false;
      const night = await nightlyJob(through.url);
      expect({ code: night.code, finished: night.said.includes("[cleanup] Done") }, night.said).toEqual({ code: 0, finished: true });
      for (const f of due) {
        const { config, sheet } = await stored(f);
        expect({ layout: config.metadata, sheet: sheet.payload }).toEqual({ layout: metadataWith(""), sheet: metadataWith("") });
      }
    } finally {
      await through.close();
    }
  }, 100_000);

  /** `count` rows holding a piece's note in each of a layout's tables (pieces,
   *  saved revisions, issued sheets, logged changes, setup tasks), and, first
   *  in their order, one revision and one sheet the filter finds and the
   *  rewriter leaves as they are. */
  async function manyPieceNotes(f: { configId: string; sheetId: string }, count: number, note: string): Promise<void> {
    const assetId = randomUUID();
    await db.insert(schema.assetDefinitions).values({ id: assetId, name: "TEST ONLY round", category: "table", widthM: "1.8", depthM: "1.8", heightM: "0.75" });
    const pieces = await db.insert(schema.placedObjects).values(Array.from({ length: count }, (_, n) => ({
      configurationId: f.configId, assetDefinitionId: assetId, positionX: String(n), positionY: "0", positionZ: "1",
      coordinateWriteToken: randomUUID(), metadata: { notes: `${note} ${String(n)}`, displayLabel: `Table ${String(n)}` },
    }))).returning({ id: schema.placedObjects.id });
    const objects = pieces.map((piece, n) => ({ id: piece.id, metadata: { notes: `${note} ${String(n)}`, displayLabel: `Table ${String(n)}` } }));
    await db.insert(schema.configurationLayoutRevisions).values([
      { configurationId: f.configId, revision: 1, source: "authenticated_batch", payload: { objects: { metadata: { notes: "STUCK" } } } },
      ...Array.from({ length: count }, (_, n) => ({ configurationId: f.configId, revision: n + 2, source: "authenticated_batch", payload: { objects } })),
    ]);
    await db.insert(schema.configurationSheetSnapshots).values([
      { configurationId: f.configId, version: 2, sourceHash: "d".repeat(64), payload: { floorPlan: { objects: [{ objectId: "", label: "Table", note: "" }] } } },
      ...Array.from({ length: count }, (_, n) => ({ configurationId: f.configId, version: n + 3, sourceHash: "c".repeat(64),
        payload: { floorPlan: { objects: [{ objectId: pieces[n]?.id ?? "", label: `Table ${String(n)}`, note: `${note} ${String(n)}` }] } } })),
    ]);
    await db.insert(schema.actionLog).values(Array.from({ length: count }, (_, n) => logRow(f.configId, recordedObjectActions(`${note} ${String(n)}`).deleted)));
    const [pack] = await db.insert(schema.handoffPacks).values({ configId: f.configId, snapshotId: f.sheetId, snapshotHash: "a".repeat(64),
      sourceLabel: "TEST ONLY", summary: "TEST ONLY pack" }).returning({ id: schema.handoffPacks.id });
    if (pack === undefined) throw new Error("pack fixture missing");
    await db.insert(schema.opsTasks).values(Array.from({ length: count }, (_, n) => ({ handoffPackId: pack.id, kind: "setup", title: `Set table ${String(n)}`,
      detail: `Place in Main during Setup. Notes: ${note} ${String(n)}` })));
  }

  /** Everything a layout holds in the pass's tables, as stored. */
  async function layoutRows(configurationId: string) {
    const packs = db.select({ id: schema.handoffPacks.id }).from(schema.handoffPacks).where(eq(schema.handoffPacks.configId, configurationId));
    return {
      pieces: await db.select().from(schema.placedObjects).where(eq(schema.placedObjects.configurationId, configurationId)),
      revisions: await db.select().from(schema.configurationLayoutRevisions).where(eq(schema.configurationLayoutRevisions.configurationId, configurationId)),
      sheets: await db.select().from(schema.configurationSheetSnapshots).where(eq(schema.configurationSheetSnapshots.configurationId, configurationId)),
      logged: await db.select().from(schema.actionLog).where(eq(schema.actionLog.configurationId, configurationId)),
      tasks: await db.select().from(schema.opsTasks).where(inArray(schema.opsTasks.handoffPackId, packs)),
    };
  }

  const PASS_TABLES = new Set(["placed_objects", "configuration_layout_revisions", "configuration_sheet_snapshots", "action_log", "ops_tasks"]);

  /** What a watched pool saw on the pass's tables: each select, with the rows
   *  the driver handed back, and each update, with the rows and the length of
   *  the JSON text it carried when it carried them as one. */
  interface Seen {
    readonly reads: { table: string; rows: number }[];
    readonly writes: { table: string; rows: number; chars: number }[];
    /** When present, each update as it was sent. */
    readonly sent?: { text: string; params: readonly unknown[] }[];
  }

  /** A pool that records what reaches the driver for the pass's tables: the
   *  bounds measured where the rows arrive. It stops a pass that keeps
   *  reading (a cursor that does not move): a pass here makes some dozens of
   *  reads of these tables. A statement `refuse` picks fails at the driver,
   *  as a statement past its timeout does, with SQLSTATE 57014 and a message
   *  that quotes a note. */
  function watchedPool(seen: Seen, refuse?: (text: string, params: readonly unknown[]) => boolean): Pool {
    if (target === undefined) throw new Error("Explicit test database required");
    const watched = new Pool({ connectionString: target, application_name: APP_NAME, max: 2,
      options: "-c statement_timeout=10000 -c lock_timeout=8000" });
    watched.on("connect", (client) => {
      const query: unknown = Reflect.get(client, "query");
      if (typeof query !== "function") throw new Error("no query method");
      Object.defineProperty(client, "query", {
        value: (...args: unknown[]): unknown => {
          const config = args[0];
          const text = typeof config === "string" ? config
            : typeof config === "object" && config !== null && "text" in config && typeof config.text === "string" ? config.text : "";
          const second = args[1];
          const params: readonly unknown[] = Array.isArray(second) ? second : [];
          if (refuse?.(text, params) === true) {
            return Promise.reject(Object.assign(new Error("canceling statement due to statement timeout: SECRET-REFUSED"), { code: "57014" }));
          }
          const answer: unknown = Reflect.apply(query, client, args);
          const written = /^(?:with changed as \()?update "([a-z_]+)"/u.exec(text)?.[1];
          const carried = params[0];
          if (written !== undefined && PASS_TABLES.has(written)) {
            const rowsCarried: unknown = typeof carried === "string" && carried.startsWith("[") ? JSON.parse(carried) : null;
            seen.writes.push({ table: written, rows: Array.isArray(rowsCarried) ? rowsCarried.length : 1,
              chars: typeof carried === "string" ? carried.length : 0 });
            seen.sent?.push({ text, params });
          }
          const table = /^select .*? from "([a-z_]+)"/su.exec(text)?.[1];
          if (table === undefined || !PASS_TABLES.has(table) || !(answer instanceof Promise)) return answer;
          return answer.then((result: unknown) => {
            const rows: readonly unknown[] = typeof result === "object" && result !== null && "rows" in result && Array.isArray(result.rows) ? result.rows : [];
            seen.reads.push({ table, rows: rows.length });
            if (seen.reads.length > 200) throw new Error("the pass kept reading");
            return result;
          });
        },
      });
    });
    return watched;
  }

  it("reads a large layout a batch at a time at the night's own settings, writes each batch back in one statement, and counts and records it as an unbatched pass does", async () => {
    // The night runs with these; the case below runs at them.
    expect({ PIECE_NOTE_BATCH, PIECE_NOTE_WRITE_CHARS, RETENTION_LOCK_TIMEOUT_MS })
      .toEqual({ PIECE_NOTE_BATCH: 25, PIECE_NOTE_WRITE_CHARS: 2_000_000, RETENTION_LOCK_TIMEOUT_MS: 5000 });
    // More than two batches of rows in every table, the last one part-full.
    const BATCH = 25;
    const ROWS = 2 * BATCH + 3;
    const big = await layout({ events: [daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT + 1)] });
    const twin = await layout({ events: [daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT + 1)] });
    await manyPieceNotes(big, ROWS, "SECRET-BULK");
    await manyPieceNotes(twin, ROWS, "SECRET-BULK");

    const seen: Seen = { reads: [], writes: [] };
    const watched = watchedPool(seen);
    const results: Record<string, unknown> = {};
    try {
      const through = drizzle(watched, { schema });
      results["rehearsal"] = await removeLapsedPieceNotes(through, [big.configId], true);
      results["pass"] = await removeLapsedPieceNotes(through, [big.configId], false);
    } finally {
      await watched.end();
    }
    results["unbatched"] = await removeLapsedPieceNotes(db, [twin.configId], false, { batch: 10_000 });

    // No read of the pass's tables handed back more than a batch, and full batches were read.
    expect(seen.reads.filter((read) => read.rows > BATCH)).toEqual([]);
    expect(Math.max(...seen.reads.map((read) => read.rows))).toBe(BATCH);
    // Each table's three batches written back in three statements, not one a row.
    const writes = (table: string): number => seen.writes.filter((write) => write.table === table).length;
    expect(["action_log", "configuration_layout_revisions", "configuration_sheet_snapshots", "ops_tasks"].map((table) => [table, writes(table)]))
      .toEqual([["action_log", 3], ["configuration_layout_revisions", 3], ["configuration_sheet_snapshots", 3], ["ops_tasks", 3]]);
    // The rehearsal, the batched pass and the unbatched one agree.
    const all = { layouts: 1, pieces: ROWS, revisions: ROWS, sheets: ROWS, actionLog: ROWS, opsTasks: ROWS, changedLines: 0, gangways: 0, failed: 0, failedStates: [] };
    expect(results).toEqual({ rehearsal: all, pass: all, unbatched: all });
    const audit = async (configurationId: string) => (await auditRows(configurationId)).map((row) => [row.action, row.metadata]);
    expect(await audit(big.configId)).toEqual(await audit(twin.configId));
    expect(await audit(big.configId)).toEqual([["retention.piece_notes_removed", { pieces: ROWS, revisions: ROWS, sheets: ROWS, actionLog: ROWS, opsTasks: ROWS, changedLines: 0, gangways: 0 }]]);
    // Everything went; the two rows the rewriter leaves are as they were.
    const left = JSON.stringify(await layoutRows(big.configId));
    expect(left).not.toContain("SECRET-BULK");
    expect(left).toContain("STUCK");
  });

  it("writes a batch's heavy rows back in a few statements, each within the write's text, and a larger row alone", async () => {
    const WRITE = 50_000;
    const f = await layout({ events: [daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT + 1)] });
    const padding = (n: number): string => "x".repeat(n);
    const piece = (note: string) => ({ object: { id: "local-1", label: "Table 5", notes: note }, index: 0 });
    // Seven logged changes of some 20 kB each, the fourth some 120 kB; five
    // revisions and five sheets of some 20 kB each: one batch in each table.
    await db.insert(schema.actionLog).values(Array.from({ length: 7 }, (_, n) => logRow(f.configId, { intent: "object.remove",
      payload: { label: "Delete item", removed: [piece(`SECRET-HEAVY ${String(n)}`)], padding: padding(n === 3 ? 120_000 : 20_000) },
      inverse: { label: "Delete item", added: [piece(`SECRET-HEAVY ${String(n)}`)] } })));
    await db.insert(schema.configurationLayoutRevisions).values(Array.from({ length: 5 }, (_, n) => ({ configurationId: f.configId, revision: n + 1,
      source: "authenticated_batch", payload: { objects: [{ id: randomUUID(), metadata: { notes: `SECRET-HEAVY ${String(n)}`, padding: padding(20_000) } }] } })));
    await db.insert(schema.configurationSheetSnapshots).values(Array.from({ length: 5 }, (_, n) => ({ configurationId: f.configId, version: n + 2,
      sourceHash: "e".repeat(64), payload: { floorPlan: { objects: [{ objectId: "", label: "Table", note: `SECRET-HEAVY ${String(n)}`, padding: padding(20_000) }] } } })));

    const seen: Seen = { reads: [], writes: [] };
    const watched = watchedPool(seen);
    try {
      const pass = await removeLapsedPieceNotes(drizzle(watched, { schema }), [f.configId], false, { writeChars: WRITE });
      expect(pass).toEqual({ layouts: 1, pieces: 0, revisions: 5, sheets: 5, actionLog: 7, opsTasks: 0, changedLines: 0, gangways: 0, failed: 0, failedStates: [] });
    } finally {
      await watched.end();
    }

    // Each write stayed within its text, or carried one row alone; two rows went together where they fitted.
    expect(seen.writes.filter((write) => write.chars > WRITE && write.rows > 1)).toEqual([]);
    const shape = (table: string): number[] => seen.writes.filter((write) => write.table === table).map((write) => write.rows);
    expect({ log: shape("action_log"), revisions: shape("configuration_layout_revisions"), sheets: shape("configuration_sheet_snapshots") })
      .toEqual({ log: [2, 1, 1, 2, 1], revisions: [2, 2, 1], sheets: [2, 2, 1] });
    expect(JSON.stringify(await layoutRows(f.configId))).not.toContain("SECRET-HEAVY");
  });

  it("rewrites and counts a large layout's logged notes once when two batched passes run at once", async () => {
    const BATCH = 25;
    const lapsed = await layout({ events: [daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT + 1)] });
    const rows = Array.from({ length: 2 * BATCH + 3 }, (_, n) => logRow(lapsed.configId, recordedObjectActions(`SECRET-TWICE-BIG ${String(n)}`).deleted));
    await db.insert(schema.actionLog).values(rows);
    const ids = rows.map((row) => row.id);

    const seen: Seen = { reads: [], writes: [] };
    const watched = watchedPool(seen);
    const through = drizzle(watched, { schema });
    // A third connection holds the rows, so both passes are under way and
    // waiting on them before either can finish: they overlap.
    const gate = await pool.connect();
    const passes: Promise<unknown>[] = [];
    try {
      await gate.query("begin");
      await gate.query("select id from action_log where configuration_id = $1 for update", [lapsed.configId]);
      const both = Promise.all([
        removeLapsedPieceNotes(through, [lapsed.configId], false, { batch: BATCH }),
        removeLapsedPieceNotes(through, [lapsed.configId], false, { batch: BATCH }),
      ]);
      passes.push(both);
      await lockWaits(2);
      await gate.query("commit");
      const [first, second] = await both;
      expect(first.actionLog + second.actionLog).toBe(rows.length);
      expect(first.layouts + second.layouts).toBe(1);
      expect(first.failed + second.failed).toBe(0);
    } finally {
      await gate.query("rollback").catch(() => undefined);
      gate.release();
      await Promise.allSettled(passes);
      await watched.end();
    }

    expect(seen.reads.filter((read) => read.table === "action_log" && read.rows > BATCH)).toEqual([]);
    expect(Math.max(...seen.reads.filter((read) => read.table === "action_log").map((read) => read.rows))).toBe(BATCH);
    expect((await auditRows(lapsed.configId)).map((row) => row.metadata))
      .toEqual([{ pieces: 0, revisions: 0, sheets: 0, actionLog: rows.length, opsTasks: 0, changedLines: 0, gangways: 0 }]);
    expect(JSON.stringify(await loggedRows(ids))).not.toContain("SECRET-TWICE-BIG");
  });

  it("goes on past a locked batch whose rows another writer changed meanwhile, to the noted rows beyond it", async () => {
    const f = await layout({ events: [daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT + 1)] });
    const rows = Array.from({ length: 30 }, (_, n) => logRow(f.configId, recordedObjectActions(`SECRET-MEANWHILE ${String(n)}`).deleted));
    await db.insert(schema.actionLog).values(rows);
    const ids = rows.map((row) => row.id);
    const gate = await pool.connect();
    const passes: Promise<unknown>[] = [];
    try {
      await gate.query("begin");
      // The first batch's rows, held, so the pass waits on them in its first locked read.
      const firstBatch = await gate.query<{ id: string }>(
        "select id from action_log where configuration_id = $1 order by ordinal limit 25 for update", [f.configId]);
      const pass = removeLapsedPieceNotes(db, [f.configId], false, { batch: 25 });
      passes.push(pass);
      await lockWaits(1);
      // Meanwhile another writer takes the notes out of those rows.
      await gate.query(`update action_log set payload = '{"label": "cleared"}'::jsonb, inverse = null where id = any($1::uuid[])`,
        [firstBatch.rows.map((row) => row.id)]);
      await gate.query("commit");
      // PostgreSQL passes over the changed rows and fills the batch from the five beyond them.
      expect(await pass).toMatchObject({ layouts: 1, actionLog: 5, failed: 0 });
    } finally {
      await gate.query("rollback").catch(() => undefined);
      gate.release();
      await Promise.allSettled(passes);
    }
    const after = await loggedRows(ids);
    expect(JSON.stringify(after)).not.toContain("SECRET-MEANWHILE");
    expect(after.slice(0, 25).map((row) => row.payload)).toEqual(Array.from({ length: 25 }, () => ({ label: "cleared" })));
  });

  it("keeps what another writer changed in a logged row while the pass waited for it", async () => {
    const f = await layout({ events: [daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT + 1)] });
    const row = logRow(f.configId, recordedObjectActions("SECRET-KEPT seat 1").deleted);
    await db.insert(schema.actionLog).values(row);
    const gate = await pool.connect();
    const passes: Promise<unknown>[] = [];
    try {
      await gate.query("begin");
      await gate.query("select id from action_log where id = $1 for update", [row.id]);
      const pass = removeLapsedPieceNotes(db, [f.configId], false);
      passes.push(pass);
      await lockWaits(1);
      // The other writer changes the row while the pass waits, and commits.
      await gate.query(`update action_log set payload = payload || '{"keptBy": "another writer"}'::jsonb where id = $1`, [row.id]);
      await gate.query("commit");
      expect(await pass).toMatchObject({ actionLog: 1, failed: 0 });
    } finally {
      await gate.query("rollback").catch(() => undefined);
      gate.release();
      await Promise.allSettled(passes);
    }
    // The pass read the row as the other writer left it: the note went, the change stayed.
    const [after] = await loggedRows([row.id]);
    expect(JSON.stringify(after)).not.toContain("SECRET-KEPT");
    expect(after?.payload).toMatchObject({ keptBy: "another writer" });
  });

  it("removes the guests' allergy note before the piece notes: a piece-note row another writer holds finds it gone already", async () => {
    const f = await layout({ events: [daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT + 1)] });
    const copies = await pieceNotes(f, "SECRET-FIRST seat 4");
    const allergyLogId = await loggedAllergyNote(f, "SECRET-FIRST allergy");
    const gate = await pool.connect();
    const passes: Promise<unknown>[] = [];
    try {
      await gate.query("begin");
      await gate.query("select id from action_log where id = $1 for update", [copies.logId]);
      const pass = removeLapsedDietaryNotes(db, { now: NOW });
      passes.push(pass);
      // The piece notes wait on the held row; the allergy note is gone already.
      await lockWaits(1);
      const { config, sheet } = await stored(f);
      expect(config.metadata).toEqual(metadataWith(""));
      expect(sheet.payload).toEqual(metadataWith(""));
      expect(JSON.stringify(await loggedRows([allergyLogId]))).not.toContain("SECRET-FIRST allergy");
      await gate.query("commit");
      expect((await pass).pieceNotes.failed).toBe(0);
    } finally {
      await gate.query("rollback").catch(() => undefined);
      gate.release();
      await Promise.allSettled(passes);
    }
    expect(JSON.stringify(await pieceCopies(f, copies))).not.toContain("SECRET-FIRST");
  });

  it("takes a layout's logged rows before its pieces: a piece another writer holds finds the log taken already", async () => {
    const f = await layout({ events: [daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT + 1)] });
    const copies = await pieceNotes(f, "SECRET-ORDER seat 2");
    const gate = await pool.connect();
    const probe = await pool.connect();
    const passes: Promise<unknown>[] = [];
    try {
      await gate.query("begin");
      await gate.query("select id from placed_objects where id = $1 for update", [copies.pieceId]);
      const pass = removeLapsedPieceNotes(db, [f.configId], false);
      passes.push(pass);
      await lockWaits(1);
      // While the pass waits on the piece, its logged row is held already.
      await probe.query("begin");
      const taken = await probe.query("select id from action_log where id = $1 for update nowait", [copies.logId])
        .then(() => "free", (error: unknown) => sqlStateOf(error));
      await probe.query("rollback");
      expect(taken).toBe("55P03");
      await gate.query("commit");
      expect(await pass).toMatchObject({ pieces: 1, actionLog: 1, failed: 0 });
    } finally {
      await gate.query("rollback").catch(() => undefined);
      await probe.query("rollback").catch(() => undefined);
      gate.release();
      probe.release();
      await Promise.allSettled(passes);
    }
  });

  it("fails a layout whose row another writer holds past the lock timeout, and goes on to the next", async () => {
    const held = await layout({ events: [daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT + 1)] });
    const next = await layout({ events: [daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT + 1)] });
    const heldCopies = await pieceNotes(held, "SECRET-HELD seat 1");
    const nextCopies = await pieceNotes(next, "SECRET-HELD seat 2");
    const before = await pieceCopies(held, heldCopies);
    const gate = await pool.connect();
    let release: ReturnType<typeof setTimeout> | undefined;
    try {
      await gate.query("begin");
      await gate.query("select id from action_log where id = $1 for update", [heldCopies.logId]);
      // A pass that waited for the row would have it after three seconds.
      release = setTimeout(() => { void gate.query("commit").catch(() => undefined); }, 3000);
      const pass = await removeLapsedPieceNotes(db, [held.configId, next.configId], false, { lockTimeoutMs: 200 });
      expect({ layouts: pass.layouts, failed: pass.failed, failedStates: pass.failedStates }).toEqual({ layouts: 1, failed: 1, failedStates: ["55P03"] });
    } finally {
      clearTimeout(release);
      await gate.query("rollback").catch(() => undefined);
      gate.release();
    }
    expect(await pieceCopies(held, heldCopies)).toEqual(before);
    expect(JSON.stringify(await pieceCopies(next, nextCopies))).not.toContain("SECRET-HELD");
    expect((await auditRows(held.configId)).map((row) => [row.action, row.metadata])).toEqual([["retention.piece_notes_failed", { sqlState: "55P03" }]]);
  });

  /** Make the database refuse to update the rows of `table` that `when`
   *  picks, with a message that quotes the row. Returns what drops the
   *  refusal again. */
  async function refuseUpdates(table: "configurations" | "configuration_sheet_snapshots" | "action_log" | "supplier_coordination_pack_items", when: string): Promise<() => Promise<void>> {
    const name = `retention_refuse_${randomUUID().replaceAll("-", "_")}`;
    await pool.query(`create function ${name}() returns trigger language plpgsql as $$
      begin raise exception 'SECRET-REFUSED %', old::text using errcode = 'P0001'; end $$`);
    await pool.query(`create trigger ${name} before update on ${table} for each row when (${when}) execute function ${name}()`);
    return async () => {
      await pool.query(`drop trigger if exists ${name} on ${table}`);
      await pool.query(`drop function if exists ${name}()`);
    };
  }

  /** Clear what a case left due, as the next night does, and say what it found. */
  async function nextNight(): Promise<Awaited<ReturnType<typeof removeLapsedDietaryNotes>>> {
    return await removeLapsedDietaryNotes(db, { now: NOW });
  }

  // The piece notes' pass counts on the layout's own row that words were taken out, in the transaction that takes them
  // (a save from a copy read before must be able to tell). So when it is that row the database refuses, the layout's
  // piece notes wait a night with its allergy note; refused in a sheet or a logged change, they go as ever.
  it("keeps only the refused copy of one layout's allergy note, says which, and removes the rest; its piece notes wait only when its own row is refused", async () => {
    for (const refused of ["layouts", "sheets", "logged changes"] as const) {
      const f = await layout({ events: [daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT + 1)] });
      const beside = await layout({ events: [daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT + 1)] });
      const copies = await pieceNotes(f, `SECRET-ONE-REFUSED ${refused} seat`);
      const allergyLogId = await loggedAllergyNote(f, `SECRET-ONE-REFUSED ${refused} allergy`);
      /** How many of the layout's copies still hold its piece note. */
      const noted = async (): Promise<number> => Object.values(await pieceCopies(f, copies)).filter((copy) => JSON.stringify(copy).includes(`SECRET-ONE-REFUSED ${refused} seat`)).length;
      const notedBefore = await noted();
      expect(notedBefore, refused).toBe(5);
      for (const id of [f.configId, f.sheetId, allergyLogId]) if (!/^[0-9a-f-]{36}$/u.test(id)) throw new Error("not an id");
      /** A night on which the database refuses that copy. */
      const refusedNight = async (): Promise<Awaited<ReturnType<typeof removeLapsedDietaryNotes>>> => {
        const drop = refused === "layouts" ? await refuseUpdates("configurations", `old.id = '${f.configId}'`)
          : refused === "sheets" ? await refuseUpdates("configuration_sheet_snapshots", `old.id = '${f.sheetId}'`)
            : await refuseUpdates("action_log", `old.id = '${allergyLogId}'`);
        try {
          return await removeLapsedDietaryNotes(db, { now: NOW });
        } finally {
          await drop();
        }
      };
      const result = await refusedNight();
      // The pass goes on; its result names the copy and the SQLSTATE, and nothing more. The logged changes go
      // in one statement for every layout, so no layout is counted there.
      expect(result.allergyFailures, refused).toEqual([refused === "logged changes"
        ? { copy: "actionLog", layouts: null, failedStates: ["P0001"] }
        : { copy: refused, layouts: 1, failedStates: ["P0001"] }]);
      expect(JSON.stringify(result), refused).not.toMatch(/SECRET/u);
      expect(result.pieceNotes, refused).toMatchObject(refused === "layouts" ? { failed: 1, failedStates: ["P0001"] } : { failed: 0, failedStates: [] });
      // The refused copy keeps its note; the other two copies went, and the layout beside it lost its note in
      // every copy that night.
      const { config, sheet } = await stored(f);
      const logged = JSON.stringify(await loggedRows([allergyLogId]));
      expect({
        layout: JSON.stringify(config.metadata).includes(NOTE),
        sheet: JSON.stringify(sheet.payload).includes(NOTE),
        loggedChange: logged.includes(`SECRET-ONE-REFUSED ${refused} allergy`),
      }, refused).toEqual({ layout: refused === "layouts", sheet: refused === "sheets", loggedChange: refused === "logged changes" });
      const near = await stored(beside);
      expect({ layout: near.config.metadata, sheet: near.sheet.payload }, refused).toEqual({ layout: metadataWith(""), sheet: metadataWith("") });
      // Every piece note went, or, with the layout's own row refused, every one is still there: none is taken uncounted.
      expect(await noted(), refused).toBe(refused === "layouts" ? notedBefore : 0);
      // The audit log names the layout and the copy, and nothing more.
      expect((await auditRows(f.configId)).filter((row) => row.action === "retention.allergy_note_failed").map((row) => row.metadata), refused)
        .toEqual(refused === "logged changes" ? [] : [{ copy: refused, sqlState: "P0001" }]);
      expect((await auditRows(f.configId)).filter((row) => row.action === "retention.piece_notes_failed").map((row) => row.metadata), refused)
        .toEqual(refused === "layouts" ? [{ sqlState: "P0001" }] : []);
      // Refused again the next night, when every other copy is blank, it is counted again and not kept in silence.
      const again = await refusedNight();
      expect(again.allergyFailures, refused).toEqual(result.allergyFailures);
      expect(again.pieceNotes, refused).toMatchObject({ failed: refused === "layouts" ? 1 : 0 });
      // The night after clears it, and the piece notes that waited.
      expect(await nextNight(), refused).toMatchObject({ allergyFailures: [], pieceNotes: { failed: 0, failedStates: [] } });
      expect(JSON.stringify(await pieceCopies(f, copies)), refused).not.toContain("SECRET-ONE-REFUSED");
      expect(JSON.stringify(await stored(f)) + JSON.stringify(await loggedRows([allergyLogId])), refused).not.toContain("SECRET-ONE-REFUSED");
    }
  }, 30_000);

  /** Three lapsed layouts with the guests' allergy note on the layout and its sheet; the middle one's `row`
   *  held FOR NO KEY UPDATE, as an update holds it, while the pass runs with a 200 ms lock timeout. */
  async function withMiddleHeld(row: "layout" | "sheet") {
    const three: Awaited<ReturnType<typeof layout>>[] = [];
    for (let n = 0; n < 3; n += 1) three.push(await layout({ events: [daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT + 1)] }));
    const [first, held, last] = three;
    if (first === undefined || held === undefined || last === undefined) throw new Error("fixtures missing");
    // What a night would remove, counted without a lock.
    const due = await removeLapsedDietaryNotes(db, { now: NOW, dryRun: true });
    const gate = await pool.connect();
    let release: ReturnType<typeof setTimeout> | undefined;
    const ran: { result: Awaited<ReturnType<typeof removeLapsedDietaryNotes>> | null } = { result: null };
    try {
      await gate.query("begin");
      await gate.query(row === "layout" ? "select id from configurations where id = $1 for no key update"
        : "select id from configuration_sheet_snapshots where id = $1 for no key update", [row === "layout" ? held.configId : held.sheetId]);
      // A statement that waited for the row would have it after three seconds.
      release = setTimeout(() => { void gate.query("commit").catch(() => undefined); }, 3000);
      ran.result = await removeLapsedDietaryNotes(db, { now: NOW, lockTimeoutMs: 200 });
    } finally {
      clearTimeout(release);
      await gate.query("rollback").catch(() => undefined);
      gate.release();
    }
    if (ran.result === null) throw new Error("the pass returned nothing");
    return { first, held, last, due, result: ran.result };
  }

  it("keeps only the held layout's own allergy note when its row is held past the lock timeout, and clears the layouts beside it", async () => {
    const { first, held, last, due, result } = await withMiddleHeld("layout");
    // The layouts' statement failed whole, then ran one layout at a time: only the held one failed.
    expect(result.allergyFailures).toEqual([{ copy: "layouts", layouts: 1, failedStates: ["55P03"] }]);
    // The counts add up: everything due but the held layout's own copy.
    expect({ layouts: result.layouts, sheets: result.sheets }).toEqual({ layouts: due.layouts - 1, sheets: due.sheets });
    for (const one of [first, last]) expect((await stored(one)).config.metadata).toEqual(metadataWith(""));
    expect((await stored(held)).config.metadata).toEqual(metadataWith(NOTE));
    for (const one of [first, held, last]) expect((await stored(one)).sheet.payload).toEqual(metadataWith(""));
    // The piece notes' pass takes each layout's row as an update does, so it waits for the held one too, and
    // that layout fails there as well: one row for each failure, and nothing else.
    expect(result.pieceNotes).toMatchObject({ failed: 1, failedStates: ["55P03"] });
    const recorded = (await auditRows(held.configId)).map((row) => [row.action, row.metadata]);
    expect(recorded).toHaveLength(2);
    expect(recorded).toEqual(expect.arrayContaining([
      ["retention.allergy_note_failed", { copy: "layouts", sqlState: "55P03" }],
      ["retention.piece_notes_failed", { sqlState: "55P03" }],
    ]));
    // The next night clears it.
    expect(await nextNight()).toMatchObject({ allergyFailures: [], pieceNotes: { failed: 0 } });
    expect((await stored(held)).config.metadata).toEqual(metadataWith(""));
  }, 30_000);

  it("keeps only the held sheet's allergy note when it is held past the lock timeout, and clears the sheets beside it", async () => {
    const { first, held, last, due, result } = await withMiddleHeld("sheet");
    expect(result.allergyFailures).toEqual([{ copy: "sheets", layouts: 1, failedStates: ["55P03"] }]);
    expect({ layouts: result.layouts, sheets: result.sheets }).toEqual({ layouts: due.layouts, sheets: due.sheets - 1 });
    for (const one of [first, last]) expect((await stored(one)).sheet.payload).toEqual(metadataWith(""));
    expect((await stored(held)).sheet.payload).toEqual(metadataWith(NOTE));
    for (const one of [first, held, last]) expect((await stored(one)).config.metadata).toEqual(metadataWith(""));
    expect((await auditRows(held.configId)).map((row) => [row.action, row.metadata]))
      .toEqual([["retention.allergy_note_failed", { copy: "sheets", sqlState: "55P03" }]]);
    expect((await nextNight()).allergyFailures).toEqual([]);
    expect((await stored(held)).sheet.payload).toEqual(metadataWith(""));
  }, 30_000);

  it("says, when an allergy copy and a layout's piece notes both fail in one night, both failures and the counts, in the job's log and in the clean-up's answer", async () => {
    // The scheduled job and the route run at the real time, so these layouts lapse by the real date.
    const realDaysBefore = (days: number): Date => new Date(Date.now() - days * DAY_MS);
    const kept = await layout({ events: [realDaysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT + 2)] });
    const failing = await layout({ events: [realDaysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT + 3)] });
    await pieceNotes(failing, "SECRET-BOTH seat 2");
    if (!/^[0-9a-f-]{36}$/u.test(kept.configId)) throw new Error("not an id");
    const dropAllergy = await refuseUpdates("configurations", `old.id = '${kept.configId}'`);
    const dropPieces = await refuseLoggedRewrites(failing.configId);
    const app = Fastify();
    await app.register(adminRoutes, { db, prefix: "/admin" });
    await app.ready();
    const lines: string[] = [];
    const night: { failure: unknown } = { failure: null };
    const answered: { status: number; message: string; data: unknown } = { status: 0, message: "", data: null };
    try {
      await runScheduledCleanup(db, noUploadObjects, (line) => { lines.push(line); }).catch((error: unknown) => { night.failure = error; });
      const res = await app.inject({ method: "POST", url: "/admin/cleanup", headers: { authorization: `Bearer ${JSON.stringify({
        id: randomUUID(), email: "admin@example.test", role: "admin", platformRole: "admin", venueId: null })}` } });
      answered.status = res.statusCode;
      // A clean-up that fails answers without data; the lines below then say what is missing.
      const body = res.json<{ data?: { message: string } }>();
      answered.message = body.data?.message ?? "";
      answered.data = body.data;
    } finally {
      await dropPieces();
      await dropAllergy();
      await app.close();
    }
    const kept1 = "1 layout(s) kept their allergy note (SQLSTATE P0001); the next night tries them again";
    const failed1 = "1 layout(s) failed their piece-note removal (SQLSTATE P0001); the next night tries them again";
    // The job's log: the usual count lines, both sentences, and the job ends red.
    expect(lines.some((line) => line.startsWith("[cleanup] Removed the allergy note from "))).toBe(true);
    expect(lines.some((line) => line.startsWith("[cleanup] Removed the notes on single pieces from "))).toBe(true);
    expect(lines).toContain(`[cleanup] ${kept1}`);
    expect(lines).toContain(`[cleanup] ${failed1}`);
    expect(night.failure).not.toBeNull();
    // The clean-up's answer: 200, both sentences, and the passes behind them ran.
    expect(answered.status).toBe(200);
    expect(answered.message).toContain(`; ${kept1};`);
    expect(answered.message).toContain(`; ${failed1};`);
    expect(answered.message).toContain("remembered note(s) unused for the agreed period");
    expect(answered.data).toMatchObject({ dietaryNotes: { allergyFailures: [{ copy: "layouts", layouts: 1, failedStates: ["P0001"] }],
      pieceNotes: { failed: 1, failedStates: ["P0001"] } } });
    // Counts, the kind of copy and SQLSTATEs only.
    expect(`${lines.join("\n")}\n${describeFailure(night.failure)}\n${answered.message}`).not.toMatch(/SECRET|[0-9a-f]{8}-[0-9a-f]{4}-/u);
    // One audit row a night for each: the layout's kept copy, and the layout whose piece notes failed.
    expect((await auditRows(kept.configId)).filter((row) => row.action === "retention.allergy_note_failed").map((row) => row.metadata))
      .toEqual([{ copy: "layouts", sqlState: "P0001" }, { copy: "layouts", sqlState: "P0001" }]);
    expect((await auditRows(failing.configId)).filter((row) => row.action === "retention.piece_notes_failed").map((row) => row.metadata))
      .toEqual([{ sqlState: "P0001" }, { sqlState: "P0001" }]);
    // The next night, by the real date, clears both.
    await removeLapsedDietaryNotes(db);
    expect((await stored(kept)).config.metadata).toEqual(metadataWith(""));
  }, 60_000);

  it("says only the layouts that held the note when one cause stops every layout's allergy statement", async () => {
    await nextNight();
    const noted = await layout({ events: [daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT + 1)] });
    const piecesOnly = await layout({ events: [daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT + 1)] });
    await pieceNotes(piecesOnly, "SECRET-ONE-CAUSE seat 1");
    await db.update(schema.configurations).set({ metadata: metadataWith("") }).where(eq(schema.configurations.id, piecesOnly.configId));
    const gate = await pool.connect();
    const ran: { result: Awaited<ReturnType<typeof removeLapsedDietaryNotes>> | null } = { result: null };
    try {
      await gate.query("begin");
      // As building an index holds the table: every layout's statement waits for it, whatever the layout holds.
      await gate.query("lock table configurations in share mode");
      ran.result = await removeLapsedDietaryNotes(db, { now: NOW, lockTimeoutMs: 200 });
    } finally {
      await gate.query("rollback").catch(() => undefined);
      gate.release();
    }
    expect(ran.result?.allergyFailures).toEqual([{ copy: "layouts", layouts: 1, failedStates: ["55P03"] }]);
    const recorded = async (id: string) => (await auditRows(id)).filter((row) => row.action === "retention.allergy_note_failed").map((row) => row.metadata);
    expect(await recorded(noted.configId)).toEqual([{ copy: "layouts", sqlState: "55P03" }]);
    expect(await recorded(piecesOnly.configId)).toEqual([]);
    expect((await nextNight()).allergyFailures).toEqual([]);
  });

  it("says on a dry run which allergy copy could not be counted, and writes nothing for it, not even its failure row", async () => {
    await nextNight();
    const f = await layout({ events: [daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT + 1)] });
    const watched = watchedPool({ reads: [], writes: [] }, (text) => text.startsWith("select") && text.includes('"configurations"."id" in ('));
    try {
      const rehearsal = await removeLapsedDietaryNotes(drizzle(watched, { schema }), { now: NOW, dryRun: true });
      expect(rehearsal).toMatchObject({ dryRun: true, layouts: 0, sheets: 1, allergyFailures: [{ copy: "layouts", layouts: 1, failedStates: ["57014"] }] });
      expect(JSON.stringify(rehearsal)).not.toContain("SECRET");
    } finally {
      await watched.end();
    }
    expect((await stored(f)).config.metadata).toEqual(metadataWith(NOTE));
    expect(await auditRows(f.configId)).toEqual([]);
    expect((await nextNight()).allergyFailures).toEqual([]);
  });

  it("has the allergy note off every layout nobody holds before it waits for a piece note, when the first try failed", async () => {
    await nextNight();
    const held = await layout({ events: [daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT + 1)] });
    const beside = await layout({ events: [daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT + 1)] });
    const copies = await pieceNotes(beside, "SECRET-SECOND-TRY seat 1");
    // Two holders, so the logged row can be let go while the layout's row stays held: the piece notes' pass
    // takes each layout's row as an update does, and the lapsed layouts come in no set order, so it may reach
    // the held layout before or after the one beside it. Held until the pass has returned, the held layout
    // fails there either way.
    const layoutGate = await pool.connect();
    const logGate = await pool.connect();
    const passes: Promise<unknown>[] = [];
    try {
      await layoutGate.query("begin");
      await layoutGate.query("select id from configurations where id = $1 for no key update", [held.configId]);
      await logGate.query("begin");
      await logGate.query("select id from action_log where id = $1 for update", [copies.logId]);
      const pass = removeLapsedDietaryNotes(db, { now: NOW, lockTimeoutMs: 1000 });
      passes.push(pass);
      // The layouts' statement waits for the held one, then that layout alone; after that a piece note is waited for.
      await lockWaits(1, 'from "action_log"');
      const near = await stored(beside);
      expect({ layout: near.config.metadata, sheet: near.sheet.payload }).toEqual({ layout: metadataWith(""), sheet: metadataWith("") });
      await logGate.query("commit");
      expect(await pass).toMatchObject({ allergyFailures: [{ copy: "layouts", layouts: 1, failedStates: ["55P03"] }],
        pieceNotes: { failed: 1, failedStates: ["55P03"] } });
    } finally {
      await logGate.query("rollback").catch(() => undefined);
      logGate.release();
      await layoutGate.query("rollback").catch(() => undefined);
      layoutGate.release();
      await Promise.allSettled(passes);
    }
    expect(await nextNight()).toMatchObject({ allergyFailures: [], pieceNotes: { failed: 0 } });
    expect((await stored(held)).config.metadata).toEqual(metadataWith(""));
    expect(JSON.stringify(await pieceCopies(beside, copies))).not.toContain("SECRET-SECOND-TRY");
    // Three one-second lock timeouts are waited out here (the layouts' statement, the held layout alone, and the
    // held layout's row in the piece notes' pass) beside two more nights: little room in the default ten seconds.
  }, 30_000);

  it("rewrites and counts a layout's revisions and sheets once when two passes first meet at its saved revisions", async () => {
    // No noted logged row or piece: the two passes meet first at the saved revisions.
    const f = await layout({ events: [daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT + 1)] });
    const objects = [{ id: randomUUID(), metadata: { notes: "SECRET-WRITES-MEET seat 1", displayLabel: "Table 1" } }];
    await db.insert(schema.configurationLayoutRevisions).values(Array.from({ length: 3 }, (_, n) => ({ configurationId: f.configId, revision: n + 1,
      source: "authenticated_batch", payload: { objects } })));
    await db.insert(schema.configurationSheetSnapshots).values(Array.from({ length: 3 }, (_, n) => ({ configurationId: f.configId, version: n + 2,
      sourceHash: "f".repeat(64), payload: { floorPlan: { objects: [{ objectId: "", label: "Table 1", note: "SECRET-WRITES-MEET seat 1" }] } } })));
    const gate = await pool.connect();
    const passes: Promise<unknown>[] = [];
    try {
      await gate.query("begin");
      await gate.query("select id from configuration_layout_revisions where configuration_id = $1 for update", [f.configId]);
      const both = Promise.all([removeLapsedPieceNotes(db, [f.configId], false), removeLapsedPieceNotes(db, [f.configId], false)]);
      passes.push(both);
      // Both wait to read the revisions, which a real run locks as it reads them.
      await lockWaits(2);
      await gate.query("commit");
      const [first, second] = await both;
      expect({ revisions: first.revisions + second.revisions, sheets: first.sheets + second.sheets, layouts: first.layouts + second.layouts,
        failed: first.failed + second.failed }).toEqual({ revisions: 3, sheets: 3, layouts: 1, failed: 0 });
    } finally {
      await gate.query("rollback").catch(() => undefined);
      gate.release();
      await Promise.allSettled(passes);
    }
    expect((await auditRows(f.configId)).map((row) => row.metadata)).toEqual([{ pieces: 0, revisions: 3, sheets: 3, actionLog: 0, opsTasks: 0, changedLines: 0, gangways: 0 }]);
    expect(JSON.stringify(await layoutRows(f.configId))).not.toContain("SECRET-WRITES-MEET");
  });

  it("keeps a sheet's allergy note blank when another run blanks it between this pass's read of the sheet and its write", async () => {
    const f = await layout({ events: [daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT + 1)] });
    // One sheet holding both notes, as a sheet issued from a layout that holds both.
    const sheetId = randomUUID();
    await db.insert(schema.configurationSheetSnapshots).values({ id: sheetId, configurationId: f.configId, version: 9, sourceHash: "c".repeat(64),
      payload: { ...metadataWith("SECRET-PUT-BACK allergy"), floorPlan: { objects: [{ objectId: "x", label: "Table 5", note: "SECRET-PUT-BACK seat 5" }] } } });
    const otherRun = `update configuration_sheet_snapshots set payload = jsonb_set(payload, '{instructions,dietary,otherAllergies}', '""'::jsonb)
      where id = $1`;
    // The other run's statement goes the moment this pass's first read of the sheets is answered, before the
    // pass has the answer; the pass goes on when it is done, or after a second when it waits for the pass.
    const reader = new Pool({ connectionString: target, application_name: APP_NAME, max: 2,
      options: "-c statement_timeout=10000 -c lock_timeout=8000" });
    const meanwhile: { it: Promise<unknown> | null } = { it: null };
    reader.on("connect", (client) => {
      const query: unknown = Reflect.get(client, "query");
      if (typeof query !== "function") throw new Error("no query method");
      Object.defineProperty(client, "query", {
        value: (...args: unknown[]): unknown => {
          const answer: unknown = Reflect.apply(query, client, args);
          const config = args[0];
          const text = typeof config === "object" && config !== null && "text" in config && typeof config.text === "string" ? config.text : "";
          if (!/^select .*? from "configuration_sheet_snapshots"/su.test(text) || meanwhile.it !== null || !(answer instanceof Promise)) return answer;
          return answer.then(async (result: unknown) => {
            meanwhile.it = pool.query(otherRun, [sheetId]);
            await Promise.race([meanwhile.it, new Promise((resolve) => { setTimeout(resolve, 1000); })]);
            return result;
          });
        },
      });
    });
    const ran: { pass: unknown } = { pass: null };
    try {
      ran.pass = await removeLapsedPieceNotes(drizzle(reader, { schema }), [f.configId], false);
      await meanwhile.it;
    } finally {
      await meanwhile.it?.catch(() => undefined);
      await reader.end();
    }
    // Both runs did their part: neither note is on the sheet.
    const [sheet] = await db.select().from(schema.configurationSheetSnapshots).where(eq(schema.configurationSheetSnapshots.id, sheetId));
    expect(JSON.stringify(sheet?.payload)).not.toContain("SECRET-PUT-BACK");
    expect(ran.pass).toMatchObject({ sheets: 1, failed: 0 });
  });

  it("writes a layout's saved revisions back touching no more blocks beside twice as many other layouts' saved revisions", async () => {
    const f = await layout({ events: [daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT + 1)] });
    const room = (note: string | null) => ({ objects: Array.from({ length: 500 }, (_, n) => ({ id: randomUUID(), assetDefinitionId: randomUUID(),
      positionX: String(n), positionY: "0", positionZ: "1", metadata: { displayLabel: `Table ${String(n)}`, clothed: true, ...(note !== null && n === 250 ? { notes: note } : {}) } })) });
    await db.insert(schema.configurationLayoutRevisions).values(Array.from({ length: 5 }, (_, n) => ({ configurationId: f.configId, revision: n + 1,
      source: "authenticated_batch", payload: room("SECRET-COST seat 250") })));
    // The statement that writes them back, as the pass sends it.
    const seen: Seen = { reads: [], writes: [], sent: [] };
    const watched = watchedPool(seen);
    try {
      expect(await removeLapsedPieceNotes(drizzle(watched, { schema }), [f.configId], false)).toMatchObject({ revisions: 5, failed: 0 });
    } finally {
      await watched.end();
    }
    const write = seen.sent?.find((one) => one.text.includes('update "configuration_layout_revisions"'));
    if (write === undefined) throw new Error("no write of the revisions was sent");
    /** The blocks the write touches, run again and rolled back. */
    const blocks = async (): Promise<number> => {
      const client = await pool.connect();
      try {
        await client.query("begin");
        const explained = await client.query<{ "QUERY PLAN": unknown }>(`explain (analyze, buffers, format json) ${write.text}`, [...write.params]);
        const plan: unknown = explained.rows[0]?.["QUERY PLAN"];
        const top: unknown = Array.isArray(plan) && typeof plan[0] === "object" && plan[0] !== null && "Plan" in plan[0] ? plan[0].Plan : null;
        if (typeof top !== "object" || top === null || !("Shared Hit Blocks" in top) || !("Shared Read Blocks" in top)) throw new Error("no buffers in the plan");
        return Number(top["Shared Hit Blocks"]) + Number(top["Shared Read Blocks"]);
      } finally {
        await client.query("rollback").catch(() => undefined);
        client.release();
      }
    };
    // Saved revisions of a full room in another layout, none holding a note: three hundred, then three hundred
    // more. Both measurements stand beside enough rows that the tables' indexes have the same depth, however
    // many rows the cases before this one left.
    const other = await layout({ events: [daysBefore(5)] });
    const moreRevisions = async (first: number): Promise<void> => {
      await pool.query(`insert into configuration_layout_revisions (configuration_id, revision, source, payload)
        select $1, g, 'authenticated_batch', $2::jsonb from generate_series($3::int, $3::int + 299) g`, [other.configId, JSON.stringify(room(null)), first]);
    };
    await moreRevisions(1);
    const besideThreeHundred = await blocks();
    await moreRevisions(301);
    const besideSixHundred = await blocks();
    // Reading another layout's revision would mean unpacking it: some blocks each, a thousand or more for three hundred.
    expect(besideSixHundred - besideThreeHundred,
      `blocks the write touches beside 300 other saved revisions: ${String(besideThreeHundred)}; beside 600: ${String(besideSixHundred)}`)
      .toBeLessThan(100);
  }, 60_000);

  it("fails a layout whose own row another writer holds FOR UPDATE past the lock timeout, and cleans the layout beside it", async () => {
    const held = await layout({ events: [daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT + 1)] });
    const next = await layout({ events: [daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT + 1)] });
    const heldCopies = await pieceNotes(held, "SECRET-LAYOUT-HELD seat 1");
    const nextCopies = await pieceNotes(next, "SECRET-LAYOUT-HELD seat 2");
    const before = await pieceCopies(held, heldCopies);
    const gate = await pool.connect();
    let release: ReturnType<typeof setTimeout> | undefined;
    const ran: { pass: Awaited<ReturnType<typeof removeLapsedPieceNotes>> | null } = { pass: null };
    try {
      await gate.query("begin");
      // As an approval, an erasure or a guest plan's save holds it.
      await gate.query("select id from configurations where id = $1 for update", [held.configId]);
      // A pass that waited for the layout would have it after three seconds.
      release = setTimeout(() => { void gate.query("commit").catch(() => undefined); }, 3000);
      ran.pass = await removeLapsedPieceNotes(db, [held.configId, next.configId], false, { lockTimeoutMs: 200 });
    } finally {
      clearTimeout(release);
      await gate.query("rollback").catch(() => undefined);
      gate.release();
    }
    expect({ layouts: ran.pass?.layouts, failed: ran.pass?.failed, failedStates: ran.pass?.failedStates })
      .toEqual({ layouts: 1, failed: 1, failedStates: ["55P03"] });
    expect(await pieceCopies(held, heldCopies)).toEqual(before);
    expect(JSON.stringify(await pieceCopies(next, nextCopies))).not.toContain("SECRET-LAYOUT-HELD");
    // The next night clears the held one.
    expect(await removeLapsedPieceNotes(db, [held.configId], false)).toMatchObject({ layouts: 1, failed: 0 });
  });

  it("rewrites and counts a layout's setup tasks once when two passes first meet at them", async () => {
    // No noted logged row, piece, revision or sheet: the two passes meet first where they write the tasks back.
    const f = await layout({ events: [daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT + 1)] });
    const [pack] = await db.insert(schema.handoffPacks).values({ configId: f.configId, snapshotId: f.sheetId, snapshotHash: "a".repeat(64),
      sourceLabel: "TEST ONLY", summary: "TEST ONLY pack" }).returning({ id: schema.handoffPacks.id });
    if (pack === undefined) throw new Error("pack fixture missing");
    await db.insert(schema.opsTasks).values(Array.from({ length: 3 }, (_, n) => ({ handoffPackId: pack.id, kind: "setup", title: `Set table ${String(n)}`,
      detail: `Place in Main during Setup. Notes: SECRET-TASKS-MEET ${String(n)}` })));
    const gate = await pool.connect();
    const passes: Promise<unknown>[] = [];
    try {
      await gate.query("begin");
      await gate.query("select id from ops_tasks where handoff_pack_id = $1 for update", [pack.id]);
      const both = Promise.all([removeLapsedPieceNotes(db, [f.configId], false), removeLapsedPieceNotes(db, [f.configId], false)]);
      passes.push(both);
      // Both have read the tasks, which are read without a lock, and wait to write them back.
      await lockWaits(2);
      await gate.query("commit");
      const [first, second] = await both;
      expect({ opsTasks: first.opsTasks + second.opsTasks, layouts: first.layouts + second.layouts, failed: first.failed + second.failed })
        .toEqual({ opsTasks: 3, layouts: 1, failed: 0 });
    } finally {
      await gate.query("rollback").catch(() => undefined);
      gate.release();
      await Promise.allSettled(passes);
    }
    expect((await auditRows(f.configId)).map((row) => row.metadata)).toEqual([{ pieces: 0, revisions: 0, sheets: 0, actionLog: 0, opsTasks: 3, changedLines: 0, gangways: 0 }]);
    expect(JSON.stringify(await layoutRows(f.configId))).not.toContain("SECRET-TASKS-MEET");
  });

  it("counts a layout on a dry run while another writer holds its rows, and waits for none of them", async () => {
    const f = await layout({ events: [daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT + 1)] });
    const copies = await pieceNotes(f, "SECRET-DRY-HELD seat 1");
    const gate = await pool.connect();
    const dry: { pass: Promise<unknown> | null } = { pass: null };
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await gate.query("begin");
      // The layout and every row that holds the note, as writers hold them.
      await gate.query("select id from configurations where id = $1 for update", [f.configId]);
      await gate.query("select id from placed_objects where id = $1 for update", [copies.pieceId]);
      await gate.query("select id from configuration_layout_revisions where configuration_id = $1 for update", [f.configId]);
      await gate.query("select id from configuration_sheet_snapshots where id = $1 for update", [copies.sheetId]);
      await gate.query("select id from action_log where id = $1 for update", [copies.logId]);
      await gate.query("select id from ops_tasks where id = $1 for update", [copies.taskId]);
      dry.pass = removeLapsedPieceNotes(db, [f.configId], true);
      const counted = await Promise.race([dry.pass, new Promise((resolve) => { timer = setTimeout(() => { resolve("it waited"); }, 3000); })]);
      expect(counted).toEqual({ layouts: 1, pieces: 1, revisions: 1, sheets: 1, actionLog: 1, opsTasks: 1, changedLines: 0, gangways: 0, failed: 0, failedStates: [] });
    } finally {
      clearTimeout(timer);
      await gate.query("rollback").catch(() => undefined);
      gate.release();
      await Promise.allSettled(dry.pass === null ? [] : [dry.pass]);
    }
    // It wrote nothing either; the next night removes them.
    expect(JSON.stringify(await pieceCopies(f, copies))).toContain("SECRET-DRY-HELD");
    expect(await removeLapsedPieceNotes(db, [f.configId], false)).toMatchObject({ layouts: 1, failed: 0 });
  });

  /** Three lapsed layouts, each with a piece's note in every copy. */
  async function threeWithPieceNotes(note: string) {
    const three: { f: Awaited<ReturnType<typeof layout>>; copies: Awaited<ReturnType<typeof pieceNotes>> }[] = [];
    for (const n of [1, 2, 3]) {
      const f = await layout({ events: [daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT + 1)] });
      three.push({ f, copies: await pieceNotes(f, `${note} seat ${String(n)}`) });
    }
    const [first, failing, last] = three;
    if (first === undefined || failing === undefined || last === undefined) throw new Error("fixtures missing");
    return { first, failing, last };
  }

  it("counts a layout that fails on a dry run, and writes nothing for it, not even its failure row", async () => {
    const { first, failing, last } = await threeWithPieceNotes("SECRET-DRY");
    const before = [await pieceCopies(first.f, first.copies), await pieceCopies(failing.f, failing.copies), await pieceCopies(last.f, last.copies)];
    const seen: Seen = { reads: [], writes: [] };
    const watched = watchedPool(seen, (text, params) => text.includes('from "action_log"') && params.includes(failing.f.configId));
    try {
      const rehearsal = await removeLapsedPieceNotes(drizzle(watched, { schema }), [first.f.configId, failing.f.configId, last.f.configId], true);
      expect(rehearsal).toMatchObject({ layouts: 2, actionLog: 2, pieces: 2, failed: 1, failedStates: ["57014"] });
      expect(JSON.stringify(rehearsal)).not.toContain("SECRET");
    } finally {
      await watched.end();
    }
    expect(seen.writes).toEqual([]);
    expect([await pieceCopies(first.f, first.copies), await pieceCopies(failing.f, failing.copies), await pieceCopies(last.f, last.copies)])
      .toEqual(before);
    for (const { f } of [first, failing, last]) expect(await auditRows(f.configId)).toEqual([]);
  });

  /** Make the database refuse to write one layout's failure row. Returns what
   *  drops the refusal again. */
  async function refuseFailureRow(configurationId: string): Promise<() => Promise<void>> {
    if (!/^[0-9a-f-]{36}$/u.test(configurationId)) throw new Error("not a layout id");
    const name = `retention_refuse_row_${configurationId.replaceAll("-", "_")}`;
    await pool.query(`create function ${name}() returns trigger language plpgsql as $$
      begin raise exception 'refused' using errcode = 'P0002'; end $$`);
    await pool.query(`create trigger ${name} before insert on general_audit_log for each row
      when (new.target_id = '${configurationId}' and new.action = 'retention.piece_notes_failed') execute function ${name}()`);
    return async () => {
      await pool.query(`drop trigger if exists ${name} on general_audit_log`);
      await pool.query(`drop function if exists ${name}()`);
    };
  }

  it("still finishes, and still counts a failing layout, when its failure row cannot be written either", async () => {
    const { first, failing, last } = await threeWithPieceNotes("SECRET-UNRECORDED");
    const before = await pieceCopies(failing.f, failing.copies);
    const dropRewrites = await refuseLoggedRewrites(failing.f.configId);
    const dropRow = await refuseFailureRow(failing.f.configId);
    const ran: { pass: Awaited<ReturnType<typeof removeLapsedPieceNotes>> | null } = { pass: null };
    try {
      ran.pass = await removeLapsedPieceNotes(db, [first.f.configId, failing.f.configId, last.f.configId], false);
    } finally {
      await dropRow();
      await dropRewrites();
    }
    expect(ran.pass).toMatchObject({ layouts: 2, failed: 1, failedStates: ["P0001"] });
    for (const { f, copies } of [first, last]) expect(JSON.stringify(await pieceCopies(f, copies))).not.toContain("SECRET-UNRECORDED");
    expect(await pieceCopies(failing.f, failing.copies)).toEqual(before);
    expect(await auditRows(failing.f.configId)).toEqual([]);
  });

  // -------------------------------------------------------------------------
  // A caterer's pass made from the layout: it holds no word of a note, and
  // stops saying that there are notes when its own sheet has none left.
  // -------------------------------------------------------------------------

  const ROW = "12 vegetarian \u00b7 3 gluten free\nOne guest can be in more than one of these.";
  const COUNTED = `${ROW}\nThese numbers may not be everything: ask the office about allergies before you order.`;
  const NOTED = `${ROW}\nThe venue has written notes besides the numbers, and they can be about allergies.\n`
    + "These numbers may not be everything: ask the office about the notes and any allergies before you order.";
  const NONE = "Nothing is filled in under dietary needs in the approved plan. That does not mean there are none.\nAsk the office about allergies before you order.";

  /** The layout's sheet compiled, and a pass made from it with its dietary
   *  line as a caterer reads it (or, `asked`, as one from before the counts). */
  async function catererPass(f: { sheetId: string; configId: string }, options: { status?: string; asked?: boolean } = {}) {
    const [compiled] = await db.insert(schema.handoffPacks).values({ configId: f.configId, snapshotId: f.sheetId, snapshotHash: "b".repeat(64),
      sourceLabel: "TEST ONLY", summary: "TEST ONLY pack" }).onConflictDoUpdate({ target: [schema.handoffPacks.snapshotId, schema.handoffPacks.version], set: { summary: "TEST ONLY pack" } })
      .returning({ id: schema.handoffPacks.id });
    if (compiled === undefined) throw new Error("handoff fixture missing");
    const facts = await readPlanDietaryFacts(db, compiled.id);
    if (facts === null) throw new Error("the sheet's counts cannot be read");
    const [pass] = await db.insert(schema.supplierCoordinationPacks).values({ venueId, handoffPackId: compiled.id, title: "Riverbank Catering",
      status: options.status ?? "issued", sourceSnapshotHash: "b".repeat(64), sourceDigest: "c".repeat(64), sourceLabel: "TEST ONLY" })
      .returning({ id: schema.supplierCoordinationPacks.id });
    if (pass === undefined) throw new Error("pass fixture missing");
    const { title, detail, sourceRef } = options.asked === true ? DIETARY_LINE : dietaryLine(facts);
    const [line] = await db.insert(schema.supplierCoordinationPackItems).values([
      { packId: pass.id, kind: "handoff_instruction", title, detail, sourceRef, sortOrder: 0 },
      { packId: pass.id, kind: "requirement", title: "The kitchen's part", detail: "Come to the side door.", sourceRef: "snapshot", sortOrder: 1 },
    ]).returning({ id: schema.supplierCoordinationPackItems.id });
    if (line === undefined) throw new Error("line fixture missing");
    const read = async () => {
      const [row] = await db.select().from(schema.supplierCoordinationPackItems).where(eq(schema.supplierCoordinationPackItems.id, line.id));
      return { detail: row?.detail, sourceRef: row?.sourceRef };
    };
    return { lineId: line.id, read, written: { detail, sourceRef } };
  }
  /** A sheet of the layout's with a planner's note on one table, beside the counts. */
  async function sheetWithTableNote(f: { configId: string }, allergyNote: string): Promise<{ configId: string; sheetId: string }> {
    const [sheet] = await db.insert(schema.configurationSheetSnapshots).values({ configurationId: f.configId, version: 5, sourceHash: "e".repeat(64),
      payload: { ...metadataWith(allergyNote), floorPlan: { objects: [{ category: "table", label: "Table 5", note: "SECRET-TABLE coeliac" }] } } })
      .returning({ id: schema.configurationSheetSnapshots.id });
    if (sheet === undefined) throw new Error("sheet fixture missing");
    return { configId: f.configId, sheetId: sheet.id };
  }
  const lapsedDay = (): Date => daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT + 1);

  it("takes the word of the notes off every pass made from a layout when its notes go, a replaced or withdrawn one too, and leaves the counts", async () => {
    await nextNight();
    const lapsed = await layout({ events: [lapsedDay()] });
    const passes = [await catererPass(lapsed), await catererPass(lapsed, { status: "revoked" }), await catererPass(lapsed, { status: "expired" })];
    const recent = await catererPass(await layout({ events: [daysBefore(DIETARY_NOTE_DAYS_AFTER_EVENT - 1)] }));
    for (const pass of [...passes, recent]) expect((await pass.read()).detail).toBe(NOTED);

    const rehearsal = await removeLapsedDietaryNotes(db, { now: NOW, dryRun: true });
    expect(rehearsal.passes).toBe(3);
    for (const pass of passes) expect(await pass.read()).toEqual(pass.written);

    expect((await removeLapsedDietaryNotes(db, { now: NOW })).passes).toBe(3);
    for (const pass of passes) {
      const left = await pass.read();
      expect(left.detail).toBe(COUNTED);
      // As a pass made from the sheet today would say it, so nobody is told that it moved.
      expect(left.sourceRef).toMatch(/^plan\.dietary\.counts#[0-9a-f]{16}$/u);
    }
    expect(await recent.read()).toEqual(recent.written);
    // The other lines of a pass are not this rule's.
    const others = await db.select({ detail: schema.supplierCoordinationPackItems.detail }).from(schema.supplierCoordinationPackItems)
      .where(eq(schema.supplierCoordinationPackItems.title, "The kitchen's part"));
    expect(new Set(others.map((row) => row.detail))).toEqual(new Set(["Come to the side door."]));
    expect((await removeLapsedDietaryNotes(db, { now: NOW })).passes).toBe(0);
  });

  it("does the same for a note on a table alone, once the sheet has lost it", async () => {
    await nextNight();
    const f = await layout({ events: [lapsedDay()], allergyNote: "" });
    const pass = await catererPass(await sheetWithTableNote(f, ""));
    expect((await pass.read()).detail).toBe(NOTED);
    expect((await removeLapsedDietaryNotes(db, { now: NOW })).passes).toBe(1);
    expect((await pass.read()).detail).toBe(COUNTED);
  });

  it("takes a line that only asks off its word where neither the sheet nor the event's details are left with a need", async () => {
    await nextNight();
    const noteAlone = { instructions: { dietary: { vegetarian: 0, vegan: 0, glutenFree: 0, nutFree: 0, halal: 0, kosher: 0, otherAllergies: NOTE } } };
    const sheetWithNoteAlone = async (): Promise<Awaited<ReturnType<typeof layout>>> => {
      const f = await layout({ events: [lapsedDay()] });
      await db.update(schema.configurationSheetSnapshots).set({ payload: noteAlone }).where(eq(schema.configurationSheetSnapshots.id, f.sheetId));
      return f;
    };
    const notesAlone = await sheetWithNoteAlone();
    await db.update(schema.configurations).set({ metadata: noteAlone }).where(eq(schema.configurations.id, notesAlone.configId));
    const alone = await catererPass(notesAlone, { asked: true });
    const counted = await catererPass(await layout({ events: [lapsedDay()] }), { asked: true });
    // Counted in the event's details alone, which nobody has approved.
    const inDetails = await catererPass(await sheetWithNoteAlone(), { asked: true });
    // Counted on the approved sheet alone: somebody has taken the needs out of the details since.
    const takenOut = await layout({ events: [lapsedDay()] });
    await db.update(schema.configurations).set({ metadata: noteAlone }).where(eq(schema.configurations.id, takenOut.configId));
    const onSheet = await catererPass(takenOut, { asked: true });
    expect((await removeLapsedDietaryNotes(db, { now: NOW, dryRun: true })).passes).toBe(1);
    expect((await removeLapsedDietaryNotes(db, { now: NOW })).passes).toBe(1);
    // It never gave a number, and does not read as one that did.
    expect(await alone.read()).toEqual({ detail: NONE, sourceRef: "plan.dietary.nothing_left" });
    for (const pass of [counted, inDetails, onSheet]) expect(await pass.read()).toEqual(pass.written);
  });

  it("finds a pass whose line a night has missed, though no note of the layout is left", async () => {
    await nextNight();
    const f = await layout({ events: [lapsedDay()] });
    const pass = await catererPass(f);
    await db.update(schema.configurations).set({ metadata: metadataWith("") }).where(eq(schema.configurations.id, f.configId));
    await db.update(schema.configurationSheetSnapshots).set({ payload: metadataWith("") }).where(eq(schema.configurationSheetSnapshots.id, f.sheetId));
    expect(await removeLapsedDietaryNotes(db, { now: NOW })).toMatchObject({ layouts: 0, sheets: 0, passes: 1 });
    expect((await pass.read()).detail).toBe(COUNTED);
  });

  it("leaves a pass saying what its sheet still holds when the sheet's note could not go, and mends both the night after", async () => {
    await nextNight();
    const f = await layout({ events: [lapsedDay()] });
    const pass = await catererPass(f);
    const drop = await refuseUpdates("configuration_sheet_snapshots", `old.id = '${f.sheetId}'`);
    try {
      expect(await removeLapsedDietaryNotes(db, { now: NOW })).toMatchObject({ passes: 0, allergyFailures: [{ copy: "sheets", layouts: 1 }] });
    } finally {
      await drop();
    }
    expect(await pass.read()).toEqual(pass.written);
    expect(await removeLapsedDietaryNotes(db, { now: NOW })).toMatchObject({ sheets: 1, passes: 1, allergyFailures: [] });
    expect((await pass.read()).detail).toBe(COUNTED);
  });

  it("keeps only the refused pass's own word of the notes, records its layout, and clears the passes beside it", async () => {
    await nextNight();
    const refused = await layout({ events: [lapsedDay()] });
    const kept = await catererPass(refused);
    const beside = await catererPass(await layout({ events: [lapsedDay()] }));
    const drop = await refuseUpdates("supplier_coordination_pack_items", `old.id = '${kept.lineId}'`);
    try {
      const night = await removeLapsedDietaryNotes(db, { now: NOW });
      expect(night).toMatchObject({ passes: 1, allergyFailures: [{ copy: "passes", layouts: 1, failedStates: ["P0001"] }] });
      expect(allergyFailureSentences(night)).toEqual(["1 layout(s) kept the word of such notes on their suppliers' passes (SQLSTATE P0001); the next night tries them again"]);
    } finally {
      await drop();
    }
    expect(await kept.read()).toEqual(kept.written);
    expect((await beside.read()).detail).toBe(COUNTED);
    expect((await auditRows(refused.configId)).map((row) => [row.action, row.metadata])).toEqual([["retention.allergy_note_failed", { copy: "passes", sqlState: "P0001" }]]);
    expect(await removeLapsedDietaryNotes(db, { now: NOW })).toMatchObject({ passes: 1, allergyFailures: [] });
    expect((await kept.read()).detail).toBe(COUNTED);
  });
});
