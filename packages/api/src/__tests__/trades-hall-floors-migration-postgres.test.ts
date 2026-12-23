import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createHash, randomUUID } from "node:crypto";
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
import { migrate as drizzleMigrate } from "drizzle-orm/node-postgres/migrator";
import { Pool, type PoolClient } from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Database } from "../db/client.js";
import * as schema from "../db/schema.js";
import { loadSpacePolygon } from "../lib/placement-validation.js";
import { TRADES_HALL_VENUE_SLUG } from "../lib/venue-site.js";
import { ReverseRefused, checkTarget, operatorRun, parseArguments, runOperator, runReverse, type ReverseClient } from "../scripts/reverse-data-migration.js";
import { migrationText, sqlWithoutComments, tagEndingWith } from "./migration-text.js";

// Migration *_trades_hall_drawn_floors (T-773's data release) writes each of
// Trades Hall's three shaped rooms' floor into its row, so the API's save check
// judges the floor the planner draws. Its reverse (drizzle/reverse/<tag>.sql,
// run by scripts/reverse-data-migration.ts) puts the seed rectangles back.
//
// Without a database: both files' literals are 0110's own frozen figures (an
// applied migration is never edited), the shaped rooms' records hold that floor
// or name it among the shapes they supersede, the files key on the database's
// Trades Hall venue and never on an id, and the runner checks its operator's
// target and command line; its command rolls a dry run back, commits only with
// --apply, and never prints the URL.
//
// On a throwaway schema per case, holding the rows production holds today (the
// seed rectangles, as census A read them on 4 December 2026): the migration
// rewrites the three rows and nothing else, replays inertly, skips a database
// without them, stops and names a row in a shape it does not know (each guard
// condition on its own, writing nothing, the first two rooms included), never
// holds up a layout save, and gives up on a held lock after its lock_timeout;
// drizzle's own migrator, with its ledger in the schema, stops on an unknown
// shape with 0110 still pending and applies it once the row is reconciled. The
// reverse has the same kinds of case, one per condition of its own guard. On
// the migrated platform database the migration and reverse apply under the
// real triggers and keys, inside a transaction that is rolled back, and the
// runner dry-runs by drizzle's own ledger.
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

interface FrozenRoom {
  readonly seedWidthM: number;
  readonly seedLengthM: number;
  readonly seed: readonly FloorPlanPoint[];
  readonly floor: readonly FloorPlanPoint[];
}

/**
 * 0110's own figures, frozen as it was written: the seed rectangle and size it
 * rewrites from, and the floor it writes. An applied migration is never
 * edited, so it is pinned to this copy, not to the living record, which a
 * later shape (T-662's survey) changes; the record is checked separately to
 * hold this floor or to name it among the shapes it supersedes.
 */
const FROZEN: Readonly<Record<TradesHallShapedRoomSlug, FrozenRoom>> = {
  "reception-room": {
    seedWidthM: 13.4, seedLengthM: 11.2,
    seed: [{ x: -6.7, y: -5.6 }, { x: 6.7, y: -5.6 }, { x: 6.7, y: 5.6 }, { x: -6.7, y: 5.6 }],
    floor: [{ x: -4.8, y: -6 }, { x: 4.8, y: -6 }, { x: 4.8, y: 1 }, { x: 3.65, y: 1 }, { x: 3.65, y: 6 }, { x: -3.65, y: 6 }, { x: -3.65, y: 1 }, { x: -4.8, y: 1 }],
  },
  "robert-adam-room": {
    seedWidthM: 9.7, seedLengthM: 5.6,
    seed: [{ x: -4.85, y: -2.8 }, { x: 4.85, y: -2.8 }, { x: 4.85, y: 2.8 }, { x: -4.85, y: 2.8 }],
    floor: [{ x: -5.7, y: -3.7 }, { x: 5.7, y: -3.7 }, { x: 5.7, y: 3.7 }, { x: -0.1, y: 3.7 }, { x: -0.1, y: 8.7 }, { x: -1.6, y: 8.7 }, { x: -1.6, y: 9 }, { x: -2.4, y: 9 }, { x: -2.4, y: 8.7 }, { x: -3.3, y: 8.7 }, { x: -3.3, y: 9 }, { x: -4.1, y: 9 }, { x: -4.1, y: 8.7 }, { x: -5.7, y: 8.7 }, { x: -5.7, y: 8.2 }, { x: -4.9, y: 7.5 }, { x: -4.6, y: 6.7 }, { x: -4.5, y: 6.2 }, { x: -4.6, y: 5.7 }, { x: -4.9, y: 4.9 }, { x: -5.7, y: 4.2 }, { x: -5.7, y: 3.7 }],
  },
  "saloon": {
    seedWidthM: 12, seedLengthM: 7,
    seed: [{ x: -6, y: -3.5 }, { x: 6, y: -3.5 }, { x: 6, y: 3.5 }, { x: -6, y: 3.5 }],
    floor: [{ x: -5.95, y: -3.45 }, { x: 5.95, y: -3.45 }, { x: 5.95, y: -1.95 }, { x: 6.55, y: -1.95 }, { x: 6.55, y: -0.15 }, { x: 5.95, y: -0.15 }, { x: 5.95, y: 0.15 }, { x: 6.55, y: 0.15 }, { x: 6.55, y: 1.95 }, { x: 5.95, y: 1.95 }, { x: 5.95, y: 3.45 }, { x: -5.95, y: 3.45 }, { x: -5.95, y: 1.95 }, { x: -6.55, y: 1.95 }, { x: -6.55, y: 0.15 }, { x: -5.95, y: 0.15 }, { x: -5.95, y: -0.15 }, { x: -6.55, y: -0.15 }, { x: -6.55, y: -1.95 }, { x: -5.95, y: -1.95 }],
  },
};

