// Schema drift: the database the migrations built, compared with the Drizzle
// schema the API code runs against (packages/api/src/db/schema.ts).
//
// The repository has no drift check of its own: drizzle-kit's snapshots stop at
// 0002 (later migrations are hand-written SQL), so `drizzle-kit generate` would
// report everything since then, and `drizzle-kit push` can stop to ask about
// renames. This reads both sides directly instead and compares what each one
// declares, without writing anything.
//
// What it compares, and how two objects are paired:
//   tables, columns       by name; then SQL type, NOT NULL and whether the
//                         database fills a default
//   primary keys          by their columns
//   foreign keys          by their columns and target; then ON DELETE/UPDATE
//   unique constraints    by their set of columns (Drizzle names an unnamed
//                         `.unique()` <table>_<col>_unique, PostgreSQL names an
//                         inline UNIQUE <table>_<col>_key: same constraint)
//   indexes, checks       by name
//   enums                 by name; then their labels
// The ledger's own schema (drizzle) and PostgreSQL's catalogs are left out.
//
// Every difference lands in one of four groups:
//   conflicts                both sides declare the object, differently
//   declaredOnlyInSchema     the code expects an object the database lacks
//   presentOnlyInDatabase    the database enforces something schema.ts omits
//   namingOnly               the same object under two names
// `drift` is true when any of the first three groups is non-empty.
//
// It runs on the audit runner only, copied into packages/api so that `pg` and
// `drizzle-orm` resolve from the API's own dependencies, under tsx so the
// TypeScript schema can be imported:
//
//   AUDIT_DRIFT_DATABASE_URL=postgresql://... \
//     pnpm --filter @omnitwin/api exec tsx .audit-schema-drift.mjs \
//       --schema src/db/schema.ts --out /abs/path/drift.json
//
// Exit 0 when the comparison ran (drift or not; the JSON says which), 2 when it
// could not run.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { is } from "drizzle-orm";
import { PgTable, getTableConfig } from "drizzle-orm/pg-core";

const SYSTEM_SCHEMAS = ["pg_catalog", "information_schema", "drizzle"];

const GROUPS = {
  conflicts: [
    "columnTypeMismatches",
    "nullabilityMismatches",
    "defaultPresenceMismatches",
    "primaryKeyMismatches",
    "foreignKeyActionMismatches",
    "enumValueMismatches",
  ],
  declaredOnlyInSchema: [
    "tablesMissingInDatabase",
    "columnsMissingInDatabase",
    "foreignKeysMissingInDatabase",
    "uniqueConstraintsMissingInDatabase",
    "indexesMissingInDatabase",
    "checksMissingInDatabase",
    "enumsMissingInDatabase",
  ],
  presentOnlyInDatabase: [
    "tablesMissingInSchema",
    "columnsMissingInSchema",
    "foreignKeysMissingInSchema",
    "uniqueConstraintsMissingInSchema",
    "indexesMissingInSchema",
    "checksMissingInSchema",
    "enumsMissingInSchema",
  ],
  namingOnly: ["uniqueConstraintNameDifferences", "uniqueConstraintsHeldAsUniqueIndex"],
};

function argument(name) {
  const index = process.argv.indexOf(`--${name}`);
  const value = index === -1 ? undefined : process.argv[index + 1];
  if (value === undefined || value.startsWith("--")) throw new Error(`--${name} <value> is required`);
  return value;
}

