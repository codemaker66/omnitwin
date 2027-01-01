import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { DOCUMENT_VERSION } from "../services/plan-save-admit.js";
import { migrationText, sqlWithoutComments, tagEndingWith } from "./migration-text.js";

// ---------------------------------------------------------------------------
// The history of a plan takes one source more: an earlier version that was
// brought back. The database refused it until this migration, and a suite that
// skips itself without a database does not say so. What the check does to a row
// is shown on PostgreSQL in plan-rows-guard-postgres.test.ts, and that a room
// comes back through it in plan-earlier-postgres.test.ts. Found through the
// journal by the stable half of its tag.
// ---------------------------------------------------------------------------

const MIGRATION = "_earlier_versions_brought_back";
const CHECK = "configuration_layout_revisions_source_check";

/** What the check of sources lets through in this migration, or null where it says nothing of it. */
function sourcesIn(sql: string): readonly string[] | null {
  const list = new RegExp(`ADD CONSTRAINT "${CHECK}"\\s+CHECK \\("source" IN \\(([^)]*)\\)\\)`, "u").exec(sql)?.[1];
  return list === undefined ? null : [...list.matchAll(/'([a-z_]+)'/gu)].map((match) => match[1] ?? "");
}

async function tagsBefore(tag: string): Promise<readonly string[]> {
  const journal = JSON.parse(await readFile(resolve("drizzle/meta/_journal.json"), "utf8")) as { readonly entries: readonly { readonly tag: string }[] };
  const tags = journal.entries.map((entry) => entry.tag);
  return tags.slice(0, tags.indexOf(tag));
}

describe("migration earlier_versions_brought_back", () => {
  it("adds to the sources of the history the one that is written for a version that was brought back, and takes none away", async () => {
    const before = await Promise.all((await tagsBefore(await tagEndingWith(MIGRATION))).map((tag) => readFile(resolve("drizzle", `${tag}.sql`), "utf8")));
    const last = before.map((sql) => sourcesIn(sqlWithoutComments(sql))).filter((sources) => sources !== null).at(-1);
    expect(last).toContain(DOCUMENT_VERSION.saved);
    expect(sourcesIn(sqlWithoutComments(await migrationText(MIGRATION)))).toEqual([...last ?? [], DOCUMENT_VERSION.broughtBack]);
  });

  it("replaces that one check in one statement, changes no row, and waits a bounded time for its lock", async () => {
    const statements = (await migrationText(MIGRATION)).split("--> statement-breakpoint").map((statement) => sqlWithoutComments(statement).trim());
    expect(statements).toHaveLength(3);
    expect(statements[0]).toBe("SET LOCAL lock_timeout = '5s';");
    expect(statements[1]).toMatch(new RegExp(`^ALTER TABLE "configuration_layout_revisions"\\s+DROP CONSTRAINT "${CHECK}",\\s+ADD CONSTRAINT "${CHECK}"\\s+CHECK \\([^;]*;$`, "u"));
    expect(statements[2]).toBe("SET LOCAL lock_timeout TO DEFAULT;");
  });
});
