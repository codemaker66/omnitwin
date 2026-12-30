import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { Pool as PgPool } from "pg";
import { drizzle as nodeDrizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { HallkeeperSheetV2Schema, dressingWords, emptyDietarySummary, emptyEventInstructions, readEventInstructions, type HallkeeperSheetV2 } from "@omnitwin/types";
import { createDbConnection, type Database, type DatabaseConnection } from "../db/client.js";
import * as schema from "../db/schema.js";
import { configurationReviewRoutes } from "../routes/configuration-reviews.js";
import { configurationRoutes } from "../routes/configurations.js";
import { hallkeeperSheetRoutes } from "../routes/hallkeeper-sheet.js";
import { approveSnapshot } from "../services/sheet-snapshot.js";
import { bodyText } from "./helpers/sheet-paper-reading.js";

// ---------------------------------------------------------------------------
// Audit hallkeeper-ops-5 / types-contracts-1: a setup row carries every
// distinct note of the pieces it gathers ("6ft Round Table" x 8, and the
// linen each of them takes). Each planner note may run to 500 characters, so
// a detailed wedding's row runs well past 2,000. The sheet must still load,
// the layout must still go to the venue, and every note must arrive whole.
//
// What a mock cannot prove: the jsonb round trip of the frozen sheet and the
// strict re-read createSnapshot makes of the row it has just inserted.
//
// Never reads DATABASE_URL/.env. Opt in with the disposable local database
// CI creates for the sheet's access tests (API test files run one at a time):
//   VENVIEWER_SHEET_ACCESS_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:<port>/venviewer_sheet_access_test
// ---------------------------------------------------------------------------

const email = vi.hoisted(() => vi.fn());
vi.mock("../services/email.js", () => ({ sendEmailAsync: email }));

process.env["NODE_ENV"] = "test";
const explicitUrl = process.env["VENVIEWER_SHEET_ACCESS_TEST_DATABASE_URL"];

function assertTestTarget(raw: string): void {
  const url = new URL(raw);
  if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1"
    || url.pathname !== "/venviewer_sheet_access_test" || url.search !== "" || url.hash !== "") {
    throw new Error("Long-note sheet tests require the explicit loopback venviewer_sheet_access_test database");
  }
}

describe("Long-note sheet PostgreSQL target guard", () => {
  it.each([
    "postgresql://user@production.example/venviewer_sheet_access_test",
    "postgresql://postgres@127.0.0.1/production",
    "postgresql://postgres@127.0.0.1/venviewer_sheet_access_test?host=production.example",
  ])("rejects an unsafe target: %s", (url) => {
    expect(() => { assertTestTarget(url); }).toThrow();
  });
});

/** Eight tables' notes, each just under the planner's 500-character limit. */
const TABLE_NOTES: readonly string[] = Array.from({ length: 8 }, (_, index) => {
  const opening = `Table ${String(index + 1)}: the bride's family; one high chair; two nut-free and one gluten-free meal. `;
  const body = (opening + "Seat the elderly guests nearest the aisle, with clear passage to the doors. ".repeat(8)).slice(0, 460).trim();
  return `${body} Last words for table ${String(index + 1)}.`;
});

/** The row's notes as the sheet's readers take them apart (sheet-brief NOTE_SEPARATOR). */
function notesOf(rows: readonly HallkeeperSheetV2["phases"][number]["zones"][number]["rows"][number][]): string[] {
  return rows.flatMap((row) => row.notes.split(" · ").map((part) => part.trim()).filter((part) => part.length > 0));
}

function rowsNamed(sheet: HallkeeperSheetV2, name: string) {
  return sheet.phases.flatMap((phase) => phase.zones.flatMap((zone) => zone.rows)).filter((row) => row.name === name);
}

