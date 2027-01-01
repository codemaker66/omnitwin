import { randomUUID } from "node:crypto";
import rateLimit from "@fastify/rate-limit";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import Fastify, { type FastifyInstance } from "fastify";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HallkeeperSheetV2Schema, SHEET_LINE_NOTE_MAX, SHEET_LINE_REFUSALS, TICK_NOTE_CHANGED_SINCE, changedOnOtherPlanWords, type Changeover, type HallkeeperSheetV2, type SheetLineChange } from "@omnitwin/types";
import * as schema from "../db/schema.js";
import { eventDayEventRoutes } from "../routes/event-day-ops.js";
import { eventPlanLifecycleRoutes } from "../routes/event-plan-lifecycle.js";
import { hallkeeperDaySheetRoutes } from "../routes/hallkeeper-day-sheet.js";
import { hallkeeperSheetRoutes } from "../routes/hallkeeper-sheet.js";
import { publicSheetCheckRoutes } from "../routes/public-sheet-check.js";
import { eraseLockedPerson } from "../services/people-erasure.js";
import { pieceNotesHeld, removeLapsedPieceNotes } from "../services/piece-note-retention.js";
import { resolveSheetPaperCheck } from "../services/sheet-paper-check.js";
import { createSnapshot } from "../services/sheet-snapshot.js";
import { APPROVED_NOTE, SATURDAY, SHEET_BASE, rowNamed, sheetFixtures, type House, type Person } from "./helpers/changed-sheet-db.js";
import { letInTo } from "./helpers/let-in.js";

// ---------------------------------------------------------------------------
// One line of an approved sheet, changed by the venue, on PostgreSQL (T-1159).
//
// The change is a record of its own, laid over the approved sheet when that is
// read. Here a sheet is approved as the office approves it, a line of it is
// changed through the route, and every reader is opened again: the page, its
// PDF, the day's print, the changeover, the event's list of changes and the
// address on a printed copy. What was approved, the layout and what is placed
// in it are compared byte for byte before and after.
//
// Opt-in only, on the disposable platform database; never reads DATABASE_URL
// or .env. Every row has a fresh id, so the suite shares the database.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const url = new URL(target);
  if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1"
    || url.pathname !== "/venviewer_platform_test" || url.search || url.hash) {
    throw new Error("These tests require the disposable platform database");
  }
}

