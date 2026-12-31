import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

// ---------------------------------------------------------------------------
// The team's calls and notes go to nobody outside the team (T-1103): not to
// the AI provider, a client, a planner or a supplier.
//
// They stand in one table, `activities`. This reads the production code as
// TypeScript, not as text, and holds two things of it:
//   - only the files below name that table, each with who may ask it; a new
//     one is a new door to the notes and has to be put here by hand;
//   - nothing that writes to the AI provider can reach one of them: neither
//     the file that asks for a draft nor any file it imports, however far.
// The first counts however a file gets at the table: by its own name or by
// another, through the schema or a query, or in SQL text. So that no file gets
// at it by a name this does not know, none gives it a second one.
// Who each door lets in is proved against the routes themselves
// (notes-routes.test.ts, notes-postgres.test.ts, notes-about-postgres.test.ts).
// ---------------------------------------------------------------------------

const SRC = resolve(import.meta.dirname, "..");

const NAMES_THE_NOTES: Readonly<Record<string, string>> = {
  "db/schema.ts": "the table itself",
  "routes/opportunities.ts": "a deal's notes, for the venue's commercial team",
  "services/client-file.ts": "a client's file, for the venue's own team, through NOTE_ON",
  "services/deal-from-enquiry.ts": "writes the first line of a deal made from an enquiry; reads none",
  "services/note-links.ts": "NOTE_ON, the table of who may",
  "services/notes.ts": "the notes' own reader and writer, through NOTE_ON",
  "services/people-erasure.ts": "takes a person out of them",
  "services/people-merge.ts": "moves them from one record of a person to the other",
  "services/people-retention.ts": "their times, to say when a person was last in touch; never their words",
  "scripts/journeys-seed.ts": "invented ones, for a browser's journey",
};

/** What a file has to name to write to the provider. */
const PROVIDER = new Set(["services/ai-assistant.ts", "services/anthropic-draft-adapter.ts"]);

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === "__tests__" ? [] : sourceFiles(path);
    return entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts") ? [path] : [];
  });
}

const nameOf = (path: string): string => relative(SRC, path).replaceAll("\\", "/");

const TABLE = "activities";
const parsed = (path: string, text: string): ts.SourceFile => ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);

/** `schema.activities`, whatever the schema is called there, and `db.query.activities`. */
const isReached = (node: ts.Node): boolean => ts.isPropertyAccessExpression(node) && node.name.text === TABLE;

/** Whether a file gets at the table: brought in, reached through something else, taken out of it, defined, or named in SQL. */
function namesTheNotes(file: ts.SourceFile): boolean {
  let found = false;
  const visit = (node: ts.Node): void => {
    if ((ts.isImportSpecifier(node) || ts.isExportSpecifier(node)) && (node.propertyName ?? node.name).text === TABLE) found = true;
    if (isReached(node)) found = true;
    // const { activities: notes } = schema
    if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
      const taken = node.propertyName ?? node.name;
      if (ts.isIdentifier(taken) && taken.text === TABLE) found = true;
    }
    // Its whole name as a text is pgTable's, sql.identifier's, or schema["activities"].
    if (ts.isStringLiteralLike(node) && node.text === TABLE) found = true;
    if ((ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node))
      && /\b(?:from|join|into|update|table)\s+"?activities\b"?/iu.test(node.text)) found = true;
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

