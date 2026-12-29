import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { getTableName } from "drizzle-orm";
import { PgDialect, getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import {
  CLIENT_ACCOUNT_KINDS,
  CONTACT_POINT_KINDS,
  CONTACT_POINT_LABELS,
  MERGE_KINDS,
  PHONE_DIGITS_MAX,
  PHONE_DIGITS_MIN,
  VENUE_ACCESS_ENQUIRY_TYPE,
  VENVIEWER_PRICING_ENQUIRY_TYPE,
} from "@omnitwin/types";
import { accountMemberships, clientAccounts, contactKeptApart, contactPoints, contacts, recordMerges } from "../db/schema.js";

// ---------------------------------------------------------------------------
// The People Book's migration without a database:
// the vocabularies @omnitwin/types states,
// and the Drizzle schema naming the same rules. The backfill itself is proven
// on PostgreSQL in people-book-migration-postgres.test.ts.
// ---------------------------------------------------------------------------

const DRIZZLE = resolve(import.meta.dirname, "../../drizzle");
const TAG = "0098_people_book";

const quoted = (values: readonly string[]): string => values.map((value) => `'${value}'`).join(", ");

async function migration(): Promise<string> {
  return readFile(resolve(DRIZZLE, `${TAG}.sql`), "utf8");
}

/** The SQL with its comments taken out, whitespace folded. */
function code(source: string): string {
  return source.replace(/--[^\n]*/gu, " ").replace(/\s+/gu, " ");
}

describe(`migration ${TAG}`, () => {
  it("holds the vocabularies @omnitwin/types states", async () => {
    const sql = code(await migration());
    expect(sql).toContain(`CHECK ("kind" IN (${quoted(CONTACT_POINT_KINDS)}))`);
    expect(sql).toContain(`CHECK ("label" IN (${quoted(CONTACT_POINT_LABELS)}))`);
    expect(sql).toContain(`CHECK ("kind" IN (${quoted(CLIENT_ACCOUNT_KINDS)}))`);
    expect(sql).toContain(`CHECK ("kind" IN (${quoted(MERGE_KINDS)}))`);
  });

  it("leaves out the enquiries that are not the venue's clients, and keeps only phones the API would take", async () => {
    const sql = code(await migration());
    // The workspace gate's access request and Venviewer's own pricing lead.
    expect(sql).toContain(`'${VENUE_ACCESS_ENQUIRY_TYPE}'`);
    expect(sql).toContain(`'${VENVIEWER_PRICING_ENQUIRY_TYPE}'`);
    expect(sql).toContain(`NOT IN (${quoted([VENUE_ACCESS_ENQUIRY_TYPE, VENVIEWER_PRICING_ENQUIRY_TYPE])})`);
    // isUsablePhone's digit range.
    expect(sql).toContain(`BETWEEN ${String(PHONE_DIGITS_MIN)} AND ${String(PHONE_DIGITS_MAX)}`);
  });

  it("holds every email to a real one from step a on, and leaves the phone unconstrained", async () => {
    const source = await migration();
    const sql = code(source);
    const trim = sql.indexOf("UPDATE contacts SET email = NULLIF(people_trim(email), '')");
    const drop = sql.indexOf(`ALTER TABLE "contacts" DROP CONSTRAINT IF EXISTS "contacts_email_not_blank";`);
    const add = sql.indexOf(`ALTER TABLE "contacts" ADD CONSTRAINT "contacts_email_not_blank" CHECK ("email" IS NULL OR "email" ~ '[^[:space:]]');`);
    expect(trim).toBeGreaterThan(-1);
    expect(drop).toBeGreaterThan(trim);
    expect(add).toBeGreaterThan(drop);
    // Directly after step a: before step b writes the first point, so every later write in the file is checked too.
    expect(add).toBeLessThan(sql.indexOf("INSERT INTO contact_points"));
    // The phone's rule waits for the follow-up that heals pre-deploy residue.
    expect(source).not.toContain("contacts_phone_not_blank");
  });
});

describe(`the Drizzle schema matches ${TAG}`, () => {
  const dialect = new PgDialect();
  const checkSql = (table: PgTable, name: string): string => {
    const found = getTableConfig(table).checks.find((check) => check.name === name);
    if (found === undefined) throw new Error(`no check ${name} on ${getTableName(table)}`);
    return dialect.sqlToQuery(found.value).sql;
  };

  it("states the same vocabularies as @omnitwin/types", () => {
    expect(checkSql(contactPoints, "contact_points_kind_check")).toContain(`IN (${quoted(CONTACT_POINT_KINDS)})`);
    expect(checkSql(contactPoints, "contact_points_label_check")).toContain(`IN (${quoted(CONTACT_POINT_LABELS)})`);
    expect(checkSql(clientAccounts, "client_accounts_kind_check")).toContain(`IN (${quoted(CLIENT_ACCOUNT_KINDS)})`);
    expect(checkSql(recordMerges, "record_merges_kind_check")).toContain(`IN (${quoted(MERGE_KINDS)})`);
  });

  it("holds the contact's email to a real one, as the migration does", () => {
    const rule = checkSql(contacts, "contacts_email_not_blank");
    expect(rule).toMatch(/"email" IS NULL OR .*"email" ~ '\[\^\[:space:\]\]'$/u);
  });

  it("keeps every point, membership and kept-apart mark in its person's venue, and goes with the person", () => {
    const composite = (table: PgTable) => getTableConfig(table).foreignKeys
      .filter((key) => key.reference().columns.length === 2)
      .map((key) => ({
        name: key.getName(),
        onDelete: key.onDelete,
        to: getTableName(key.reference().foreignTable),
        foreignColumns: key.reference().foreignColumns.map((column) => column.name),
      }));
    expect(composite(contactPoints)).toEqual([
      { name: "contact_points_contact_venue_fk", onDelete: "cascade", to: "contacts", foreignColumns: ["id", "venue_id"] },
    ]);
    expect(composite(accountMemberships)).toEqual([
      { name: "account_memberships_contact_venue_fk", onDelete: "cascade", to: "contacts", foreignColumns: ["id", "venue_id"] },
      { name: "account_memberships_account_venue_fk", onDelete: "cascade", to: "client_accounts", foreignColumns: ["id", "venue_id"] },
    ]);
    expect(composite(contactKeptApart)).toEqual([
      { name: "contact_kept_apart_low_venue_fk", onDelete: "cascade", to: "contacts", foreignColumns: ["id", "venue_id"] },
      { name: "contact_kept_apart_high_venue_fk", onDelete: "cascade", to: "contacts", foreignColumns: ["id", "venue_id"] },
    ]);
    expect(getTableConfig(contacts).uniqueConstraints.map((unique) => unique.getName())).toContain("contacts_id_venue_unique");
    expect(getTableConfig(clientAccounts).uniqueConstraints.map((unique) => unique.getName())).toContain("client_accounts_id_venue_unique");
  });
});