describe.skipIf(target === undefined)("one line of an approved sheet, changed by the venue, on PostgreSQL", () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let server: FastifyInstance;
  let on: ReturnType<typeof sheetFixtures>;

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit target required");
    pool = new Pool({ connectionString: target, max: 6, application_name: `sheet_lines_${randomUUID()}` });
    expect((await pool.query<{ database: string }>("SELECT current_database() AS database")).rows[0]?.database).toBe("venviewer_platform_test");
    db = drizzle(pool, { schema });
    server = Fastify();
    await server.register(rateLimit, { max: 10_000, timeWindow: "1 minute" });
    await server.register(hallkeeperSheetRoutes, { db, prefix: "/hallkeeper" });
    await server.register(hallkeeperDaySheetRoutes, { db, prefix: "/hallkeeper" });
    await server.register(eventDayEventRoutes, { db, prefix: "/events" });
    await server.register(eventPlanLifecycleRoutes, { db, prefix: "/events" });
    await server.register(publicSheetCheckRoutes, { check: (query) => resolveSheetPaperCheck(db, query), prefix: "/public" });
    await server.ready();
    on = sheetFixtures({ db, pool, server: () => server });
  }, 120_000);
  afterAll(async () => { await server?.close(); await pool?.end(); });

  type Evening = Awaited<ReturnType<typeof on.evening>>;
  const tablesOf = (sheet: HallkeeperSheetV2, e: Evening) => rowNamed(sheet, e.plan.tables);
  const linenOf = (sheet: HallkeeperSheetV2, e: Evening) => rowNamed(sheet, e.plan.linen);
  const openFor = (who: Person, e: Evening): Promise<HallkeeperSheetV2> => on.open(who, e.plan.id, e.eventId);

  describe("every copy of the sheet", () => {
    it("reads the new number, who and when, and what was approved stays byte for byte as it was", async () => {
      const e = await on.evening();
      const before = await on.stored(e.plan.id);
      const untouched = await on.printed(e.h.manager, e.plan.id, e.eventId);
      expect(untouched).not.toMatch(/Was \d|Changed by|with \d+ change/u);

      const made = await on.change(e.h.manager, e, { quantity: 13, why: "One more table for the band" });
      expect(made).toMatchObject({ status: 201, replay: "false", data: { change: 1 } });
      // The answer is the sheet as it reads now, whole, for the page to show in place of the one it has.
      expect(HallkeeperSheetV2Schema.safeParse(made.data?.sheet).success).toBe(true);
      expect(made.data?.sheet).toEqual({ ...await openFor(e.h.manager, e), generatedAt: expect.any(String) as string });

      const office = await openFor(e.h.manager, e);
      expect(tablesOf(office, e)).toMatchObject({ qty: 13, notes: APPROVED_NOTE });
      expect(rowNamed(office, e.plan.lectern).qty).toBe(1);
      expect(office.lineChanges).toMatchObject({ version: 1, eventId: e.eventId, mayChange: true, lines: [{ rowKey: e.table, onPlan: 12, last: 1 }], made: [{ number: 1, wasQuantity: 12, nowQuantity: 13, by: "Synthetic Ailsa", mine: true, why: "One more table for the band" }] });
      const floor = await openFor(e.h.hallkeeper, e);
      expect(tablesOf(floor, e).qty).toBe(13);
      expect(floor.lineChanges).toMatchObject({ mayChange: false, made: [{ by: "Synthetic Ailsa", mine: false }] });
      expect(floor.lineChanges?.made[0]).not.toHaveProperty("press");

      for (const paper of [await on.printed(e.h.hallkeeper, e.plan.id, e.eventId), await on.printed(e.h.manager, e.plan.id, e.eventId), await on.printedDay(e.h.hallkeeper, e.h.venueId)]) {
        expect(paper).toContain(`13 ${e.plan.tables}`);
        expect(paper).toMatch(/Was 12\. Changed by Synthetic Ailsa, \d{1,2} \w{3} \d{2}:\d{2}\. The plan shows 12\./u);
        expect(paper).toContain("VERSION 1, WITH 1 CHANGE");
        // Whoever printed it is not whoever reads it.
        expect(paper).not.toContain("by you");
        expect(paper).toContain("v1 with 1 change");
      }
      expect(await on.stored(e.plan.id)).toBe(before);
    }, 60_000);

    it("reads a note as it was changed to, whole at its longest, on the page and on paper", async () => {
      const e = await on.evening();
      const note = `First words of it. ${"Leave the way to the stage clear for the pipers. ".repeat(90)}`.slice(0, SHEET_LINE_NOTE_MAX - 20).trim() + " Last words of it.";
      expect(await on.change(e.h.manager, e, { quantity: 12, note })).toMatchObject({ status: 201 });
      const sheet = await openFor(e.h.hallkeeper, e);
      expect(tablesOf(sheet, e)).toMatchObject({ qty: 12, notes: note });
      expect(sheet.lineChanges?.lines).toEqual([
        { rowKey: e.table, onPlan: 12, noteChanged: true, approvedNote: APPROVED_NOTE, last: 1 },
        { rowKey: e.linen, onPlan: 12, noteChanged: true, approvedNote: APPROVED_NOTE, last: 1, noteBy: 1 },
      ]);
      const paper = await on.printed(e.h.hallkeeper, e.plan.id, e.eventId);
      expect(paper).toContain("First words of it.");
      expect(paper).toContain("Last words of it.");
      expect(paper).toMatch(/Note changed by Synthetic Ailsa, \d{1,2} \w{3} \d{2}:\d{2}\./u);
      expect((paper.match(/for the pipers\./gu) ?? []).length).toBeGreaterThanOrEqual((note.match(/for the pipers\./gu) ?? []).length);
      // The linen repeated the plan's words for the tables: it has the new ones, and nobody reads the old ones anywhere.
      expect(linenOf(sheet, e).notes).toBe(note);
      expect(sheet.phases.flatMap((phase) => phase.zones.flatMap((zone) => zone.rows)).filter((row) => row.notes.includes(APPROVED_NOTE))).toEqual([]);
    }, 60_000);

    it("keeps a line at none in the list, and says 'as approved' once it is changed back", async () => {
      const e = await on.evening();
      await on.change(e.h.manager, e, { quantity: 0 });
      expect(await on.printed(e.h.manager, e.plan.id, e.eventId)).toMatch(/Not needed\. Was 12\. Changed by Synthetic Ailsa/u);
      expect(tablesOf(await openFor(e.h.hallkeeper, e), e).qty).toBe(0);
      expect(await on.change(e.h.manager, e, { quantity: 12, read: 1 })).toMatchObject({ status: 201, data: { change: 2 } });
      expect(await on.printed(e.h.manager, e.plan.id, e.eventId)).toMatch(/As approved\. Changed back by Synthetic Ailsa/u);
    }, 60_000);

    it("counts the changeover between two sheets as they read now, and only where it is asked with their events", async () => {
      const e = await on.evening();
      const lunchId = await on.event(e.h);
      const lunch = await on.layout(e.h, [lunchId]);
      await on.approve(e.h, lunch.id);
      await on.change(e.h.manager, e, { quantity: 14 });
      const changeover = async (events: string): Promise<Changeover> => {
        const response = await server.inject({ method: "GET", url: `/hallkeeper/changeover?from=${lunch.id}&to=${e.plan.id}${events}`, headers: e.h.hallkeeper.headers });
        expect(response.statusCode, response.body).toBe(200);
        return response.json<{ data: Changeover }>().data;
      };
      const tables = (answer: Changeover): number | undefined => answer.items.find((item) => item.name === e.plan.tables)?.after;
      const plain = await changeover("");
      expect(tables(plain)).toBe(12);
      expect(plain).not.toHaveProperty("changedLines");
      const asked = await changeover(`&fromEvent=${lunchId}&toEvent=${e.eventId}`);
      expect(tables(asked)).toBe(14);
      expect(asked.changedLines).toEqual({ from: 0, to: 1 });
    }, 60_000);
  });

  describe("the linen, which repeats the note of the tables it is laid on", () => {
    const ALLERGY = "Table 4 nut allergy, keep apart";
    /** Every reader of the sheet: the page of the floor, its PDF and the day's print. */
    const papers = async (e: Evening): Promise<readonly string[]> => [await on.printed(e.h.hallkeeper, e.plan.id, e.eventId), await on.printedDay(e.h.hallkeeper, e.h.venueId)];
    const times = (paper: string, words: string): number => paper.split(words).length - 1;

    it("reads the tables' new note, whether its own number was changed before that or after it", async () => {
      for (const order of ["the note first", "the number first"] as const) {
        const e = await on.evening();
        if (order === "the note first") {
          expect(await on.change(e.h.manager, e, { quantity: 12, note: ALLERGY }), order).toMatchObject({ status: 201 });
          // The linen reads otherwise since: a page that has not read it is told so, and whose change it was.
          const late = await on.change(e.h.manager, e, { rowKey: e.linen, quantity: 13 });
          expect(late).toMatchObject({ status: 409, code: SHEET_LINE_REFUSALS.changedSince, details: { quantity: 12, note: ALLERGY, last: 1, by: "Synthetic Ailsa" } });
          expect(late.error).toContain("changed the note on this line after you read it");
          expect(await on.change(e.h.manager, e, { rowKey: e.linen, quantity: 13, read: 1 }), order).toMatchObject({ status: 201 });
        } else {
          expect(await on.change(e.h.manager, e, { rowKey: e.linen, quantity: 13 }), order).toMatchObject({ status: 201 });
          expect(await on.change(e.h.manager, e, { quantity: 12, note: ALLERGY }), order).toMatchObject({ status: 201 });
        }
        const sheet = await openFor(e.h.hallkeeper, e);
        expect(linenOf(sheet, e), order).toMatchObject({ qty: 13, notes: ALLERGY });
        expect(tablesOf(sheet, e), order).toMatchObject({ qty: 12, notes: ALLERGY });
        for (const paper of await papers(e)) {
          // Paper gives the tables' note at the tables, and not again at the linen laid on them.
          expect(paper, order).toContain(ALLERGY);
          expect(paper, order).toContain(`13 ${e.plan.linen}`);
          expect(paper, order).not.toContain(APPROVED_NOTE);
          expect(times(paper, "Note changed by Synthetic Ailsa"), order).toBeGreaterThanOrEqual(2);
        }
      }
    }, 60_000);

    it("loses the words that the tables lost, and keeps what was typed on it by itself", async () => {
      const e = await on.evening();
      await on.change(e.h.manager, e, { quantity: 12, note: "" });
      expect(linenOf(await openFor(e.h.hallkeeper, e), e).notes).toBe("");
      // Typed on the linen itself: from now on its words are its own, and the tables' next note does not touch them.
      expect(await on.change(e.h.manager, e, { rowKey: e.linen, quantity: 12, note: APPROVED_NOTE, read: 1 })).toMatchObject({ status: 201 });
      await on.change(e.h.manager, e, { quantity: 12, note: ALLERGY, read: 1 });
      const sheet = await openFor(e.h.hallkeeper, e);
      expect(linenOf(sheet, e).notes).toBe(APPROVED_NOTE);
      expect(tablesOf(sheet, e).notes).toBe(ALLERGY);
      for (const paper of await papers(e)) {
        expect(paper).toContain(APPROVED_NOTE);
        expect(paper).toContain(ALLERGY);
      }
    }, 60_000);

    it("follows the tables again once a note that was typed on it by mistake is put back, whichever of theirs that is", async () => {
      const CLEARED = "No nut allergy: the guest is not coming";
      for (const theirs of [null, ALLERGY]) {
        const e = await on.evening();
        const name = theirs ?? "as approved";
        const first = theirs === null ? 0 : 1;
        if (theirs !== null) expect(await on.change(e.h.manager, e, { quantity: 12, note: theirs }), name).toMatchObject({ status: 201 });
        const right = await copyOf(e.h.manager, e.plan.id, e.eventId);
        expect(await on.change(e.h.manager, e, { rowKey: e.linen, quantity: 12, note: "Blue cloths", read: first }), name).toMatchObject({ status: 201 });
        const mistaken = await copyOf(e.h.manager, e.plan.id, e.eventId);
        expect(await on.change(e.h.manager, e, { rowKey: e.linen, quantity: 12, note: theirs ?? APPROVED_NOTE, read: first + 1 }), name).toMatchObject({ status: 201 });
        expect(linenOf(await openFor(e.h.hallkeeper, e), e).notes, name).toBe(theirs ?? APPROVED_NOTE);
        // The copy from before the mistake is the one that holds again.
        expect(await scan(right), name).toMatchObject({ state: "current", lines: "as_printed" });
        expect(await scan(mistaken), name).toMatchObject({ lines: "changed" });
        expect(await on.change(e.h.manager, e, { quantity: 12, note: CLEARED, read: first }), name).toMatchObject({ status: 201 });
        const sheet = await openFor(e.h.hallkeeper, e);
        expect([tablesOf(sheet, e).notes, linenOf(sheet, e).notes], name).toEqual([CLEARED, CLEARED]);
        for (const paper of await papers(e)) {
          expect(paper, name).toContain(CLEARED);
          expect(paper, name).not.toContain(theirs ?? APPROVED_NOTE);
        }
      }
    }, 90_000);

    it("makes a copy printed between two of these changes out of date, and one printed now is not", async () => {
      const e = await on.evening();
      await on.change(e.h.manager, e, { quantity: 12, note: ALLERGY });
      const between = await copyOf(e.h.manager, e.plan.id, e.eventId);
      expect(await scan(between)).toMatchObject({ state: "current", lines: "as_printed" });
      await on.change(e.h.manager, e, { rowKey: e.linen, quantity: 12, note: APPROVED_NOTE, read: 1 });
      expect(await scan(between)).toEqual({ state: "superseded", currentVersion: 1, lines: "changed" });
      expect(await scan(await copyOf(e.h.manager, e.plan.id, e.eventId))).toMatchObject({ state: "current", lines: "as_printed" });
    }, 60_000);
  });

  describe("one layout for two events", () => {
    it("changes the line for the event it was changed for, and for no other: page, paper and printed copy", async () => {
      const h = await on.house();
      const [first, second] = [await on.event(h), await on.event(h)];
      await on.book(h, first);
      await on.book(h, second, SATURDAY);
      const plan = await on.layout(h, [first, second]);
      await on.approve(h, plan.id);
      const key = rowNamed(await on.open(h.manager, plan.id, first), plan.tables).key;
      const copyOfSecond = await copyOf(h.manager, plan.id, second);
      await on.change(h.manager, { plan, eventId: first, table: key }, { quantity: 13 });

      expect(rowNamed(await on.open(h.hallkeeper, plan.id, first), plan.tables).qty).toBe(13);
      const other = await on.open(h.hallkeeper, plan.id, second);
      expect(rowNamed(other, plan.tables).qty).toBe(12);
      expect(other.lineChanges).toMatchObject({ eventId: second, lines: [], made: [] });
      expect(await on.printed(h.hallkeeper, plan.id, second)).not.toMatch(/Was 12|Changed by/u);
      expect(await scan(copyOfSecond)).toMatchObject({ state: "current" });
      expect(await on.printedDay(h.hallkeeper, h.venueId, SATURDAY)).not.toMatch(/Was 12|Changed by/u);
      // Each event's own numbering, and the other's line is still where it was approved.
      expect(await on.change(h.manager, { plan, eventId: second, table: key }, { quantity: 11 })).toMatchObject({ status: 201, data: { change: 1 } });
    }, 60_000);
  });

  describe("what is refused, and why", () => {
    const nothingMade = async (e: Evening, made = 0): Promise<void> => { expect(await on.changesHeld(e.plan.id)).toBe(made); };

    it("tells whoever read an older line what it says now, who changed it and when, and changes nothing of theirs", async () => {
      const e = await on.evening();
      const graham = await on.person(e.h.venueId, "staff", "Synthetic Fiona");
      await on.change(e.h.manager, e, { quantity: 14 });
      const late = await on.change(graham, e, { quantity: 13 });
      expect(late).toMatchObject({ status: 409, code: SHEET_LINE_REFUSALS.changedSince, details: { quantity: 14, by: "Synthetic Ailsa", last: 1 } });
      expect(late.error).toContain("It says 14 now.");
      await nothingMade(e, 1);
      // Told, the same person presses again with what they have read now.
      expect(await on.change(graham, e, { quantity: 13, read: 1 })).toMatchObject({ status: 201, data: { change: 2 } });
    }, 60_000);

    it("refuses a change that changes nothing, a line the sheet does not have, and what is no change at all", async () => {
      const e = await on.evening();
      expect(await on.change(e.h.manager, e, { quantity: 12 })).toMatchObject({ status: 422, code: SHEET_LINE_REFUSALS.changesNothing });
      expect(await on.change(e.h.manager, e, { quantity: 12, note: `  ${APPROVED_NOTE} ` })).toMatchObject({ status: 422, code: SHEET_LINE_REFUSALS.changesNothing });
      expect(await on.change(e.h.manager, e, { quantity: 13, rowKey: "furniture|Nowhere|Piano|0" })).toMatchObject({ status: 422, code: SHEET_LINE_REFUSALS.noSuchLine });
      expect(await on.change(e.h.manager, e, { quantity: 13, read: 4 })).toMatchObject({ status: 422, code: SHEET_LINE_REFUSALS.noSuchLine });
      expect(await on.change(e.h.manager, e, { quantity: 12.5 })).toMatchObject({ status: 400, code: "VALIDATION_ERROR" });
      expect(await on.change(e.h.manager, e, { quantity: 13, key: "not a uuid" })).toMatchObject({ status: 400, code: "VALIDATION_ERROR" });
      await nothingMade(e);
    }, 60_000);

    it("refuses a page of another version, and a sheet that is not approved any more or is gone", async () => {
      const e = await on.evening();
      expect(await on.change(e.h.manager, e, { quantity: 13, version: 2 })).toMatchObject({ status: 409, code: SHEET_LINE_REFUSALS.newerVersion, details: { version: 1 } });
      // A page of an earlier version than the one in force: the layout was drawn again before it was approved.
      const redrawn = await on.layout(e.h, [e.eventId]);
      await createSnapshot(db, { configId: redrawn.id, createdBy: e.h.manager.id, baseUrl: SHEET_BASE });
      await db.update(schema.configurations).set({ guestCount: 130 }).where(eq(schema.configurations.id, redrawn.id));
      expect((await on.approve(e.h, redrawn.id)).version).toBe(2);
      const early = { ...e, plan: redrawn, table: rowNamed(await on.open(e.h.manager, redrawn.id, e.eventId), redrawn.tables).key };
      expect(await on.change(e.h.manager, early, { quantity: 13, version: 1 })).toMatchObject({ status: 409, code: SHEET_LINE_REFUSALS.newerVersion, details: { version: 2 } });
      await nothingMade(early);
      await on.archive(e.plan.id);
      expect(await on.change(e.h.manager, e, { quantity: 13 })).toMatchObject({ status: 409, code: SHEET_LINE_REFUSALS.notApproved });
      await db.update(schema.configurations).set({ deletedAt: new Date() }).where(eq(schema.configurations.id, e.plan.id));
      expect((await on.change(e.h.manager, e, { quantity: 13 })).status).toBe(404);
      await nothingMade(e);
    }, 60_000);

    it("refuses an event that is not this layout's, or is not going ahead", async () => {
      const e = await on.evening();
      const elsewhere = await on.event(e.h);
      expect(await on.change(e.h.manager, { ...e, eventId: elsewhere }, { quantity: 13 })).toMatchObject({ status: 409, code: SHEET_LINE_REFUSALS.eventNotServed });
      await db.update(schema.events).set({ status: "cancelled" }).where(eq(schema.events.id, e.eventId));
      expect(await on.change(e.h.manager, e, { quantity: 13 })).toMatchObject({ status: 409, code: SHEET_LINE_REFUSALS.eventNotServed });
      await nothingMade(e);
    }, 60_000);

    it("lets nobody change a line but whoever may approve a layout at this venue", async () => {
      const e = await on.evening();
      const stranger = await on.house();
      const admin = await on.person(stranger.venueId, "admin", "Synthetic other admin");
      const client = await on.person(null, "client", "Synthetic client");
      const planner = await on.person(null, "planner", "Synthetic planner");
      await db.update(schema.configurations).set({ userId: planner.id }).where(eq(schema.configurations.id, e.plan.id));
      await letInTo(db, e.eventId, client.id);
      await letInTo(db, e.eventId, planner.id);
      for (const who of [e.h.hallkeeper, admin, client, planner]) {
        const refused = await on.change(who, e, { quantity: 13 });
        expect(refused, who.name).toMatchObject({ status: 403, code: "FORBIDDEN" });
        expect(JSON.stringify(refused), who.name).not.toContain(e.plan.tables);
      }
      const nobody = await server.inject({ method: "POST", url: `/hallkeeper/${e.plan.id}/line-changes`, payload: {} });
      expect(nobody.statusCode).toBe(401);
      expect((await server.inject({ method: "POST", url: `/hallkeeper/${randomUUID()}/line-changes`, headers: e.h.manager.headers, payload: {} })).statusCode).toBe(404);
      await nothingMade(e);
      for (const [index, role] of ["staff", "manager", "admin"].entries()) {
        expect(await on.change(await on.person(e.h.venueId, role, `Synthetic ${role}`), e, { quantity: 13 + index, read: index }), role).toMatchObject({ status: 201 });
      }
    }, 60_000);
  });

  describe("one press", () => {
    it("sent twice makes one change and is answered twice, also when it arrives at once with itself", async () => {
      const e = await on.evening();
      const key = randomUUID();
      const both = await Promise.all([on.change(e.h.manager, e, { quantity: 13, key }), on.change(e.h.manager, e, { quantity: 13, key })]);
      expect(both.map((answer) => answer.status).sort()).toEqual([200, 201]);
      expect(both.map((answer) => answer.data?.change)).toEqual([1, 1]);
      // Again, long after, with the line changed since: still the first press, and nothing is made.
      await on.change(e.h.manager, e, { quantity: 14, read: 1 });
      expect(await on.change(e.h.manager, e, { quantity: 13, key })).toMatchObject({ status: 200, replay: "true", data: { change: 1, sheet: { lineChanges: { made: [{ press: key }, {}] } } } });
      expect(await on.changesHeld(e.plan.id)).toBe(2);
      // The key of one press is not another's.
      expect(await on.change(e.h.manager, e, { quantity: 15, read: 2, key })).toMatchObject({ status: 409, code: SHEET_LINE_REFUSALS.keyReused });
      expect(await on.change(await on.person(e.h.venueId, "staff", "Synthetic Fiona"), e, { quantity: 13, key })).toMatchObject({ status: 409, code: SHEET_LINE_REFUSALS.keyReused });
      expect(await on.changesHeld(e.plan.id)).toBe(2);
    }, 60_000);

    it("is known again by its cleaned words, and is another press with another reason or another note", async () => {
      const h = await on.house();
      const eventId = await on.event(h);
      await on.book(h, eventId);
      // The plan's own note has a line break in it: what is typed never has one.
      const plan = await on.layout(h, [eventId], {}, "Keep the aisle\nto the  stage clear");
      await on.approve(h, plan.id);
      const e = { plan, eventId, table: rowNamed(await on.open(h.manager, plan.id, eventId), plan.tables).key };
      const press = async (key: string, words: { readonly quantity: number; readonly read?: number; readonly note?: string; readonly why?: string }) => {
        const answer = await on.change(h.manager, e, { ...words, key });
        return [answer.status, answer.code ?? answer.data?.change];
      };
      const [noted, back, number] = [randomUUID(), randomUUID(), randomUUID()];
      const first = { quantity: 12, note: "By  the\ndoor", why: "She  rang" };
      expect(await press(noted, first)).toEqual([201, 1]);
      expect(await press(noted, first)).toEqual([200, 1]);
      expect(await press(noted, { ...first, note: "By the door", why: "She rang" })).toEqual([200, 1]);
      expect(await press(noted, { ...first, why: "He rang" })).toEqual([409, SHEET_LINE_REFUSALS.keyReused]);
      expect(await press(noted, { ...first, note: "By the stage" })).toEqual([409, SHEET_LINE_REFUSALS.keyReused]);

      // Back to the approved words: kept as the plan has them, line break and all, and the same press when it is sent again.
      const approved = { quantity: 12, read: 1, note: "Keep the aisle\nto the  stage clear" };
      expect(await press(back, approved)).toEqual([201, 2]);
      expect(await press(back, approved)).toEqual([200, 2]);
      expect(await press(back, { ...approved, note: "Keep the aisle to the stage clear" })).toEqual([200, 2]);

      // A number alone, sent with the note that the line has: the same with it, without it, and not with another.
      const alone = { quantity: 13, read: 2, note: "Keep the aisle to the stage clear" };
      expect(await press(number, alone)).toEqual([201, 3]);
      expect(await press(number, alone)).toEqual([200, 3]);
      expect(await press(number, { ...alone, note: undefined })).toEqual([200, 3]);
      expect(await press(number, { ...alone, note: "By the stage" })).toEqual([409, SHEET_LINE_REFUSALS.keyReused]);
      expect(await on.changesHeld(plan.id)).toBe(3);
    }, 60_000);

    it("of two people on one line at once is one change, and the other is told of it; on two lines both are made", async () => {
      for (let round = 0; round < 4; round += 1) {
        const e = await on.evening();
        const fiona = await on.person(e.h.venueId, "staff", "Synthetic Fiona");
        const both = await Promise.all([on.change(e.h.manager, e, { quantity: 13 }), on.change(fiona, e, { quantity: 14 })]);
        const made = both.find((answer) => answer.status === 201), told = both.find((answer) => answer.status !== 201);
        const now = tablesOf(await openFor(e.h.manager, e), e).qty;
        expect(made?.data?.change).toBe(1);
        expect(told).toMatchObject({ status: 409, code: SHEET_LINE_REFUSALS.changedSince, details: { quantity: now, last: 1 } });
        expect(await on.changesHeld(e.plan.id)).toBe(1);

        const lines = await Promise.all([on.change(e.h.manager, e, { quantity: 15, read: 1 }), on.change(fiona, e, { quantity: 2, rowKey: e.lectern })]);
        expect(lines.map((answer) => answer.status)).toEqual([201, 201]);
        expect(lines.map((answer) => answer.data?.change).sort()).toEqual([2, 3]);
      }
    }, 120_000);
  });

  describe("a check on the line", () => {
    interface Checks { readonly checked: Record<string, string>; readonly quantities?: Record<string, number>; readonly beforeNote?: Record<string, string> }
    async function check(who: Person, e: Evening, payload: Record<string, unknown>) {
      const response = await server.inject({ method: "PATCH", url: `/hallkeeper/${e.plan.id}/progress?eventId=${e.eventId}`, headers: who.headers, payload: { rowKey: e.table, checked: true, ...payload } });
      return { status: response.statusCode, ...response.json<{ code?: string; details?: { changedBy: string | null; changedAt: string }; data?: unknown }>() };
    }
    async function checks(who: Person, e: Evening): Promise<Checks> {
      const response = await server.inject({ method: "GET", url: `/hallkeeper/${e.plan.id}/progress?eventId=${e.eventId}`, headers: who.headers });
      expect(response.statusCode, response.body).toBe(200);
      return response.json<{ data: Checks }>().data;
    }
    const ago = (minutes: number): string => new Date(Date.now() - minutes * 60_000).toISOString();

    it("keeps the number it was made at, and is made again at the new one", async () => {
      const e = await on.evening();
      expect(await check(e.h.hallkeeper, e, { quantity: 12, lineRead: { version: 1, last: 0 } })).toMatchObject({ status: 200 });
      await on.change(e.h.manager, e, { quantity: 13 });
      // The page asks tickStandsFor of these two: 12 were set, 13 are asked for.
      expect((await checks(e.h.hallkeeper, e)).quantities?.[e.table]).toBe(12);
      expect(await check(e.h.hallkeeper, e, { quantity: 13, lineRead: { version: 1, last: 1 } })).toMatchObject({ status: 200 });
      expect((await checks(e.h.hallkeeper, e)).quantities?.[e.table]).toBe(13);
    }, 60_000);

    it("made before its note was changed is named beside the checks and not among them, and stands again when the note is back", async () => {
      const e = await on.evening();
      await check(e.h.hallkeeper, e, { quantity: 12, lineRead: { version: 1, last: 0 } });
      await on.change(e.h.manager, e, { quantity: 12, note: "Take the aisle away" });
      const now = await checks(e.h.hallkeeper, e);
      expect(now.checked).not.toHaveProperty([e.table]);
      expect(now.beforeNote).toHaveProperty([e.table]);
      await on.change(e.h.manager, e, { quantity: 12, note: APPROVED_NOTE, read: 1 });
      const back = await checks(e.h.hallkeeper, e);
      expect(back.checked).toHaveProperty([e.table]);
      expect(back.beforeNote ?? {}).not.toHaveProperty([e.table]);
    }, 60_000);

    it("on the linen counts from before the tables' new note, which the linen repeats, and is refused where it was pressed on the old one", async () => {
      const e = await on.evening();
      const summary = async (): Promise<number> => (await server.inject({ method: "GET", url: `/hallkeeper/${e.plan.id}/summary?eventId=${e.eventId}`, headers: e.h.hallkeeper.headers })).json<{ data: { checked: number } }>().data.checked;
      expect(await check(e.h.hallkeeper, e, { rowKey: e.linen, quantity: 12, lineRead: { version: 1, last: 0 } })).toMatchObject({ status: 200 });
      expect(await summary()).toBe(1);
      const pressedAt = ago(20);
      await on.change(e.h.manager, e, { quantity: 12, note: "Table 4 nut allergy, keep apart" });
      const now = await checks(e.h.hallkeeper, e);
      expect(now.checked).not.toHaveProperty([e.linen]);
      expect(now.beforeNote).toHaveProperty([e.linen]);
      expect(await summary()).toBe(0);
      expect(await check(e.h.hallkeeper, e, { rowKey: e.linen, quantity: 12, pressedAt, lineRead: { version: 1, last: 0 } }))
        .toMatchObject({ status: 409, code: TICK_NOTE_CHANGED_SINCE, details: { changedBy: "Synthetic Ailsa" } });
      expect(await check(e.h.hallkeeper, e, { rowKey: e.linen, quantity: 12, pressedAt: new Date().toISOString(), lineRead: { version: 1, last: 1 } })).toMatchObject({ status: 200 });
      expect((await checks(e.h.hallkeeper, e)).checked).toHaveProperty([e.linen]);
      expect(await summary()).toBe(1);
    }, 60_000);

    it("is counted by the Day Board only while it stands, for the number and for the note", async () => {
      const e = await on.evening();
      const counted = async (): Promise<number> => {
        const response = await server.inject({ method: "GET", url: `/hallkeeper/${e.plan.id}/summary?eventId=${e.eventId}`, headers: e.h.hallkeeper.headers });
        expect(response.statusCode, response.body).toBe(200);
        return response.json<{ data: { checked: number } }>().data.checked;
      };
      expect(await counted()).toBe(0);
      await check(e.h.hallkeeper, e, { quantity: 12, lineRead: { version: 1, last: 0 } });
      expect(await counted()).toBe(1);
      const since = async (asked: string): Promise<unknown> => (await server.inject({ method: "GET", url: `/hallkeeper/${e.plan.id}/summary?eventId=${e.eventId}${asked}`, headers: e.h.hallkeeper.headers })).json<{ data: { changedLines?: unknown } }>().data.changedLines;
      expect(await since("&changedLines=true")).toEqual({ lines: 0, numbers: 0 });
      await on.change(e.h.manager, e, { quantity: 13 });
      // What was made from the plan asks how much of it holds no longer; a Day Board of before is not sent the key.
      expect(await since("&changedLines=true")).toEqual({ lines: 1, numbers: 1 });
      expect(await since("")).toBeUndefined();
      expect(await counted()).toBe(0);
      await on.change(e.h.manager, e, { quantity: 12, read: 1 });
      expect(await counted()).toBe(1);
      await on.change(e.h.manager, e, { quantity: 12, note: "Take the aisle away", read: 2 });
      expect(await counted()).toBe(0);
    }, 60_000);

    it("pressed with no connection on the line as it was is refused with who changed its note and when, and is taken once that is read", async () => {
      const e = await on.evening();
      const pressedAt = ago(20);
      await on.change(e.h.manager, e, { quantity: 12, note: "Take the aisle away" });
      const late = await check(e.h.hallkeeper, e, { quantity: 12, pressedAt, lineRead: { version: 1, last: 0 } });
      expect(late).toMatchObject({ status: 409, code: TICK_NOTE_CHANGED_SINCE, details: { changedBy: "Synthetic Ailsa" } });
      expect((await checks(e.h.hallkeeper, e)).checked).not.toHaveProperty([e.table]);
      // A page of the release before says only when it was pressed, and is refused the same.
      expect(await check(e.h.hallkeeper, e, { quantity: 12, pressedAt })).toMatchObject({ status: 409, code: TICK_NOTE_CHANGED_SINCE });
      expect(await check(e.h.hallkeeper, e, { quantity: 12, pressedAt: new Date().toISOString(), lineRead: { version: 1, last: 1 } })).toMatchObject({ status: 200 });
      expect((await checks(e.h.hallkeeper, e)).checked).toHaveProperty([e.table]);
    }, 60_000);

    it("pressed with no connection on another number is kept with the number it was pressed at", async () => {
      const e = await on.evening();
      await on.change(e.h.manager, e, { quantity: 13 });
      expect(await check(e.h.hallkeeper, e, { quantity: 12, pressedAt: ago(20), lineRead: { version: 1, last: 0 } })).toMatchObject({ status: 200 });
      expect((await checks(e.h.hallkeeper, e)).quantities?.[e.table]).toBe(12);
    }, 60_000);

    it("made in the same moment as the change is before it or after it: it never stands for a note that nobody had read", async () => {
      for (let round = 0; round < 6; round += 1) {
        const e = await on.evening();
        const [changed, checked] = await Promise.all([
          on.change(e.h.manager, e, { quantity: 12, note: "Take the aisle away" }),
          check(e.h.hallkeeper, e, { quantity: 12, pressedAt: new Date().toISOString(), lineRead: { version: 1, last: 0 } }),
        ]);
        expect(changed.status).toBe(201);
        const now = await checks(e.h.hallkeeper, e);
        expect(now.checked, `round ${String(round)}: ${String(checked.status)}`).not.toHaveProperty([e.table]);
        if (checked.status === 200) expect(now.beforeNote).toHaveProperty([e.table]);
        else expect(checked).toMatchObject({ status: 409, code: TICK_NOTE_CHANGED_SINCE });
      }
    }, 120_000);
  });

  describe("the floor", () => {
    interface Entry { readonly id: string; readonly title: string; readonly summary: string; readonly beforeSummary: string | null; readonly afterSummary: string | null }
    async function waiting(e: Evening): Promise<readonly Entry[]> {
      const response = await server.inject({ method: "GET", url: `/events/${e.eventId}/changes-awaiting-acknowledgement`, headers: e.h.hallkeeper.headers });
      expect(response.statusCode, response.body).toBe(200);
      return response.json<{ data: readonly Entry[] }>().data;
    }
    const gotIt = async (e: Evening, changeId: string) => server.inject({ method: "POST", url: `/events/${e.eventId}/change-acknowledgements`, headers: e.h.hallkeeper.headers, payload: { changeId } });

    it("is asked to look once, with the last number, however often a line changes before anybody has looked", async () => {
      const e = await on.evening();
      await on.change(e.h.manager, e, { quantity: 13 });
      const [first] = await waiting(e);
      expect(first).toMatchObject({ title: "One line of the setup sheet changed", beforeSummary: `12 × ${e.plan.tables}`, afterSummary: `13 × ${e.plan.tables}` });
      await on.change(e.h.manager, e, { quantity: 14, read: 1 });
      const now = await waiting(e);
      expect(now).toHaveLength(1);
      expect(now[0]).toMatchObject({ beforeSummary: `12 × ${e.plan.tables}`, afterSummary: `14 × ${e.plan.tables}` });
      expect(now[0]?.summary).toContain("14, was 12.");

      // Somebody still has the first one on their screen: it is answered with the one that waits.
      if (first === undefined || now[0] === undefined) throw new Error("nothing waits");
      const old = await gotIt(e, first.id);
      expect(old.statusCode, old.body).toBe(409);
      expect((await gotIt(e, now[0].id)).statusCode).toBeLessThan(300);
      expect(await waiting(e)).toEqual([]);

      // Looked at, the next change is told from there.
      await on.change(e.h.manager, e, { quantity: 13, read: 2 });
      expect(await waiting(e)).toMatchObject([{ beforeSummary: `14 × ${e.plan.tables}`, afterSummary: `13 × ${e.plan.tables}` }]);
    }, 60_000);

    it("keeps by name who changed it, a name longer than the entry holds cut between two characters", async () => {
      const e = await on.evening();
      // The hundred and sixtieth character is one of two halves: it is kept whole, and what follows is not.
      const kept = `${"A".repeat(159)}\u{1F3BB}`;
      const long = await on.person(e.h.venueId, "manager", `${kept} Grant`);
      await on.change(long, e, { quantity: 13 });
      expect(await db.select({ by: schema.eventPlanChanges.actorLabel }).from(schema.eventPlanChanges).where(eq(schema.eventPlanChanges.eventId, e.eventId))).toEqual([{ by: kept }]);
    }, 60_000);

    it("is asked of each line by itself, and never reads a note, a reason or an email of it", async () => {
      const e = await on.evening();
      await on.change(e.h.manager, e, { quantity: 12, note: "Jane Smith has a nut allergy", why: "Her mother rang" });
      await on.change(e.h.manager, e, { quantity: 0, rowKey: e.lectern });
      const now = await waiting(e);
      expect(now).toHaveLength(2);
      expect(now.map((entry) => entry.summary).join(" ")).toMatch(/not needed/iu);
      expect(JSON.stringify(now)).not.toMatch(/Jane|allergy|mother/u);
      const rows = await db.select().from(schema.eventPlanChanges).where(eq(schema.eventPlanChanges.eventId, e.eventId));
      expect(JSON.stringify(rows)).not.toMatch(/Jane|allergy|mother/u);
      const bells = await db.select().from(schema.eventPlanNotifications).where(eq(schema.eventPlanNotifications.eventId, e.eventId));
      expect(JSON.stringify(bells)).not.toMatch(/Jane|allergy|mother/u);
    }, 60_000);

    it("presses 'Got it' in the same moment as the next change: that change waits, and nothing is lost between them", async () => {
      for (let round = 0; round < 4; round += 1) {
        const e = await on.evening();
        await on.change(e.h.manager, e, { quantity: 13 });
        const [first] = await waiting(e);
        if (first === undefined) throw new Error("nothing waits");
        const [acknowledged, changed] = await Promise.all([gotIt(e, first.id), on.change(e.h.manager, e, { quantity: 14, read: 1 })]);
        expect(changed.status).toBe(201);
        const now = await waiting(e);
        expect(now).toHaveLength(1);
        // Seen at 13, or not seen at all: the entry says from which number.
        expect(now[0]).toMatchObject({ beforeSummary: `${acknowledged.statusCode < 300 ? "13" : "12"} × ${e.plan.tables}`, afterSummary: `14 × ${e.plan.tables}` });
      }
    }, 120_000);
  });

  /** The address on a copy printed now, as the served sheet carries it. */
  async function copyOf(who: Person, configId: string, eventId: string): Promise<string> {
    const url = (await on.open(who, configId, eventId)).paperCheck?.url;
    if (url === undefined) throw new Error("the served sheet carries no paper check");
    return new URL(url).search;
  }
  let phone = 0;
  /** Whoever holds the paper: no sign-in, a phone of their own. */
  async function scan(copy: string): Promise<Record<string, unknown>> {
    phone += 1;
    const response = await server.inject({ method: "GET", url: `/public/sheet-check${copy}`, remoteAddress: `10.0.${String(Math.floor(phone / 250))}.${String(phone % 250)}` });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.body).not.toMatch(/Synthetic|Round table|\b1[2345]\b/u);
    return response.json<{ data: Record<string, unknown> }>().data;
  }

  describe("a printed copy", () => {
    it("is out of date from the change on, says nothing of what changed, and is right again when the line is back", async () => {
      const e = await on.evening();
      const before = await copyOf(e.h.manager, e.plan.id, e.eventId);
      expect(before).toMatch(/&l=[0-9a-f]{16}/u);
      expect(await scan(before)).toMatchObject({ state: "current", version: 1, lines: "as_printed" });
      await on.change(e.h.manager, e, { quantity: 13 });
      expect(await scan(before)).toEqual({ state: "superseded", currentVersion: 1, lines: "changed" });
      const after = await copyOf(e.h.manager, e.plan.id, e.eventId);
      expect(after).not.toBe(before);
      expect(await scan(after)).toMatchObject({ state: "current", lines: "as_printed" });
      for (const id of [e.plan.id, e.eventId, e.h.venueId]) expect(after).not.toContain(id);

      await on.change(e.h.manager, e, { quantity: 12, read: 1 });
      expect(await copyOf(e.h.manager, e.plan.id, e.eventId)).toBe(before);
      expect(await scan(before)).toMatchObject({ state: "current", lines: "as_printed" });
      expect(await scan(after)).toEqual({ state: "superseded", currentVersion: 1, lines: "changed" });
    }, 60_000);

    it("whose link names no event is told that a line was changed for its event, and never to print again", async () => {
      const e = await on.evening();
      const old = (await copyOf(e.h.manager, e.plan.id, e.eventId)).replace(/&l=[0-9a-f]{16}/u, "");
      expect(await scan(old)).toMatchObject({ state: "current", version: 1 });
      await on.change(e.h.manager, e, { quantity: 13 });
      expect(await scan(old)).toEqual({ state: "superseded", currentVersion: 1, lines: "changed_for_its_event" });
      // The layout serves a second event: which of the two the copy is of, nobody can tell.
      const second = await on.event(e.h);
      await db.insert(schema.eventConfigurationLinks).values({ eventId: second, configurationId: e.plan.id, linkType: "source_configuration" });
      expect(await scan(old)).toEqual({ state: "superseded", currentVersion: 1, lines: "changed_for_one_of_its_events" });
    }, 60_000);
  });

  describe("another plan of the room, approved after a line was changed", () => {
    const looked = async (who: Person, configId: string, payload: Record<string, unknown>) =>
      (await server.inject({ method: "POST", url: `/hallkeeper/${configId}/line-changes/looked`, headers: who.headers, payload })).statusCode;
    /** A second plan for the same evening, kept by the venue as it does when the first has to be drawn again: an approved layout is never approved twice. */
    const nextPlan = (e: Evening, name = "The plan with the band") => on.layout(e.h, [e.eventId], { name });

    it("does not have the change, and names the plan that has it until somebody has looked", async () => {
      const e = await on.evening();
      await on.change(e.h.manager, e, { quantity: 13 });
      await on.change(e.h.manager, e, { quantity: 14, read: 1 });
      await on.change(e.h.manager, e, { quantity: 2, rowKey: e.lectern });
      const next = await nextPlan(e);
      // Not approved yet: whoever draws it reads which numbers were changed on the plan before.
      const draft = await on.open(e.h.manager, next.id, e.eventId);
      expect(draft.lineChanges).toMatchObject({ version: null, made: [], otherPlans: [{ snapshotId: e.snapshot.id, name: "Synthetic layout" }] });

      await on.approve(e.h, next.id);
      const sheet = await on.open(e.h.manager, next.id, e.eventId);
      expect(rowNamed(sheet, next.tables).qty).toBe(12);
      expect(sheet.lineChanges).toMatchObject({ version: 1, eventId: e.eventId, lines: [], made: [] });
      const [plan, ...more] = sheet.lineChanges?.otherPlans ?? [];
      if (plan === undefined) throw new Error("nothing is said of the other plan");
      expect(more).toEqual([]);
      expect(plan.made.map(({ name, nowQuantity, by }) => ({ name, nowQuantity, by }))).toEqual([
        { name: e.plan.tables, nowQuantity: 13, by: "Synthetic Ailsa" }, { name: e.plan.tables, nowQuantity: 14, by: "Synthetic Ailsa" }, { name: e.plan.lectern, nowQuantity: 2, by: "Synthetic Ailsa" },
      ]);
      expect(changedOnOtherPlanWords(plan, true)).toBe("2 lines were changed on “Synthetic layout” before this one was approved. They are not in this one.");
      // Only whoever may change a line reads it: not the floor, not paper, and not the plan that has the changes.
      expect((await on.open(e.h.hallkeeper, next.id, e.eventId)).lineChanges).toMatchObject({ otherPlans: [] });
      expect(await on.printed(e.h.manager, next.id, e.eventId)).not.toContain("Synthetic layout” before");
      expect((await openFor(e.h.manager, e)).lineChanges).toMatchObject({ otherPlans: [] });

      const seen = { snapshotId: e.snapshot.id, forEvent: e.eventId, last: 3 };
      expect(await looked(e.h.hallkeeper, next.id, seen)).toBe(403);
      expect(await looked(e.h.manager, next.id, { ...seen, last: undefined })).toBe(400);
      // Another event's, another sheet's, or asked by another venue: nothing of these.
      const stranger = await on.evening();
      expect(await looked(e.h.manager, next.id, { ...seen, forEvent: stranger.eventId })).toBe(204);
      expect(await looked(e.h.manager, next.id, { ...seen, snapshotId: stranger.snapshot.id })).toBe(204);
      expect(await looked(stranger.h.manager, stranger.plan.id, seen)).toBe(204);
      expect((await on.open(e.h.manager, next.id, e.eventId)).lineChanges?.otherPlans).toHaveLength(1);
      // Two of the three were on the screen when it was pressed: the third is still to be looked at.
      expect(await looked(e.h.manager, next.id, { ...seen, last: 2 })).toBe(204);
      expect((await on.open(e.h.manager, next.id, e.eventId)).lineChanges?.otherPlans).toMatchObject([{ made: [{ number: 3 }] }]);
      expect(await looked(e.h.manager, next.id, seen)).toBe(204);
      expect(await looked(e.h.manager, next.id, seen)).toBe(204);
      expect((await on.open(e.h.manager, next.id, e.eventId)).lineChanges).toMatchObject({ otherPlans: [] });
      const held = await db.select({ by: schema.sheetLineChanges.lookedBy }).from(schema.sheetLineChanges).where(eq(schema.sheetLineChanges.configurationId, e.plan.id));
      expect(held.map((row) => row.by)).toEqual([e.h.manager.id, e.h.manager.id, e.h.manager.id]);
      // Looked at is of the page that said so. The sheet that has the changes still has them.
      expect(tablesOf(await openFor(e.h.manager, e), e).qty).toBe(14);
    }, 60_000);

    it("says nothing where both plans were in use before the change, where it was changed back, or for another event or room", async () => {
      const e = await on.evening();
      const beside = await nextPlan(e);
      await on.approve(e.h, beside.id);
      await on.change(e.h.manager, e, { quantity: 13 });
      const otherPlans = async (configId: string, eventId = e.eventId) => (await on.open(e.h.manager, configId, eventId)).lineChanges?.otherPlans ?? [];
      expect(await otherPlans(beside.id)).toEqual([]);

      const later = await nextPlan(e, "The third plan");
      await on.approve(e.h, later.id);
      expect(await otherPlans(later.id)).toHaveLength(1);
      // The same evening in another room, and another event in this one.
      const roomId = randomUUID();
      await db.insert(schema.spaces).values({ id: roomId, venueId: e.h.venueId, name: "Reception", slug: `reception-${roomId}`, widthM: "20", lengthM: "20", heightM: "4",
        floorPlanOutline: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }] });
      const elsewhere = await on.layout({ ...e.h, roomId }, [e.eventId]);
      await on.approve(e.h, elsewhere.id);
      expect(await otherPlans(elsewhere.id)).toEqual([]);
      const secondEvent = await on.event(e.h);
      const second = await on.layout(e.h, [secondEvent]);
      await on.approve(e.h, second.id);
      expect(await otherPlans(second.id, secondEvent)).toEqual([]);

      await on.change(e.h.manager, e, { quantity: 12, read: 1 });
      expect(await otherPlans(later.id)).toEqual([]);
    }, 60_000);

    it("tells its owner from outside the venue nothing of another plan", async () => {
      const e = await on.evening();
      await on.change(e.h.manager, e, { quantity: 13 });
      const planner = await on.person(null, "planner", "Synthetic planner");
      const next = await on.layout(e.h, [e.eventId], { userId: planner.id });
      await on.approve(e.h, next.id);
      await letInTo(db, e.eventId, planner.id);
      const sheet = await on.open(planner, next.id, e.eventId);
      expect(sheet).not.toHaveProperty("lineChanges");
      expect(JSON.stringify(sheet)).not.toContain(e.plan.id);
    }, 60_000);

    it("closed in the same moment as a change: the change is of the approved sheet, or is refused and nothing is made", async () => {
      for (let round = 0; round < 6; round += 1) {
        const e = await on.evening();
        const [changed] = await Promise.all([on.change(e.h.manager, e, { quantity: 13 }), on.archive(e.plan.id)]);
        if (changed.status !== 201) expect(changed).toMatchObject({ status: 409, code: SHEET_LINE_REFUSALS.notApproved });
        expect(await on.changesHeld(e.plan.id)).toBe(changed.status === 201 ? 1 : 0);
        expect(await on.change(e.h.manager, e, { quantity: 14, read: 1 })).toMatchObject({ status: 409, code: SHEET_LINE_REFUSALS.notApproved });
      }
    }, 120_000);
  });

  describe("a sheet that is served for no event", () => {
    it("tells an owner who is not let in to the event to ask the venue: no number, no name, and the same on paper and from its printed copy", async () => {
      const h = await on.house();
      const planner = await on.person(null, "planner", "Synthetic planner");
      const eventId = await on.event(h);
      await on.book(h, eventId);
      const plan = await on.layout(h, [eventId], { userId: planner.id });
      await on.approve(h, plan.id);
      const table = rowNamed(await on.open(h.manager, plan.id, eventId), plan.tables).key;
      expect(await on.open(planner, plan.id, eventId)).not.toHaveProperty("lineChanges");
      const fiona = await on.person(h.venueId, "staff", "Synthetic Fiona");
      await on.change(fiona, { plan, eventId, table }, { quantity: 13, note: "Nut allergy at table 4", why: "Her mother rang" });

      const ASK = "The venue has changed a line of this sheet for its event. Ask the venue for the number that holds.";
      for (const asked of [eventId, undefined]) {
        const sheet = await on.open(planner, plan.id, asked);
        expect(rowNamed(sheet, plan.tables)).toMatchObject({ qty: 12, notes: APPROVED_NOTE });
        expect(sheet.lineChanges).toEqual({ version: 1, eventId: null, mayChange: false, lines: [], made: [], otherPlans: [], changedForEvent: "ask_the_venue" });
        expect(JSON.stringify(sheet)).not.toMatch(/Fiona|mother|allergy/u);
        const paper = await on.printed(planner, plan.id, asked);
        expect(paper).toContain(ASK);
        expect(paper).not.toMatch(/Fiona|mother|allergy|Was 12/u);
        // The copy they print now says the same as the one before it: it is never one that another print would mend.
        const copy = new URL(sheet.paperCheck?.url ?? "").search;
        expect(copy).not.toContain("&l=");
        expect(await scan(copy)).toEqual({ state: "superseded", currentVersion: 1, lines: "changed_for_its_event" });
      }
      // Changed back, their plan's number holds again and nothing is said.
      await on.change(fiona, { plan, eventId, table }, { quantity: 12, note: APPROVED_NOTE, read: 1 });
      expect(await on.open(planner, plan.id, eventId)).not.toHaveProperty("lineChanges");
      await on.change(fiona, { plan, eventId, table }, { quantity: 14, read: 2 });
      // Let in, they read the number that holds.
      await letInTo(db, eventId, planner.id);
      const sheet = await on.open(planner, plan.id, eventId);
      expect(rowNamed(sheet, plan.tables).qty).toBe(14);
      expect(sheet.lineChanges).not.toHaveProperty("changedForEvent");
    }, 60_000);

    it("sends the venue's own people to its event, for a layout that serves two and holds the room for neither", async () => {
      const h = await on.house();
      const [first, second] = [await on.event(h), await on.event(h)];
      const plan = await on.layout(h, [first, second]);
      await on.approve(h, plan.id);
      const table = rowNamed(await on.open(h.manager, plan.id, first), plan.tables).key;
      expect((await on.open(h.hallkeeper, plan.id)).lineChanges).not.toHaveProperty("changedForEvent");
      await on.change(h.manager, { plan, eventId: first, table }, { quantity: 13 });

      const sheet = await on.open(h.hallkeeper, plan.id);
      expect(rowNamed(sheet, plan.tables).qty).toBe(12);
      expect(sheet.lineChanges).toMatchObject({ eventId: null, lines: [], made: [], changedForEvent: "open_its_event" });
      expect(await on.printed(h.hallkeeper, plan.id)).toContain("A line of this sheet was changed for one of its events. Open the sheet from its event to see the number that holds.");
      const fromIts = await on.open(h.hallkeeper, plan.id, first);
      expect(rowNamed(fromIts, plan.tables).qty).toBe(13);
      for (const eventId of [first, second]) expect((await on.open(h.hallkeeper, plan.id, eventId)).lineChanges).not.toHaveProperty("changedForEvent");
      // An event that is not going ahead any more asks nobody for anything.
      await db.update(schema.events).set({ status: "cancelled" }).where(eq(schema.events.id, first));
      expect((await on.open(h.hallkeeper, plan.id, second)).lineChanges).toMatchObject({ lines: [], made: [] });
      expect((await on.open(h.hallkeeper, plan.id)).lineChanges).not.toHaveProperty("changedForEvent");
    }, 60_000);
  });

  describe("what is kept of its words", () => {
    it("loses the name of a person who is erased: the floor still reads where the chair goes, and the reason goes whole", async () => {
      const e = await on.evening();
      const [person] = await db.insert(schema.contacts).values({ venueId: e.h.venueId, name: "Morag Erasable" }).returning();
      if (person === undefined) throw new Error("no person");
      await on.change(e.h.manager, e, { quantity: 13, note: "Morag Erasable at table 4, on the aisle", why: "Morag Erasable rang about her wheelchair" });
      await on.change(e.h.manager, e, { rowKey: e.lectern, quantity: 2, why: "MORAG ERASABLE and her brother both speak" });
      await on.change(e.h.manager, e, { quantity: 14, read: 1, why: "One more table for the band" });
      const copy = await copyOf(e.h.manager, e.plan.id, e.eventId);
      const approved = await on.stored(e.plan.id);

      expect(await db.transaction((tx) => eraseLockedPerson(tx, person, { actorUserId: e.h.manager.id, now: new Date() }))).toMatchObject({ ok: true });

      const sheet = await openFor(e.h.manager, e);
      expect(tablesOf(sheet, e)).toMatchObject({ qty: 14, notes: "Erased at table 4, on the aisle" });
      expect(sheet.lineChanges?.made.map(({ nowQuantity, why, by }) => ({ nowQuantity, why, by }))).toEqual([
        { nowQuantity: 13, why: null, by: "Synthetic Ailsa" }, { nowQuantity: 2, why: null, by: "Synthetic Ailsa" },
        { nowQuantity: 14, why: "One more table for the band", by: "Synthetic Ailsa" },
      ]);
      const kept = await pool.query<{ row: string; removed: boolean }>("SELECT c::text AS row, words_removed_at IS NOT NULL AS removed FROM sheet_line_changes c WHERE configuration_id = $1 ORDER BY number", [e.plan.id]);
      expect(kept.rows.map(({ row }) => row).join("\n")).not.toMatch(/morag|erasable/iu);
      expect(kept.rows.map(({ removed }) => removed)).toEqual([true, true, false]);
      expect(await on.stored(e.plan.id)).toBe(approved);
      // A copy printed before is not out of date for that: its lines are the sheet's.
      expect(await scan(copy)).toMatchObject({ state: "current", lines: "as_printed" });
    }, 60_000);

    it("loses a changed note and its reason with the plan's own notes, months after the event, and keeps the number and who gave it", async () => {
      const e = await on.evening();
      await on.change(e.h.manager, e, { quantity: 13, note: "Wheelchair at table 4", why: "Her mother rang" });
      const [held] = await db.select({ id: schema.configurations.id }).from(schema.configurations).where(and(eq(schema.configurations.id, e.plan.id), pieceNotesHeld(schema.configurations.id)));
      expect(held?.id).toBe(e.plan.id);
      expect(await removeLapsedPieceNotes(db, [e.plan.id], true)).toMatchObject({ changedLines: 1, failed: 0 });
      expect(tablesOf(await openFor(e.h.manager, e), e).notes).toBe("Wheelchair at table 4");
      expect(await removeLapsedPieceNotes(db, [e.plan.id], false)).toMatchObject({ layouts: 1, changedLines: 1, failed: 0 });

      const sheet = await openFor(e.h.manager, e);
      expect(tablesOf(sheet, e)).toMatchObject({ qty: 13, notes: "" });
      expect(sheet.lineChanges?.made).toMatchObject([{ wasQuantity: 12, nowQuantity: 13, why: null, by: "Synthetic Ailsa" }]);
      const stored = await pool.query<{ row: string }>("SELECT c::text AS row FROM sheet_line_changes c WHERE configuration_id = $1", [e.plan.id]);
      expect(stored.rows[0]?.row).not.toMatch(/wheelchair|mother/iu);
      expect(await db.select({ id: schema.configurations.id }).from(schema.configurations).where(and(eq(schema.configurations.id, e.plan.id), pieceNotesHeld(schema.configurations.id)))).toEqual([]);
      expect(await removeLapsedPieceNotes(db, [e.plan.id], false)).toMatchObject({ layouts: 0, changedLines: 0 });
    }, 60_000);

    it("counts no removal on the plan where a changed line alone had words, since they were never the plan's", async () => {
      const e = await on.evening();
      await removeLapsedPieceNotes(db, [e.plan.id], false);
      const planNow = async () => (await pool.query<Record<string, unknown>>("SELECT removals, notes_removed_at, revision, updated_at FROM configurations WHERE id = $1", [e.plan.id])).rows;
      const before = await planNow();
      await on.change(e.h.manager, e, { rowKey: e.lectern, quantity: 2, why: "Both speak" });
      expect(await removeLapsedPieceNotes(db, [e.plan.id], false)).toMatchObject({ layouts: 1, pieces: 0, changedLines: 1 });
      expect(await planNow()).toEqual(before);
    }, 60_000);
  });

  // The layout's own owner, from outside the venue, let in to the event: their plan's number, the one that holds, and no more.
  it("tells the layout's owner from outside the venue what holds, with no name, time, reason or earlier number", async () => {
    const h: House = await on.house();
    const planner = await on.person(null, "planner", "Synthetic planner");
    const eventId = await on.event(h);
    await on.book(h, eventId);
    const plan = await on.layout(h, [eventId], { userId: planner.id });
    await on.approve(h, plan.id);
    await letInTo(db, eventId, planner.id);
    const table = rowNamed(await on.open(h.manager, plan.id, eventId), plan.tables).key;
    // Not by whoever approved it, whose name every copy of an approved sheet carries.
    const fiona = await on.person(h.venueId, "staff", "Synthetic Fiona");
    await on.change(fiona, { plan, eventId, table }, { quantity: 15, why: "Her mother rang" });
    await on.change(fiona, { plan, eventId, table }, { quantity: 13, read: 1 });

    const sheet = await on.open(planner, plan.id, eventId);
    expect(rowNamed(sheet, plan.tables).qty).toBe(13);
    expect(sheet.lineChanges).toEqual({ version: 1, eventId: null, mayChange: false, made: [], otherPlans: [], lines: [{ rowKey: table, onPlan: 12, noteChanged: false }] });
    const paper = await on.printed(planner, plan.id, eventId);
    expect(paper).toContain("The venue has changed this line since the plan was approved.");
    for (const told of [JSON.stringify(sheet.lineChanges), paper]) expect(told).not.toMatch(/Fiona|mother|Was 15|Changed by/u);
  }, 60_000);

  it("holds an event from another venue away from the line, whatever is linked", async () => {
    const e = await on.evening();
    const other = await on.evening();
    await db.insert(schema.eventConfigurationLinks).values({ eventId: other.eventId, configurationId: e.plan.id, linkType: "source_configuration" });
    expect(await on.change(e.h.manager, { ...e, eventId: other.eventId }, { quantity: 13 })).toMatchObject({ status: 409, code: SHEET_LINE_REFUSALS.eventNotServed });
    expect(await on.changesHeld(e.plan.id)).toBe(0);
    const told: readonly SheetLineChange[] = (await openFor(e.h.manager, e)).lineChanges?.made ?? [];
    expect(told).toEqual([]);
    expect(await db.select().from(schema.eventPlanChanges).where(and(eq(schema.eventPlanChanges.eventId, other.eventId), eq(schema.eventPlanChanges.configurationId, e.plan.id)))).toEqual([]);
  }, 60_000);
});
