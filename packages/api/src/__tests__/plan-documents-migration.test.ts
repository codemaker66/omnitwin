import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { getTableName, is, SQL } from "drizzle-orm";
import { getTableConfig, PgDialect, type PgTable } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { planDocuments, planDocumentSaves, planGuestCards, planGuests, planSaveSwitches, planSends } from "../db/plan-schema.js";
import { configurations } from "../db/schema.js";
import { declarePlanRowsWriter, isPlanRowsGuardRefusal, PLAN_ROWS_WRITER_SETTING, type PlanRowsWriter } from "../lib/plan-rows-guard.js";
import { checkListValues, migrationText, sqlWithoutComments, tagEndingWith } from "./migration-text.js";

// ---------------------------------------------------------------------------
// Plan documents: the migrations of saving them, first and second release
// (T-926), and of sending them (T-1052), as written.
//
// The first release of saving a plan as one document stores no document. Its
// migration must only add, must not hold every plan behind a lock for longer
// than it says, and must be what the Drizzle schema declares. It also puts a
// guard on placed_objects that every save of today passes through, so the
// guard's own shape is read here, and every migration after this one is read
// for a statement that would take the guard away.
//
// This file reads the SQL: what the database then does with it is
// plan-rows-guard-postgres.test.ts. The migration is found through the
// journal by the stable half of its tag, so a renumber does not touch it.
//
// The second release's migration lets a plan be a document plan, gives the
// record of a save one more column and makes the table of the two switches. The
// earlier version of the API goes on serving beside it for some minutes, so it
// is held to what that version can live with: one check widened, one column
// that may be empty, one table made with everything closed.
//
// The migration of sending makes the record of a send and gives the switches'
// table one more word, closed. It locks three tables that every request
// writes, so the order in which it asks for them is held here, and the reason
// for that order, two at a time beside work in progress, is in
// plan-sends-migration-postgres.test.ts.
//
// The migration of guests makes the two tables that hold their names, which
// take nothing but their plan with them, and gives the switches one word more,
// closed. It takes its locks as the migration of sending does.
// ---------------------------------------------------------------------------

const MIGRATION = "_plan_documents";
const SECOND_MIGRATION = "_plan_format_two";
const SENDS_MIGRATION = "_plan_sends";
const GUESTS_MIGRATION = "_plan_guests";
const BREAKPOINT = "--> statement-breakpoint";
const SOURCE_CHECK = "configuration_layout_revisions_source_check";
const FORMAT_CHECK = "configurations_plan_format_check";
const TRIGGER_PREFIX = "placed_objects_plan_rows_guard_";
const dialect = new PgDialect();

/** Every writer the type names. A writer added to the type and not here stops this file compiling. */
const WRITERS: Readonly<Record<PlanRowsWriter, true>> = { document: true, retention: true, erasure: true };

const oneLine = (text: string): string => text.replace(/\s+/gu, " ").trim();

/** One migration's statements as the migrator sends them: parted at the breakpoints, comments removed, no closing semicolon. */
function statementsOf(sql: string): string[] {
  return sql.split(BREAKPOINT)
    .map((part) => sqlWithoutComments(part).trim().replace(/;$/u, "").trim())
    .filter((statement) => statement !== "");
}

async function statements(migration: string = MIGRATION): Promise<string[]> {
  return statementsOf(await migrationText(migration));
}

function only(found: readonly string[], what: string): string {
  expect(found, what).toHaveLength(1);
  return found[0] ?? "";
}

/** The clauses of one ALTER TABLE, each on one line: they are parted by a comma at a line's end. */
function alterClauses(statement: string, table: string): string[] {
  const head = `ALTER TABLE "${table}"`;
  expect(statement.startsWith(head), `${head} ...`).toBe(true);
  return statement.slice(head.length).split(/,\s*\n/u).map(oneLine);
}

/** The guard function's body, and the migration with that body taken out. */
function partedAtTheGuard(all: readonly string[]): { readonly body: string; readonly rest: string } {
  const create = only(all.filter((statement) => statement.startsWith("CREATE FUNCTION")), "one function is created");
  const parts = create.split("$$");
  expect(parts, "the function's body stands between one pair of $$").toHaveLength(3);
  return { body: parts[1] ?? "", rest: all.map((statement) => (statement === create ? `${parts[0] ?? ""}$$ $$` : statement)).join(";\n") };
}

interface ColumnShape {
  readonly name: string;
  readonly type: string;
  readonly notNull: boolean;
  readonly primaryKey: boolean;
  readonly default: string | null;
  /** "<table>.<column> on delete <action>", or null for a column that is no key. */
  readonly references: string | null;
}
interface NamedColumns { readonly name: string; readonly columns: readonly string[] }
interface TableShape {
  readonly columns: readonly ColumnShape[];
  readonly primaryKeys: readonly NamedColumns[];
  readonly uniques: readonly NamedColumns[];
  readonly checks: readonly { readonly name: string; readonly expression: string }[];
  readonly indexes: readonly (NamedColumns & { readonly unique: boolean })[];
}

const quoted = (list: string): string[] => [...list.matchAll(/"(\w+)"/gu)].map((match) => match[1] ?? "");

function columnOf(line: string): ColumnShape {
  const parts = /^"(\w+)" (.+)$/u.exec(line);
  if (parts === null) throw new Error(`Not a column: ${line}`);
  const rest = ` ${parts[2] ?? ""}`;
  const key = / REFERENCES "(\w+)"\("(\w+)"\)(?: ON DELETE (CASCADE|SET NULL|SET DEFAULT|RESTRICT|NO ACTION))?/u.exec(rest);
  const primaryKey = / PRIMARY KEY\b/u.test(rest);
  return {
    name: parts[1] ?? "",
    type: (/^ (.*?)(?= PRIMARY KEY| NOT NULL| DEFAULT | REFERENCES |$)/u.exec(rest)?.[1] ?? "").trim(),
    notNull: primaryKey || / NOT NULL\b/u.test(rest),
    primaryKey,
    default: / DEFAULT (\S+)/u.exec(rest)?.[1] ?? null,
    references: key === null ? null : `${key[1] ?? ""}.${key[2] ?? ""} on delete ${(key[3] ?? "no action").toLowerCase()}`,
  };
}

