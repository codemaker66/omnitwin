import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sheetTimes } from "@omnitwin/types";
import * as schema from "../db/schema.js";
import { assembleSheetDataV2, resolveTiming } from "../services/hallkeeper-sheet-v2-data.js";
import { summarizeSheet } from "../lib/hallkeeper-summary.js";
import { seedCrowdedDay } from "../test-support/crowded-day-seed.js";

/**
 * The doors a booking's stored phases hold, read from the rows in SQL apart
 * from the sheet's code: the earliest start of an arrival phase of its event
 * in its room inside the booking, and nothing else.
 */
async function storedDoors(pool: Pool, bookingId: string): Promise<string | null> {
  const found = await pool.query<{ doors: Date | null }>(`
    with b as (select event_id, space_id, starts_at, ends_at from bookings where id = $1)
    select min(ep.starts_at) as doors from event_phases ep, b
     where ep.event_id = b.event_id and ep.space_id = b.space_id and ep.starts_at is not null
       and (ep.template_key = 'arrival' or (ep.template_key is null and lower(btrim(ep.name)) = 'arrival'))
       and ep.starts_at >= b.starts_at and ep.starts_at < b.ends_at`, [bookingId]);
  const doors = found.rows[0]?.doors ?? null;
  return doors === null ? null : doors.toISOString();
}

/** Whether a Setup phase of the booking's event in its room ends inside the booking, read the same way. */
async function setupEndsInside(pool: Pool, bookingId: string): Promise<boolean> {
  const found = await pool.query<{ n: string }>(`
    with b as (select event_id, space_id, starts_at, ends_at from bookings where id = $1)
    select count(*)::text as n from event_phases ep, b
     where ep.event_id = b.event_id and ep.space_id = b.space_id and ep.starts_at is not null
       and ep.template_key is null and lower(btrim(ep.name)) = 'setup'
       and ep.starts_at + ep.duration_minutes * interval '1 minute' >= b.starts_at
       and ep.starts_at + ep.duration_minutes * interval '1 minute' < b.ends_at`, [bookingId]);
  return Number(found.rows[0]?.n ?? "0") > 0;
}

// Lab probe, never committed: what the sheet says for every live booking the
// seed writes (the demo week, and the crowded day written beside it), on the
// code under test. Run twice: LAB_SHEET_RUN=before on the default branch's
// sheet code, then LAB_SHEET_RUN=after on the change. The after run prints
// both side by side and holds the change to: a booking reads exactly as before
// unless an arrival of its event starts inside it in its room, and then guests
// come in at that arrival; a Setup's end, however long, is never the doors.

const TARGET = "postgresql://postgres:postgres@127.0.0.1:55477/venviewer_sheet_seed_test";
const run = process.env["LAB_SHEET_RUN"] ?? "";
const out = process.env["LAB_OUT"] ?? "";

interface Row {
  readonly key: string;
  readonly room: string;
  readonly title: string;
  readonly hire: string;
  readonly setupFrom: string;
  readonly readyBy: string;
  readonly guestsIn: string;
  /** The doors the stored rows hold for the booking, read here from the rows themselves (storedDoors), or null. */
  readonly doorsSaved: string | null;
  /** A Setup phase ends inside the booking (setupEndsInside). */
  readonly setupEnds: boolean;
  /** The three instants, setup from, ready by and guests in, as ISO strings. */
  readonly instants: readonly (string | null)[];
}

const clock = (iso: string | null, timeZone: string): string => (iso === null ? "-" : new Date(iso).toLocaleString("en-GB", {
  weekday: "short", hour: "2-digit", minute: "2-digit", timeZone,
}));

