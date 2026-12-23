import { SQL, getTableColumns, is } from "drizzle-orm";
import { PgDialect, getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { activities } from "../db/schema.js";
import { migrationText, sqlWithoutComments } from "./migration-text.js";

// ---------------------------------------------------------------------------
// A call or a note kept where it belongs (T-1023): the migration as written.
//
// It widens the deals' notes, on a table that has rows. It must add what the
// Drizzle schema declares and no more, touch nothing in today's rows but the
// venue it gives each, and hold its locks for a bounded time. What the
// database then does with it is activity-notes-migration-postgres.test.ts.
// Found through the journal by the stable half of its tag, so a renumber
// does not touch this file.
// ---------------------------------------------------------------------------

const MIGRATION = "_activity_notes_anywhere";
const dialect = new PgDialect();
const oneLine = (text: string): string => text.replace(/\s+/gu, " ").trim();
/** Its statements as the migrator sends them, without their comments, each on one line. */
const written = async (): Promise<string[]> =>
  (await migrationText(MIGRATION)).split("--> statement-breakpoint").map((part) => oneLine(sqlWithoutComments(part)));

/** What the table held before this migration. */
const BEFORE = ["id", "opportunity_id", "type", "body", "created_by", "created_at"];
/** The records a note can be on, with the key that holds each to the note's venue, and what the note does when one is
 *  deleted: a deal takes its notes, any other is let go of alone. */
const LINKS = [
  ["activities_opportunity_venue_fk", "opportunity_id", "opportunities", "CASCADE"],
  ["activities_contact_venue_fk", "contact_id", "contacts", 'SET NULL ("contact_id")'],
  ["activities_account_venue_fk", "client_account_id", "client_accounts", 'SET NULL ("client_account_id")'],
  ["activities_enquiry_venue_fk", "enquiry_id", "enquiries", 'SET NULL ("enquiry_id")'],
  ["activities_event_venue_fk", "event_id", "events", 'SET NULL ("event_id")'],
  ["activities_booking_venue_fk", "booking_id", "bookings", 'SET NULL ("booking_id")'],
] as const;

describe("migration activity_notes_anywhere", () => {
  it("adds the columns the Drizzle schema declares, each empty until something fills it", async () => {
    const statements = (await written()).join(" ");
    const added = [...statements.matchAll(/ADD COLUMN "([a-z_]+)" ([^,;]+)/gu)].map((match) => [match[1], match[2]]);
    const declared = Object.values(getTableColumns(activities)).filter((column) => !BEFORE.includes(column.name));
    expect(added).toEqual(declared.map((column) => [column.name, column.getSQLType()]));
    expect(statements).toContain('ALTER COLUMN "venue_id" SET NOT NULL');
    expect(statements).toContain('ALTER COLUMN "opportunity_id" DROP NOT NULL');
    const required = Object.values(getTableColumns(activities)).filter((column) => column.notNull).map((column) => column.name);
    expect(required).toEqual(["id", "type", "body", "created_at", "venue_id"]);
  });

  it("changes one thing in today's rows: each is given its deal's venue", async () => {
    const statements = await written();
    expect(statements.filter((statement) => /^(UPDATE|DELETE|INSERT|TRUNCATE)\b/u.test(statement))).toEqual([
      'UPDATE "activities" AS note SET "venue_id" = deal."venue_id" FROM "opportunities" AS deal WHERE deal."id" = note."opportunity_id";',
    ]);
    expect(statements.join(" ")).not.toMatch(/\bDROP (TABLE|COLUMN|CONSTRAINT|INDEX)\b|\bRENAME\b|\bCONCURRENTLY\b/u);
    // Filled before it is required.
    const fill = statements.findIndex((statement) => statement.startsWith("UPDATE"));
    expect(statements.findIndex((statement) => statement.includes("SET NOT NULL"))).toBeGreaterThan(fill);
  });

  it("holds each link to the note's own venue, lets go of a deleted record alone, and lets a deal take its notes", async () => {
    const statements = (await written()).join(" ");
    const keys = getTableConfig(activities).foreignKeys.filter((key) => key.reference().columns.length > 1);
    expect(keys.map((key) => key.getName()).sort()).toEqual(LINKS.map(([name]) => name).sort());
    for (const [name, column, table, gone] of LINKS) {
      expect(statements).toContain(
        `ADD CONSTRAINT "${name}" FOREIGN KEY ("${column}", "venue_id") REFERENCES "${table}"("id", "venue_id") ON DELETE ${gone}, ADD`,
      );
    }
    expect(keys.find((key) => key.getName() === "activities_opportunity_venue_fk")?.onDelete).toBe("cascade");
    expect(statements).toContain('FOREIGN KEY ("venue_id") REFERENCES "venues"("id")');
  });

  it("declares the schema's own checks and indexes", async () => {
    const statements = (await written()).join(" ");
    const config = getTableConfig(activities);
    expect(config.checks.map((check) => check.name).sort()).toEqual(["activities_direction_check", "activities_linked_check"]);
    for (const check of config.checks) {
      const declared = dialect.sqlToQuery(check.value).sql.replaceAll('"activities".', "");
      const text = new RegExp(`ADD CONSTRAINT "${check.name}" CHECK \\((.+?)\\)(?:, ADD|; CREATE)`, "u").exec(statements)?.[1];
      expect(text?.replaceAll(/[()]/gu, ""), check.name).toBe(declared.replaceAll(/[()]/gu, ""));
    }
    for (const index of config.indexes) {
      const { name, unique, columns, where } = index.config;
      if (name === "activities_opportunity_created_idx") continue; // 0034's, untouched
      const list = columns.map((column) => (is(column, SQL) ? "?" : `"${"name" in column ? String(column.name) : "?"}"`)).join(", ");
      const filter = where === undefined ? "" : ` WHERE ${dialect.sqlToQuery(where).sql.replaceAll('"activities".', "")}`;
      expect(statements).toContain(`CREATE ${unique ? "UNIQUE " : ""}INDEX "${name ?? ""}" ON "activities" (${list})${filter};`);
    }
  });

  it("takes its locks at once, on every table a key points at, the people first and the notes last, and waits a bounded time for them", async () => {
    const statements = await written();
    expect(statements.slice(0, 3)).toEqual([
      "SET LOCAL lock_timeout = '5s';",
      'LOCK TABLE "contacts", "bookings", "enquiries", "opportunities", "events", "client_accounts", "venues" IN SHARE ROW EXCLUSIVE MODE;',
      'LOCK TABLE "activities" IN ACCESS EXCLUSIVE MODE;',
    ]);
    for (const [, , table] of LINKS) expect(statements[1], table).toContain(`"${table}"`);
    expect(statements.at(-1)).toBe("SET LOCAL lock_timeout TO DEFAULT;");
  });
});
