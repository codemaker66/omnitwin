import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { getTableConfig } from "drizzle-orm/pg-core";
import { EVENT_PARTS } from "@omnitwin/types";
import { describe, expect, it } from "vitest";
import { eventParticipants } from "../db/schema.js";
import { checkListValues, migrationText, sqlWithoutComments, tagEndingWith } from "./migration-text.js";

// ---------------------------------------------------------------------------
// The text of the migration that keeps who on the client's side may see an
// event (*_event_participants): what a slip in it would do without a word. It
// writes rows from the rows of today once, on the day of its release, so a
// condition too many there closes somebody's door and one too few opens one.
// What it does to a database is event-participants-migration-postgres.test.ts.
// ---------------------------------------------------------------------------

const TAG_END = "_event_participants";
const code = async (): Promise<string> => sqlWithoutComments(await migrationText(TAG_END));
/** One space for any run of white space, so a line break is no difference. */
const flat = (text: string): string => text.replace(/\s+/gu, " ").trim();

describe("the migration that keeps who may see an event", () => {
  it("is journaled last and later than the one before it, or the migrator would pass it over", async () => {
    const journal = JSON.parse(await readFile(resolve("drizzle/meta/_journal.json"), "utf8")) as { readonly entries: readonly { readonly idx: number; readonly when: number; readonly tag: string }[] };
    const at = journal.entries.findIndex((entry) => entry.tag.endsWith(TAG_END));
    const own = journal.entries[at];
    const previous = journal.entries[at - 1];
    if (own === undefined || previous === undefined) throw new Error("the migration must be journaled after another");
    expect(own.when).toBeGreaterThan(previous.when);
    expect(own.idx).toBe(previous.idx + 1);
    expect(await tagEndingWith(TAG_END)).toBe(own.tag);
  });

  it("makes one table, writes only to it, and takes nothing away", async () => {
    const sql = await code();
    expect([...sql.matchAll(/CREATE TABLE "(\w+)"/gu)].map((match) => match[1])).toEqual(["event_participants"]);
    expect([...sql.matchAll(/INSERT INTO "(\w+)"/gu)].map((match) => match[1])).toEqual(["event_participants"]);
    expect(sql).not.toMatch(/\b(?:DROP|ALTER|TRUNCATE|UPDATE|LOCK)\b/u);
    expect(sql.replaceAll(/ON DELETE (?:CASCADE|SET NULL)/gu, "")).not.toMatch(/\bDELETE\b/u);
  });

  it("waits five seconds for a lock, says so first, and puts the limit back at its end", async () => {
    const sql = flat(await code());
    expect(sql.startsWith("SET LOCAL lock_timeout = '5s'; CREATE TABLE")).toBe(true);
    expect(sql.endsWith("SET LOCAL lock_timeout TO DEFAULT;")).toBe(true);
  });

  it("lets in by the loosest of the three rules that stood before it, and asks nothing more", async () => {
    const backfill = flat(/INSERT INTO "event_participants"[\s\S]*?ON CONFLICT DO NOTHING;/u.exec(await code())?.[0] ?? "");
    expect(backfill).toContain([
      'FROM "event_configuration_links" l',
      'JOIN "configurations" c ON c."id" = l."configuration_id"',
      'JOIN "events" e ON e."id" = l."event_id"',
      'JOIN "users" u ON u."id" = c."user_id"',
      'WHERE c."is_public_preview" = false',
      'AND c."deleted_at" IS NULL',
      'AND e."deleted_at" IS NULL',
      `AND l."link_type" IN ('source_configuration', 'variant_configuration', 'approved_snapshot_source')`,
      `AND u."role" IN ('client', 'planner')`,
      // A closed account is signed in to by nobody: whoever proves its address later is let in by the venue.
      'AND u."clerk_id" IS NOT NULL',
      `AND btrim(u."email") LIKE '%_@_%'`,
      'AND NOT EXISTS (SELECT 1 FROM "event_participants" p WHERE p."event_id" = e."id" AND p."user_id" = u."id")',
      'ORDER BY e."id", lower(btrim(u."email")), u."id"',
      "ON CONFLICT DO NOTHING;",
    ].join(" "));
    // Taken up, and by no colleague: the row says where it came from.
    expect(backfill).toContain(`u."role", u."id", now(), 'migration' FROM`);
  });

  it("agrees with the model the code writes by: the parts, the columns, and the two rows an event may have only one of", async () => {
    const sql = await code();
    expect(checkListValues(sql, "event_participants_part_check").sort()).toEqual([...EVENT_PARTS].sort());
    const { columns, indexes } = getTableConfig(eventParticipants);
    const body = /CREATE TABLE "event_participants" \(([\s\S]*?)\n\);/u.exec(sql)?.[1] ?? "";
    expect([...body.matchAll(/^ {2}"(\w+)"/gmu)].map((match) => match[1]).sort()).toEqual(columns.map((column) => column.name).sort());
    expect([...sql.matchAll(/CREATE (?:UNIQUE )?INDEX "(\w+)"/gu)].map((match) => match[1]).sort())
      .toEqual(indexes.map((index) => index.config.name).sort());
    expect(flat(sql)).toContain('CREATE UNIQUE INDEX "event_participants_one_address" ON "event_participants" ("event_id", "email") WHERE "removed_at" IS NULL;');
    expect(flat(sql)).toContain('CREATE UNIQUE INDEX "event_participants_one_account" ON "event_participants" ("event_id", "user_id") WHERE "removed_at" IS NULL AND "user_id" IS NOT NULL;');
  });
});