describe("what the sheet says for every booking the seed writes", () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  beforeAll(async () => {
    expect(["before", "after"]).toContain(run);
    expect(out).not.toBe("");
    pool = new Pool({ connectionString: TARGET });
    expect((await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name).toBe("venviewer_sheet_seed_test");
    db = drizzle(pool, { schema });
    if (run === "before") await seedCrowdedDay(db);
  }, 120_000);
  afterAll(async () => { await pool?.end(); });

  it("prints the three times for each, and holds the change to the bookings with an arrival inside them", async () => {
    const live = await db.select({
      id: schema.bookings.id, venueId: schema.bookings.venueId, spaceId: schema.bookings.spaceId, eventId: schema.bookings.eventId,
      title: schema.bookings.title, startsAt: schema.bookings.startsAt, endsAt: schema.bookings.endsAt,
      room: schema.spaces.name, timeZone: schema.venues.timezone,
    })
      .from(schema.bookings)
      .innerJoin(schema.spaces, eq(schema.spaces.id, schema.bookings.spaceId))
      .innerJoin(schema.venues, eq(schema.venues.id, schema.bookings.venueId))
      .where(and(isNotNull(schema.bookings.eventId), eq(schema.bookings.status, "active"), isNull(schema.bookings.deletedAt),
        inArray(schema.bookings.kind, ["hold", "ink"])));
    expect(live.length).toBeGreaterThan(20);
    const [someone] = await db.select({ id: schema.users.id }).from(schema.users).limit(1);

    const rows: Row[] = [];
    for (const booking of live.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || a.room.localeCompare(b.room))) {
      if (booking.eventId === null) continue;
      // A layout for the booking's room, linked to its event, as the planner's would be.
      const [layout] = await db.insert(schema.configurations).values({
        venueId: booking.venueId, spaceId: booking.spaceId, userId: someone?.id ?? null,
        name: `LAB ONLY ${run} layout`, layoutStyle: "custom",
      }).returning({ id: schema.configurations.id });
      if (layout === undefined) throw new Error("layout not written");
      await db.insert(schema.eventConfigurationLinks).values({ eventId: booking.eventId, configurationId: layout.id, linkType: "source_configuration" });
      const timing = await resolveTiming(db, { id: layout.id, spaceId: booking.spaceId, venueId: booking.venueId }, booking.eventId);
      const times = sheetTimes({ timing, instructions: null });
      const tz = booking.timeZone;
      rows.push({
        key: `${booking.room}|${booking.title}|${booking.startsAt.toISOString()}`,
        room: booking.room, title: booking.title,
        hire: `${clock(booking.startsAt.toISOString(), tz)} to ${clock(booking.endsAt.toISOString(), tz)}`,
        setupFrom: clock(times.setupFrom, tz), readyBy: clock(times.readyBy, tz), guestsIn: clock(times.guestsIn, tz),
        doorsSaved: await storedDoors(pool, booking.id),
        setupEnds: await setupEndsInside(pool, booking.id),
        instants: [times.setupFrom, times.readyBy, times.guestsIn],
      });
      // The seed's wedding (the Grand Hall, Saturday from 09:00 BST): the whole served sheet, for the web's surfaces.
      if (booking.room === "Grand Hall" && booking.startsAt.toISOString() === "2026-09-19T08:00:00.000Z") {
        const sheet = await assembleSheetDataV2(db, layout.id, "https://venviewer.test", booking.eventId);
        if (sheet === null) throw new Error("the wedding's sheet must assemble");
        mkdirSync(join(out, "notes"), { recursive: true });
        writeFileSync(join(out, "notes", `wedding-sheet-${run}.json`), JSON.stringify({
          payload: sheet.payload,
          summary: summarizeSheet(layout.id, sheet.payload, [], { setupFrom: true }),
        }, null, 1));
      }
    }
    mkdirSync(join(out, "notes"), { recursive: true });
    writeFileSync(join(out, "notes", `seed-sheet-times-${run}.jsonl`), rows.map((row) => JSON.stringify(row)).join("\n") + "\n");

    // The seed's wedding: its four-hour Setup ends inside the booking, and no arrival is saved. Setup from 06:00 and
    // guests in at 09:00, before the change and after it.
    const wedding = rows.find((row) => row.key.startsWith("Grand Hall|") && row.key.endsWith("|2026-09-19T08:00:00.000Z"));
    expect(wedding).toBeDefined();
    expect([wedding?.setupEnds, wedding?.doorsSaved]).toEqual([true, null]);
    expect(wedding?.instants).toEqual(["2026-09-19T05:00:00.000Z", "2026-09-19T08:00:00.000Z", "2026-09-19T08:00:00.000Z"]);
    if (run === "before") return;

    const beforeFile = join(out, "notes", "seed-sheet-times-before.jsonl");
    expect(existsSync(beforeFile)).toBe(true);
    const before = new Map(readFileSync(beforeFile, "utf8").trim().split("\n").map((line) => {
      const row = JSON.parse(line) as Row;
      return [row.key, row] as const;
    }));
    const table = ["| Room | Booking | Hire | Before: setup / ready / guests | After: setup / ready / guests | Arrival saved | A Setup ends inside |", "|---|---|---|---|---|---|---|"];
    let moved = 0;
    let setupsInside = 0;
    for (const row of rows) {
      const was = before.get(row.key);
      expect(was, row.key).toBeDefined();
      const same = JSON.stringify(was?.instants) === JSON.stringify(row.instants);
      if (!same) moved += 1;
      if (row.setupEnds) setupsInside += 1;
      // A booking reads as before unless an arrival of its event starts inside it; one that has one reads it as guests in.
      if (row.doorsSaved === null) expect(same, row.key).toBe(true);
      else expect(row.instants[2], row.key).toBe(row.doorsSaved);
      table.push(`| ${row.room} | ${row.title} | ${row.hire} | ${was?.setupFrom ?? "?"} / ${was?.readyBy ?? "?"} / ${was?.guestsIn ?? "?"} | ${row.setupFrom} / ${row.readyBy} / ${row.guestsIn} | ${row.doorsSaved === null ? "no" : clock(row.doorsSaved, "Europe/London")} | ${row.setupEnds ? "yes" : "no"} |`);
    }
    table.push("", `${String(rows.length)} bookings; ${String(moved)} read differently after the change; ${String(setupsInside)} with a Setup ending inside, none read as doors.`);
    writeFileSync(join(out, "notes", "seed-sheet-times.md"), table.join("\n") + "\n");
    console.log(table.join("\n"));
    // The seed saves no arrival anywhere, so nothing it writes reads differently.
    expect(rows.every((row) => row.doorsSaved === null)).toBe(true);
    expect(moved).toBe(0);
    expect(setupsInside).toBeGreaterThan(0);
  }, 300_000);
});
