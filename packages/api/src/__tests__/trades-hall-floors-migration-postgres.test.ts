import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import {
  TRADES_HALL_DATABASE_VENUE_SLUG,
  TRADES_HALL_ENQUIRY_VENUE_SLUG,
  TRADES_HALL_ROOM_FLOORS,
  TRADES_HALL_SHAPED_ROOM_SLUGS,
  TRADES_HALL_VENUE_SLUG as TRADES_HALL_ASSET_VENUE_SLUG,
  placementsOutsideFloor,
  polygonBoundingBox,
  type FloorPlanPoint,
  type TradesHallShapedRoomSlug,
} from "@omnitwin/types";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool, type PoolClient } from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Database } from "../db/client.js";
import * as schema from "../db/schema.js";
import { loadSpacePolygon } from "../lib/placement-validation.js";
import { TRADES_HALL_VENUE_SLUG } from "../lib/venue-site.js";
import { ReverseRefused, parseArguments, runReverse } from "../scripts/reverse-data-migration.js";
import { migrationText, sqlWithoutComments, tagEndingWith } from "./migration-text.js";

// Migration *_trades_hall_drawn_floors (T-773's data release) writes each of
// Trades Hall's three shaped rooms' floor into its row, from its record in
// @omnitwin/types (trades-hall-room-floors), so the API's save check judges the
// floor the planner draws. Its reverse (drizzle/reverse/<tag>.sql, run by
// scripts/reverse-data-migration.ts) puts the seed rectangles back.
//
// Without a database: both files' literals are the records' (the floor, and
// the seed rectangle and size it supersedes), and the venue they key on is the
// database's Trades Hall, not the asset namespace of the same constant name.
//
// On a throwaway schema per case, holding the rows production holds today (the
// seed rectangles, as the public rooms read of 11 November 2026 gave them):
// the migration rewrites the three rows and nothing else, replays inertly,
// skips a database without them, stops and names a row in a shape it does not
// know (writing nothing, the first two rooms included), never holds up a
// layout save, and gives up on a held lock after its lock_timeout. The reverse
// mirrors each of those. On the migrated platform database the migration
// applies under the real triggers and keys, inside a transaction that is
// rolled back.
//
// Platform gate only: the explicitly owned disposable database. Never .env,
// never DATABASE_URL.
const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const url = new URL(target);
  if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" || url.port !== "55477"
    || url.pathname !== "/venviewer_platform_test" || url.search || url.hash) {
    throw new Error("Trades Hall floor migration tests require the explicitly owned disposable platform database");
  }
}

const SUFFIX = "_trades_hall_drawn_floors";
const REVERSE_FOLDER = resolve("drizzle/reverse");

interface Literal {
  readonly slug: string;
  readonly seedWidthM: number;
  readonly seedLengthM: number;
  readonly seedOutline: FloorPlanPoint[];
  readonly floorOutline: FloorPlanPoint[];
}

