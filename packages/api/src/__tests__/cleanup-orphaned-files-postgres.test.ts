import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { EnquiryStatusSchema } from "@omnitwin/types";
import * as schema from "../db/schema.js";
import type { Database } from "../db/client.js";
import { cleanupOrphanedFiles, ENQUIRY_FILES_A_RUN, type UploadObjectStore } from "../services/cleanup.js";

// ---------------------------------------------------------------------------
// Orphaned uploads leave the bucket with their rows, on isolated PostgreSQL.
//
// An upload presigned for a loadout but never attached to it, or taken off it
// again, is an orphan once it is a day old. The pass used to delete its row and leave the object
// in the bucket, with nothing pointing at it. Now each orphan's object is
// deleted first, through the store, and only then its row; an object that
// cannot be deleted keeps its row for the next run. The store here is a fake
// that records what it is asked to delete and can refuse a key.
//
// Opt-in, isolated PostgreSQL only. Never consults DATABASE_URL or .env.
// ---------------------------------------------------------------------------

const testUrl = process.env["VENVIEWER_ROUTE_TEST_DATABASE_URL"];
if (testUrl !== undefined) {
  const parsed = new URL(testUrl);
  if (!["postgres:", "postgresql:"].includes(parsed.protocol)
    || parsed.hostname !== "127.0.0.1" || parsed.port !== "55476"
    || parsed.pathname !== "/venviewer_route_atomicity_test"
    || parsed.search !== "" || parsed.hash !== "") {
    throw new Error("Orphaned upload tests require their explicit isolated loopback database");
  }
}