/** One spelling for a SQL type, whichever side wrote it. */
export function normalizeType(raw) {
  let type = String(raw).toLowerCase().replace(/"/g, "").trim();
  type = type.replace(/^public\./, "");
  type = type.replace(/\s*\(\s*/g, "(").replace(/\s*,\s*/g, ",").replace(/\s*\)/g, ")").replace(/\s+/g, " ");
  let suffix = "";
  const array = /^(.*?)((?:\[\d*\])+)$/.exec(type);
  if (array !== null) {
    type = array[1];
    suffix = array[2].replace(/\[\d+\]/g, "[]");
  }
  const aliases = new Map([
    ["varchar", "character varying"],
    ["char", "character(1)"],
    ["serial", "integer"],
    ["serial4", "integer"],
    ["bigserial", "bigint"],
    ["serial8", "bigint"],
    ["smallserial", "smallint"],
    ["serial2", "smallint"],
    ["int", "integer"],
    ["int4", "integer"],
    ["int8", "bigint"],
    ["int2", "smallint"],
    ["float8", "double precision"],
    ["float4", "real"],
    ["bool", "boolean"],
    ["decimal", "numeric"],
    ["timestamptz", "timestamp with time zone"],
    ["timetz", "time with time zone"],
  ]);
  if (aliases.has(type)) type = aliases.get(type);
  else if (type.startsWith("varchar(")) type = `character varying${type.slice("varchar".length)}`;
  else if (type.startsWith("char(")) type = `character${type.slice("char".length)}`;
  else if (type.startsWith("decimal(")) type = `numeric${type.slice("decimal".length)}`;
  type = type.replace(/^(timestamp|time)(\(\d+\))?$/, (_all, base, precision) => `${base}${precision ?? ""} without time zone`);
  return `${type}${suffix}`;
}

const sortedJoin = (names) => [...names].sort().join(",");
const qualified = (schema, table) => `${schema}.${table}`;
const ACTION_CODES = { a: "no action", r: "restrict", c: "cascade", n: "set null", d: "set default" };

function describeSchemaDefault(value) {
  if (value === undefined) return null;
  if (value === null || ["string", "number", "boolean"].includes(typeof value)) return JSON.stringify(value);
  return "SQL expression";
}

function schemaSide(moduleExports) {
  const tables = new Map();
  const enums = new Map();
  for (const value of Object.values(moduleExports)) {
    if (is(value, PgTable)) {
      const config = getTableConfig(value);
      const schema = config.schema ?? "public";
      const key = qualified(schema, config.name);
      if (tables.has(key)) continue;
      const primaryKeyColumns = new Set(config.columns.filter((column) => column.primary).map((column) => column.name));
      for (const primaryKey of config.primaryKeys) {
        for (const column of primaryKey.columns) primaryKeyColumns.add(column.name);
      }
      const columns = new Map();
      for (const column of config.columns) {
        const sqlType = column.getSQLType();
        columns.set(column.name, {
          type: normalizeType(sqlType),
          rawType: sqlType,
          notNull: Boolean(column.notNull) || primaryKeyColumns.has(column.name),
          databaseDefault: column.default !== undefined
            || column.generated !== undefined
            || column.generatedIdentity !== undefined
            || /serial$/i.test(sqlType),
          defaultDescription: describeSchemaDefault(column.default),
        });
      }
      const foreignKeys = config.foreignKeys.map((foreignKey) => {
        const reference = foreignKey.reference();
        const target = getTableConfig(reference.foreignTable);
        return {
          name: foreignKey.getName(),
          signature: `${key}(${reference.columns.map((column) => column.name).join(",")})->${qualified(target.schema ?? "public", target.name)}(${reference.foreignColumns.map((column) => column.name).join(",")})`,
          onDelete: foreignKey.onDelete ?? "no action",
          onUpdate: foreignKey.onUpdate ?? "no action",
        };
      });
      const uniques = config.uniqueConstraints.map((constraint) => ({
        name: constraint.name ?? constraint.getName(),
        columns: sortedJoin(constraint.columns.map((column) => column.name)),
      }));
      for (const column of config.columns) {
        if (column.isUnique && typeof column.uniqueName === "string") uniques.push({ name: column.uniqueName, columns: column.name });
      }
      tables.set(key, {
        schema,
        name: config.name,
        columns,
        primaryKey: sortedJoin(primaryKeyColumns),
        foreignKeys,
        uniques,
        indexNames: new Set(config.indexes.map((index) => index.config.name).filter((name) => typeof name === "string")),
        unnamedIndexes: config.indexes.filter((index) => typeof index.config.name !== "string").length,
        checkNames: new Set(config.checks.map((check) => check.name)),
      });
    } else if (typeof value === "function" && typeof value.enumName === "string" && Array.isArray(value.enumValues)) {
      enums.set(qualified(value.schema ?? "public", value.enumName), [...value.enumValues]);
    }
  }
  return { tables, enums };
}

async function databaseSide(client) {
  const exclude = SYSTEM_SCHEMAS;
  const tableRows = (await client.query(`
    SELECT n.nspname AS schema, c.relname AS name
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'p') AND NOT c.relispartition
      AND n.nspname <> ALL($1::text[]) AND n.nspname NOT LIKE 'pg\\_%'`, [exclude])).rows;
  const columnRows = (await client.query(`
    SELECT n.nspname AS schema, c.relname AS table, a.attname AS name,
      format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull AS not_null,
      (a.atthasdef OR a.attidentity <> '' OR a.attgenerated <> '') AS has_default,
      pg_get_expr(d.adbin, d.adrelid) AS default_expression
    FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE a.attnum > 0 AND NOT a.attisdropped AND c.relkind IN ('r', 'p') AND NOT c.relispartition
      AND n.nspname <> ALL($1::text[]) AND n.nspname NOT LIKE 'pg\\_%'`, [exclude])).rows;
  const constraintRows = (await client.query(`
    SELECT n.nspname AS schema, c.relname AS table, con.conname AS name, con.contype AS kind,
      ARRAY(SELECT a.attname::text FROM unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord)
            JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.attnum ORDER BY k.ord) AS columns,
      fn.nspname AS foreign_schema, fc.relname AS foreign_table,
      ARRAY(SELECT a.attname::text FROM unnest(con.confkey) WITH ORDINALITY AS k(attnum, ord)
            JOIN pg_attribute a ON a.attrelid = con.confrelid AND a.attnum = k.attnum ORDER BY k.ord) AS foreign_columns,
      con.confdeltype AS on_delete, con.confupdtype AS on_update,
      pg_get_constraintdef(con.oid) AS definition
    FROM pg_constraint con
    JOIN pg_class c ON c.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    LEFT JOIN pg_class fc ON fc.oid = con.confrelid
    LEFT JOIN pg_namespace fn ON fn.oid = fc.relnamespace
    WHERE con.contype IN ('p', 'f', 'u', 'c')
      AND n.nspname <> ALL($1::text[]) AND n.nspname NOT LIKE 'pg\\_%'`, [exclude])).rows;
  const indexRows = (await client.query(`
    SELECT n.nspname AS schema, t.relname AS table, i.relname AS name, ix.indisunique AS is_unique,
      EXISTS (SELECT 1 FROM pg_constraint con
              WHERE con.conindid = ix.indexrelid AND con.conrelid = ix.indrelid AND con.contype IN ('p', 'u', 'x')) AS backs_constraint,
      pg_get_indexdef(ix.indexrelid) AS definition
    FROM pg_index ix
    JOIN pg_class i ON i.oid = ix.indexrelid
    JOIN pg_class t ON t.oid = ix.indrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE t.relkind IN ('r', 'p') AND n.nspname <> ALL($1::text[]) AND n.nspname NOT LIKE 'pg\\_%'`, [exclude])).rows;
  const enumRows = (await client.query(`
    SELECT n.nspname AS schema, t.typname AS name,
      ARRAY(SELECT e.enumlabel::text FROM pg_enum e WHERE e.enumtypid = t.oid ORDER BY e.enumsortorder) AS labels
    FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE t.typtype = 'e' AND n.nspname <> ALL($1::text[]) AND n.nspname NOT LIKE 'pg\\_%'`, [exclude])).rows;

  const tables = new Map();
  for (const row of tableRows) {
    tables.set(qualified(row.schema, row.name), {
      schema: row.schema,
      name: row.name,
      columns: new Map(),
      primaryKey: "",
      foreignKeys: [],
      uniques: [],
      indexes: new Map(),
      uniqueIndexNames: new Set(),
      checks: new Map(),
    });
  }
  for (const row of columnRows) {
    const table = tables.get(qualified(row.schema, row.table));
    if (table === undefined) continue;
    table.columns.set(row.name, {
      type: normalizeType(row.type),
      rawType: row.type,
      notNull: row.not_null === true,
      databaseDefault: row.has_default === true,
      defaultDescription: row.default_expression ?? null,
    });
  }
  for (const row of constraintRows) {
    const key = qualified(row.schema, row.table);
    const table = tables.get(key);
    if (table === undefined) continue;
    if (row.kind === "p") table.primaryKey = sortedJoin(row.columns);
    else if (row.kind === "u") table.uniques.push({ name: row.name, columns: sortedJoin(row.columns), definition: row.definition });
    else if (row.kind === "c") table.checks.set(row.name, row.definition);
    else if (row.kind === "f") {
      table.foreignKeys.push({
        name: row.name,
        signature: `${key}(${row.columns.join(",")})->${qualified(row.foreign_schema, row.foreign_table)}(${row.foreign_columns.join(",")})`,
        onDelete: ACTION_CODES[row.on_delete] ?? row.on_delete,
        onUpdate: ACTION_CODES[row.on_update] ?? row.on_update,
        definition: row.definition,
      });
    }
  }
  for (const row of indexRows) {
    const table = tables.get(qualified(row.schema, row.table));
    if (table === undefined || row.backs_constraint === true) continue;
    table.indexes.set(row.name, row.definition);
    if (row.is_unique === true) table.uniqueIndexNames.add(row.name);
  }
  const enums = new Map(enumRows.map((row) => [qualified(row.schema, row.name), row.labels]));
  return { tables, enums };
}

function compare(schema, database) {
  const categories = Object.fromEntries(Object.values(GROUPS).flat().map((name) => [name, []]));
  let unnamedSchemaIndexes = 0;

  for (const [key, declared] of schema.tables) {
    const actual = database.tables.get(key);
    if (actual === undefined) {
      categories.tablesMissingInDatabase.push({ table: key });
      continue;
    }
    for (const [name, column] of declared.columns) {
      const found = actual.columns.get(name);
      if (found === undefined) {
        categories.columnsMissingInDatabase.push({ table: key, column: name, schema: column.rawType });
        continue;
      }
      if (column.type !== found.type) {
        categories.columnTypeMismatches.push({ table: key, column: name, schema: column.rawType, database: found.rawType });
      }
      if (column.notNull !== found.notNull) {
        categories.nullabilityMismatches.push({ table: key, column: name, schemaNotNull: column.notNull, databaseNotNull: found.notNull });
      }
      if (column.databaseDefault !== found.databaseDefault) {
        categories.defaultPresenceMismatches.push({
          table: key,
          column: name,
          schema: column.databaseDefault ? `default ${column.defaultDescription ?? "(generated or serial)"}` : "no default",
          database: found.databaseDefault ? `DEFAULT ${found.defaultDescription ?? "(identity or generated)"}` : "no default",
        });
      }
    }
    for (const [name, column] of actual.columns) {
      if (!declared.columns.has(name)) categories.columnsMissingInSchema.push({ table: key, column: name, database: column.rawType });
    }
    if (declared.primaryKey !== actual.primaryKey) {
      categories.primaryKeyMismatches.push({ table: key, schema: declared.primaryKey, database: actual.primaryKey });
    }

    const actualForeignKeys = new Map(actual.foreignKeys.map((foreignKey) => [foreignKey.signature, foreignKey]));
    const declaredSignatures = new Set();
    for (const foreignKey of declared.foreignKeys) {
      declaredSignatures.add(foreignKey.signature);
      const found = actualForeignKeys.get(foreignKey.signature);
      if (found === undefined) {
        categories.foreignKeysMissingInDatabase.push({ table: key, name: foreignKey.name, signature: foreignKey.signature });
      } else if (found.onDelete !== foreignKey.onDelete || found.onUpdate !== foreignKey.onUpdate) {
        categories.foreignKeyActionMismatches.push({
          table: key,
          name: found.name,
          signature: foreignKey.signature,
          schema: `ON DELETE ${foreignKey.onDelete.toUpperCase()} ON UPDATE ${foreignKey.onUpdate.toUpperCase()}`,
          database: found.definition,
        });
      }
    }
    for (const foreignKey of actual.foreignKeys) {
      if (!declaredSignatures.has(foreignKey.signature)) {
        categories.foreignKeysMissingInSchema.push({ table: key, name: foreignKey.name, database: foreignKey.definition });
      }
    }

    const matchedDatabaseUniques = new Set();
    const indexesStandingForConstraints = new Set();
    for (const unique of declared.uniques) {
      const found = actual.uniques.find((candidate) => candidate.columns === unique.columns && !matchedDatabaseUniques.has(candidate.name));
      if (found !== undefined) {
        matchedDatabaseUniques.add(found.name);
        if (found.name !== unique.name) {
          categories.uniqueConstraintNameDifferences.push({ table: key, columns: unique.columns, schema: unique.name, database: found.name });
        }
      } else if (actual.uniqueIndexNames.has(unique.name)) {
        indexesStandingForConstraints.add(unique.name);
        categories.uniqueConstraintsHeldAsUniqueIndex.push({ table: key, name: unique.name, columns: unique.columns, database: actual.indexes.get(unique.name) });
      } else {
        categories.uniqueConstraintsMissingInDatabase.push({ table: key, name: unique.name, schema: `UNIQUE (${unique.columns})` });
      }
    }
    for (const unique of actual.uniques) {
      if (!matchedDatabaseUniques.has(unique.name)) {
        categories.uniqueConstraintsMissingInSchema.push({ table: key, name: unique.name, database: unique.definition });
      }
    }

    unnamedSchemaIndexes += declared.unnamedIndexes;
    for (const name of declared.indexNames) {
      if (!actual.indexes.has(name)) categories.indexesMissingInDatabase.push({ table: key, name });
    }
    for (const [name, definition] of actual.indexes) {
      if (!declared.indexNames.has(name) && !indexesStandingForConstraints.has(name)) {
        categories.indexesMissingInSchema.push({ table: key, name, database: definition });
      }
    }
    for (const name of declared.checkNames) {
      if (!actual.checks.has(name)) categories.checksMissingInDatabase.push({ table: key, name });
    }
    for (const [name, definition] of actual.checks) {
      if (!declared.checkNames.has(name)) categories.checksMissingInSchema.push({ table: key, name, database: definition });
    }
  }
  for (const [key, table] of database.tables) {
    if (!schema.tables.has(key)) categories.tablesMissingInSchema.push({ table: key, columns: table.columns.size });
  }
  for (const [key, values] of schema.enums) {
    const found = database.enums.get(key);
    if (found === undefined) categories.enumsMissingInDatabase.push({ enum: key, schema: values });
    else if (found.join(",") !== values.join(",")) categories.enumValueMismatches.push({ enum: key, schema: values, database: found });
  }
  for (const [key, labels] of database.enums) {
    if (!schema.enums.has(key)) categories.enumsMissingInSchema.push({ enum: key, database: labels });
  }
  return { categories, unnamedSchemaIndexes };
}

async function main() {
  const schemaPath = resolve(argument("schema"));
  const outPath = resolve(argument("out"));
  const databaseUrl = process.env.AUDIT_DRIFT_DATABASE_URL;
  if (databaseUrl === undefined || databaseUrl.trim() === "") throw new Error("AUDIT_DRIFT_DATABASE_URL is required");

  const schema = schemaSide(await import(pathToFileURL(schemaPath).href));
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  let database;
  let serverVersion;
  try {
    serverVersion = (await client.query("SHOW server_version")).rows[0]?.server_version ?? null;
    database = await databaseSide(client);
  } finally {
    await client.end();
  }

  const { categories, unnamedSchemaIndexes } = compare(schema, database);
  const counts = Object.fromEntries(Object.entries(categories).map(([name, items]) => [name, items.length]));
  const summary = Object.fromEntries(Object.entries(GROUPS).map(([group, names]) => [group, names.reduce((sum, name) => sum + counts[name], 0)]));
  const report = {
    schema: "venviewer.audit.schema-drift.v2",
    serverVersion,
    schemaFile: "packages/api/src/db/schema.ts",
    sizes: {
      schemaTables: schema.tables.size,
      databaseTables: database.tables.size,
      schemaColumns: [...schema.tables.values()].reduce((sum, table) => sum + table.columns.size, 0),
      databaseColumns: [...database.tables.values()].reduce((sum, table) => sum + table.columns.size, 0),
      schemaChecks: [...schema.tables.values()].reduce((sum, table) => sum + table.checkNames.size, 0),
      databaseChecks: [...database.tables.values()].reduce((sum, table) => sum + table.checks.size, 0),
      schemaEnums: schema.enums.size,
      databaseEnums: database.enums.size,
      unnamedSchemaIndexes,
    },
    drift: summary.conflicts + summary.declaredOnlyInSchema + summary.presentOnlyInDatabase > 0,
    summary,
    groups: GROUPS,
    counts,
    categories,
  };
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ drift: report.drift, summary, sizes: report.sizes })}\n`);
}

main().catch((error) => {
  process.stderr.write(`schema drift comparison could not run: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
  process.exitCode = 2;
});