/** The (slug, seed width, seed length, seed outline, floor outline) rows a file's VALUES list holds, in written order. */
function literalsOf(sql: string): Literal[] {
  const code = sqlWithoutComments(sql);
  const pattern = /\('([a-z-]+)', (\d+\.\d{2}), (\d+\.\d{2}),\s*'(\[[^']*\])'::jsonb,\s*'(\[[^']*\])'::jsonb\)/gu;
  return [...code.matchAll(pattern)].map((match) => ({
    slug: match[1] ?? "",
    seedWidthM: Number(match[2]),
    seedLengthM: Number(match[3]),
    seedOutline: JSON.parse(match[4] ?? "[]") as FloorPlanPoint[],
    floorOutline: JSON.parse(match[5] ?? "[]") as FloorPlanPoint[],
  }));
}

/** The venue slugs a file's code (not its comments) keys rows on. */
function venueSlugsOf(sql: string): string[] {
  return [...sqlWithoutComments(sql).matchAll(/v\.slug = '([^']+)'/gu)].map((match) => match[1] ?? "");
}

async function reverseText(): Promise<string> {
  return readFile(resolve(REVERSE_FOLDER, `${await tagEndingWith(SUFFIX)}.sql`), "utf8");
}

/** The migration's journal `when`: what the migrator writes to its ledger's created_at. */
async function forwardWhen(): Promise<number> {
  const journal = JSON.parse(await readFile(resolve("drizzle/meta/_journal.json"), "utf8")) as { entries: { tag: string; when: number }[] };
  const tag = await tagEndingWith(SUFFIX);
  const entry = journal.entries.find((candidate) => candidate.tag === tag);
  if (entry === undefined) throw new Error(`${tag} is not journaled`);
  return entry.when;
}

describe("the Trades Hall floors migration and its reverse, as written", () => {
  it.each([["the migration", false], ["its reverse", true]] as const)("%s carries each record's floor and the seed rectangle it supersedes, in slug order", async (_name, reverse) => {
    const sql = reverse ? await reverseText() : await migrationText(SUFFIX);
    const literals = literalsOf(sql);
    expect(literals.map((literal) => literal.slug)).toEqual([...TRADES_HALL_SHAPED_ROOM_SLUGS].sort());
    for (const literal of literals) {
      const record = TRADES_HALL_ROOM_FLOORS[literal.slug as TradesHallShapedRoomSlug];
      expect(literal.floorOutline, literal.slug).toEqual(record.outline);
      expect(literal.seedOutline, literal.slug).toEqual(record.supersedes[0].outline);
      const seedBox = polygonBoundingBox(record.supersedes[0].outline);
      expect([literal.seedWidthM, literal.seedLengthM], literal.slug).toEqual([seedBox.widthM, seedBox.lengthM]);
    }
  });

  it.each([["the migration", false], ["its reverse", true]] as const)("%s keys rows on the database's Trades Hall venue, never the asset slug", async (_name, reverse) => {
    const sql = reverse ? await reverseText() : await migrationText(SUFFIX);
    expect(venueSlugsOf(sql)).toEqual([TRADES_HALL_DATABASE_VENUE_SLUG]);
    expect(TRADES_HALL_DATABASE_VENUE_SLUG).toBe(TRADES_HALL_VENUE_SLUG);
    expect(TRADES_HALL_DATABASE_VENUE_SLUG).toBe(TRADES_HALL_ENQUIRY_VENUE_SLUG);
    // The trap: @omnitwin/types' TRADES_HALL_VENUE_SLUG names the assets, not the row.
    expect(TRADES_HALL_ASSET_VENUE_SLUG).toBe("trades-hall");
    expect(venueSlugsOf(sql)).not.toContain(TRADES_HALL_ASSET_VENUE_SLUG);
    // Never a row id: nothing in the code looks like one.
    expect(sqlWithoutComments(sql)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/u);
  });

  it("is a reverse file the migrator never runs: not journaled", async () => {
    const journal = JSON.parse(await readFile(resolve("drizzle/meta/_journal.json"), "utf8")) as { entries: { tag: string }[] };
    const tag = await tagEndingWith(SUFFIX);
    expect(journal.entries.filter((entry) => entry.tag === tag)).toHaveLength(1);
    expect(journal.entries.some((entry) => entry.tag.startsWith("reverse"))).toBe(false);
  });

  it("reads its operator's arguments strictly: one tag, a named host, --apply only when asked", () => {
    expect(parseArguments(["0110_trades_hall_drawn_floors", "--host", "db.example"])).toEqual({ tag: "0110_trades_hall_drawn_floors", apply: false, host: "db.example" });
    expect(parseArguments(["--apply", "--host", "db.example", "0110_trades_hall_drawn_floors"])).toEqual({ tag: "0110_trades_hall_drawn_floors", apply: true, host: "db.example" });
    expect(() => parseArguments(["0110_trades_hall_drawn_floors"])).toThrow(ReverseRefused);
    expect(() => parseArguments(["0110_trades_hall_drawn_floors", "--host"])).toThrow(ReverseRefused);
    expect(() => parseArguments(["0110_trades_hall_drawn_floors", "--host", "--apply"])).toThrow(ReverseRefused);
    expect(() => parseArguments(["--host", "db.example"])).toThrow(ReverseRefused);
    expect(() => parseArguments(["a", "b", "--host", "db.example"])).toThrow(ReverseRefused);
    expect(() => parseArguments(["0110_trades_hall_drawn_floors", "--host", "db.example", "--force"])).toThrow(ReverseRefused);
  });
});

// ---------------------------------------------------------------------------
// On a database
// ---------------------------------------------------------------------------

interface StoredSpace {
  readonly id: string;
  readonly venueId: string;
  readonly name: string;
  readonly slug: string;
  readonly widthM: string;
  readonly lengthM: string;
  readonly heightM: string;
  readonly outline: readonly FloorPlanPoint[];
}

const TRADES_HALL = randomUUID();
const OTHER_VENUE = randomUUID();

const HEIGHTS: Readonly<Record<TradesHallShapedRoomSlug, string>> = { saloon: "5.40", "reception-room": "3.20", "robert-adam-room": "2.18" };

/** A shaped room as production stores it before the migration: its seed rectangle and that rectangle's size. */
function seedRow(slug: TradesHallShapedRoomSlug, venueId = TRADES_HALL): StoredSpace {
  const record = TRADES_HALL_ROOM_FLOORS[slug];
  const outline = record.supersedes[0].outline;
  const box = polygonBoundingBox(outline);
  return { id: randomUUID(), venueId, name: record.name, slug, widthM: box.widthM.toFixed(2), lengthM: box.lengthM.toFixed(2), heightM: HEIGHTS[slug], outline };
}

/** The size the migration must write: the floor's bounds, numeric(6,2). */
function floorSize(slug: TradesHallShapedRoomSlug): { readonly width_m: string; readonly length_m: string } {
  const box = polygonBoundingBox(TRADES_HALL_ROOM_FLOORS[slug].outline);
  return { width_m: box.widthM.toFixed(2), length_m: box.lengthM.toFixed(2) };
}

function centred(widthM: number, lengthM: number): FloorPlanPoint[] {
  return [{ x: -widthM / 2, y: -lengthM / 2 }, { x: widthM / 2, y: -lengthM / 2 }, { x: widthM / 2, y: lengthM / 2 }, { x: -widthM / 2, y: lengthM / 2 }];
}

const INSERT_VENUE = "INSERT INTO venues (id, name, slug, address) VALUES ($1, $2, $3, 'Disposable fixture')";
const INSERT_SPACE = `INSERT INTO spaces (id, venue_id, name, slug, width_m, length_m, height_m, floor_plan_outline, updated_at)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8, '2026-01-01T00:00:00Z')`;

function insertValues(space: StoredSpace): unknown[] {
  return [space.id, space.venueId, space.name, space.slug, space.widthM, space.lengthM, space.heightM, JSON.stringify(space.outline)];
}

interface SpaceRow {
  readonly id: string;
  readonly slug: string;
  readonly width_m: string;
  readonly length_m: string;
  readonly height_m: string;
  readonly floor_plan_outline: FloorPlanPoint[];
  readonly updated_at: Date;
}

interface Failure {
  readonly code: string | undefined;
  readonly message: string;
}

describe.skipIf(target === undefined)("the Trades Hall floors migration against the rows production holds", () => {
  let pool: Pool;
  let client: PoolClient;
  let fixtureSchema: string;
  let rooms: Record<TradesHallShapedRoomSlug, StoredSpace>;
  let bystanders: StoredSpace[];

  beforeEach(async () => {
    if (target === undefined) throw new Error("Explicit target required");
    fixtureSchema = `th_floors_${randomUUID().replaceAll("-", "")}`;
    // Three connections: the migrator's, a layout save's beside it, and a lock holder's.
    pool = new Pool({ connectionString: target, max: 3, options: `-c search_path=${fixtureSchema}` });
    client = await pool.connect();
    await client.query(`CREATE SCHEMA "${fixtureSchema}"`);
    // The migrated tables' own columns, types and keys, so the migration meets what production has.
    await client.query("CREATE TABLE venues (LIKE public.venues INCLUDING ALL)");
    await client.query("CREATE TABLE spaces (LIKE public.spaces INCLUDING ALL)");
    await client.query("CREATE TABLE configurations (space_id uuid NOT NULL REFERENCES spaces (id))");
    // The migrator's ledger as drizzle keeps it, holding this migration: the reverse runs only where the forward ran.
    await client.query("CREATE TABLE __drizzle_migrations (id serial PRIMARY KEY, hash text NOT NULL, created_at bigint)");
    await client.query("INSERT INTO __drizzle_migrations (hash, created_at) VALUES ('fixture', $1)", [await forwardWhen()]);
    await client.query(INSERT_VENUE, [TRADES_HALL, "TEST ONLY Trades Hall", TRADES_HALL_DATABASE_VENUE_SLUG]);
    await client.query(INSERT_VENUE, [OTHER_VENUE, "TEST ONLY other venue", `other-venue-${randomUUID()}`]);
    rooms = { saloon: seedRow("saloon"), "reception-room": seedRow("reception-room"), "robert-adam-room": seedRow("robert-adam-room") };
    bystanders = [
      // Trades Hall's other rooms, which the migration has no business with.
      { id: randomUUID(), venueId: TRADES_HALL, name: "Grand Hall", slug: "grand-hall", widthM: "21.14", lengthM: "10.59", heightM: "6.70", outline: centred(21.14, 10.59) },
      { id: randomUUID(), venueId: TRADES_HALL, name: "North Gallery", slug: "north-gallery", widthM: "8.00", lengthM: "4.00", heightM: "3.00", outline: centred(8, 4) },
      // Another venue's rooms with the same slugs, in the very same rectangles.
      ...TRADES_HALL_SHAPED_ROOM_SLUGS.map((slug) => seedRow(slug, OTHER_VENUE)),
    ];
    for (const space of [...Object.values(rooms), ...bystanders]) await client.query(INSERT_SPACE, insertValues(space));
  });

  afterEach(async () => {
    await client.query("ROLLBACK");
    await client.query(`DROP SCHEMA IF EXISTS "${fixtureSchema}" CASCADE`);
    client.release();
    await pool.end();
  });

  async function rows(): Promise<ReadonlyMap<string, SpaceRow>> {
    const { rows: found } = await client.query<SpaceRow>("SELECT id, slug, width_m, length_m, height_m, floor_plan_outline, updated_at FROM spaces");
    return new Map(found.map((row) => [row.id, row]));
  }

  /** Every row, whole, as text: what a bystander must keep byte for byte. */
  async function wholeRows(): Promise<ReadonlyMap<string, string>> {
    const { rows: found } = await client.query<{ id: string; whole: string }>("SELECT id, to_jsonb(s)::text AS whole FROM spaces s");
    return new Map(found.map((row) => [row.id, row.whole]));
  }

  /** Each row's xmin: the transaction that last wrote it. */
  async function writers(): Promise<ReadonlyMap<string, string>> {
    const { rows: found } = await client.query<{ id: string; xmin: string }>("SELECT id, xmin::text AS xmin FROM spaces");
    return new Map(found.map((row) => [row.id, row.xmin]));
  }

  /** The migrator's shape: the pending file inside one transaction. */
  async function migrate(): Promise<void> {
    await client.query("BEGIN");
    await client.query(await migrationText(SUFFIX));
    await client.query("COMMIT");
  }

  /** The reverse as its operator's script runs it, on this schema and its ledger. */
  async function reverse(apply = true): Promise<readonly string[]> {
    return (await runReverse(client, await tagEndingWith(SUFFIX), { apply, ledger: `"${fixtureSchema}".__drizzle_migrations` })).notices;
  }

  async function failureOf(run: () => Promise<unknown>): Promise<Failure> {
    try {
      await run();
    } catch (error: unknown) {
      await client.query("ROLLBACK");
      const code = typeof error === "object" && error !== null && "code" in error && typeof error.code === "string" ? error.code : undefined;
      return { code, message: error instanceof Error ? error.message : String(error) };
    }
    throw new Error("It rewrote a room it should have refused");
  }

  /** The outline a layout save judges against: the save's own loader, on this schema. */
  async function savedOutline(spaceId: string): Promise<readonly FloorPlanPoint[]> {
    const db: Database = drizzle(client, { schema });
    const outline = await loadSpacePolygon(db, spaceId);
    if (outline === null) throw new Error("The room is missing");
    return outline;
  }

  it("rewrites the three shaped rooms to their records' floors and bounds, keeps every other row, and is inert on replay", async () => {
    const before = await wholeRows();
    await migrate();

    const after = await rows();
    for (const slug of TRADES_HALL_SHAPED_ROOM_SLUGS) {
      const row = after.get(rooms[slug].id);
      expect(row?.floor_plan_outline, slug).toEqual(TRADES_HALL_ROOM_FLOORS[slug].outline);
      expect(row, slug).toMatchObject({ ...floorSize(slug), height_m: HEIGHTS[slug] });
      expect(row?.updated_at.getTime(), slug).toBeGreaterThan(Date.parse("2026-01-01T00:00:00Z"));
    }
    // Census C's check: each room's width and length are its outline's bounds (0007's invariant).
    const { rows: boxes } = await client.query<{ id: string; width: string; length: string; width_m: string; length_m: string }>(`SELECT s.id, s.width_m::text, s.length_m::text,
      ROUND(MAX((p->>'x')::numeric) - MIN((p->>'x')::numeric), 2)::text AS width,
      ROUND(MAX((p->>'y')::numeric) - MIN((p->>'y')::numeric), 2)::text AS length
      FROM spaces s, jsonb_array_elements(s.floor_plan_outline) AS p GROUP BY s.id`);
    expect(boxes).toHaveLength(8);
    for (const box of boxes) expect([box.width_m, box.length_m], box.id).toEqual([box.width, box.length]);

    const whole = await wholeRows();
    for (const bystander of bystanders) expect(whole.get(bystander.id), `${bystander.name} (${bystander.venueId})`).toBe(before.get(bystander.id));

    const written = await writers();
    await migrate();
    expect(await writers()).toEqual(written);
    expect(await wholeRows()).toEqual(whole);
  });

  it("lets a new piece in the Robert Adam Room's lower section save, which the stored rectangle refused, and refuses one beyond the Reception Room's side wall", async () => {
    const lower = [{ positionX: -2.9, positionZ: 6.0 }];
    const beyond = [{ positionX: 5.5, positionZ: 0 }];
    expect(placementsOutsideFloor(lower, await savedOutline(rooms["robert-adam-room"].id))).toHaveLength(1);
    expect(placementsOutsideFloor(beyond, await savedOutline(rooms["reception-room"].id))).toEqual([]);
    await migrate();
    expect(placementsOutsideFloor(lower, await savedOutline(rooms["robert-adam-room"].id))).toEqual([]);
    expect(placementsOutsideFloor(beyond, await savedOutline(rooms["reception-room"].id))).toHaveLength(1);
    // A Saloon alcove, beyond the old rectangle's end wall.
    expect(placementsOutsideFloor([{ positionX: 6.3, positionZ: -1 }], await savedOutline(rooms.saloon.id))).toEqual([]);
  });

  it("does nothing where the rooms are not stored (another venue's database, a test database)", async () => {
    await client.query("DELETE FROM spaces WHERE venue_id = $1 AND slug = ANY($2)", [TRADES_HALL, [...TRADES_HALL_SHAPED_ROOM_SLUGS]]);
    const before = await wholeRows();
    const written = await writers();
    await migrate();
    expect(await wholeRows()).toEqual(before);
    expect(await writers()).toEqual(written);
  });

  it.each([
    { change: "an outline an admin redrew", slug: "saloon" as const,
      sql: "UPDATE spaces SET width_m = 12.5, floor_plan_outline = $2 WHERE id = $1", values: () => [JSON.stringify(centred(12.5, 7))] },
    { change: "the seed rectangle's corners in another order", slug: "saloon" as const,
      sql: "UPDATE spaces SET floor_plan_outline = $2 WHERE id = $1", values: () => {
        const [first, ...rest] = TRADES_HALL_ROOM_FLOORS.saloon.supersedes[0].outline;
        return [JSON.stringify([...rest, first])];
      } },
    { change: "a size some other change rewrote", slug: "saloon" as const, sql: "UPDATE spaces SET length_m = 7.5 WHERE id = $1", values: () => [] },
    { change: "the drawn floor at the seed's size", slug: "robert-adam-room" as const,
      sql: "UPDATE spaces SET floor_plan_outline = $2 WHERE id = $1", values: () => [JSON.stringify(TRADES_HALL_ROOM_FLOORS["robert-adam-room"].outline)] },
  ])("stops on $change, names the row, and writes nothing, the rooms before it included", async ({ slug, sql, values }) => {
    await client.query(sql, [rooms[slug].id, ...values()]);
    const before = await wholeRows();
    const failure = await failureOf(migrate);
    expect(failure.code).toBe("23514");
    expect(failure.message).toContain(`TRADES_HALL_FLOOR_CONFLICT: space ${rooms[slug].id} (${slug}) is `);
    expect(failure.message).toContain("neither the seed rectangle nor the drawn floor");
    expect(await wholeRows()).toEqual(before);
  });

  it("never holds up a layout save that references a room while the migrator's transaction is open", async () => {
    await client.query("BEGIN");
    await client.query(await migrationText(SUFFIX));
    const save = await pool.connect();
    try {
      // A layout's foreign key takes FOR KEY SHARE on its room's row; it must not wait.
      await save.query("SET lock_timeout = '1s'");
      for (const slug of TRADES_HALL_SHAPED_ROOM_SLUGS) await save.query("INSERT INTO configurations (space_id) VALUES ($1)", [rooms[slug].id]);
    } finally {
      save.release();
    }
    await client.query("COMMIT");
    expect((await rows()).get(rooms.saloon.id)).toMatchObject(floorSize("saloon"));
  });

  it("gives up on a room another writer holds, after its own lock_timeout, and writes nothing", async () => {
    const holder = await pool.connect();
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT 1 FROM spaces WHERE id = $1 FOR UPDATE", [rooms.saloon.id]);
      const before = await wholeRows();
      const started = performance.now();
      const failure = await failureOf(migrate);
      const waited = performance.now() - started;
      expect(failure.code).toBe("55P03");
      expect(waited).toBeGreaterThanOrEqual(4_500);
      expect(waited).toBeLessThan(15_000);
      await holder.query("ROLLBACK");
      expect(await wholeRows()).toEqual(before);
    } finally {
      holder.release();
    }
  }, 30_000);

  // --- the reverse ----------------------------------------------------------

  it("reverses the migration: the seed rectangles and their sizes back, every other row kept, inert when run again", async () => {
    const original = await wholeRows();
    await migrate();
    const migrated = await wholeRows();
    // A dry run says what it would do and changes nothing.
    const dry = await runReverse(client, await tagEndingWith(SUFFIX), { apply: false, ledger: `"${fixtureSchema}".__drizzle_migrations` });
    expect(dry.applied).toBe(false);
    expect(dry.notices.filter((notice) => notice.startsWith("TRADES_HALL_FLOOR_REVERSED"))).toHaveLength(3);
    expect(await wholeRows()).toEqual(migrated);

    const notices = await reverse();
    expect(notices.map((notice) => notice.split(":")[0])).toEqual(Array<string>(3).fill("TRADES_HALL_FLOOR_REVERSED"));
    const after = await rows();
    for (const slug of TRADES_HALL_SHAPED_ROOM_SLUGS) {
      const row = after.get(rooms[slug].id);
      expect(row?.floor_plan_outline, slug).toEqual(TRADES_HALL_ROOM_FLOORS[slug].supersedes[0].outline);
      expect(row, slug).toMatchObject({ width_m: rooms[slug].widthM, length_m: rooms[slug].lengthM, height_m: HEIGHTS[slug] });
    }
    const whole = await wholeRows();
    for (const bystander of bystanders) expect(whole.get(bystander.id)).toBe(original.get(bystander.id));

    const written = await writers();
    const again = await reverse();
    expect(again.map((notice) => notice.split(":")[0])).toEqual(Array<string>(3).fill("TRADES_HALL_FLOOR_ALREADY_SEED"));
    expect(await writers()).toEqual(written);
    // And the forward migration applies again from there.
    await migrate();
    const reapplied = await rows();
    for (const slug of TRADES_HALL_SHAPED_ROOM_SLUGS) expect(reapplied.get(rooms[slug].id)?.floor_plan_outline).toEqual(TRADES_HALL_ROOM_FLOORS[slug].outline);
  });

  it("reverses nothing where the rooms are not stored", async () => {
    await client.query("DELETE FROM spaces WHERE venue_id = $1 AND slug = ANY($2)", [TRADES_HALL, [...TRADES_HALL_SHAPED_ROOM_SLUGS]]);
    const before = await wholeRows();
    expect(await reverse()).toEqual([]);
    expect(await wholeRows()).toEqual(before);
  });

  it("stops the reverse on a room in a shape it does not know, names it, and writes nothing", async () => {
    await migrate();
    await client.query("UPDATE spaces SET floor_plan_outline = $2 WHERE id = $1", [rooms["reception-room"].id, JSON.stringify(centred(9, 12))]);
    const before = await wholeRows();
    const failure = await failureOf(() => reverse());
    expect(failure.code).toBe("23514");
    expect(failure.message).toContain(`TRADES_HALL_FLOOR_CONFLICT: space ${rooms["reception-room"].id} (reception-room) is `);
    expect(failure.message).toContain("neither the drawn floor nor the seed rectangle");
    expect(await wholeRows()).toEqual(before);
  });

  it("refuses to run a reverse this build does not carry, or one whose migration never ran here, before writing anything", async () => {
    const tag = await tagEndingWith(SUFFIX);
    const ledger = `"${fixtureSchema}".__drizzle_migrations`;
    await migrate();
    const before = await wholeRows();
    await expect(runReverse(client, "not a tag", { apply: true, ledger })).rejects.toThrow(ReverseRefused);
    await expect(runReverse(client, "0001_not_in_the_journal", { apply: true, ledger })).rejects.toThrow("is not in this build's migration journal");
    await expect(runReverse(client, tag, { apply: true, ledger: "not a ledger" })).rejects.toThrow("schema-qualified table name");
    // A build whose reverse file is missing.
    const folder = await mkdtemp(join(tmpdir(), "th-floors-reverse-"));
    try {
      await mkdir(join(folder, "reverse"));
      await expect(runReverse(client, tag, { apply: true, ledger, reverseFolder: join(folder, "reverse") })).rejects.toThrow("has no reverse file");
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
    // A database whose ledger never recorded the migration, or has no ledger at all.
    await client.query("TRUNCATE __drizzle_migrations");
    await expect(runReverse(client, tag, { apply: true, ledger })).rejects.toThrow("was never applied to this database");
    await expect(runReverse(client, tag, { apply: true, ledger: `"${fixtureSchema}".no_such_ledger` })).rejects.toThrow("was never applied to this database");
    expect(await wholeRows()).toEqual(before);
  });
});

describe.skipIf(target === undefined)("the Trades Hall floors migration on the migrated platform database", () => {
  let pool: Pool;
  let client: PoolClient;

  beforeEach(async () => {
    if (target === undefined) throw new Error("Explicit target required");
    pool = new Pool({ connectionString: target, max: 1, application_name: `th-floors-${randomUUID()}` });
    client = await pool.connect();
  });

  afterEach(async () => {
    await client.query("ROLLBACK");
    client.release();
    await pool.end();
  });

  it("applies and reverses under the real triggers and keys, in a transaction that is rolled back", async () => {
    await client.query("BEGIN");
    const venueId = randomUUID();
    await client.query(INSERT_VENUE, [venueId, "TEST ONLY Trades Hall floors", TRADES_HALL_DATABASE_VENUE_SLUG]);
    const stored = TRADES_HALL_SHAPED_ROOM_SLUGS.map((slug) => seedRow(slug, venueId));
    for (const space of stored) await client.query(INSERT_SPACE, insertValues(space));
    const select = "SELECT id, slug, width_m, length_m, height_m, floor_plan_outline, updated_at FROM spaces WHERE venue_id = $1 ORDER BY slug";
    await client.query(await migrationText(SUFFIX));
    const { rows: migrated } = await client.query<SpaceRow>(select, [venueId]);
    expect(migrated.map((row) => row.slug)).toEqual([...TRADES_HALL_SHAPED_ROOM_SLUGS].sort());
    for (const row of migrated) {
      const slug = row.slug as TradesHallShapedRoomSlug;
      expect(row.floor_plan_outline).toEqual(TRADES_HALL_ROOM_FLOORS[slug].outline);
      expect(row).toMatchObject(floorSize(slug));
    }
    await client.query(await reverseText());
    const { rows: reversed } = await client.query<SpaceRow>(select, [venueId]);
    for (const row of reversed) expect(row.floor_plan_outline).toEqual(TRADES_HALL_ROOM_FLOORS[row.slug as TradesHallShapedRoomSlug].supersedes[0].outline);
    await client.query("ROLLBACK");
    const { rows: [left] } = await client.query<{ count: number }>("SELECT count(*)::int AS count FROM venues WHERE id = $1", [venueId]);
    expect(left?.count).toBe(0);
  });
});
