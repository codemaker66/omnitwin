import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { PIECE_ROW_WRITERS, pieceRowFindings, planTree, type PieceRowWriter, type PlanTree } from "./helpers/plan-writers.inventory.js";

// ---------------------------------------------------------------------------
// Every place that writes a piece's row (T-926; docs/engineering/
// studio-bridge.md, I1).
//
// The rows of a plan kept as one document are written from its document and
// by nothing else. The row guard refuses the rest in the database, on the day
// somebody meets it. This is the earlier look, on the day it is written: a
// plain insert, update or delete, in this package's source or in a migration,
// fails until it stands on the list with what it does about such a plan, and
// a place that says it refuses one has to do it (helpers/
// plan-writers.inventory.ts, which also says what is not seen here).
//
// The reader is tried first on small trees of its own, so that an empty
// answer about the real one means that it was read.
// ---------------------------------------------------------------------------

const TREE = planTree(resolve(import.meta.dirname, ".."), resolve("drizzle"));

const CLOSED = 'ALTER TABLE "configurations"\n  ADD COLUMN "plan_format" integer NOT NULL DEFAULT 1,\n  ADD CONSTRAINT "configurations_plan_format_check" CHECK ("plan_format" IN (1));';
const ADMITS = 'ALTER TABLE "configurations" DROP CONSTRAINT "configurations_plan_format_check";\n--> statement-breakpoint\n'
  + 'ALTER TABLE "configurations" ADD CONSTRAINT "configurations_plan_format_check" CHECK ("plan_format" IN (1, 2));';

const tree = (source: Readonly<Record<string, string>>, migrations: Readonly<Record<string, string>> = {}): PlanTree => ({
  source: new Map(Object.entries(source)), migrations: new Map(Object.entries({ "0115_plan_documents": CLOSED, ...migrations })),
});
const imported = 'import { placedObjects } from "../db/schema.js";\n';
/** A scratch file with one function that is handed a transaction. */
const scratch = (body: string): PlanTree => tree({ "services/scratch.ts": `${imported}export async function change(tx: Tx): Promise<void> {\n${body}\n}\n` });