/** Where a file gives the table a second name, which others could bring it in by. */
function secondNames(file: ts.SourceFile): string[] {
  const found: string[] = [];
  const isTable = (node: ts.Node | undefined): boolean => node !== undefined
    && (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node) ? isTable(node.expression)
      : (ts.isIdentifier(node) && node.text === TABLE) || isReached(node));
  let defined = 0;
  const visit = (node: ts.Node): void => {
    if (ts.isExportSpecifier(node) && (node.propertyName ?? node.name).text === TABLE) found.push(node.getText(file));
    if (ts.isVariableDeclaration(node) && isTable(node.initializer)) found.push(node.getText(file));
    if (nameOf(file.fileName) === "db/schema.ts") {
      // Where the tables are defined, a list or a group of them is a way to it too, and so is a table defined twice.
      if (ts.isArrayLiteralExpression(node) && node.elements.some(isTable)) found.push(node.getText(file));
      if (ts.isPropertyAssignment(node) && isTable(node.initializer)) found.push(node.getText(file));
      if (ts.isShorthandPropertyAssignment(node) && node.name.text === TABLE) found.push(node.getText(file));
      if (ts.isStringLiteralLike(node) && node.text === TABLE && (defined += 1) > 1) found.push(node.parent.getText(file));
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

/** The files of this package a file imports, as they are on disk. */
function importsOf(path: string, file: ts.SourceFile): string[] {
  const named: string[] = [];
  const visit = (node: ts.Node): void => {
    const from = ts.isImportDeclaration(node) || ts.isExportDeclaration(node) ? node.moduleSpecifier
      : ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword ? node.arguments[0] : undefined;
    if (from !== undefined && ts.isStringLiteralLike(from) && from.text.startsWith(".")) named.push(resolve(dirname(path), from.text.replace(/\.js$/u, ".ts")));
    ts.forEachChild(node, visit);
  };
  visit(file);
  return named.filter((one) => existsSync(one));
}

const files = new Map(sourceFiles(SRC).map((path) => {
  const file = parsed(path, readFileSync(path, "utf8"));
  return [nameOf(path), { notes: namesTheNotes(file), secondNames: secondNames(file), imports: importsOf(path, file).map(nameOf) }] as const;
}));

/** The way from one file to another through what each imports, or null. */
function wayTo(start: string, isThere: (name: string) => boolean): string | null {
  const from = new Map<string, string | null>([[start, null]]);
  for (const name of from.keys()) {
    if (isThere(name)) {
      const way = [name];
      for (let before = from.get(name) ?? null; before !== null; before = from.get(before) ?? null) way.unshift(before);
      return way.join(" > ");
    }
    for (const next of files.get(name)?.imports ?? []) if (!from.has(next)) from.set(next, name);
  }
  return null;
}

describe("the team's calls and notes", () => {
  it("are named by these files and no others", () => {
    expect([...files].filter(([, { notes }]) => notes).map(([name]) => name).sort()).toEqual(Object.keys(NAMES_THE_NOTES).sort());
  });

  it("have one name, which every file that reads them has to say", () => {
    expect([...files].flatMap(([name, { secondNames: given }]) => given.map((one) => `${name}: ${one}`))).toEqual([]);
  });

  it("are seen however a file gets at them", () => {
    const names = (body: string): boolean => namesTheNotes(parsed(join(SRC, "services/scratch.ts"), body));
    const everything = 'import * as tables from "../db/schema.js";\n';
    for (const body of [
      'import { activities } from "../db/schema.js";',
      'import { activities as notes } from "../db/schema.js";',
      'export { activities as notes } from "../db/schema.js";',
      `${everything}void db.select().from(tables.activities);`,
      `${everything}void db.select().from(tables["activities"]);`,
      `${everything}const { activities: notes } = tables;`,
      "void db.query.activities.findMany();",
      "void tx.query.activities.findFirst({ where });",
      'const notes = pgTable("activities", {});',
      "void tx.execute(sql`select body from activities where id = ${id}`);",
      'void tx.execute(sql`select body from ${sql.identifier("activities")}`);',
    ]) expect(names(body), body).toBe(true);
    for (const body of [
      `${everything}void db.select().from(tables.bookings);`,
      "void db.query.bookings.findMany();",
      '// reads no activities\nserver.post("/:id/activities", handler);',
      "const answer = { activities: [] };",
    ]) expect(names(body), body).toBe(false);
  });

  it("are seen to be given a second name, where the tables are defined and anywhere else", () => {
    const table = 'export const activities = pgTable("activities", { id: uuid("id") });\n';
    const given = (name: string, body: string): number => secondNames(parsed(join(SRC, name), body)).length;
    for (const body of [
      "export const notes = activities;",
      "export { activities as notes };",
      "export const everyTable = [bookings, activities];",
      "export const byName = { notes: activities };",
      "export const byName = { activities };",
      'export const notes = pgTable("activities", { id: uuid("id") });',
    ]) expect(given("db/schema.ts", `${table}${body}`), body).toBe(1);
    for (const body of [
      'export const pins = pgTable("pins", { note: uuid("note").references(() => activities.id) });',
      "export const noteRelations = relations(activities, ({ one }) => ({ writer: one(users) }));",
      "export type NoteRow = typeof activities.$inferSelect;",
    ]) expect(given("db/schema.ts", `${table}${body}`), body).toBe(0);
    expect(given("services/scratch.ts", 'import * as tables from "../db/schema.js";\nexport const notes = tables.activities;')).toBe(1);
    // What a query asks for is its own answer's name, not the table's.
    expect(given("services/scratch.ts", "const rows = await tx.select({ row: activities }).from(activities);")).toBe(0);
  });

  it("cannot be reached from anything that writes to the AI provider", () => {
    // Everything that asks for a draft, by naming the provider's own files. The server's index names every route there is.
    const askers = [...files].filter(([name, { imports }]) => name !== "index.ts" && (PROVIDER.has(name) || imports.some((one) => PROVIDER.has(one)))).map(([name]) => name);
    // The drafts there are today: were the names above to change, this would find none and prove nothing.
    expect(askers).toEqual(expect.arrayContaining([
      "routes/ai-assistant.ts", "routes/enquiry-summary-draft.ts", "routes/event-architect.ts", "routes/proposal-message-draft.ts", "services/event-brief-draft.ts",
    ]));
    // The table's own file is every service's; what matters is who reads it.
    const reads = (name: string): boolean => name !== "db/schema.ts" && files.get(name)?.notes === true;
    for (const asker of askers) expect(wayTo(asker, reads), asker).toBeNull();
    // The same walk does find the way where there is one.
    expect(wayTo("routes/notes.ts", reads)).toBe("routes/notes.ts > services/notes.ts");
  });
});