describe.skipIf(explicitUrl === undefined)("a setup row whose pieces' notes run past 2,000 characters, on PostgreSQL", () => {
  let connection: DatabaseConnection | undefined;
  let migrationPool: PgPool | undefined;
  let db: Database;
  let server: FastifyInstance;

  beforeAll(async () => {
    if (explicitUrl === undefined) throw new Error("Explicit test URL required");
    assertTestTarget(explicitUrl);
    migrationPool = new PgPool({ connectionString: explicitUrl });
    const target = await migrationPool.query<{ database: string }>("SELECT current_database() AS database");
    expect(target.rows[0]?.database).toBe("venviewer_sheet_access_test");
    await migrate(nodeDrizzle(migrationPool), { migrationsFolder: resolve(import.meta.dirname, "../../drizzle") });
    connection = createDbConnection(explicitUrl);
    db = connection.db;
    server = Fastify();
    await server.register(configurationRoutes, { db, prefix: "/configurations" });
    await server.register(configurationReviewRoutes, { db, prefix: "/configurations" });
    await server.register(hallkeeperSheetRoutes, { db, prefix: "/hallkeeper" });
    await server.ready();
  }, 120000);

  afterAll(async () => {
    await server.close();
    await connection?.close();
    await migrationPool?.end();
  });

  /** A wedding of eight round tables in one part of the room, each with its own note, and the linen they take. */
  async function wedding() {
    const venueId = randomUUID(); const roomId = randomUUID(); const configId = randomUUID();
    const plannerId = randomUUID(); const tableId = randomUUID();
    const tableName = `TEST ONLY round table ${tableId}`;
    await db.insert(schema.venues).values({ id: venueId, name: "DEMO ONLY venue", slug: venueId, address: "Local test" });
    await db.insert(schema.spaces).values({
      id: roomId, venueId, name: "DEMO ONLY hall", slug: `room-${roomId}`, widthM: "21", lengthM: "10.5", heightM: "7",
      floorPlanOutline: [{ x: -10.5, y: -5.25 }, { x: 10.5, y: -5.25 }, { x: 10.5, y: 5.25 }, { x: -10.5, y: 5.25 }],
    });
    await db.insert(schema.users).values({ id: plannerId, venueId, email: `${plannerId}@demo.invalid`, name: "DEMO ONLY planner", role: "admin" });
    await db.insert(schema.configurations).values({
      id: configId, venueId, spaceId: roomId, userId: plannerId, name: "DEMO ONLY wedding", slug: `plan-${configId}`,
      layoutStyle: "dinner-rounds", guestCount: 80,
    });
    await db.insert(schema.assetDefinitions).values({ id: tableId, name: tableName, category: "table", widthM: "1.8", depthM: "1.8", heightM: "0.75", collisionType: "box" });
    await db.insert(schema.assetAccessories).values({ parentAssetId: tableId, name: `TEST ONLY linen ${tableId}`, category: "decor", quantityPerParent: 1, phase: "dress", afterDepth: 1 });
    await db.insert(schema.placedObjects).values(TABLE_NOTES.map((notes, index) => ({
      configurationId: configId, assetDefinitionId: tableId,
      positionX: (index * 0.1).toFixed(3), positionY: "0", positionZ: "0",
      metadata: { notes, displayLabel: `Table ${String(index + 1)}` }, coordinateWriteToken: randomUUID(),
    })));
    const headers = { authorization: `Bearer ${JSON.stringify({ id: plannerId, email: `${plannerId}@demo.invalid`, role: "admin", venueId })}` };
    return { configId, tableName, linenName: `TEST ONLY linen ${tableId}`, headers };
  }

  it("serves the live sheet whole, and the browser's own contract reads it", async () => {
    const layout = await wedding();
    const response = await server.inject({ method: "GET", url: `/hallkeeper/${layout.configId}/v2`, headers: layout.headers });
    expect(response.statusCode).toBe(200);
    // HallkeeperPage parses the response with this schema; a refusal here is the page's error screen.
    const parsed = HallkeeperSheetV2Schema.safeParse(response.json<{ data: unknown }>().data);
    expect(parsed.error?.issues ?? []).toEqual([]);
    if (!parsed.success) return;
    const tables = rowsNamed(parsed.data, layout.tableName);
    expect(tables.map((row) => row.notes.length).reduce((sum, length) => sum + length, 0)).toBeGreaterThan(2000);
    expect(notesOf(tables).sort()).toEqual([...TABLE_NOTES].sort());
    expect(notesOf(rowsNamed(parsed.data, layout.linenName)).sort()).toEqual([...TABLE_NOTES].sort());

    // The paper prints every note in full: each ends with words only its tail holds.
    const paper = await server.inject({ method: "GET", url: `/hallkeeper/${layout.configId}/sheet`, headers: layout.headers });
    expect(paper.statusCode).toBe(200);
    const text = bodyText(paper.rawPayload);
    for (const note of TABLE_NOTES) {
      expect(text).toContain(note.slice(0, 30));
      expect(text).toContain(note.slice(-24));
    }
  });

  it("goes to the venue for review, and the frozen sheet keeps every note whole", async () => {
    const layout = await wedding();
    const submitted = await server.inject({ method: "POST", url: `/configurations/${layout.configId}/review/submit`, headers: layout.headers, payload: {} });
    expect(submitted.statusCode).toBe(200);
    const [snapshot] = await db.select().from(schema.configurationSheetSnapshots)
      .where(eq(schema.configurationSheetSnapshots.configurationId, layout.configId));
    const frozen = HallkeeperSheetV2Schema.parse(snapshot?.payload);
    expect(notesOf(rowsNamed(frozen, layout.tableName)).sort()).toEqual([...TABLE_NOTES].sort());
    expect(notesOf(rowsNamed(frozen, layout.linenName)).sort()).toEqual([...TABLE_NOTES].sort());
    const [config] = await db.select({ reviewStatus: schema.configurations.reviewStatus }).from(schema.configurations)
      .where(eq(schema.configurations.id, layout.configId));
    expect(config?.reviewStatus).toBe("submitted");
  });

  // T-1016. Until T-993 a person's erasure could leave one field of a layout's Event details that no longer reads, and
  // a save keeps such a field as it is stored. The whole sheet was refused for it: the page showed its error screen,
  // the layout could not go for review, and a submission's hash held none of the details.
  const ALLERGIES = "Table 5, seat 4: severe shellfish allergy.";
  const filled = (text: string, length: number): string => `${text} ${"Seat her by the door. ".repeat(60)}`.slice(0, length);
  const details = {
    ...emptyEventInstructions(),
    dayOfContact: { name: "TEST ONLY Anna Reid", role: "Planner", phone: "0141 496 0000", email: "anna@example.test" },
    dietary: { ...emptyDietarySummary(), otherAllergies: ALLERGIES },
  };
  it.each([
    { left: "an address with its middle gone", stored: { ...details, dayOfContact: { ...details.dayOfContact, email: "anna.Erased" } },
      allergies: ALLERGIES, email: "", then: `${ALLERGIES} Table 9, seat 1: peanuts.` },
    { left: "an allergy note a letter past its limit", stored: { ...details, dietary: { ...details.dietary, otherAllergies: filled(ALLERGIES, 1001) } },
      allergies: `${filled(ALLERGIES, 967)}\u2026 [cut off here, ask the planner]`, email: "anna@example.test", then: "Table 9, seat 1: peanuts." },
  ])("serves, prints and freezes the sheet of a layout whose Event details hold $left", async ({ stored, allergies, email: shown, then }) => {
    const layout = await wedding();
    await db.update(schema.configurations).set({ metadata: { instructions: stored } }).where(eq(schema.configurations.id, layout.configId));
    /** A save as the Event details sheet sends it: what it read, what is typed over it, and the fields it was told do not read. */
    const save = async (change: (read: ReturnType<typeof readEventInstructions>["instructions"]) => object): Promise<void> => {
      const [row] = await db.select({ metadata: schema.configurations.metadata }).from(schema.configurations).where(eq(schema.configurations.id, layout.configId));
      const { instructions: base, unread } = readEventInstructions((row?.metadata as { instructions?: unknown } | null)?.instructions);
      const saved = await server.inject({ method: "PATCH", url: `/configurations/${layout.configId}`, headers: layout.headers,
        payload: { metadata: { instructions: { ...base, ...change(base) } }, instructionsBase: base, instructionsToReplace: unread } });
      expect(saved.statusCode, saved.body).toBe(200);
    };
    const versions = async () => (await db.select().from(schema.configurationSheetSnapshots).where(eq(schema.configurationSheetSnapshots.configurationId, layout.configId)))
      .sort((a, b) => a.version - b.version);
    const review = (step: "submit" | "withdraw") =>
      server.inject({ method: "POST", url: `/configurations/${layout.configId}/review/${step}`, headers: layout.headers, payload: {} });

    // Another field is saved: the one that does not read stays as it is stored.
    await save(() => ({ accessNotes: "By the south door." }));
    const [row] = await db.select({ metadata: schema.configurations.metadata }).from(schema.configurations).where(eq(schema.configurations.id, layout.configId));
    expect(row?.metadata).toEqual({ instructions: { ...stored, accessNotes: "By the south door." } });

    const page = await server.inject({ method: "GET", url: `/hallkeeper/${layout.configId}/v2`, headers: layout.headers });
    const sheet = HallkeeperSheetV2Schema.parse(page.json<{ data: unknown }>().data);
    expect(sheet.instructions).toMatchObject({ accessNotes: "By the south door.", dietary: { otherAllergies: allergies },
      dayOfContact: { ...details.dayOfContact, email: shown } });
    const paper = await server.inject({ method: "GET", url: `/hallkeeper/${layout.configId}/sheet`, headers: layout.headers });
    expect(paper.statusCode).toBe(200);
    const text = bodyText(paper.rawPayload);
    expect(text).toContain("severe shellfish allergy.");
    expect(text.includes("[cut off here, ask the planner]")).toBe(allergies !== ALLERGIES);

    // It goes to the venue; sent again with nothing changed it is the same version, and with another allergy a new one.
    const first = await review("submit");
    expect(first.statusCode, first.body).toBe(200);
    expect((await versions()).map((one) => HallkeeperSheetV2Schema.parse(one.payload).instructions)).toEqual([sheet.instructions]);
    expect((await review("withdraw")).statusCode).toBe(200);
    expect((await review("submit")).statusCode).toBe(200);
    expect(await versions()).toHaveLength(1);
    expect((await review("withdraw")).statusCode).toBe(200);
    await save((read) => ({ dietary: { ...read.dietary, otherAllergies: then } }));
    expect((await review("submit")).statusCode).toBe(200);
    expect((await versions()).map((one) => HallkeeperSheetV2Schema.parse(one.payload).instructions?.dietary?.otherAllergies)).toEqual([allergies, then]);
  });

  // The planner keeps a table's linen, place setting, chair style and centrepiece with it. None of them was on any
  // sheet, and the hall's rule ordered a black cloth for a table that staff had given white linen.
  describe("whose tables are dressed on the plan", () => {
    const CLOTH = "Black Round Table Linen";
    /** The wedding's eight tables without their notes, these details on the first of them, and the hall's rule: a black cloth for each round table. */
    async function dressedWedding(details: readonly object[]) {
      const layout = await wedding();
      const tables = (await db.select({ id: schema.placedObjects.id, assetId: schema.placedObjects.assetDefinitionId, x: schema.placedObjects.positionX }).from(schema.placedObjects)
        .where(eq(schema.placedObjects.configurationId, layout.configId))).sort((a, b) => Number(a.x) - Number(b.x));
      const [first] = tables;
      if (first === undefined) throw new Error("The wedding has no tables");
      await db.insert(schema.assetAccessories).values({ parentAssetId: first.assetId, name: CLOTH, category: "decor", quantityPerParent: 1, phase: "dress", afterDepth: 1 });
      const dress = async (index: number, more: object): Promise<void> => {
        await db.update(schema.placedObjects).set({ metadata: { displayLabel: `Table ${String(index + 1)}`, ...more }, coordinateWriteToken: randomUUID() })
          .where(eq(schema.placedObjects.id, tables[index]?.id ?? ""));
      };
      for (const index of tables.keys()) await dress(index, details[index] ?? {});
      const review = async (step: "submit" | "withdraw" | "start-review" | "approve"): Promise<void> => {
        const done = await server.inject({ method: "POST", url: `/configurations/${layout.configId}/review/${step}`, headers: layout.headers, payload: {} });
        expect(done.statusCode, done.body).toBe(200);
      };
      const versions = async () => (await db.select().from(schema.configurationSheetSnapshots).where(eq(schema.configurationSheetSnapshots.configurationId, layout.configId)))
        .sort((a, b) => a.version - b.version);
      const page = async (): Promise<HallkeeperSheetV2> => {
        const answer = await server.inject({ method: "GET", url: `/hallkeeper/${layout.configId}/v2`, headers: layout.headers });
        expect(answer.statusCode, answer.body).toBe(200);
        return HallkeeperSheetV2Schema.parse(answer.json<{ data: unknown }>().data);
      };
      const paper = async (): Promise<string> => {
        const answer = await server.inject({ method: "GET", url: `/hallkeeper/${layout.configId}/sheet`, headers: layout.headers });
        expect(answer.statusCode).toBe(200);
        return bodyText(answer.rawPayload);
      };
      const orders = (sheet: HallkeeperSheetV2, name: string): number => rowsNamed(sheet, name).reduce((sum, row) => sum + row.qty, 0);
      /** What the sheet says of the tables, and how many cloths of each colour it orders. */
      const read = (sheet: HallkeeperSheetV2) => ({
        tables: dressingWords(rowsNamed(sheet, layout.tableName)), blackCloths: orders(sheet, CLOTH), whiteCloths: orders(sheet, `White linen (${layout.tableName})`),
      });
      return { ...layout, dress, review, versions, page, paper, read };
    }
    const WHITE = { clothed: true, clothStyle: "white", tableSetting: "dinner" };
    /** What the planner saves for "None". */
    const NONE = { clothed: false, clothStyle: null, tableSetting: null, chairStyle: null, centerpiece: null };

    it("orders a white cloth for white linen and no black one, and says how each table is dressed: served, printed and as it goes to the venue", async () => {
      const layout = await dressedWedding([{ ...WHITE, centerpiece: " candelabra " }, WHITE, WHITE, { ...WHITE, centerpiece: "candelabra" }, WHITE, WHITE, { clothed: true, clothStyle: "black" }, NONE]);
      const said = {
        tables: ["White linen (Tables 1\u20136)", "Black linen (Table 7)", "Dinner place setting (Tables 1\u20136)", "Centrepiece: candelabra (Tables 1, 4)"], blackCloths: 2, whiteCloths: 6,
      };
      const served = await layout.page();
      expect(layout.read(served)).toEqual(said);
      // What the crew takes from the store: each table's own cloth, once.
      expect(served.totals.entries.filter((entry) => /linen/iu.test(entry.name) && !entry.name.startsWith("TEST ONLY")).map((entry) => [entry.name, entry.qty]))
        .toEqual([[CLOTH, 2], [`White linen (${layout.tableName})`, 6]]);
      const paper = await layout.paper();
      expect(paper).toContain(said.tables.join(" \u00b7 "));
      expect(paper).toContain("White linen (TEST ONLY round table");
      await layout.review("submit");
      expect((await layout.versions()).map((version) => layout.read(HallkeeperSheetV2Schema.parse(version.payload)))).toEqual([said]);
    });

    it("orders the cloth that was chosen, all white, all black or none, for tables that nobody named", async () => {
      const unnamed = { displayLabel: undefined };
      for (const [details, said] of [
        [WHITE, { tables: ["White linen", "Dinner place setting"], blackCloths: 0, whiteCloths: 8 }],
        [{ clothed: true, clothStyle: "black" }, { tables: ["Black linen"], blackCloths: 8, whiteCloths: 0 }],
        [NONE, { tables: [], blackCloths: 8, whiteCloths: 0 }],
      ] as const) {
        const layout = await dressedWedding(Array.from({ length: 8 }, () => ({ ...details, ...unnamed })));
        expect(layout.read(await layout.page())).toEqual(said);
      }
      const mixed = await dressedWedding(Array.from({ length: 8 }, (_, index) => ({ ...(index < 3 ? { ...WHITE, centerpiece: "candelabra" } : NONE), ...unnamed })));
      expect(mixed.read(await mixed.page())).toEqual({
        tables: ["White linen (3 of 8 tables)", "Dinner place setting (3 of 8 tables)", "Centrepiece: candelabra (3 of 8 tables)"], blackCloths: 5, whiteCloths: 3,
      });
    });

    it("orders the white cloths once a layout that waits with an older version is withdrawn and sent again, before it is approved", async () => {
      const layout = await dressedWedding(Array.from({ length: 8 }, () => WHITE));
      await layout.review("submit");
      const [version] = await layout.versions();
      if (version === undefined) throw new Error("The layout has no version");
      // The version that waits, as it was frozen before a line said how its tables are dressed: a black cloth for every table.
      const payload = version.payload as HallkeeperSheetV2;
      const phases = payload.phases.map((phase) => ({ ...phase, zones: phase.zones.map((zone) => ({ ...zone, rows: zone.rows.map(({ dressing: _said, ...row }) =>
        (row.name.startsWith("White linen") ? { ...row, key: `dress|${zone.zone}|${CLOTH}|1`, name: CLOTH, afterDepth: 1 } : row)) })) }));
      await db.update(schema.configurationSheetSnapshots).set({ payload: { ...payload, phases }, sourceHash: "7".repeat(64) }).where(eq(schema.configurationSheetSnapshots.id, version.id));
      for (const step of ["withdraw", "submit", "start-review", "approve"] as const) await layout.review(step);
      const approved = await layout.page();
      expect(approved.approval?.version).toBe(2);
      expect(layout.read(approved)).toEqual({ tables: ["White linen", "Dinner place setting"], blackCloths: 0, whiteCloths: 8 });
    });

    it("tells a change of the dressing alone as a change, and the same plan sent again as none", async () => {
      const layout = await dressedWedding([WHITE, WHITE]);
      await layout.review("submit");
      await layout.review("withdraw");
      await layout.review("submit");
      expect(await layout.versions()).toHaveLength(1);
      await layout.review("withdraw");
      await layout.dress(0, { ...WHITE, centerpiece: "candelabra" });
      await layout.review("submit");
      const versions = await layout.versions();
      expect(versions.map((one) => one.version)).toEqual([1, 2]);
      const [before, after] = versions;
      const tablesOf = (version: { readonly payload: unknown } | undefined) => layout.read(HallkeeperSheetV2Schema.parse(version?.payload)).tables;
      expect(tablesOf(before)).toEqual(["White linen (Tables 1\u20132)", "Dinner place setting (Tables 1\u20132)"]);
      expect(tablesOf(after)).toEqual(["White linen (Tables 1\u20132)", "Dinner place setting (Tables 1\u20132)", "Centrepiece: candelabra (Table 1)"]);
      expect(after?.sourceHash).not.toBe(before?.sourceHash);
    });

    it("leaves a sheet approved before its lines said it as it was, served and printed", async () => {
      const layout = await dressedWedding([WHITE, WHITE]);
      await layout.review("submit");
      const [version] = await layout.versions();
      if (version === undefined) throw new Error("The layout has no version");
      // As it was frozen then: no line says how its tables are dressed, and every table has its black cloth.
      const payload = version.payload as HallkeeperSheetV2;
      const phases = payload.phases.map((phase) => ({ ...phase, zones: phase.zones.map((zone) => ({ ...zone,
        rows: zone.rows.filter((row) => !row.name.startsWith("White linen")).map(({ dressing: _said, ...row }) => (row.name === CLOTH ? { ...row, qty: 8 } : row)) })) }));
      const frozen = { ...payload, phases };
      await db.update(schema.configurationSheetSnapshots).set({ payload: frozen, sourceHash: "7".repeat(64) }).where(eq(schema.configurationSheetSnapshots.id, version.id));
      const [plan] = await db.select({ userId: schema.configurations.userId }).from(schema.configurations).where(eq(schema.configurations.id, layout.configId));
      await approveSnapshot(db, version.id, plan?.userId ?? "");
      await db.update(schema.configurations).set({ reviewStatus: "approved" }).where(eq(schema.configurations.id, layout.configId));
      const served = await layout.page();
      expect(served.phases).toEqual(HallkeeperSheetV2Schema.parse(frozen).phases);
      expect(layout.read(served)).toEqual({ tables: [], blackCloths: 8, whiteCloths: 0 });
      expect(await layout.paper()).not.toMatch(/white linen|place setting/iu);
      // Its number and its hash, which its printed code is made from, are its own still.
      expect((await layout.versions()).map((one) => [one.version, one.sourceHash])).toEqual([[1, "7".repeat(64)]]);
    });
  });
});