describe("the writers of a piece's row", () => {
  it("every place in the source that writes a piece's row is on the list", () => {
    expect(pieceRowFindings(TREE)).toEqual([]);
  });

  it("a scratch file that writes a piece's row is found, however it is written", () => {
    const written: readonly (readonly [string, string])[] = [
      ["await tx.insert(placedObjects).values({ configurationId });", "insert"],
      ["await tx.update(placedObjects).set({ sortOrder: 1 });", "update"],
      ["await tx.delete(placedObjects).where(eq(placedObjects.id, id));", "delete"],
      ["await tx.execute(sql`update ${placedObjects} set sort_order = 1`);", "update"],
      ["await tx.execute(sql`DELETE FROM ONLY ${placedObjects} WHERE id = ${id}`);", "delete"],
      ["await tx.execute(sql`with gone as (delete from placed_objects returning id) select count(*) from gone`);", "delete"],
      ['await tx.execute(sql.raw("insert into \\"placed_objects\\" (id) values (1)"));', "insert"],
      ["await tx.execute(sql`UPDATE public.placed_objects SET sort_order = ${order} WHERE id = ${id}`);", "update"],
      ["await tx.execute(sql`truncate table venues, placed_objects`);", "truncate"],
      ["await tx.execute(sql`merge into ${placedObjects} using ${rows} on true when matched then delete`);", "merge"],
    ];
    for (const [body, statement] of written) {
      expect(pieceRowFindings(scratch(body), []), body).toEqual([`services/scratch.ts:3 ${statement} placed_objects is not on the list`]);
    }
    // Through the whole schema, and beside a file that is on the list for another statement.
    expect(pieceRowFindings(tree({ "routes/scratch.ts": 'import * as schema from "../db/schema.js";\nvoid db.delete(schema.placedObjects);\n' }), []))
      .toEqual(["routes/scratch.ts:2 delete placed_objects is not on the list"]);
    const listed: PieceRowWriter = { file: "services/scratch.ts", statement: "insert", class: 3, because: "Tried here" };
    const insert = "await tx.insert(placedObjects).values(rows);";
    expect(pieceRowFindings(scratch(insert), [listed])).toEqual([]);
    expect(pieceRowFindings(scratch(`${insert}\nawait tx.delete(placedObjects);`), [listed])).toEqual(["services/scratch.ts:4 delete placed_objects is not on the list"]);
    // A second one of its kind is a new place, and a place that has gone leaves the list.
    expect(pieceRowFindings(scratch(`${insert}\n${insert}`), [listed])).toEqual(["services/scratch.ts has 2 of a statement it is listed for once: insert"]);
    expect(pieceRowFindings(scratch(""), [listed])).toEqual(["services/scratch.ts is listed for a statement it no longer has: insert"]);
  });

  it("a use of the table that cannot be followed is refused, and a read of it is not", () => {
    const refused: readonly string[] = [
      "for (const table of [placedObjects]) await tx.delete(table);",
      "const pieces = placedObjects;",
      "await clear(tx, placedObjects);",
      "const targets = { placedObjects };",
      "await tx.execute(sql`update ${sql.identifier('placed_objects')} set sort_order = 1`);",
      'await reword(tx, { table: "placed_objects", columns: ["metadata"] });',
      'await tx.delete(schema["placedObjects"]);',
      "await tx.execute(sql`alter table ${placedObjects} disable trigger user`);",
      "await tx.execute(sql`update ${sql.identifier(getTableName(placedObjects))} set sort_order = 1`);",
    ];
    for (const body of refused) {
      expect(pieceRowFindings(scratch(body), []), body).toEqual([expect.stringMatching(/^services\/scratch\.ts:3 (?:uses placed_objects in a way|keeps the name "placed_?[oO]bjects" as data)/u)]);
    }
    expect(pieceRowFindings(tree({ "services/scratch.ts": 'import { placedObjects as pieces } from "../db/schema.js";\nvoid db.delete(pieces);\n' }), []))
      .toEqual(["services/scratch.ts:1 gives placedObjects another name"]);
    const reads: readonly string[] = [
      "const rows = await tx.select(getTableColumns(placedObjects)).from(placedObjects).where(eq(placedObjects.id, id)).for('update', { of: placedObjects });",
      "const rows: (typeof placedObjects.$inferSelect)[] = await tx.select().from(plans).leftJoin(placedObjects, on);",
      "const n = sql`(select count(*) from ${placedObjects} where ${placedObjects.configurationId} = ${id})`;",
      "const n = sql`(SELECT count(*)::int FROM placed_objects po JOIN placed_objects other ON true)`;",
      "const rows = await tx.query.placedObjects.findMany();",
      "// update placed_objects is what this does not do\nconst event = 'placed_objects.batch.retry';",
    ];
    for (const body of reads) expect(pieceRowFindings(scratch(body), []), body).toEqual([]);
  });

  it("a second name for the table is refused where the tables are defined, and what a definition needs is not", () => {
    const defined = 'export const placedObjects = pgTable("placed_objects", { id: uuid("id") });\n';
    const schema = (more: string): string[] => pieceRowFindings(tree({ "db/schema.ts": `${defined}${more}\n` }), []);
    for (const more of [
      "export const pieceRows = placedObjects;",
      'export const pieceRows = pgTable("placed_objects", { id: uuid("id") });',
      'export const pieceRows = pgSchema("public").table("placed_objects", {});',
      "export { placedObjects as pieceRows };",
      "export const everyTable = [configurations, placedObjects];",
    ]) expect(schema(more), more).toEqual([expect.stringMatching(/^db\/schema\.ts:2 (?:uses placed_objects in a way|keeps the name "placed_objects" as data|gives placedObjects another name)/u)]);
    for (const more of [
      'export const notes = pgTable("notes", { piece: uuid("piece").references(() => placedObjects.id) });',
      "export const pieceRelations = relations(placedObjects, ({ one }) => ({ plan: one(configurations) }));",
      "export const planRelations = relations(configurations, ({ many, one }) => ({ pieces: many(placedObjects), first: one(placedObjects) }));",
      "export type Piece = typeof placedObjects.$inferSelect;",
    ]) expect(schema(more), more).toEqual([]);
  });

  it("a place that refuses a document plan holds the plan and judges its format before it writes", () => {
    const words = (body: string): string[] =>
      pieceRowFindings(scratch(body), [{ file: "services/scratch.ts", statement: "delete", class: 1, because: "Tried here" }]);
    const missing = (line: number): string[] => [`services/scratch.ts:${String(line)} delete placed_objects does not hold the plan and judge its format before it writes`];
    const hold = "const lock = await holdEditableRowPlan(tx, configId, user);";
    const answer = 'if (lock.status !== "editable") return lock;';
    const write = "await tx.delete(placedObjects).where(eq(placedObjects.id, id));";
    expect(words(`${hold}\n${answer}\n${write}`)).toEqual([]);
    expect(words(`${hold}\n${answer}\nif (asked) {\n${write}\n}`)).toEqual([]);
    expect(words(write)).toEqual(missing(3));
    // A hold that does not judge the format, one whose answer is not read, or is read too late to stop the write.
    expect(words(`const lock = await holdEditable(tx, configId, user);\n${answer}\n${write}`)).toEqual(missing(5));
    expect(words(`${hold}\n${write}`)).toEqual(missing(4));
    expect(words(`${hold}\n${write}\n${answer}`)).toEqual(missing(4));
    expect(words(`${hold}\nif (lock.status !== "editable") log.warn("held");\n${write}`)).toEqual(missing(5));
    expect(words(`${hold}\nif (lock.status === "locked") return lock;\n${write}`)).toEqual(missing(5));
    // Not after the write, not in a branch beside it, not on another connection or in another transaction.
    expect(words(`${write}\n${hold}\n${answer}`)).toEqual(missing(3));
    expect(words(`if (careful) {\n${hold}\n${answer}\n}\n${write}`)).toEqual(missing(7));
    expect(words(`const lock = await holdEditableRowPlan(db, configId, user);\n${answer}\n${write}`)).toEqual(missing(5));
    expect(words(`${hold}\n${answer}\nawait db.transaction(async (tx) => {\n${write}\n});`)).toEqual(missing(6));
  });

  it("a function that writes for its callers is reached through them alone, and each judges the format in its own write of the plan", () => {
    const list: readonly PieceRowWriter[] = [{ file: "lib/batch.ts", statement: "insert", class: 1, through: "putAll", because: "Tried here" }];
    const batch = (more = "", inner = ""): string => `${imported}${inner}async function putRows(tx: Tx): Promise<void> {\nawait tx.insert(placedObjects).values(rows);\n}\n`
      + `export async function putAll(tx: Tx): Promise<void> {\nawait putRows(tx);\n}\n${more}`;
    const words = (body: string, lib = batch()): string[] => pieceRowFindings(tree({
      "lib/batch.ts": lib, "routes/scratch.ts": `import { putAll } from "../lib/batch.js";\nexport async function save(tx: Tx): Promise<Saved> {\n${body}\n}\n`,
    }), list);
    const missing = (line: number): string[] => [`routes/scratch.ts:${String(line)} calls putAll without judging the plan's format in the write that goes before it`];
    const advance = (where: string): string => `const [advanced] = await tx.update(configurations).set({ revision }).where(${where}).returning({ revision });`;
    const judged = advance("and(eq(configurations.id, id), rowPlanAtWrite(), isNull(configurations.deletedAt))");
    const stop = 'if (advanced === undefined) {\nreturn { status: "format-newer" };\n}';
    expect(words(`${judged}\n${stop}\nawait putAll(tx);`)).toEqual([]);
    expect(words(`${judged}\n${stop}\nresults.push(...await putAll(tx));`)).toEqual([]);
    // No write of the plan before it; one that does not judge the format, or says the opposite; an answer that does not stop it.
    expect(words("await putAll(tx);")).toEqual(missing(3));
    expect(words(`${advance("eq(configurations.id, id)")}\n${stop}\nawait putAll(tx);`)).toEqual(missing(7));
    expect(words(`${advance("and(eq(configurations.id, id), not(rowPlanAtWrite()))")}\n${stop}\nawait putAll(tx);`)).toEqual(missing(7));
    expect(words(`${advance("or(eq(configurations.id, id), rowPlanAtWrite())")}\n${stop}\nawait putAll(tx);`)).toEqual(missing(7));
    expect(words(`${judged}\nawait putAll(tx);`)).toEqual(missing(4));
    expect(words(`${judged}\nif (advanced === undefined) log.warn("not saved");\nawait putAll(tx);`)).toEqual(missing(5));
    expect(words(`${judged.replace("tx.update", "db.update")}\n${stop}\nawait putAll(tx);`)).toEqual(missing(7));
    expect(words(`${judged.replace("configurations)", "events)")}\n${stop}\nawait putAll(tx);`)).toEqual(missing(7));
    // The writer of a document plan's rows does not refuse such a plan: it declares itself, on the way to the call, as that writer.
    const writer = (body: string, file = "services/plan-document-write.ts"): string[] => pieceRowFindings(tree({
      "lib/batch.ts": batch(), [file]: `import { putAll } from "../lib/batch.js";\nexport async function store(tx: Tx): Promise<void> {\n${body}\n}\n`,
    }), list);
    const undeclared = (line: number): string[] => [`services/plan-document-write.ts:${String(line)} calls putAll without declaring itself as "document" before it`];
    const declares = 'await declarePlanRowsWriter(tx, "document");';
    expect(writer(`${declares}\nawait putAll(tx);`)).toEqual([]);
    expect(writer("await putAll(tx);")).toEqual(undeclared(3));
    expect(writer(`await putAll(tx);\n${declares}`)).toEqual(undeclared(3));
    expect(writer(`await declarePlanRowsWriter(tx, "erasure");\nawait putAll(tx);`)).toEqual(undeclared(4));
    expect(writer(`await declarePlanRowsWriter(db, "document");\nawait putAll(tx);`)).toEqual(undeclared(4));
    expect(writer(`${declares}\nawait putAll(tx);`, "services/another.ts"))
      .toEqual(["services/another.ts:4 calls putAll without judging the plan's format in the write that goes before it"]);
    // Handed on, or under another name, it cannot be followed to who calls it.
    expect(words("await db.transaction(putAll);")).toEqual(["routes/scratch.ts:3 hands putAll on, and who calls it cannot be followed"]);
    expect(pieceRowFindings(tree({ "lib/batch.ts": batch(), "routes/scratch.ts": 'import { putAll as put } from "../lib/batch.js";\nawait put(tx);\n' }), list))
      .toEqual(["routes/scratch.ts:1 hands putAll on, and who calls it cannot be followed"]);
    // And there is no other way in: not a second export that writes, nor the inner function let out.
    const way = ["lib/batch.ts:3 insert placed_objects can be reached by another way than putAll"];
    expect(words("", batch("export async function putOne(tx: Tx): Promise<void> {\nawait putRows(tx);\n}\n"))).toEqual(way);
    expect(words("", batch("export { putRows };\n"))).toEqual(way);
    expect(words("", batch().replace("async function putRows", "export async function putRows"))).toEqual(way);
  });

  it("the places of the real list that refuse a document plan are held to it, each of them", () => {
    const without = (file: string, words: string, instead: string, nth: number): string[] => {
      const parts = (TREE.source.get(file) ?? "").split(words);
      expect(parts.length, `${file}: ${words}`).toBeGreaterThan(nth + 1);
      const changed = `${parts.slice(0, nth + 1).join(words)}${instead}${parts.slice(nth + 1).join(words)}`;
      return pieceRowFindings({ ...TREE, source: new Map(TREE.source).set(file, changed) });
    };
    const routes = "routes/placed-objects.ts";
    ["insert", "update", "delete"].forEach((statement, nth) => {
      expect(without(routes, "await holdEditableRowPlan(tx,", "await holdEditable(tx,", nth))
        .toEqual([expect.stringMatching(new RegExp(`^routes/placed-objects\\.ts:\\d+ ${statement} placed_objects does not hold the plan and judge its format before it writes$`, "u"))]);
    });
    for (const file of [routes, "routes/public-configs.ts"]) {
      expect(without(file, "          rowPlanAtWrite(),", "", 0))
        .toEqual([expect.stringMatching(new RegExp(`^${file.replace(".", "\\.")}:\\d+ calls syncPlacedObjectBatch without judging the plan's format in the write that goes before it$`, "u"))]);
    }
  });

  it("a place that is to declare itself does so before it writes, once a document plan can exist", () => {
    const admits = { "0116_plan_format_two": ADMITS };
    const words = (body: string, entry: Partial<PieceRowWriter> = {}, migrations: Readonly<Record<string, string>> = admits): string[] =>
      pieceRowFindings({ ...scratch(body), migrations: tree({}, migrations).migrations },
        [{ file: "services/scratch.ts", statement: "update", class: 4, declares: "erasure", because: "Tried here", ...entry }]);
    const missing = (line: number, writer = "erasure"): string[] => [`services/scratch.ts:${String(line)} update placed_objects does not declare itself as "${writer}" before it writes`];
    const update = "await tx.update(placedObjects).set({ metadata });";
    const raw = "found.pieces = await changedBy(tx, sql`update ${placedObjects} set metadata = ${placedObjects.metadata} - 'notes' where ${noted}`);";
    const declares = 'await declarePlanRowsWriter(tx, "erasure");';

    // With no migration that admits such a plan there is none to meet: with its declaration or without.
    expect(words(update, {}, {})).toEqual([]);
    expect(words(`${declares}\n${update}`, {}, {})).toEqual([]);
    // From that migration on it has to, and class 2 always.
    expect(words(update)).toEqual(missing(3));
    expect(words(raw)).toEqual(missing(3));
    expect(words(update, { class: 2 }, {})).toEqual(missing(3));
    // Before the write, on the way to it, whichever way it is written.
    expect(words(`${declares}\n${update}`)).toEqual([]);
    expect(words(`${declares}\nfor (const piece of pieces) {\nif (piece.metadata === null) continue;\n${update}\n}`)).toEqual([]);
    expect(words(`if (dryRun) {\nawait counted(tx);\n} else {\n${declares}\n${raw}\n}`)).toEqual([]);
    expect(words(`${declares}\nawait inBatches(async (rows) => {\n${raw}\n});`)).toEqual([]);
    // Every such statement of the file.
    expect(words(`${declares}\n${update}\n}\nexport async function again(tx: Tx): Promise<void> {\n${update}`)).toEqual(missing(7));
    // Not after it, not in a branch beside it, not unwaited, not as another writer, not on another connection.
    expect(words(`${update}\n${declares}`)).toEqual(missing(3));
    expect(words(`if (careful) {\n${declares}\n}\n${update}`)).toEqual(missing(6));
    expect(words(`void declarePlanRowsWriter(tx, "erasure");\n${update}`)).toEqual(missing(4));
    expect(words(`${declares}\n${update}`, { declares: "retention" })).toEqual(missing(4, "retention"));
    expect(words(`await declarePlanRowsWriter(other, "erasure");\n${update}`)).toEqual(missing(4));
    expect(words(`${declares}\nawait db.transaction(async (tx) => {\n${update}\n});`)).toEqual(missing(5));
    // The places of the real list that are to declare themselves say with which word.
    for (const entry of PIECE_ROW_WRITERS) expect(entry.declares !== undefined, entry.file).toBe(entry.class === 2 || entry.class === 4);
  });

  it("a migration that writes a piece's row is a writer, and after document plans exist it writes their documents too", () => {
    const with_ = (migrations: Readonly<Record<string, string>>): string[] => pieceRowFindings(tree({}, migrations), []);
    const update = 'UPDATE "placed_objects" SET "sort_order" = 0;';
    expect(with_({ "0116_scratch": update })).toEqual(["0116_scratch (update placed_objects) is not on the list"]);
    expect(with_({ "0044_placed_objects_render_to_real": `${update}\n${update}` })).toEqual([]);
    expect(with_({ "0044_placed_objects_render_to_real": `${update}\n${update}\nDELETE FROM placed_objects;` }))
      .toEqual(["0044_placed_objects_render_to_real (update placed_objects, update placed_objects, delete placed_objects) is not on the list"]);
    expect(with_({ "0116_scratch": "DO $$ BEGIN EXECUTE format('DELETE FROM %I', 'placed_objects'); END $$;" }))
      .toEqual(["0116_scratch keeps a table's name as data, and what is done with it cannot be read"]);
    const listed = "0117_scratch (update placed_objects) is not on the list";
    const documents = "0117_scratch writes pieces' rows and not the documents they are written from";
    const declares = "0117_scratch writes pieces' rows and does not declare itself for its transaction";
    const after = (sql: string): string[] => with_({ "0116_plan_format_two": ADMITS, "0117_scratch": sql });
    expect(after(update)).toEqual([listed, documents, declares]);
    expect(after(`UPDATE "plan_documents" SET "document" = '{}';\n${update}`)).toEqual([listed, declares]);
    expect(after(`SELECT set_config('venviewer.plan_rows_writer', 'document', true);\nUPDATE "plan_documents" SET "document" = '{}';\n${update}`)).toEqual([listed]);
    // Not a writer: a comment, an index, a trigger on the table, a lock.
    expect(with_({ "0116_scratch": `-- UPDATE "placed_objects" SET nothing;\nCREATE INDEX "x" ON "placed_objects" ("id");\n`
      + 'CREATE TRIGGER "y" AFTER UPDATE ON "placed_objects" FOR EACH STATEMENT EXECUTE FUNCTION z();\nLOCK TABLE "placed_objects";' })).toEqual([]);
  });
});
