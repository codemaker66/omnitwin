import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

// ---------------------------------------------------------------------------
// One definition of "the events made for these records" (eventsMadeFor,
// services/events-made-for.ts): a live writer's record on the event
// (made_for_kind, made_for_id) or the join of old records' made rows
// (event_link_joins). Every rule that follows a name copied from a record
// reads it through that definition, with the venue test inside it, so a
// new reader cannot leave either source out or forget the venue.
//
// This reads the API's production TypeScript (packages/api/src, every .ts
// file outside __tests__) and fails when anything names either source but
// the definition itself, the schema that declares them, and the one INSERT
// that writes a writer's record (createEventFor), in these forms:
//   - an identifier or a property named madeForKind, madeForId or
//     eventLinkJoins (a schema column or table, imported under any alias, or
//     read through the schema namespace);
//   - a string or template text naming made_for_kind, made_for_id or
//     event_link_joins (SQL text, or a name given to sql.identifier()).
// And it fails when one of the readers listed below (erasure's finder, the
// 24-month pass's two readings, the pass's rename, an edit's carries, a proposal's
// edit) no longer calls the definition, itself or through a function of its own file. What it cannot
// see: a name built from pieces at run time; a whole-row read (select() of
// events, or SELECT *), which carries the columns without naming them; .tsx
// files; and SQL in migrations (the join of old records and its undo read
// event_link_joins in PL/pgSQL). Nor does it check that a reader asks for
// the right kinds or the right venue: the cases do.
// ---------------------------------------------------------------------------

const SRC = resolve(import.meta.dirname, "..");

/** Where either source may be named: the file, and the function it sits in ("(module)" for the schema's declarations). */
const ALLOWED = [
  { file: "services/events-made-for.ts", within: "eventsMadeFor" },
  { file: "db/schema.ts", within: "(module)" },
  { file: "services/event-binding.ts", within: "createEventFor" },
] as const;

/** The readers, which must each call the definition. */
const READERS = [
  { file: "services/people-erasure.ts", within: "linkedEvents", what: "erasure's finder" },
  { file: "services/people-retention.ts", within: "lapsedPeople", what: "the 24-month pass's reading" },
  { file: "services/people-retention.ts", within: "loneEnquiryDue", what: "the pass's reading of an enquiry with no person" },
  { file: "services/people-erasure.ts", within: "unnameLeftEvents", what: "the 24-month pass's rename" },
  { file: "services/people-erasure.ts", within: "followEnquiryName", what: "an edit's carry of an enquiry's name" },
  { file: "services/people-erasure.ts", within: "followRecordsEnquiry", what: "the carry when a deal or proposal changes enquiry" },
  { file: "services/proposal-event.ts", within: "isItsAlone", what: "a proposal's edit asking whether its event was made for it" },
] as const;

const NAMES = ["madeForKind", "madeForId", "eventLinkJoins"];
const TEXTS = /\b(?:made_for_kind|made_for_id|event_link_joins)\b/u;

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === "__tests__" ? [] : sourceFiles(path);
    return entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts") ? [path] : [];
  });
}

interface Finding {
  readonly file: string;
  readonly line: number;
  readonly within: string;
  readonly what: string;
}

/** The name of the function a node sits in, or "(module)". */
function within(node: ts.Node): string {
  for (let at: ts.Node | undefined = node.parent; at !== undefined; at = at.parent) {
    if ((ts.isFunctionDeclaration(at) || ts.isMethodDeclaration(at)) && at.name !== undefined) return at.name.getText();
    if (ts.isVariableDeclaration(at) && at.initializer !== undefined
      && (ts.isArrowFunction(at.initializer) || ts.isFunctionExpression(at.initializer))) return at.name.getText();
  }
  return "(module)";
}

