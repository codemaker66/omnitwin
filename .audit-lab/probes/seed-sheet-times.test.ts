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
 * in its room inside the booking, else the latest end there of the room's
 * key-less Setup lasting more than an hour (one of an hour or less, the
 * ribbon's own default among them, is no one's doors).
 */
async function storedDoors(pool: Pool, bookingId: string): Promise<string | null> {
  const found = await pool.query<{ doors: Date | null }>(`
    with b as (select event_id, space_id, starts_at, ends_at from bookings where id = $1),
    p as (select ep.* from event_phases ep, b
          where ep.event_id = b.event_id and ep.space_id = b.space_id and ep.starts_at is not null)
    select coalesce(
      (select min(p.starts_at) from p, b
        where (p.template_key = 'arrival' or (p.template_key is null and lower(btrim(p.name)) = 'arrival'))
          and p.starts_at >= b.starts_at and p.starts_at < b.ends_at),
      (select max(p.starts_at + p.duration_minutes * interval '1 minute') from p, b
        where p.template_key is null and lower(btrim(p.name)) = 'setup'
          and p.starts_at + p.duration_minutes * interval '1 minute' >= b.starts_at
          and p.starts_at + p.duration_minutes * interval '1 minute' < b.ends_at
          and p.duration_minutes > 60)
    ) as doors`, [bookingId]);
  const doors = found.rows[0]?.doors ?? null;
  return doors === null ? null : doors.toISOString();
}

// Lab probe, never committed: what the sheet says for every live booking the
// seed writes (the demo week, and the crowded day written beside it), on the
// code under test. Run twice: LAB_SHEET_RUN=before on the default branch's
// sheet code, then LAB_SHEET_RUN=after on the change. The after run prints
// both side by side and holds the change to: a booking whose times moved has
// doors saved inside it; every other booking reads exactly as before.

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

  it("prints the three times for each, and holds the change to the bookings with doors", async () => {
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

    const wedding = rows.find((row) => row.key.startsWith("Grand Hall|") && row.key.endsWith("|2026-09-19T08:00:00.000Z"));
    expect(wedding).toBeDefined();
    if (run === "before") {
      expect(wedding?.instants).toEqual(["2026-09-19T05:00:00.000Z", "2026-09-19T08:00:00.000Z", "2026-09-19T08:00:00.000Z"]);
      return;
    }
    expect(wedding?.instants).toEqual(["2026-09-19T08:00:00.000Z", "2026-09-19T12:00:00.000Z", "2026-09-19T12:00:00.000Z"]);
    const beforeFile = join(out, "notes", "seed-sheet-times-before.jsonl");
    expect(existsSync(beforeFile)).toBe(true);
    const before = new Map(readFileSync(beforeFile, "utf8").trim().split("\n").map((line) => {
      const row = JSON.parse(line) as Row;
      return [row.key, row] as const;
    }));
    const table = ["| Room | Booking | Hire | Before: setup / ready / guests | After: setup / ready / guests | Doors saved |", "|---|---|---|---|---|---|"];
    let moved = 0;
    for (const row of rows) {
      const was = before.get(row.key);
      expect(was, row.key).toBeDefined();
      const same = JSON.stringify(was?.instants) === JSON.stringify(row.instants);
      if (!same) moved += 1;
      // A booking reads as before unless its stored rows hold doors inside it; one that does reads them as guests in.
      if (row.doorsSaved === null) expect(same, row.key).toBe(true);
      else expect(row.instants[2], row.key).toBe(row.doorsSaved);
      table.push(`| ${row.room} | ${row.title} | ${row.hire} | ${was?.setupFrom ?? "?"} / ${was?.readyBy ?? "?"} / ${was?.guestsIn ?? "?"} | ${row.setupFrom} / ${row.readyBy} / ${row.guestsIn} | ${row.doorsSaved === null ? "no" : clock(row.doorsSaved, "Europe/London")} |`);
    }
    table.push("", `${String(rows.length)} bookings; ${String(moved)} read differently after the change.`);
    writeFileSync(join(out, "notes", "seed-sheet-times.md"), table.join("\n") + "\n");
    console.log(table.join("\n"));
    expect(moved).toBeGreaterThan(0);
  }, 300_000);
});
