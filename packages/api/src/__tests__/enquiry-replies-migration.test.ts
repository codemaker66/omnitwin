import { getTableColumns } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { ENQUIRY_REPLY_LIMITS } from "@omnitwin/types";
import { enquiryReplies } from "../db/schema.js";
import { migrationText, sqlWithoutComments } from "./migration-text.js";

// ---------------------------------------------------------------------------
// The letters sent from the desk (T-1025): the migration as written. The table
// holds a client's address and what the venue wrote to them, so what matters is
// that it goes with its enquiry, belongs to the enquiry's own venue, and holds
// one letter for one press. Found through the journal by the stable half of its
// tag, so a renumber does not touch this file.
// ---------------------------------------------------------------------------

const oneLine = (text: string): string => text.replace(/\s+/gu, " ").trim();
const statements = async (): Promise<string[]> =>
  (await migrationText("_enquiry_replies")).split("--> statement-breakpoint").map((part) => oneLine(sqlWithoutComments(part)));

describe("migration enquiry_replies", () => {
  it("makes one new table and its indexes, touches nothing that is there, and waits for its locks for a bounded time", async () => {
    expect((await statements()).map((statement) => statement.split(" (")[0])).toEqual([
      "SET LOCAL lock_timeout = '5s';",
      "CREATE TABLE enquiry_replies",
      "CREATE INDEX enquiry_replies_enquiry_idx ON enquiry_replies(enquiry_id, created_at);",
      "CREATE INDEX enquiry_replies_venue_created_idx ON enquiry_replies(venue_id, created_at);",
      "SET LOCAL lock_timeout TO DEFAULT;",
    ]);
  });

  it("makes the columns the Drizzle schema declares, in the same types, each required but whoever sent it", async () => {
    const table = (await statements())[1] ?? "";
    const columns = Object.values(getTableColumns(enquiryReplies));
    const sqlType = (type: string): string => (type === "timestamp with time zone" ? "timestamptz" : type);
    for (const column of columns) expect(table).toContain(` ${column.name} ${sqlType(column.getSQLType())}`);
    expect(columns.filter((column) => !column.notNull).map((column) => column.name)).toEqual(["sent_by_user_id"]);
    expect(enquiryReplies.subject.getSQLType()).toBe(`varchar(${String(ENQUIRY_REPLY_LIMITS.subject)})`);
  });

  it("holds a letter to its enquiry's own venue and lets it go with the enquiry; whoever sent it may leave", async () => {
    const table = (await statements())[1] ?? "";
    expect(table).toContain("FOREIGN KEY (enquiry_id, venue_id) REFERENCES enquiries(id, venue_id) ON DELETE CASCADE");
    expect(table).toContain("sent_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL");
    expect(table).toContain("UNIQUE (venue_id, client_key)");
    const declared = getTableConfig(enquiryReplies).foreignKeys.map((key) => {
      const { columns, foreignColumns } = key.reference();
      return [columns.map((column) => column.name).join(), foreignColumns.map((column) => column.name).join(), key.onDelete];
    });
    expect(declared).toEqual(expect.arrayContaining([
      ["enquiry_id,venue_id", "id,venue_id", "cascade"],
      ["sent_by_user_id", "id", "set null"],
      ["venue_id", "id", "cascade"],
    ]));
    expect(declared).toHaveLength(3);
  });
});