const NOW = new Date("2026-10-27T02:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const STAFF = randomUUID();
const LOADOUT = randomUUID();

/** A fake bucket: what it was asked to delete, and the keys it refuses. */
class FakeStore implements UploadObjectStore {
  readonly removed: string[] = [];
  readonly failing = new Set<string>();
  unreachable = false;
  remove(fileKey: string): Promise<boolean> {
    if (this.unreachable) return Promise.resolve(false);
    if (this.failing.has(fileKey)) return Promise.reject(new Error("R2 answered 500"));
    this.removed.push(fileKey);
    return Promise.resolve(true);
  }
}

describe.skipIf(testUrl === undefined)("orphaned uploads on isolated PostgreSQL", () => {
  let pool: Pool;
  let db: Database;
  const fixtureSchema = `orphaned_files_${randomUUID().replaceAll("-", "")}`;
  const tables: PgTable[] = [schema.files, schema.referencePhotos, schema.venueNights, schema.venueNightItems, schema.venueNightItemPhotos, schema.enquiries];

  beforeAll(async () => {
    pool = new Pool({ connectionString: testUrl, application_name: fixtureSchema, max: 4, options: `-c search_path=${fixtureSchema}` });
    await pool.query(`CREATE SCHEMA "${fixtureSchema}"`);
    for (const table of tables) {
      const config = getTableConfig(table);
      const columns = config.columns.map((column) => {
        let defaultSql = "";
        if (column.name === "id") defaultSql = " primary key default gen_random_uuid()";
        else if (column.name === "created_at" || column.name === "uploaded_at") defaultSql = " default now()";
        else if (typeof column.default === "number") defaultSql = ` default ${String(column.default)}`;
        else if (typeof column.default === "string") defaultSql = ` default '${column.default.replaceAll("'", "''")}'`;
        return `"${column.name}" ${column.getSQLType()}${defaultSql}`;
      });
      await pool.query(`CREATE TABLE "${config.name}" (${columns.join(", ")})`);
    }
    db = drizzle(pool, { schema });
  }, 120_000);

  afterAll(async () => {
    if (pool !== undefined) {
      await pool.query(`DROP SCHEMA IF EXISTS "${fixtureSchema}" CASCADE`);
      await pool.end();
    }
  }, 30_000);

  beforeEach(async () => {
    await pool.query(`TRUNCATE ${tables.map((table) => `"${getTableConfig(table).name}"`).join(", ")}`);
  });

  /** A file row uploaded `ageMs` before NOW; returns its key. */
  async function upload(name: string, ageMs: number, context = "loadout", contextId: string = LOADOUT): Promise<{ id: string; key: string }> {
    const id = randomUUID();
    const key = `private/venues/v/${context}/${contextId}/${name}.jpg`;
    await pool.query(
      `INSERT INTO files (id, file_key, filename, content_type, context, context_id, visibility, uploaded_by, uploaded_at)
       VALUES ($1, $2, $3, 'image/jpeg', $4, $5, 'private', $6, $7)`,
      [id, key, `${name}.jpg`, context, contextId, STAFF, new Date(NOW.getTime() - ageMs)],
    );
    return { id, key };
  }

  /** Puts the file on the loadout; returns the photo's id. */
  async function attach(fileId: string): Promise<string> {
    const id = randomUUID();
    await pool.query("INSERT INTO reference_photos (id, loadout_id, file_id, sort_order) VALUES ($1, $2, $3, 0)", [id, LOADOUT, fileId]);
    return id;
  }

  /** An enquiry in the state given; returns its id. */
  async function enquiry(state: string): Promise<string> {
    const id = randomUUID();
    await pool.query("INSERT INTO enquiries (id, state) VALUES ($1, $2)", [id, state]);
    return id;
  }

  /** Puts the photograph with a thing written on a night. */
  async function keepWithNight(fileId: string): Promise<void> {
    await pool.query("INSERT INTO venue_night_item_photos (item_id, file_id, sort_order) VALUES ($1, $2, 0)", [randomUUID(), fileId]);
  }

  /** One pass on a connection of its own, with `then` done between its first read and its second. */
  async function passWith(store: FakeStore, then: () => Promise<unknown>) {
    const client = await pool.connect();
    const query = client.query.bind(client) as (...args: unknown[]) => Promise<unknown>;
    let meanwhile = 0;
    client.query = (async (...args: unknown[]) => {
      const answer = await query(...args);
      const [asked] = args;
      const text = typeof asked === "string" ? asked : (asked as { readonly text?: string } | undefined)?.text ?? "";
      if (/ for update/iu.test(text) && meanwhile === 0) {
        meanwhile += 1;
        await then();
      }
      return answer;
    }) as typeof client.query;
    try {
      return { result: await cleanupOrphanedFiles(drizzle(client, { schema }), store, NOW), meanwhile };
    } finally {
      client.release(true);
    }
  }

  async function rows(): Promise<string[]> {
    return (await pool.query<{ file_key: string }>("SELECT file_key FROM files ORDER BY file_key")).rows.map((row) => row.file_key);
  }

  it("deletes a day-old orphan's object, then its row, and leaves everything else", async () => {
    const orphan = await upload("abandoned", 2 * DAY);
    const attached = await upload("attached", 2 * DAY);
    await attach(attached.id);
    const fresh = await upload("fresh", 2 * 60 * 60 * 1000);
    const venueFile = await upload("venue-plan", 2 * DAY, "venue");
    const store = new FakeStore();

    expect(await cleanupOrphanedFiles(db, store, NOW)).toEqual({ deleted: 1, ofEnquiries: 0, enquiryFilesWaiting: 0, kept: 0 });

    expect(store.removed).toEqual([orphan.key]);
    expect(await rows()).toEqual([attached.key, fresh.key, venueFile.key].sort());
  });

  it("deletes the object and the row of a photo taken off its loadout", async () => {
    const photo = await upload("taken-off", 2 * DAY);
    const link = await attach(photo.id);
    const store = new FakeStore();
    expect(await cleanupOrphanedFiles(db, store, NOW)).toEqual({ deleted: 0, ofEnquiries: 0, enquiryFilesWaiting: 0, kept: 0 });

    await pool.query("DELETE FROM reference_photos WHERE id = $1", [link]);
    expect(await cleanupOrphanedFiles(db, store, NOW)).toEqual({ deleted: 1, ofEnquiries: 0, enquiryFilesWaiting: 0, kept: 0 });

    expect(store.removed).toEqual([photo.key]);
    expect(await rows()).toEqual([]);
  });

  it("keeps a file put on a loadout just as the pass has read it as an orphan", async () => {
    const attached = await upload("attached-meanwhile", 2 * DAY);
    const orphan = await upload("abandoned", 2 * DAY);
    const store = new FakeStore();
    // The pass runs on a connection of its own, and the photo is stored between its first read and its second.
    // The tables here have no foreign keys, so no lock on the file holds the photo back.
    expect(await passWith(store, () => attach(attached.id))).toEqual({ result: { deleted: 1, ofEnquiries: 0, enquiryFilesWaiting: 0, kept: 0 }, meanwhile: 1 });
    expect(store.removed).toEqual([orphan.key]);
    expect(await rows()).toEqual([attached.key]);
  });

  it("lets go of a night's photograph that nobody kept, and keeps one that is with its night, put there however late", async () => {
    const abandoned = await upload("night-abandoned", 2 * DAY, "night_close");
    const kept = await upload("night-kept", 2 * DAY, "night_close");
    const late = await upload("night-late", 2 * DAY, "night_close");
    const fresh = await upload("night-fresh", 2 * 60 * 60 * 1000, "night_close");
    await keepWithNight(kept.id);
    const store = new FakeStore();
    expect(await passWith(store, () => keepWithNight(late.id))).toEqual({ result: { deleted: 1, ofEnquiries: 0, enquiryFilesWaiting: 0, kept: 0 }, meanwhile: 1 });
    expect(store.removed).toEqual([abandoned.key]);
    expect(await rows()).toEqual([fresh.key, kept.key, late.key]);
  });

  it("lets go of a file sent for an enquiry once the enquiry is gone, counts it apart, and keeps every enquiry that stands its files", async () => {
    // Never sent, under way, decided or put away: each still stands, so each keeps what was sent for it, however old.
    const standing = await Promise.all(EnquiryStatusSchema.options.map(async (state) =>
      upload(`stands-${state}`, 400 * DAY, "enquiry", await enquiry(state))));
    const leaving = await enquiry("submitted");
    const brief = await upload("brief", 400 * DAY, "enquiry", leaving);
    const menu = await upload("menu", 2 * DAY, "enquiry", leaving);
    const abandoned = await upload("abandoned", 2 * DAY);
    const store = new FakeStore();
    expect(await cleanupOrphanedFiles(db, store, NOW)).toEqual({ deleted: 1, ofEnquiries: 0, enquiryFilesWaiting: 0, kept: 0 });
    expect(store.removed).toEqual([abandoned.key]);

    await pool.query("DELETE FROM enquiries WHERE id = $1", [leaving]);
    const again = await upload("abandoned-again", 3 * DAY);
    expect(await cleanupOrphanedFiles(db, store, NOW)).toEqual({ deleted: 3, ofEnquiries: 2, enquiryFilesWaiting: 0, kept: 0 });

    expect(store.removed).toEqual([abandoned.key, again.key, brief.key, menu.key]);
    expect(await rows()).toEqual(standing.map((file) => file.key).sort());
  });

  it("leaves a file whose enquiry went as it was being sent until it is a day old", async () => {
    // The address to send it to is given for an enquiry that stands; the enquiry can go in the moment after.
    const late = await upload("sent-as-it-went", 23 * 60 * 60 * 1000, "enquiry", randomUUID());
    const store = new FakeStore();
    expect(await cleanupOrphanedFiles(db, store, NOW)).toEqual({ deleted: 0, ofEnquiries: 0, enquiryFilesWaiting: 0, kept: 0 });
    expect(await rows()).toEqual([late.key]);

    expect(await cleanupOrphanedFiles(db, store, new Date(NOW.getTime() + DAY))).toEqual({ deleted: 1, ofEnquiries: 1, enquiryFilesWaiting: 0, kept: 0 });
    expect(store.removed).toEqual([late.key]);
    expect(await rows()).toEqual([]);
  });

  it("keeps the row of a gone enquiry's file whose object could not be deleted, and counts it once it has gone", async () => {
    const stuck = await upload("stuck", 3 * DAY, "enquiry", randomUUID());
    const store = new FakeStore();
    store.failing.add(stuck.key);
    expect(await cleanupOrphanedFiles(db, store, NOW)).toEqual({ deleted: 0, ofEnquiries: 0, enquiryFilesWaiting: 0, kept: 1 });
    expect(await rows()).toEqual([stuck.key]);

    store.failing.clear();
    expect(await cleanupOrphanedFiles(db, store, NOW)).toEqual({ deleted: 1, ofEnquiries: 1, enquiryFilesWaiting: 0, kept: 0 });
    expect(await rows()).toEqual([]);
  });

  it("takes ten files of gone enquiries in a run, the oldest first, says how many wait, and holds no photograph back for them", async () => {
    const missing = randomUUID();
    const names = Array.from({ length: ENQUIRY_FILES_A_RUN + 1 }, (_, index) => `sent-${String(index).padStart(2, "0")}`);
    // The first is the oldest. Every one of them is older than the photographs.
    const sent = await Promise.all(names.map((name, index) => upload(name, (400 - index) * DAY, "enquiry", missing)));
    const photographs = await Promise.all([upload("abandoned", 3 * DAY), upload("night-abandoned", 2 * DAY, "night_close")]);
    const store = new FakeStore();
    expect(await cleanupOrphanedFiles(db, store, NOW)).toEqual({ deleted: 12, ofEnquiries: 10, enquiryFilesWaiting: 1, kept: 0 });
    expect(store.removed).toEqual([...photographs, ...sent.slice(0, 10)].map((file) => file.key));
    expect(await rows()).toEqual([sent[10]?.key]);

    expect(await cleanupOrphanedFiles(db, store, NOW)).toEqual({ deleted: 1, ofEnquiries: 1, enquiryFilesWaiting: 0, kept: 0 });
    expect(await rows()).toEqual([]);
  });

  it("lets ten that cannot be deleted hold up none of the ones after them, and counts those apart from what waits", async () => {
    const missing = randomUUID();
    const store = new FakeStore();
    for (let index = 0; index < ENQUIRY_FILES_A_RUN; index += 1) {
      store.failing.add((await upload(`stuck-${String(index)}`, (300 - index) * DAY, "enquiry", missing)).key);
    }
    for (let index = 0; index < ENQUIRY_FILES_A_RUN + 3; index += 1) await upload(`sent-${String(index)}`, (200 - index) * DAY, "enquiry", missing);
    const stuckPhotograph = await upload("stuck-photograph", 2 * DAY);
    store.failing.add(stuckPhotograph.key);
    expect(await cleanupOrphanedFiles(db, store, NOW)).toEqual({ deleted: 10, ofEnquiries: 10, enquiryFilesWaiting: 3, kept: 11 });
    expect(await cleanupOrphanedFiles(db, store, NOW)).toEqual({ deleted: 3, ofEnquiries: 3, enquiryFilesWaiting: 0, kept: 11 });
    expect(await rows()).toHaveLength(11);
  });

  it("touches no file of another kind, though no enquiry has the id it stands under", async () => {
    const others = await Promise.all((["venue", "space", "asset", "competitor_watch", "public_marketing"] as const)
      .map((context) => upload(`kept-${context}`, 400 * DAY, context, randomUUID())));
    const store = new FakeStore();
    expect(await cleanupOrphanedFiles(db, store, NOW)).toEqual({ deleted: 0, ofEnquiries: 0, enquiryFilesWaiting: 0, kept: 0 });
    expect(store.removed).toEqual([]);
    expect(await rows()).toEqual(others.map((file) => file.key).sort());
  });

  it("keeps an orphan whose object could not be deleted, and deletes it on the next run", async () => {
    const stuck = await upload("stuck", 3 * DAY);
    const other = await upload("other", 2 * DAY);
    const store = new FakeStore();
    store.failing.add(stuck.key);

    expect(await cleanupOrphanedFiles(db, store, NOW)).toEqual({ deleted: 1, ofEnquiries: 0, enquiryFilesWaiting: 0, kept: 1 });
    expect(store.removed).toEqual([other.key]);
    expect(await rows()).toEqual([stuck.key]);

    store.failing.clear();
    expect(await cleanupOrphanedFiles(db, store, NOW)).toEqual({ deleted: 1, ofEnquiries: 0, enquiryFilesWaiting: 0, kept: 0 });
    expect(await rows()).toEqual([]);
  });

  it("keeps every orphan when the bucket cannot be reached from here", async () => {
    const orphan = await upload("abandoned", 2 * DAY);
    const store = new FakeStore();
    store.unreachable = true;

    expect(await cleanupOrphanedFiles(db, store, NOW)).toEqual({ deleted: 0, ofEnquiries: 0, enquiryFilesWaiting: 0, kept: 1 });
    expect(await rows()).toEqual([orphan.key]);
  });

  it("skips an orphan that is being attached at that moment", async () => {
    const attaching = await upload("attaching", 2 * DAY);
    const orphan = await upload("abandoned", 2 * DAY);
    const store = new FakeStore();
    // Attaching a photo checks its file's key, which takes this lock on the row.
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT 1 FROM files WHERE id = $1 FOR KEY SHARE", [attaching.id]);

      expect(await cleanupOrphanedFiles(db, store, NOW)).toEqual({ deleted: 1, ofEnquiries: 0, enquiryFilesWaiting: 0, kept: 0 });
      expect(store.removed).toEqual([orphan.key]);
      expect(await rows()).toEqual([attaching.key]);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });
});