/** A table as the migration creates it: its CREATE TABLE and every CREATE INDEX on it. */
function migratedTable(all: readonly string[], table: string): TableShape {
  const head = `CREATE TABLE "${table}" (`;
  const create = only(all.filter((statement) => statement.startsWith(head)), `${table} is created once`);
  expect(create.endsWith("\n)"), `${table}'s list closes on a line of its own`).toBe(true);
  const lines = create.slice(head.length, -1).split("\n").map((line) => line.trim().replace(/,$/u, "")).filter((line) => line !== "");
  const constraints = lines.filter((line) => line.startsWith("CONSTRAINT "));
  const constraint = (kind: string): { name: string; rest: string }[] => constraints.flatMap((line) => {
    const found = new RegExp(`^CONSTRAINT "(\\w+)" ${kind} \\((.*)\\)$`, "u").exec(line);
    return found === null ? [] : [{ name: found[1] ?? "", rest: found[2] ?? "" }];
  });
  const shape: TableShape = {
    columns: lines.filter((line) => !line.startsWith("CONSTRAINT ")).map(columnOf),
    primaryKeys: constraint("PRIMARY KEY").map(({ name, rest }) => ({ name, columns: quoted(rest) })),
    uniques: constraint("UNIQUE").map(({ name, rest }) => ({ name, columns: quoted(rest) })),
    checks: constraint("CHECK").map(({ name, rest }) => ({ name, expression: rest })),
    indexes: all.flatMap((statement) => {
      const found = new RegExp(`^CREATE (UNIQUE )?INDEX "(\\w+)" ON "${table}" \\(([^()]*)\\)$`, "u").exec(oneLine(statement));
      return found === null ? [] : [{ name: found[2] ?? "", columns: quoted(found[3] ?? ""), unique: found[1] !== undefined }];
    }),
  };
  // Nothing in the list was passed over: every constraint line is one of the three kinds.
  expect(shape.primaryKeys.length + shape.uniques.length + shape.checks.length, `${table}'s constraints`).toBe(constraints.length);
  return shape;
}

/** The columns and the checks a migration adds to a table that was there before it, in its one ALTER of that table, which does nothing else. */
function addedTo(all: readonly string[], table: string): Pick<TableShape, "columns" | "checks"> {
  const clauses = alterClauses(only(all.filter((statement) => statement.startsWith(`ALTER TABLE "${table}"`)), `one ALTER of ${table}`), table);
  const columns = clauses.filter((clause) => clause.startsWith('ADD COLUMN "')).map((clause) => columnOf(clause.slice("ADD COLUMN ".length)));
  const checks = clauses.flatMap((clause) => {
    const found = /^ADD CONSTRAINT "(\w+)" CHECK \((.*)\)$/u.exec(clause);
    return found === null ? [] : [{ name: found[1] ?? "", expression: found[2] ?? "" }];
  });
  expect(columns.length + checks.length, `the ALTER of ${table} only adds`).toBe(clauses.length);
  return { columns, checks };
}

/** A table as one migration makes it, with what a later one adds. */
function withAdded(table: TableShape, added: Pick<TableShape, "columns" | "checks">): TableShape {
  return { ...table, columns: [...table.columns, ...added.columns], checks: [...table.checks, ...added.checks] };
}

/** A check's text as the schema declares it, with the table's own name taken off its columns. */
function declaredCheck(table: PgTable, value: SQL): string {
  return dialect.sqlToQuery(value).sql.replaceAll(`"${getTableName(table)}".`, "");
}

/** The same table as the Drizzle schema declares it. */
function declaredTable(table: PgTable): TableShape {
  const config = getTableConfig(table);
  return {
    columns: config.columns.map((column) => {
      const key = config.foreignKeys.find((candidate) => candidate.reference().columns.map((own) => own.name).join() === column.name);
      const reference = key?.reference();
      const fallback: unknown = column.default;
      return {
        name: column.name,
        type: column.getSQLType(),
        notNull: column.notNull,
        primaryKey: column.primary,
        default: !column.hasDefault ? null : is(fallback, SQL) ? dialect.sqlToQuery(fallback).sql : typeof fallback === "string" ? `'${fallback}'` : String(fallback),
        references: key === undefined || reference === undefined ? null
          : `${getTableName(reference.foreignTable)}.${reference.foreignColumns.map((other) => other.name).join()} on delete ${key.onDelete ?? "no action"}`,
      };
    }),
    primaryKeys: config.primaryKeys.map((key) => ({ name: key.getName(), columns: key.columns.map((column) => column.name) })),
    uniques: config.uniqueConstraints.map((key) => ({ name: key.getName() ?? "", columns: key.columns.map((column) => column.name) })),
    checks: config.checks.map((check) => ({ name: check.name, expression: declaredCheck(table, check.value) })),
    indexes: config.indexes.map((index) => ({
      name: index.config.name ?? "",
      columns: index.config.columns.map((column) => ("name" in column && typeof column.name === "string" ? column.name : "<expression>")),
      unique: index.config.unique,
    })),
  };
}

/**
 * That every lock a migration takes is asked for under a limit of five seconds at most, and nothing in it ends the migrator's
 * transaction. `locks` are the statements in which it takes one by itself, as written; each other lock is the one its
 * statement takes.
 */
function expectItsLockWaitIsBounded(all: readonly string[], text: string, locks: readonly string[] = []): void {
  // The limit is the first statement and its reset the last, so every lock
  // the file takes is asked for under it; and it is LOCAL, so neither
  // outlives the migrator's transaction on a pooled connection.
  const seconds = Number(/^SET LOCAL lock_timeout = '(\d+)s'$/u.exec(all[0] ?? "")?.[1] ?? Number.NaN);
  expect(seconds).toBeGreaterThan(0);
  expect(seconds).toBeLessThanOrEqual(5);
  expect(all.at(-1)).toBe("SET LOCAL lock_timeout TO DEFAULT");
  expect(all.filter((statement) => /lock_timeout|statement_timeout/iu.test(statement))).toHaveLength(2);
  expect(all.filter((statement) => /^SET\b/iu.test(statement) && !/^SET LOCAL\b/u.test(statement))).toEqual([]);
  // Nothing that ends the transaction or cannot run inside one, and no
  // explicit lock but those named.
  expect(all.filter((statement) => /^LOCK\b/iu.test(statement))).toEqual(locks);
  const rest = locks.reduce((left, lock) => left.replace(lock, ""), text);
  expect(rest).not.toMatch(/\b(?:BEGIN|COMMIT|ROLLBACK|START\s+TRANSACTION|CONCURRENTLY|LOCK\s+TABLE|VACUUM|REINDEX)\b/iu);
}

/** The migrations journaled before and after one of them, in the journal's order. */
async function neighbours(migration: string = MIGRATION): Promise<{ readonly before: readonly string[]; readonly after: readonly string[] }> {
  const own = await tagEndingWith(migration);
  const raw: unknown = JSON.parse(await readFile(resolve("drizzle/meta/_journal.json"), "utf8"));
  const tags = ((raw as { entries?: readonly { readonly tag: string }[] }).entries ?? []).map((entry) => entry.tag);
  const at = tags.indexOf(own);
  expect(at, "the migration is journaled").toBeGreaterThanOrEqual(0);
  return { before: tags.slice(0, at), after: tags.slice(at + 1) };
}