/** The function declaration or arrow named `name` in the file, if any. */
function functionNamed(file: ts.SourceFile, name: string): ts.Node | undefined {
  let found: ts.Node | undefined;
  const visit = (node: ts.Node): void => {
    if (found !== undefined) return;
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) found = node;
    else if (ts.isVariableDeclaration(node) && node.name.getText() === name && node.initializer !== undefined) found = node.initializer;
    else ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

function calls(node: ts.Node, callee: string): boolean {
  let seen = false;
  const visit = (child: ts.Node): void => {
    if (seen) return;
    if (ts.isCallExpression(child) && ts.isIdentifier(child.expression) && child.expression.text === callee) seen = true;
    else ts.forEachChild(child, visit);
  };
  visit(node);
  return seen;
}

/** Every place a file names either source, split by whether it is one of the allowed places. */
function namesIn(file: string, text: string): { readonly allowed: readonly Finding[]; readonly elsewhere: readonly Finding[] } {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const allowed: Finding[] = [];
  const elsewhere: Finding[] = [];
  const found = (node: ts.Node, what: string): void => {
    const place = { file, line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1, within: within(node), what };
    (ALLOWED.some((entry) => entry.file === file && entry.within === place.within) ? allowed : elsewhere).push(place);
  };
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && NAMES.includes(node.text)) found(node, node.text);
    if (ts.isStringLiteralLike(node) && TEXTS.test(node.text)) found(node, `text: ${node.text.slice(0, 60)}`);
    if (ts.isTemplateExpression(node)) {
      const parts = [node.head.text, ...node.templateSpans.map((span) => span.literal.text)];
      if (parts.some((part) => TEXTS.test(part))) found(node, "SQL text");
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { allowed, elsewhere };
}

/** Every function a node calls by a bare name. */
function callees(node: ts.Node): readonly string[] {
  const found: string[] = [];
  const visit = (child: ts.Node): void => {
    if (ts.isCallExpression(child) && ts.isIdentifier(child.expression)) found.push(child.expression.text);
    ts.forEachChild(child, visit);
  };
  visit(node);
  return found;
}

/** Whether the named function of the file calls the definition, itself or through functions of the same file. */
function readerCalls(file: string, text: string, name: string): boolean {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const seen = new Set<string>();
  const reaches = (fnName: string): boolean => {
    if (seen.has(fnName)) return false;
    seen.add(fnName);
    const fn = functionNamed(source, fnName);
    if (fn === undefined) return false;
    return calls(fn, "eventsMadeFor") || callees(fn).some((callee) => callee !== fnName && reaches(callee));
  };
  return reaches(name);
}

describe("every reader of what an event was made for goes through the one definition", () => {
  const files = sourceFiles(SRC).map((path) => ({ file: relative(SRC, path).split("\\").join("/"), text: readFileSync(path, "utf8") }));
  const named = files.map(({ file, text }) => namesIn(file, text));

  it("finds the record's columns and the join's records named only by the definition, the schema and the writers' INSERT", () => {
    expect(named.flatMap((result) => result.elsewhere)).toEqual([]);
    // Each allowed place still names them (a guard that matched nothing would pass on anything).
    for (const entry of ALLOWED) {
      expect(named.flatMap((result) => result.allowed).some((place) => place.file === entry.file && place.within === entry.within),
        `${entry.file} ${entry.within}`).toBe(true);
    }
  });

  it("finds each reader calling the definition", () => {
    for (const reader of READERS) {
      const text = files.find((entry) => entry.file === reader.file)?.text ?? "";
      expect(readerCalls(reader.file, text, reader.within), `${reader.what} (${reader.file} ${reader.within})`).toBe(true);
    }
  });

  it("fails on a reader with a query of its own, in each form it reads", () => {
    const offending = [
      // A new reader with its own SQL, by name.
      "export async function fifth(tx) { return tx.execute(sql`select \"event_id\" from \"event_link_joins\" where \"event_made\"`); }",
      "export async function fifth(tx, ids) { return tx.execute(sql`select \"id\" from \"events\" where \"made_for_id\" = any(${ids})`); }",
      "export async function fifth(pool) { return pool.query('SELECT id FROM events WHERE made_for_kind = $1', ['enquiry']); }",
      // Through Drizzle: the table or a column, named, aliased, or through the schema namespace.
      "export async function fifth(tx) { return tx.select().from(eventLinkJoins); }",
      "import { eventLinkJoins as made } from '../db/schema.js';\nexport async function fifth(tx) { return tx.select().from(made); }",
      "export async function fifth(tx) { return tx.select().from(schema.eventLinkJoins); }",
      "export async function fifth(tx, id) { return tx.select().from(events).where(eq(events.madeForId, id)); }",
      "export async function fifth(tx) { return tx.select({ kind: events.madeForKind }).from(events); }",
      // A table name given to a dynamic writer.
      "export async function fifth(tx) { return tx.execute(sql`select 1 from ${sql.identifier(\"event_link_joins\")}`); }",
      // The writers' INSERT moved out of createEventFor.
      "export async function makeAnother(tx, seed) { await tx.insert(events).values({ madeForKind: 'enquiry', madeForId: seed.id }); }",
    ];
    for (const text of offending) expect(namesIn("services/elsewhere.ts", text).elsewhere.length, text).toBeGreaterThan(0);
    // A reader that reads by itself instead of through the definition.
    const own = "export async function unnameLeftEvents(tx) { return tx.execute(sql`update \"events\" set \"name\" = 'Event'`); }";
    expect(readerCalls("services/people-erasure.ts", own, "unnameLeftEvents")).toBe(false);
    expect(readerCalls("services/people-erasure.ts", "export async function other(tx) { return eventsMadeFor(q); }", "unnameLeftEvents")).toBe(false);
    expect(readerCalls("services/people-erasure.ts", "export async function unnameLeftEvents(tx) { return eventsMadeFor(q); }", "unnameLeftEvents")).toBe(true);
    expect(readerCalls("services/people-erasure.ts",
      "function madeIn(q) { return eventsMadeFor(q); } export async function unnameLeftEvents(tx) { return madeIn(q); }",
      "unnameLeftEvents")).toBe(true);
  });
});