/** The migration's journal `when`: what the migrator writes to its ledger's created_at. */
async function forwardWhen(): Promise<number> {
  const journal = JSON.parse(await readFile(resolve("drizzle/meta/_journal.json"), "utf8")) as { entries: { tag: string; when: number }[] };
  const tag = await tagEndingWith(SUFFIX);
  const entry = journal.entries.find((candidate) => candidate.tag === tag);
  if (entry === undefined) throw new Error(`${tag} is not journaled`);
  return entry.when;
}

/** The checksum drizzle's migrator writes beside it: of the file's own text. */
async function forwardHash(): Promise<string> {
  return createHash("sha256").update(await readFile(resolve(`drizzle/${await tagEndingWith(SUFFIX)}.sql`), "utf8")).digest("hex");
}

describe("the Trades Hall floors migration and its reverse, as written", () => {
  it.each([["the migration", false], ["its reverse", true]] as const)("%s carries 0110's frozen floors, seed rectangles and seed sizes, in slug order", async (_name, reverse) => {
    const sql = reverse ? await reverseText() : await migrationText(SUFFIX);
    const literals = literalsOf(sql);
    expect(literals.map((literal) => literal.slug)).toEqual([...TRADES_HALL_SHAPED_ROOM_SLUGS].sort());
    for (const literal of literals) {
      const frozen = FROZEN[literal.slug as TradesHallShapedRoomSlug];
      expect(literal.floorOutline, literal.slug).toEqual(frozen.floor);
      expect(literal.seedOutline, literal.slug).toEqual(frozen.seed);
      expect([literal.seedWidthM, literal.seedLengthM], literal.slug).toEqual([frozen.seedWidthM, frozen.seedLengthM]);
      const seedBox = polygonBoundingBox(frozen.seed);
      expect([seedBox.widthM, seedBox.lengthM], literal.slug).toEqual([frozen.seedWidthM, frozen.seedLengthM]);
    }
  });

  it("is the floor each record holds, or one it names among the shapes it supersedes", () => {
    for (const slug of TRADES_HALL_SHAPED_ROOM_SLUGS) {
      const record = TRADES_HALL_ROOM_FLOORS[slug];
      const known = [record.outline, ...record.supersedes.map((shape) => shape.outline)];
      expect(known.some((outline) => JSON.stringify(outline) === JSON.stringify(FROZEN[slug].floor)), slug).toBe(true);
      expect(record.supersedes.some((shape) => JSON.stringify(shape.outline) === JSON.stringify(FROZEN[slug].seed)), slug).toBe(true);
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

  it("runs only against the host the operator names, and never repeats the URL in a refusal", () => {
    const url = "postgresql://user:secret@db-host:5432/app";
    expect(checkTarget(url, "db-host")).toBe(url);
    const refusals: [string | undefined, string, RegExp][] = [
      [undefined, "db-host", /DATABASE_URL is required/u],
      ["  ", "db-host", /DATABASE_URL is required/u],
      ["not a url", "db-host", /not a URL/u],
      [url, "other.example", /--host does not name/u],
      [url, "DB-HOST", /--host does not name/u],
      ["postgresql://user:secret@db-host/app?host=other.example", "db-host", /names a host in its query/u],
      ["postgresql://user:secret@db-host/app?hostaddr=10.0.0.9", "db-host", /names a host in its query/u],
    ];
    for (const [databaseUrl, host, message] of refusals) {
      let refused: unknown;
      try { checkTarget(databaseUrl, host); } catch (error: unknown) { refused = error; }
      expect(refused, `${String(databaseUrl)} / ${host}`).toBeInstanceOf(ReverseRefused);
      expect((refused as Error).message).toMatch(message);
      expect((refused as Error).message).not.toContain("secret");
    }
  });

  it("carries the operator's tag, --apply and checked target into the run", () => {
    const env = { DATABASE_URL: "postgresql://user:secret@db-host/app" };
    expect(operatorRun(["0110_trades_hall_drawn_floors", "--host", "db-host"], env))
      .toEqual({ tag: "0110_trades_hall_drawn_floors", apply: false, databaseUrl: env.DATABASE_URL });
    expect(operatorRun(["0110_trades_hall_drawn_floors", "--host", "db-host", "--apply"], env).apply).toBe(true);
    expect(() => operatorRun(["0110_trades_hall_drawn_floors", "--host", "other.example", "--apply"], env)).toThrow(ReverseRefused);
    expect(() => operatorRun(["0110_trades_hall_drawn_floors", "--host", "db-host"], {})).toThrow(ReverseRefused);
  });

  // The script's own path, with the connection injected: what runs against
  // production when an operator types the command. A dry run must roll back,
  // never commit; a failure must exit 1 with a bounded line, never the URL.
  describe("the operator's command (runOperator, as the script runs it)", () => {
    const URL_WITH_SECRET = "postgresql://user:secret@db-host/app";
    const TAG = "0110_trades_hall_drawn_floors";

    function fakeDatabase(options: { readonly reverseFails?: Error; readonly connectFails?: Error; readonly releaseFails?: Error } = {}) {
      const statements: string[] = [];
      const lines = { log: [] as string[], error: [] as string[] };
      let connected = 0;
      let released = 0;
      const client: ReverseClient = {
        query(text: string) {
          statements.push(text);
          if (text.startsWith("SELECT to_regclass")) return Promise.resolve({ rows: [{ present: true }] });
          if (text.startsWith("SELECT hash FROM")) return forwardHash().then((hash) => ({ rows: [{ hash }] }));
          if (options.reverseFails !== undefined && text.includes("reverse_floors")) return Promise.reject(options.reverseFails);
          return Promise.resolve({ rows: [] });
        },
        on: () => client,
        removeListener: () => client,
      };
      return {
        statements,
        lines,
        connected: () => connected,
        released: () => released,
        connect: (databaseUrl: string) => {
          connected += 1;
          expect(databaseUrl).toBe(URL_WITH_SECRET);
          if (options.connectFails !== undefined) return Promise.reject(options.connectFails);
          return Promise.resolve({ client, release: () => {
            released += 1;
            return options.releaseFails === undefined ? Promise.resolve() : Promise.reject(options.releaseFails);
          } });
        },
        output: { log: (line: string) => { lines.log.push(line); }, error: (line: string) => { lines.error.push(line); } },
      };
    }
    const ended = (statements: readonly string[]) => statements.filter((text) => text === "COMMIT" || text === "ROLLBACK");

    it("rolls a dry run back and never commits it; commits only with --apply", async () => {
      const dry = fakeDatabase();
      expect(await runOperator([TAG, "--host", "db-host"], { DATABASE_URL: URL_WITH_SECRET }, dry.connect, dry.output)).toBe(0);
      expect(ended(dry.statements)).toEqual(["ROLLBACK"]);
      expect(dry.statements).not.toContain("COMMIT");
      expect(JSON.parse(dry.lines.log[0] ?? "{}")).toMatchObject({ status: "dry run, rolled back", tag: TAG, applied: false });
      expect(dry.released()).toBe(1);

      const applied = fakeDatabase();
      expect(await runOperator([TAG, "--host", "db-host", "--apply"], { DATABASE_URL: URL_WITH_SECRET }, applied.connect, applied.output)).toBe(0);
      expect(ended(applied.statements)).toEqual(["COMMIT"]);
      expect(JSON.parse(applied.lines.log[0] ?? "{}")).toMatchObject({ status: "reversed", applied: true });
      expect(applied.released()).toBe(1);
    });

    it("refuses before connecting when the target is wrong, and exits 1 with the refusal", async () => {
      const db = fakeDatabase();
      expect(await runOperator([TAG, "--host", "other-host"], { DATABASE_URL: URL_WITH_SECRET }, db.connect, db.output)).toBe(1);
      expect(db.connected()).toBe(0);
      expect(db.lines.log).toEqual([]);
      expect(JSON.parse(db.lines.error[0] ?? "{}")).toEqual({ status: "failed", reason: "--host does not name DATABASE_URL's host; nothing was run" });
    });

    it("exits 1 with a bounded line, never the URL, when anything else fails", async () => {
      const db = fakeDatabase({ connectFails: Object.assign(new Error(`connect ECONNREFUSED ${URL_WITH_SECRET}`), { code: "ECONNREFUSED" }) });
      expect(await runOperator([TAG, "--host", "db-host"], { DATABASE_URL: URL_WITH_SECRET }, db.connect, db.output)).toBe(1);
      expect(db.lines.error).toHaveLength(1);
      expect(JSON.parse(db.lines.error[0] ?? "{}")).toEqual({ status: "failed", reason: "The reverse failed; no commit was reported", code: "ECONNREFUSED" });
      expect(db.lines.error[0]).not.toContain("secret");
      expect(db.lines.error[0]).not.toContain("db-host");
    });

    it("says a committed reverse was committed when the connection then fails to close", async () => {
      const db = fakeDatabase({ releaseFails: new Error(`socket closed for ${URL_WITH_SECRET}`) });
      expect(await runOperator([TAG, "--host", "db-host", "--apply"], { DATABASE_URL: URL_WITH_SECRET }, db.connect, db.output)).toBe(1);
      expect(ended(db.statements)).toEqual(["COMMIT"]);
      expect(JSON.parse(db.lines.log[0] ?? "{}")).toMatchObject({ status: "reversed", applied: true });
      expect(db.lines.error.map((line) => JSON.parse(line) as unknown)).toEqual([
        { status: "failed", reason: "The reverse was committed; the connection did not close cleanly" },
      ]);
      expect(db.lines.error.join("")).not.toContain("secret");
    });

    it("names the reverse's own conflict, rolls back and gives the connection back", async () => {
      const conflict = Object.assign(new Error("TRADES_HALL_FLOOR_CONFLICT: space s (saloon) is 12.50 x 7.00 m"), { code: "23514" });
      const db = fakeDatabase({ reverseFails: conflict });
      expect(await runOperator([TAG, "--host", "db-host", "--apply"], { DATABASE_URL: URL_WITH_SECRET }, db.connect, db.output)).toBe(1);
      expect(ended(db.statements)).toEqual(["ROLLBACK"]);
      expect(db.released()).toBe(1);
      expect(JSON.parse(db.lines.error[0] ?? "{}")).toEqual({ status: "failed", reason: conflict.message, code: "23514" });
    });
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
  const frozen = FROZEN[slug];
  return { id: randomUUID(), venueId, name: TRADES_HALL_ROOM_FLOORS[slug].name, slug,
    widthM: frozen.seedWidthM.toFixed(2), lengthM: frozen.seedLengthM.toFixed(2), heightM: HEIGHTS[slug], outline: frozen.seed };
}

/** The size the migration must write: the floor's bounds, numeric(6,2). */
function floorSize(slug: TradesHallShapedRoomSlug): { readonly width_m: string; readonly length_m: string } {
  const box = polygonBoundingBox(FROZEN[slug].floor);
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
    await client.query("INSERT INTO __drizzle_migrations (hash, created_at) VALUES ($2, $1)", [await forwardWhen(), await forwardHash()]);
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
      expect(row?.floor_plan_outline, slug).toEqual(FROZEN[slug].floor);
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
        const [first, ...rest] = FROZEN.saloon.seed;
        return [JSON.stringify([...rest, first])];
      } },
    { change: "a size some other change rewrote", slug: "saloon" as const, sql: "UPDATE spaces SET length_m = 7.5 WHERE id = $1", values: () => [] },
    { change: "the drawn floor at the seed's size", slug: "robert-adam-room" as const,
      sql: "UPDATE spaces SET floor_plan_outline = $2 WHERE id = $1", values: () => [JSON.stringify(FROZEN["robert-adam-room"].floor)] },
    // One condition at a time, so no single term of the guard can be dropped unseen.
    { change: "the seed outline and length with another width", slug: "saloon" as const,
      sql: "UPDATE spaces SET width_m = 12.10 WHERE id = $1", values: () => [] },
    { change: "a rectangle at the drawn floor's bounds and size, not the floor", slug: "saloon" as const,
      sql: "UPDATE spaces SET width_m = 13.10, length_m = 6.90, floor_plan_outline = $2 WHERE id = $1", values: () => [JSON.stringify(centred(13.1, 6.9))] },
    { change: "the drawn floor and its width with another length", slug: "saloon" as const,
      sql: "UPDATE spaces SET width_m = 13.10, length_m = 7.00, floor_plan_outline = $2 WHERE id = $1", values: () => [JSON.stringify(FROZEN.saloon.floor)] },
    { change: "the drawn floor and its length with another width", slug: "saloon" as const,
      sql: "UPDATE spaces SET width_m = 12.00, length_m = 6.90, floor_plan_outline = $2 WHERE id = $1", values: () => [JSON.stringify(FROZEN.saloon.floor)] },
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
      expect(row?.floor_plan_outline, slug).toEqual(FROZEN[slug].seed);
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
    for (const slug of TRADES_HALL_SHAPED_ROOM_SLUGS) expect(reapplied.get(rooms[slug].id)?.floor_plan_outline).toEqual(FROZEN[slug].floor);
  });

  it("reverses nothing where the rooms are not stored", async () => {
    await client.query("DELETE FROM spaces WHERE venue_id = $1 AND slug = ANY($2)", [TRADES_HALL, [...TRADES_HALL_SHAPED_ROOM_SLUGS]]);
    const before = await wholeRows();
    expect(await reverse()).toEqual([]);
    expect(await wholeRows()).toEqual(before);
  });

  it.each([
    { change: "the drawn floor at the seed's size", sql: "UPDATE spaces SET width_m = 13.40, length_m = 11.20 WHERE id = $1", values: () => [] },
    { change: "the drawn floor at a third size", sql: "UPDATE spaces SET width_m = 9.70 WHERE id = $1", values: () => [] },
    { change: "the drawn floor and its width with another length", sql: "UPDATE spaces SET length_m = 12.10 WHERE id = $1", values: () => [] },
    { change: "the seed outline at the drawn floor's size", sql: "UPDATE spaces SET floor_plan_outline = $2 WHERE id = $1", values: () => [JSON.stringify(FROZEN["reception-room"].seed)] },
    { change: "the seed outline and length with another width", sql: "UPDATE spaces SET floor_plan_outline = $2, width_m = 13.50, length_m = 11.20 WHERE id = $1", values: () => [JSON.stringify(FROZEN["reception-room"].seed)] },
    { change: "the seed outline and width with another length", sql: "UPDATE spaces SET floor_plan_outline = $2, width_m = 13.40, length_m = 11.30 WHERE id = $1", values: () => [JSON.stringify(FROZEN["reception-room"].seed)] },
  ])("stops the reverse on $change, names the row, and writes nothing", async ({ sql, values }) => {
    await migrate();
    await client.query(sql, [rooms["reception-room"].id, ...values()]);
    const before = await wholeRows();
    const failure = await failureOf(() => reverse());
    expect(failure.code).toBe("23514");
    expect(failure.message).toContain(`TRADES_HALL_FLOOR_CONFLICT: space ${rooms["reception-room"].id} (reception-room) is `);
    expect(await wholeRows()).toEqual(before);
  });

  it("gives up the reverse on a room another writer holds, after its own lock_timeout, and writes nothing", async () => {
    await migrate();
    const holder = await pool.connect();
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT 1 FROM spaces WHERE id = $1 FOR UPDATE", [rooms.saloon.id]);
      const before = await wholeRows();
      const started = performance.now();
      const failure = await failureOf(() => reverse());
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

  it("never holds up a layout save while the reverse's transaction is open", async () => {
    await migrate();
    await client.query("BEGIN");
    await client.query(await reverseText());
    const save = await pool.connect();
    try {
      await save.query("SET lock_timeout = '1s'");
      for (const slug of TRADES_HALL_SHAPED_ROOM_SLUGS) await save.query("INSERT INTO configurations (space_id) VALUES ($1)", [rooms[slug].id]);
    } finally {
      save.release();
    }
    await client.query("COMMIT");
    expect((await rows()).get(rooms.saloon.id)?.floor_plan_outline).toEqual(FROZEN.saloon.seed);
  });

  // The deploy's own path: drizzle's migrator, with its ledger in this schema, running 0110 as the one pending file.
  it("stops the real migrator on a room it does not know, keeps 0110 pending in the ledger, and applies it once the row is reconciled", async () => {
    const folder = await mkdtemp(join(tmpdir(), "th-floors-migrator-"));
    try {
      const tag = await tagEndingWith(SUFFIX);
      await mkdir(join(folder, "meta"));
      await writeFile(join(folder, "meta/_journal.json"), JSON.stringify({ version: "7", dialect: "postgresql",
        entries: [{ idx: 0, version: "7", when: await forwardWhen(), tag, breakpoints: true }] }));
      await writeFile(join(folder, `${tag}.sql`), await migrationText(SUFFIX));
      const run = () => drizzleMigrate(drizzle(client), { migrationsFolder: folder, migrationsSchema: fixtureSchema, migrationsTable: "migrator_ledger" });
      const ledgerRows = async () => (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM "${fixtureSchema}".migrator_ledger`)).rows[0]?.n;
      await client.query("UPDATE spaces SET floor_plan_outline = $2, width_m = 12.50 WHERE id = $1", [rooms.saloon.id, JSON.stringify(centred(12.5, 7))]);
      const before = await wholeRows();
      // drizzle reports "Failed query: ..." and carries PostgreSQL's own error as its cause.
      let refused: unknown;
      try { await run(); } catch (error: unknown) { refused = error; await client.query("ROLLBACK"); }
      const chain: { code?: unknown; message?: unknown }[] = [];
      for (let cause = refused; typeof cause === "object" && cause !== null && chain.length < 5; cause = (cause as { cause?: unknown }).cause) {
        chain.push(cause as { code?: unknown; message?: unknown });
      }
      expect(chain.map((error) => error.code)).toContain("23514");
      expect(chain.map((error) => String(error.message)).join(" | "))
        .toContain(`TRADES_HALL_FLOOR_CONFLICT: space ${rooms.saloon.id} (saloon) is 12.50 x 7.00 m`);
      expect(await ledgerRows()).toBe(0);
      expect(await wholeRows()).toEqual(before);
      // Reconciled to the seed rectangle, the same journal applies it, once.
      await client.query("UPDATE spaces SET floor_plan_outline = $2, width_m = 12.00 WHERE id = $1", [rooms.saloon.id, JSON.stringify(FROZEN.saloon.seed)]);
      await run();
      expect(await ledgerRows()).toBe(1);
      for (const slug of TRADES_HALL_SHAPED_ROOM_SLUGS) expect((await rows()).get(rooms[slug].id)?.floor_plan_outline, slug).toEqual(FROZEN[slug].floor);
      await run();
      expect(await ledgerRows()).toBe(1);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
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
    // A database whose ledger holds another file at that time.
    await client.query("UPDATE __drizzle_migrations SET hash = 'another file'");
    await expect(runReverse(client, tag, { apply: true, ledger })).rejects.toThrow("holds another file at");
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

  it("dry-runs the reverse by drizzle's own ledger, where the migrator recorded 0110, and commits nothing", async () => {
    const outcome = await runReverse(client, await tagEndingWith(SUFFIX), { apply: false });
    expect(outcome.applied).toBe(false);
    // This database holds no Trades Hall rooms, so there is nothing to say about any.
    expect(outcome.notices).toEqual([]);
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
      expect(row.floor_plan_outline).toEqual(FROZEN[slug].floor);
      expect(row).toMatchObject(floorSize(slug));
    }
    await client.query(await reverseText());
    const { rows: reversed } = await client.query<SpaceRow>(select, [venueId]);
    for (const row of reversed) expect(row.floor_plan_outline).toEqual(FROZEN[row.slug as TradesHallShapedRoomSlug].seed);
    await client.query("ROLLBACK");
    const { rows: [left] } = await client.query<{ count: number }>("SELECT count(*)::int AS count FROM venues WHERE id = $1", [venueId]);
    expect(left?.count).toBe(0);
  });
});