const readMigration = (tag: string): Promise<string> => readFile(resolve("drizzle", `${tag}.sql`), "utf8");

const SETTING = PLAN_ROWS_WRITER_SETTING.replaceAll(".", "\\.");
const GUARD_HARMS: readonly (readonly [string, RegExp])[] = [
  ["drops one of the guard's triggers", new RegExp(`\\bDROP\\s+TRIGGER\\s+(?:IF\\s+EXISTS\\s+)?"?${TRIGGER_PREFIX}`, "iu")],
  ["replaces one of the guard's triggers", new RegExp(`\\bCREATE\\s+OR\\s+REPLACE\\s+TRIGGER\\s+"?${TRIGGER_PREFIX}`, "iu")],
  ["renames one of the guard's triggers", new RegExp(`\\bALTER\\s+TRIGGER\\s+"?${TRIGGER_PREFIX}`, "iu")],
  ["drops or changes the guard's function",
    /\b(?:DROP|ALTER)\s+(?:FUNCTION|PROCEDURE|ROUTINE)\s+(?:IF\s+EXISTS\s+)?(?:"?public"?\.)?"?plan_rows_guard"?(?!\w)/iu],
  ["turns triggers off on placed_objects",
    /\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?(?:"?public"?\.)?"?placed_objects"?(?!\w)[^;]*\b(?:DISABLE|ENABLE\s+REPLICA)\s+TRIGGER\b/iu],
  ["drops placed_objects, and the guard with it", /\bDROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:"?public"?\.)?"?placed_objects"?(?!\w)/iu],
  ["turns every trigger off for its session", /\bsession_replication_role\b/iu],
];
/** The three ways a statement may name the setting and leave the guard as it is: read it, or declare for one transaction. */
const DECLARED_FOR_ONE_TRANSACTION: readonly RegExp[] = [
  new RegExp(`\\bset_config\\(\\s*'+${SETTING}'+\\s*,[^,()]*,\\s*true\\s*\\)`, "giu"),
  new RegExp(`\\bSET\\s+LOCAL\\s+"?${SETTING}"?`, "giu"),
  new RegExp(`\\bcurrent_setting\\(\\s*'${SETTING}'`, "giu"),
];

// The one form in which a later migration may make the guard's function again.
// Whether a function of any shape still refuses cannot be read from its text,
// so the form is this release's own body, in which three things may differ:
// which writers pass (never the empty word, which is nobody's), which formats
// are guarded (2 always among them, on every event), and the refusal's words.
// A guard of another shape is a decision: it changes this test, and the cases
// of plan-rows-guard-postgres.test.ts say whether it still refuses.
const GUARD_MADE = /\bCREATE(?:\s+OR\s+REPLACE)?\s+(?:FUNCTION|PROCEDURE|ROUTINE)\s+(?:"?public"?\.)?"?plan_rows_guard"?(?!\w)/giu;
const MADE_AGAIN = /^CREATE\s+OR\s+REPLACE\s+FUNCTION\s+(?:"?public"?\.)?"?plan_rows_guard"?\s*\(\s*\)\s*RETURNS\s+trigger\s+LANGUAGE\s+plpgsql\s+AS\s+\$\$(.*?)\$\$\s*;/isu;
const GUARD_BODY = ((): RegExp => {
  const exactly = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const words = "'(?:[^']|'')*'";
  const ids = (rows: string, each = ""): string => `SELECT ${each}touched."configuration_id" FROM ${rows} AS touched`;
  const counted = (plans: string): string => exactly('SELECT count(*) INTO document_plans FROM "configurations" AS guarded WHERE guarded."plan_format" ')
    + `(?:= 2|IN \\((?:\\d+, )*2(?:, \\d+)*\\))${exactly(` AND guarded."id" = ANY (ARRAY(${plans}));`)}`;
  return new RegExp(`^${[
    exactly("DECLARE document_plans integer; BEGIN"),
    `${exactly(`IF coalesce(current_setting('${PLAN_ROWS_WRITER_SETTING}', true), '') IN (`)}'[a-z_]+'(?:, '[a-z_]+')*${exactly(") THEN RETURN NULL; END IF;")}`,
    exactly("IF TG_OP = 'INSERT' THEN"), counted(ids("plan_rows_new", "DISTINCT ")),
    exactly("ELSIF TG_OP = 'UPDATE' THEN"), counted(`${ids("plan_rows_old")} UNION ${ids("plan_rows_new")}`),
    "ELSE", counted(ids("plan_rows_old", "DISTINCT ")), exactly("END IF;"),
    `IF document_plans > 0 THEN RAISE EXCEPTION ${words} USING ERRCODE = 'VP001'(?:, HINT = ${words})?;`,
    exactly("END IF; RETURN NULL; END;"),
  ].join(" ")}$`, "u");
})();

/** A function's body on one line, with no space just inside a bracket. */
const flat = (body: string): string => oneLine(body).replace(/\(\s+/gu, "(").replace(/\s+\)/gu, ")");

/** Whether every function this SQL makes under the guard's name still refuses a document plan's rows on each event. */
function stillGuards(code: string): boolean {
  return [...code.matchAll(GUARD_MADE)].every((made) => GUARD_BODY.test(flat(MADE_AGAIN.exec(code.slice(made.index))?.[1] ?? "")));
}

/** What a migration's SQL would do to the guard, in words; empty when it leaves the guard as strong as it is. */
function guardHarms(sql: string): string[] {
  const code = sqlWithoutComments(sql);
  const harms = GUARD_HARMS.filter(([, pattern]) => pattern.test(code)).map(([harm]) => harm);
  if (!stillGuards(code)) harms.push("makes the guard's function again in a form that may not refuse a document plan's rows on every event");
  const rest = DECLARED_FOR_ONE_TRANSACTION.reduce((text, allowed) => text.replace(allowed, ""), code);
  if (rest.toLowerCase().includes(PLAN_ROWS_WRITER_SETTING)) harms.push("declares a writer for longer than its own transaction");
  return harms;
}

describe("migration plan_documents", () => {
  it("the migration only adds", async () => {
    const all = await statements();
    const { body, rest } = partedAtTheGuard(all);

    // Every statement is one of these, and there is no other kind.
    const kinds: readonly RegExp[] = [
      /^SET LOCAL lock_timeout\b/u,
      /^ALTER TABLE "configurations"\s/u,
      /^CREATE TABLE "plan_documents" \(/u,
      /^CREATE TABLE "plan_document_saves" \(/u,
      /^CREATE INDEX "plan_document_saves_saved_at_idx" ON "plan_document_saves" /u,
      /^ALTER TABLE "configuration_layout_revisions"\s/u,
      /^CREATE FUNCTION "plan_rows_guard"\(\)\s/u,
      new RegExp(`^CREATE TRIGGER "${TRIGGER_PREFIX}(?:insert|update|delete)"\\s`, "u"),
    ];
    for (const statement of all) {
      expect(kinds.some((kind) => kind.test(statement)), `a statement of a kind this migration has: ${oneLine(statement).slice(0, 80)}`).toBe(true);
    }

    // On configurations: three columns and one check, added. Each column is
    // filled by a constant default, so no row is rewritten and none is left
    // without a value.
    const onPlans = alterClauses(only(all.filter((statement) => statement.startsWith('ALTER TABLE "configurations"')), "one ALTER of configurations"), "configurations");
    const addedColumns = onPlans.filter((clause) => clause.startsWith("ADD COLUMN "));
    expect(addedColumns.map((clause) => /^ADD COLUMN "(\w+)" integer NOT NULL DEFAULT \d+$/u.exec(clause)?.[1]))
      .toEqual(["plan_format", "removals", "notes_removed_at"]);
    expect(onPlans.filter((clause) => !clause.startsWith("ADD COLUMN ")).map((clause) => /^ADD CONSTRAINT "(\w+)" CHECK \(/u.exec(clause)?.[1]))
      .toEqual([FORMAT_CHECK]);

    // On the history: its check of sources is replaced in place under its own
    // name, in one statement, and the new list is the list before with one
    // source more. That is the file's only DROP.
    const onHistory = alterClauses(only(all.filter((statement) => statement.startsWith('ALTER TABLE "configuration_layout_revisions"')), "one ALTER of the history"), "configuration_layout_revisions");
    expect(onHistory.map((clause) => clause.replace(/ CHECK \(.*$/u, ""))).toEqual([`DROP CONSTRAINT "${SOURCE_CHECK}"`, `ADD CONSTRAINT "${SOURCE_CHECK}"`]);
    expect(rest.match(/\bDROP\b/giu) ?? []).toHaveLength(1);
    let sourcesBefore: string[] = [];
    for (const tag of (await neighbours()).before) {
      const earlier = sqlWithoutComments(await readMigration(tag));
      if (new RegExp(`"${SOURCE_CHECK}"[\\s\\S]{0,200}?IN \\(`, "u").test(earlier)) sourcesBefore = checkListValues(earlier, SOURCE_CHECK);
    }
    expect(sourcesBefore).toEqual(["public_batch", "authenticated_batch", "event_architect_candidate"]);
    expect(checkListValues(rest, SOURCE_CHECK)).toEqual([...sourcesBefore, "plan_document"]);

    // Nothing is changed, removed, renamed or replaced, and nothing is made
    // "if it is not there": each thing is created by this file or the file fails.
    expect(rest).not.toMatch(/\b(?:DELETE\s+FROM|INSERT\s+INTO|TRUNCATE|RENAME|ALTER\s+COLUMN|OR\s+REPLACE|IF\s+(?:NOT\s+)?EXISTS|CONCURRENTLY)\b/iu);
    expect(rest).not.toMatch(/\bUPDATE\s+(?:ONLY\s+)?"?\w+"?\s+SET\b/iu);
    expect(rest).not.toMatch(/\bDROP\s+(?:TABLE|COLUMN|INDEX|TRIGGER|FUNCTION|TYPE|SCHEMA|NOT\s+NULL|DEFAULT)\b/iu);
    // The guard writes nothing either: it reads, and refuses or does not.
    // (Its code without its texts: the refusal's hint names set_config.)
    const guardCode = body.replace(/'(?:[^']|'')*'/gu, "''");
    expect(guardCode).not.toMatch(/\b(?:DELETE\s+FROM|INSERT\s+INTO|TRUNCATE|EXECUTE|PERFORM|set_config)\b/iu);
    expect(guardCode).not.toMatch(/\bUPDATE\s+(?:ONLY\s+)?"?\w+"?\s+SET\b/iu);
  });

  it("its lock wait is bounded", async () => {
    const all = await statements();
    expectItsLockWaitIsBounded(all, partedAtTheGuard(all).rest);
  });

  it("its columns, tables and checks are the schema's", async () => {
    const all = await statements();

    // The two tables: every column with its type, null rule, default and key,
    // and every constraint and index, in the order written.
    expect(all.filter((statement) => statement.startsWith("CREATE TABLE")).map((statement) => /^CREATE TABLE "(\w+)"/u.exec(statement)?.[1]))
      .toEqual([planDocuments, planDocumentSaves].map((table) => getTableName(table)));
    expect(migratedTable(all, "plan_documents")).toEqual(declaredTable(planDocuments));
    // The record of a save has its last column from the second release's migration.
    const later = addedTo(await statements(SECOND_MIGRATION), "plan_document_saves");
    expect(withAdded(migratedTable(all, "plan_document_saves"), later)).toEqual(declaredTable(planDocumentSaves));
    expect(all.filter((statement) => /^CREATE (?:UNIQUE )?INDEX\b/u.test(statement))).toHaveLength(
      [planDocuments, planDocumentSaves].reduce((count, table) => count + getTableConfig(table).indexes.length, 0));
    expect(all.join("\n")).not.toMatch(/\bON UPDATE\b/iu);

    // The three columns on configurations, and their check.
    const declared = getTableConfig(configurations);
    const onPlans = alterClauses(only(all.filter((statement) => statement.startsWith('ALTER TABLE "configurations"')), "one ALTER of configurations"), "configurations");
    const added = onPlans.filter((clause) => clause.startsWith("ADD COLUMN ")).map((clause) => columnOf(clause.slice("ADD COLUMN ".length)));
    expect(added).toHaveLength(3);
    for (const column of added) {
      const own = declared.columns.find((candidate) => candidate.name === column.name);
      expect(own, `configurations.${column.name} in the schema`).toBeDefined();
      expect(column, `configurations.${column.name}`).toEqual({
        name: own?.name, type: own?.getSQLType(), notNull: own?.notNull, primaryKey: own?.primary,
        default: own?.hasDefault === true ? String(own.default) : null, references: null,
      });
    }
    // This release admitted a row plan and nothing else. The schema declares the check as the second release leaves it.
    expect(onPlans.filter((clause) => clause.startsWith("ADD CONSTRAINT "))).toEqual([`ADD CONSTRAINT "${FORMAT_CHECK}" CHECK ("plan_format" IN (1))`]);
  });

  it("the guard is three statement triggers after the write, on one function that reads the declaration first", async () => {
    const all = await statements();
    const { body } = partedAtTheGuard(all);
    // One trigger for each event (a trigger with transition tables takes one
    // event only), each after its statement and each given the rows that
    // statement touched under the names the function reads.
    const guard = 'FOR EACH STATEMENT EXECUTE FUNCTION "plan_rows_guard"()';
    expect(all.filter((statement) => statement.startsWith("CREATE TRIGGER")).map(oneLine)).toEqual([
      `CREATE TRIGGER "${TRIGGER_PREFIX}insert" AFTER INSERT ON "placed_objects" REFERENCING NEW TABLE AS plan_rows_new ${guard}`,
      `CREATE TRIGGER "${TRIGGER_PREFIX}update" AFTER UPDATE ON "placed_objects" REFERENCING OLD TABLE AS plan_rows_old NEW TABLE AS plan_rows_new ${guard}`,
      `CREATE TRIGGER "${TRIGGER_PREFIX}delete" AFTER DELETE ON "placed_objects" REFERENCING OLD TABLE AS plan_rows_old ${guard}`,
    ]);
    expect(oneLine(only(all.filter((statement) => statement.startsWith("CREATE FUNCTION")), "one function")))
      .toMatch(/^CREATE FUNCTION "plan_rows_guard"\(\) RETURNS trigger LANGUAGE plpgsql AS \$\$/u);

    // The declaration is read before any plan is looked up, by the name and
    // for the writers the API's own module declares, and an unset or empty
    // value is none.
    const declaration = new RegExp(`IF coalesce\\(current_setting\\('${SETTING}', true\\), ''\\) IN \\(([^)]*)\\) THEN\\s+RETURN NULL;`, "u").exec(body);
    expect(declaration, "the declared writers pass first").not.toBeNull();
    expect([...(declaration?.[1] ?? "").matchAll(/'([^']*)'/gu)].map((match) => match[1])).toEqual(Object.keys(WRITERS));
    expect(body.indexOf("current_setting")).toBeLessThan(body.indexOf('"configurations"'));
    // Each event reads the rows it has: the new ones, both, the old ones.
    expect([...body.matchAll(/\bFROM (plan_rows_\w+)\b/gu)].map((match) => match[1])).toEqual(["plan_rows_new", "plan_rows_old", "plan_rows_new", "plan_rows_old"]);
    expect([...body.matchAll(/TG_OP = '(\w+)'/gu)].map((match) => match[1])).toEqual(["INSERT", "UPDATE"]);
    // And each counts the document plans among the plans its statement
    // touched, with nothing else deciding: the plans of the new rows, the
    // plans the rows left and the plans they joined, the plans of the old rows.
    // The touched plans' ids are gathered into one list first and the plans
    // are then found by that list, so the lookup can only start from those
    // ids: written as a join, the database read every plan in the table to
    // find them once a statement was large (measured: three whole reads for
    // one save at 20,000 plans), and every save of today pays for the guard.
    const plansOf = (rows: string, each = ""): string => `SELECT ${each}touched."configuration_id" FROM ${rows} AS touched`;
    const counted = (plans: string): string =>
      `SELECT count(*) INTO document_plans FROM "configurations" AS guarded WHERE guarded."plan_format" = 2 AND guarded."id" = ANY (ARRAY(${plans}));`;
    const lookups = /IF TG_OP = 'INSERT' THEN(.*?)ELSIF TG_OP = 'UPDATE' THEN(.*?)\bELSE\b(.*?)END IF;\s*IF document_plans > 0 THEN\s*RAISE EXCEPTION/su.exec(body);
    expect(lookups, "the three lookups stand between the declaration and the one refusal").not.toBeNull();
    expect((lookups ?? []).slice(1).map(flat)).toEqual([
      counted(plansOf("plan_rows_new", "DISTINCT ")),
      counted(`${plansOf("plan_rows_old")} UNION ${plansOf("plan_rows_new")}`),
      counted(plansOf("plan_rows_old", "DISTINCT ")),
    ]);
    // No plan is looked for by joining the plans' table to the statement's rows.
    expect(body).not.toMatch(/\bIN\s*\(\s*SELECT\b|\bJOIN\b|\bEXISTS\b/iu);
    // It ends every path with RETURN NULL (an AFTER trigger's answer changes
    // no row), and its one refusal carries the code the API's module knows.
    expect((body.match(/\bRETURN\b[^;]*;/gu) ?? []).map(oneLine)).toEqual(["RETURN NULL;", "RETURN NULL;"]);
    const codes = [...body.matchAll(/ERRCODE = '(\w+)'/gu)].map((match) => match[1] ?? "");
    expect(codes).toEqual(["VP001"]);
    expect(isPlanRowsGuardRefusal({ code: codes[0] })).toBe(true);
    expect(isPlanRowsGuardRefusal(new Error("refused", { cause: { code: codes[0] } }))).toBe(true);
    expect(isPlanRowsGuardRefusal({ code: "23514" })).toBe(false);
    expect(isPlanRowsGuardRefusal(undefined)).toBe(false);
  });

  it("the declaration the API makes is the one the guard reads, and ends with its transaction", async () => {
    type Transaction = Parameters<typeof declarePlanRowsWriter>[0];
    const sent: { readonly sql: string; readonly params: readonly unknown[] }[] = [];
    const tx = {
      execute: (query: SQL): unknown => {
        const made = dialect.sqlToQuery(query);
        sent.push({ sql: made.sql, params: made.params });
        return Promise.resolve();
      },
    } as Transaction;

    const writers = Object.keys(WRITERS).filter((name): name is PlanRowsWriter => name in WRITERS);
    for (const writer of writers) await declarePlanRowsWriter(tx, writer);
    // set_config's third argument: true ends the declaration with the
    // transaction, so it never reaches the next user of a pooled connection.
    expect(sent).toEqual(writers.map((writer) => ({ sql: "SELECT set_config($1, $2, true)", params: [PLAN_ROWS_WRITER_SETTING, writer] })));

    const nobody: string = "sweep";
    await expect(declarePlanRowsWriter(tx, nobody as PlanRowsWriter)).rejects.toThrow("Not a writer the row guard knows");
    expect(sent).toHaveLength(writers.length);
  });

  it("no later migration drops, disables or replaces the guard", async () => {
    // A later migration may make the guard's function again only as one that
    // still refuses a document plan's rows on each of the three events.
    const { body } = partedAtTheGuard(await statements());
    /** The guard's function made again, its body changed from the first text of each pair to the second. */
    const madeAgain = (...changes: readonly (readonly [string, string])[]): string => {
      const changed = changes.reduce((text, [from, to]) => {
        expect(text.split(from), `"${from}" stands once in the guard's body`).toHaveLength(2);
        return text.replace(from, () => to);
      }, body);
      return `CREATE OR REPLACE FUNCTION "plan_rows_guard"()\nRETURNS trigger\nLANGUAGE plpgsql\nAS $$${changed}$$;`;
    };
    const ofTheNew = 'ARRAY(SELECT DISTINCT touched."configuration_id" FROM plan_rows_new AS touched)';
    const ofTheOld = 'ARRAY(SELECT DISTINCT touched."configuration_id" FROM plan_rows_old AS touched)';
    // The reader is tried first on statements of each kind, so that an empty
    // list of later migrations is not what passes it.
    const harmful: readonly string[] = [
      `DROP TRIGGER "${TRIGGER_PREFIX}delete" ON "placed_objects";`,
      `drop trigger if exists ${TRIGGER_PREFIX}insert on placed_objects;`,
      `CREATE OR REPLACE TRIGGER "${TRIGGER_PREFIX}update" AFTER UPDATE ON "placed_objects" FOR EACH ROW EXECUTE FUNCTION "another"();`,
      `ALTER TRIGGER "${TRIGGER_PREFIX}insert" ON "placed_objects" RENAME TO "kept_for_later";`,
      'DROP FUNCTION "plan_rows_guard"() CASCADE;',
      'CREATE OR REPLACE FUNCTION "plan_rows_guard"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END; $$;',
      // The function made again, missing one event,
      madeAgain([ofTheNew, "ARRAY[]::uuid[]"]),
      madeAgain(["ELSIF TG_OP = 'UPDATE' THEN\n    SELECT count(*)", "ELSIF TG_OP = 'UPDATE' THEN\n    SELECT 0"]),
      madeAgain(['SELECT touched."configuration_id" FROM plan_rows_old AS touched\n          UNION\n', ""]),
      madeAgain([`${ofTheOld});`, `${ofTheOld}) AND false;`]),
      // leaving before it looks, letting everyone through, or guarding another format only,
      madeAgain(["IF TG_OP = 'INSERT' THEN", "RETURN NULL;\n  IF TG_OP = 'INSERT' THEN"]),
      madeAgain(["IN ('document', 'retention', 'erasure')", "IN ('', 'document', 'retention', 'erasure')"]),
      madeAgain(["IN ('document', 'retention', 'erasure')", "IS NOT NULL"]),
      madeAgain([`"plan_format" = 2\n        AND guarded."id" = ANY (${ofTheNew}`, `"plan_format" = 3\n        AND guarded."id" = ANY (${ofTheNew}`]),
      // saying so without refusing, or with a code the API does not know,
      madeAgain(["RAISE EXCEPTION", "RAISE WARNING"]),
      madeAgain(["ERRCODE = 'VP001'", "ERRCODE = 'P0001'"]),
      madeAgain(["IF document_plans > 0 THEN", "IF document_plans > 1 THEN"]),
      // with a setting of its own that declares for everyone, or good once and then not.
      madeAgain().replace(/\$\$;$/u, () => `$$ SET ${PLAN_ROWS_WRITER_SETTING} = 'document';`),
      `${madeAgain()}\n--> statement-breakpoint\n${madeAgain([ofTheOld, "ARRAY[]::uuid[]"])}`,
      madeAgain().replace("CREATE OR REPLACE", "CREATE"),
      'ALTER FUNCTION public.plan_rows_guard() RENAME TO "plan_rows_guard_before";',
      `ALTER TABLE "placed_objects" DISABLE TRIGGER "${TRIGGER_PREFIX}update";`,
      "ALTER TABLE placed_objects\n  DISABLE TRIGGER USER;",
      'ALTER TABLE ONLY "placed_objects" ENABLE REPLICA TRIGGER ALL;',
      'DROP TABLE "placed_objects" CASCADE;',
      "SET LOCAL session_replication_role = replica;",
      `ALTER DATABASE venviewer SET ${PLAN_ROWS_WRITER_SETTING} = 'document';`,
      `SET ${PLAN_ROWS_WRITER_SETTING} = 'erasure';`,
      `SELECT set_config('${PLAN_ROWS_WRITER_SETTING}', 'retention', false);`,
    ];
    for (const statement of harmful) expect(guardHarms(statement), statement).not.toEqual([]);
    const harmless: readonly string[] = [
      `-- DROP TRIGGER "${TRIGGER_PREFIX}delete" ON "placed_objects"; was considered and not done`,
      `ALTER TABLE "configurations"\n  DROP CONSTRAINT "${FORMAT_CHECK}",\n  ADD CONSTRAINT "${FORMAT_CHECK}" CHECK ("plan_format" IN (1, 2));`,
      'CREATE TRIGGER "placed_objects_another" AFTER INSERT ON "placed_objects" FOR EACH ROW EXECUTE FUNCTION "another"();',
      'DROP TRIGGER "placed_objects_another" ON "placed_objects";',
      'ALTER TABLE "placed_objects_archive" DISABLE TRIGGER USER;',
      'ALTER TABLE "placed_objects" ADD COLUMN "locked" boolean NOT NULL DEFAULT false;',
      'CREATE FUNCTION "plan_rows_guard_report"() RETURNS integer LANGUAGE sql AS $$ SELECT 1 $$;',
      `SELECT set_config('${PLAN_ROWS_WRITER_SETTING}', 'retention', true);`,
      `SET LOCAL ${PLAN_ROWS_WRITER_SETTING} = 'retention';`,
      // The function made again as it is; for one writer more; for a format more on each event; with other words.
      madeAgain(),
      madeAgain().replace('"plan_rows_guard"', "public.plan_rows_guard"),
      madeAgain(["'erasure') THEN", "'erasure', 'importer') THEN"]),
      madeAgain().replaceAll('"plan_format" = 2', '"plan_format" IN (2, 3)'),
      madeAgain(["A document plan''s rows are written only by its declared writers", "Declare the writer first; a plan''s own document says what its rows are"]),
    ];
    for (const statement of harmless) expect(guardHarms(statement), statement).toEqual([]);
    // This migration itself only makes the guard, and in the form a later one would have to keep.
    const own = await migrationText(MIGRATION);
    const makes = 'CREATE FUNCTION "plan_rows_guard"()';
    expect(own.split(makes)).toHaveLength(2);
    expect(guardHarms(own.replace(makes, 'CREATE OR REPLACE FUNCTION "plan_rows_guard"()'))).toEqual([]);

    // Every migration journaled after this one.
    for (const tag of (await neighbours()).after) {
      expect(guardHarms(await readMigration(tag)), `${tag} leaves the row guard as strong as it is`).toEqual([]);
    }
  });
});

// What a later migration may do with the switches: lock their table, and give
// it one more word that is closed for every row, with its check. Anything else
// that names the table could open one, or leave one open, and is an operator's
// to do (src/scripts/set-plan-switches.ts).
const SWITCH_ADDED_CLOSED: readonly RegExp[] = [
  /^LOCK TABLE "plan_save_switches" IN ACCESS EXCLUSIVE MODE$/u,
  /^ALTER TABLE "plan_save_switches" ADD COLUMN "(\w+)" text NOT NULL DEFAULT 'closed', ADD CONSTRAINT "plan_save_switches_\1_check" CHECK \("\1" IN \('closed'(?:, '\w+')+\)\)$/u,
];

/** Every statement of a migration that names the switches and could turn one. */
const turnsASwitch = (sql: string): string[] =>
  statementsOf(sql).map(oneLine).filter((statement) => /\bplan_save_switches\b/iu.test(statement) && !SWITCH_ADDED_CLOSED.some((form) => form.test(statement)));

describe("migration plan_format_two", () => {
  it("widens the format's check in place, adds one column that may be empty, makes the switches' one row, closed, and does nothing else", async () => {
    const all = await statements(SECOND_MIGRATION);
    // Every statement, in order: there is no other.
    expect(all.map((statement) => oneLine(statement).slice(0, 60).replace(/ [("].*$/u, ""))).toEqual([
      "SET LOCAL lock_timeout = '5s'", "ALTER TABLE", "ALTER TABLE", "CREATE TABLE", "INSERT INTO", "SET LOCAL lock_timeout TO DEFAULT",
    ]);
    expect(alterClauses(all[1] ?? "", "configurations"))
      .toEqual([`DROP CONSTRAINT "${FORMAT_CHECK}"`, `ADD CONSTRAINT "${FORMAT_CHECK}" CHECK ("plan_format" IN (1, 2))`]);
    // Neither required nor filled in, so what writes or deletes a record without knowing of it goes on as before, and no row is rewritten.
    expect(alterClauses(all[2] ?? "", "plan_document_saves")).toEqual(['ADD COLUMN "stands_for" uuid']);
    // The row says so itself, so a changed default cannot open it.
    expect(oneLine(all[4] ?? "")).toBe(`INSERT INTO "plan_save_switches" ("id", "save_route", "adoption") VALUES (true, 'closed', 'closed')`);
    // Nothing that the version still serving beside it reads or writes is changed, and no plan is touched.
    expect(all.join("\n")).not.toMatch(/\b(?:DELETE\s+FROM|TRUNCATE|RENAME|ALTER\s+COLUMN|OR\s+REPLACE|EXISTS|REFERENCES|TRIGGER|FUNCTION)\b|\bUPDATE\b/iu);
    expect(all.join("\n").match(/\bDROP\b/giu) ?? []).toHaveLength(1);
    expect(all.join("\n")).not.toContain("placed_objects");
  });

  it("its lock wait is bounded", async () => {
    const all = await statements(SECOND_MIGRATION);
    expectItsLockWaitIsBounded(all, all.join("\n"));
  });

  it("its table and the check are the schema's", async () => {
    const all = await statements(SECOND_MIGRATION);
    // The switches have one word more from the migration of sending, and their last from that of guests.
    const sending = addedTo(await statements(SENDS_MIGRATION), "plan_save_switches");
    const guests = addedTo(await statements(GUESTS_MIGRATION), "plan_save_switches");
    expect(withAdded(withAdded(migratedTable(all, "plan_save_switches"), sending), guests)).toEqual(declaredTable(planSaveSwitches));
    const declared = getTableConfig(configurations).checks.find((check) => check.name === FORMAT_CHECK);
    expect(declared === undefined ? "" : declaredCheck(configurations, declared.value)).toBe('"plan_format" IN (1, 2)');
  });

  it("comes after the first release, and no later migration opens a switch or takes the check away", async () => {
    // The reader is tried first, on what would open a switch and on what cannot.
    const added = (word: string, words = "'closed', 'open'"): string => 'ALTER TABLE "plan_save_switches"\n'
      + `  ADD COLUMN "new_route" text NOT NULL DEFAULT '${word}',\n  ADD CONSTRAINT "plan_save_switches_new_route_check" CHECK ("new_route" IN (${words}));`;
    for (const opens of [
      `UPDATE "plan_save_switches" SET "save_route" = 'open';`,
      "update public.plan_save_switches set adoption = 'open';",
      `INSERT INTO "plan_save_switches" ("id", "save_route") VALUES (true, 'open') ON CONFLICT ("id") DO UPDATE SET "save_route" = 'open';`,
      `ALTER TABLE "plan_save_switches" ALTER COLUMN "save_route" SET DEFAULT 'open';`,
      'ALTER TABLE "plan_save_switches" DROP CONSTRAINT "plan_save_switches_save_route_check";',
      'DROP TABLE "plan_save_switches";',
      added("open"),
      added("closed").replace("NOT NULL ", ""),
      added("closed").replace('CHECK ("new_route"', 'CHECK ("save_route"'),
      `${added("closed")}\n--> statement-breakpoint\nUPDATE "plan_save_switches" SET "new_route" = 'open';`,
    ]) expect(turnsASwitch(opens), opens).toHaveLength(1);
    for (const closed of [
      added("closed"), added("closed", "'closed', 'named', 'open'"), 'LOCK TABLE "plan_save_switches" IN ACCESS EXCLUSIVE MODE;',
      `-- UPDATE "plan_save_switches" SET "save_route" = 'open' is an operator's to run\nSELECT 1;`,
    ]) expect(turnsASwitch(closed), closed).toEqual([]);

    const { before, after } = await neighbours(SECOND_MIGRATION);
    expect(before).toContain(await tagEndingWith(MIGRATION));
    for (const tag of after) {
      const later = await readMigration(tag);
      expect(turnsASwitch(later), `${tag} leaves the switches to an operator`).toEqual([]);
      expect(sqlWithoutComments(later), `${tag} leaves the formats as they are`).not.toContain(FORMAT_CHECK);
    }
  });
});

describe("migration plan_sends", () => {
  // The order in which the everyday requests take these tables: a save and the
  // making of a plan read the switches before they write a plan, a submit and
  // an approval write a version before its plan, and what takes an account's
  // access away writes the account before the plans it leaves.
  const LOCKS = [
    'LOCK TABLE "plan_save_switches" IN ACCESS EXCLUSIVE MODE',
    'LOCK TABLE "users", "configuration_sheet_snapshots", "configurations" IN SHARE ROW EXCLUSIVE MODE',
  ];

  it("makes the record of a send and gives the switches one more word, closed, and does nothing else", async () => {
    const all = await statements(SENDS_MIGRATION);
    // Every statement, in order: there is no other.
    expect(all.map((statement) => oneLine(statement).slice(0, 60).replace(/ [("].*$/u, ""))).toEqual([
      "SET LOCAL lock_timeout = '5s'", "LOCK TABLE", "LOCK TABLE", "CREATE TABLE", "CREATE INDEX", "ALTER TABLE", "SET LOCAL lock_timeout TO DEFAULT",
    ]);
    // Closed on the row that is there, and closed for a row made without naming it, as the version still serving beside this one makes it.
    expect(alterClauses(all[5] ?? "", "plan_save_switches")).toEqual([
      `ADD COLUMN "send_route" text NOT NULL DEFAULT 'closed'`,
      `ADD CONSTRAINT "plan_save_switches_send_route_check" CHECK ("send_route" IN ('closed', 'open'))`,
    ]);
    // Nothing that version reads or writes is changed: no plan, no version, no account, no switch.
    expect(all.join("\n")).not.toMatch(/\b(?:DELETE\s+FROM|INSERT\s+INTO|TRUNCATE|DROP|RENAME|ALTER\s+COLUMN|OR\s+REPLACE|EXISTS|TRIGGER|FUNCTION)\b|\bUPDATE\b/iu);
    expect(all.join("\n")).not.toContain("placed_objects");
  });

  it("takes its locks at once and first, in the order the everyday requests take them, and its wait for each is bounded", async () => {
    const all = await statements(SENDS_MIGRATION);
    expectItsLockWaitIsBounded(all, all.join("\n"), LOCKS);
    // Before anything that would take one of them by itself, in an order of its own.
    expect(all.slice(1, 1 + LOCKS.length)).toEqual(LOCKS);
    // And no key points at a table that is not locked by then.
    const locked = LOCKS.flatMap(quoted);
    const pointedAt = migratedTable(all, "plan_sends").columns.flatMap(({ references }) => (references === null ? [] : [references.split(".")[0] ?? ""]));
    expect([...new Set(pointedAt)].sort()).toEqual(["configuration_sheet_snapshots", "configurations", "users"]);
    for (const table of pointedAt) expect(locked).toContain(table);
  });

  it("its table, its keys and its index are the schema's", async () => {
    const all = await statements(SENDS_MIGRATION);
    expect(migratedTable(all, "plan_sends")).toEqual(declaredTable(planSends));
    expect(all.join("\n")).not.toMatch(/\bON UPDATE\b/iu);
    // The plan takes its sends with it. The version and the account are held by plain keys: neither a version a send names
    // nor the account that sent it can be deleted under it, and neither takes the record away.
    expect(declaredTable(planSends).columns.filter((column) => column.references !== null).map((column) => [column.name, column.references])).toEqual([
      ["configuration_id", "configurations.id on delete cascade"],
      ["snapshot_id", "configuration_sheet_snapshots.id on delete no action"],
      ["sent_by", "users.id on delete no action"],
    ]);
    // When it was sent is said by whoever writes it, so that it is the plan's own submitted_at and never the database's clock.
    expect(declaredTable(planSends).columns.find((column) => column.name === "sent_at")).toMatchObject({ notNull: true, default: null });
  });

  it("comes after the release that made the switches", async () => {
    expect((await neighbours(SENDS_MIGRATION)).before).toContain(await tagEndingWith(SECOND_MIGRATION));
  });
});

describe("migration plan_guests", () => {
  const LOCKS = [
    'LOCK TABLE "plan_save_switches" IN ACCESS EXCLUSIVE MODE',
    'LOCK TABLE "users", "configurations" IN SHARE ROW EXCLUSIVE MODE',
  ];

  it("makes the two tables and gives the switches one more word, closed, and does nothing else", async () => {
    const all = await statements(GUESTS_MIGRATION);
    // Every statement, in order: there is no other, and none that makes an index, which would hold a name once more.
    expect(all.map((statement) => oneLine(statement).slice(0, 60).replace(/ [("].*$/u, ""))).toEqual([
      "SET LOCAL lock_timeout = '5s'", "LOCK TABLE", "LOCK TABLE", "CREATE TABLE", "CREATE TABLE", "ALTER TABLE", "SET LOCAL lock_timeout TO DEFAULT",
    ]);
    expect(alterClauses(all[5] ?? "", "plan_save_switches")).toEqual([
      `ADD COLUMN "guests_route" text NOT NULL DEFAULT 'closed'`,
      `ADD CONSTRAINT "plan_save_switches_guests_route_check" CHECK ("guests_route" IN ('closed', 'open'))`,
    ]);
    expect(all.join("\n")).not.toMatch(/\b(?:DELETE\s+FROM|INSERT\s+INTO|TRUNCATE|DROP|RENAME|ALTER\s+COLUMN|OR\s+REPLACE|EXISTS|TRIGGER|FUNCTION)\b|\bUPDATE\b/iu);
  });

  it("takes its locks at once and first, in the order of the migration of sending, and its wait for each is bounded", async () => {
    const all = await statements(GUESTS_MIGRATION);
    expectItsLockWaitIsBounded(all, all.join("\n"), LOCKS);
    expect(all.slice(1, 1 + LOCKS.length)).toEqual(LOCKS);
    const pointedAt = ["plan_guests", "plan_guest_cards"].flatMap((table) => migratedTable(all, table).columns.flatMap(({ references }) => (references === null ? [] : [references.split(".")[0] ?? ""])));
    // The cards point at the record that the same migration has just made, which nobody else can hold.
    for (const table of pointedAt.filter((name) => name !== "plan_guests")) expect(LOCKS.flatMap(quoted)).toContain(table);
  });

  it("its tables and their keys are the schema's: the record goes with its plan, and the cards with their record", async () => {
    const all = await statements(GUESTS_MIGRATION);
    expect(migratedTable(all, "plan_guests")).toEqual(declaredTable(planGuests));
    expect(migratedTable(all, "plan_guest_cards")).toEqual(declaredTable(planGuestCards));
    expect([planGuests, planGuestCards].map((table) => declaredTable(table).columns.filter((column) => column.references !== null).map((column) => [column.name, column.references]))).toEqual([
      [["configuration_id", "configurations.id on delete cascade"], ["notice_by", "users.id on delete no action"]],
      [["configuration_id", "plan_guests.configuration_id on delete cascade"]],
    ]);
  });

  it("comes after the migration of sending", async () => {
    expect((await neighbours(GUESTS_MIGRATION)).before).toContain(await tagEndingWith(SENDS_MIGRATION));
  });
});
