import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { PLAN_ROWS_WRITER_SETTING } from "../../lib/plan-rows-guard.js";
import { sqlWithoutComments } from "../migration-text.js";
import { sourceUnder } from "./pool-work-after-commit.js";

// ---------------------------------------------------------------------------
// Who may write a plan's pieces and its stored document (T-926;
// docs/engineering/studio-bridge.md, I1 and 8).
//
// The lists come first: they are the decision. Below them is what reads the
// source and the migrations and holds them to it.
//
// What it holds: a plain insert, update or delete of these tables, written in
// this package's source (packages/api/src) or in a migration under drizzle/.
// The source is read as TypeScript. A table here is only ever read (in a
// from, a join, a column) or written (insert, update, delete, or the same in
// raw SQL), and a use that is neither, such as a table handed on as a value
// or its name kept as data, is refused, because what is done with it later
// cannot be followed. A place that says it refuses a document plan is read
// for the refusal.
//
// What it does not see: raw SQL whose words or names are put together from
// parts, every table of the schema taken at once, a plan's row changed from a
// value built elsewhere or through a column handed to raw SQL, a migration
// that rewrites or empties a table with no statement on its rows, and files
// outside those two folders or not ending in .ts. The database holds those
// that write rows: the row guard refuses an insert, an update or a delete of
// a document plan's rows by whoever does not declare itself.
// ---------------------------------------------------------------------------

export type Statement = "insert" | "update" | "delete" | "truncate" | "merge" | "copy";
type GuardedTable = "placed_objects" | "plan_documents" | "plan_document_saves";

/**
 * How a place that writes a piece's row stands to a plan kept as one document:
 *
 * 1 refuses such a plan, in the transaction that writes. It holds the plan
 *   and judges its format itself (holdEditableRowPlan), or it is a function
 *   that writes for its callers, each of which judges the format in its own
 *   write of the plan (rowPlanAtWrite), or is the one that writes a document
 *   plan's rows and declares itself (DECLARED_CALLERS); then `through` names it;
 * 2 declares itself to the row guard;
 * 3 can only meet a row plan, or no plan at all;
 * 4 declares itself from the release that rewords such plans. In a tree with
 *   no migration that admits their format there is none to meet, so it passes
 *   with its declaration or without; from that migration on, it has to declare.
 */
export type PieceWriterClass = 1 | 2 | 3 | 4;

export interface PieceRowWriter {
  readonly file: string;
  readonly statement: Statement;
  readonly class: PieceWriterClass;
  readonly because: string;
  /** Class 1, for a function that writes for its callers: its name, and the only way to the statement. */
  readonly through?: string;
  /** Classes 2 and 4: the word it declares itself with. */
  readonly declares?: "document" | "retention" | "erasure";
}

/**
 * Every place that writes a row of placed_objects. In classes 1 and 3 an
 * entry is one place; in 2 and 4 it is every such statement of the file,
 * since each has to declare itself.
 */
export const PIECE_ROW_WRITERS: readonly PieceRowWriter[] = [
  { file: "lib/placed-object-batch.ts", statement: "delete", class: 1, through: "syncPlacedObjectBatch",
    because: "Both batch routes write the plan first, and only while it is a row plan, so they hold its row and call this for no other; the document writer declares itself" },
  { file: "lib/placed-object-batch.ts", statement: "update", class: 1, through: "syncPlacedObjectBatch", because: "As its delete" },
  { file: "lib/placed-object-batch.ts", statement: "insert", class: 1, through: "syncPlacedObjectBatch", because: "As its delete" },
  { file: "routes/placed-objects.ts", statement: "insert", class: 1, because: "A single piece added: the plan is locked and its format judged in the same transaction" },
  { file: "routes/placed-objects.ts", statement: "update", class: 1, because: "A single piece changed: as its insert" },
  { file: "routes/placed-objects.ts", statement: "delete", class: 1, because: "A single piece removed: as its insert" },
  { file: "scripts/journeys-seed.ts", statement: "insert", class: 3, because: "The pieces of a plan that the seed of the everyday jobs has just made, which is a row plan; it writes to its own throwaway database and no other" },
  { file: "services/cleanup.ts", statement: "delete", class: 3, because: "The sweep deletes the plans first, so their pieces are gone with them and this meets none" },
  { file: "services/event-architect.ts", statement: "insert", class: 3, because: "The pieces of a plan made in the same transaction, which is a row plan" },
  { file: "services/people-erasure.ts", statement: "update", class: 4, declares: "erasure", because: "Takes a person's words out of the rows" },
  { file: "services/piece-note-retention.ts", statement: "update", class: 4, declares: "retention", because: "Takes the notes off the rows" },
];

/** The callers of such a function that write a document plan's rows, each with the word it declares itself with before the call. */
const DECLARED_CALLERS: Readonly<Record<string, "document">> = { "services/plan-document-write.ts": "document" };

export interface PlanDocumentWriter {
  readonly file: string;
  readonly from: string;
  /** What it may do: anything; make a plan, which is to store its first document and set its format; or one statement on one table, and for an update these columns and no other. */
  readonly may: "anything" | "make a plan" | { readonly statement: Statement; readonly table: GuardedTable; readonly columns?: readonly string[] };
}

/** Every file that may write a stored document, a save record, or a plan's format. */
export const PLAN_DOCUMENT_WRITERS: readonly PlanDocumentWriter[] = [
  { file: "services/plan-document-write.ts", from: "the release that opens saving", may: "anything" },
  { file: "services/plan-document-make.ts", from: "the release that makes plans", may: "make a plan" },
  // Its digest with it, or alone: a document this version cannot read is reworded and keeps the digest it had.
  { file: "services/people-erasure.ts", from: "the release that rewords document plans",
    may: { statement: "update", table: "plan_documents", columns: ["document", "content_digest"] } },
  { file: "services/plan-verify.ts", from: "this release", may: { statement: "delete", table: "plan_document_saves" } },
];

export interface PlanMigrationWriter {
  readonly tag: string;
  readonly writes: readonly string[];
  readonly because: string;
}

/** Every migration that writes one of these tables' rows, with what it writes. */
export const PLAN_MIGRATION_WRITERS: readonly PlanMigrationWriter[] = [
  { tag: "0044_placed_objects_render_to_real", writes: ["update placed_objects", "update placed_objects"], because: "Ran before any document plan could exist" },
];

/** Where a table's name is kept as data, and why that writes nothing. A raw statement there is still read as one. */
const NAMED_AS_DATA: readonly { readonly file: string; readonly calls?: string; readonly because: string }[] = [
  { file: "services/people-erasure.ts", calls: "lockRows", because: "It selects the rows for update, and writes none" },
  { file: "scripts/verify-migration-tail-readiness.ts", because: "It reads the catalogue and counts" },
];

// --- What the lists are held against --------------------------------------

const FORMAT_CHECK = "configurations_plan_format_check";
const TABLES: Readonly<Record<string, GuardedTable>> = { placedObjects: "placed_objects", planDocuments: "plan_documents", planDocumentSaves: "plan_document_saves" };
const SQL_NAMES = new Set<string>(Object.values(TABLES));
const DOCUMENT_TABLES: ReadonlySet<string> = new Set(["plan_documents", "plan_document_saves"]);
const COLUMNS: Readonly<Record<string, string>> = {
  configurationId: "configuration_id", contentDigest: "content_digest", updatedAt: "updated_at", updatedBy: "updated_by",
};

/** One statement that writes a guarded table, or sets a plan's format. */
interface Write {
  readonly file: string;
  readonly line: number;
  readonly statement: Statement;
  readonly table: GuardedTable;
  /** An update's columns; null when they cannot be read, or it is no update. */
  readonly columns: readonly string[] | null;
  /** Whether it has declared itself with this word before it writes. */
  readonly declared: (writer: string) => boolean;
  /** Whether it holds the plan and has judged its format before it writes. */
  readonly holds: () => boolean;
  /** Whether nothing leads to it but this exported function of its file. */
  readonly reachedThrough: (called: string) => boolean;
}

export interface PlanWritesRead {
  readonly writes: readonly Write[];
  /** Where a plan's format is set. */
  readonly formats: readonly string[];
  /** Uses that are neither a read nor a write this reader knows. */
  readonly unread: readonly string[];
}

const RAW_WRITE = new RegExp(String.raw`\b(insert\s+into|update|delete\s+from|merge\s+into|copy|truncate(?:\s+table)?(?:[^;]*,)?)\s+(?:only\s+)?(?:"?public"?\s*\.\s*)?"?(${[...SQL_NAMES].join("|")})"?(?![\w])`, "giu");
const ENDS_IN_WRITE = /\b(insert\s+into|update|delete\s+from|merge\s+into|copy|truncate(?:\s+table)?)\s+(?:only\s+)?$/iu;
const ENDS_IN_READ = /\b(?:from|join|using|of)\s+(?:only\s+)?$/iu;
const READS = new Set(["from", "leftJoin", "rightJoin", "innerJoin", "fullJoin", "crossJoin", "leftJoinLateral", "innerJoinLateral", "$count", "getTableColumns"]);
const WRITES = new Set(["insert", "update", "delete"]);
/** A hole in an sql template, in its text. */
const HOLE = "\u0000";

const statementOf = (words: string): Statement => words.trim().split(/\s+/u)[0]?.toLowerCase() as Statement;

/** The columns a raw update sets, from the text after its table's name. */
function rawColumns(after: string): readonly string[] | null {
  const set = /^\s*(?:as\s+\w+\s+)?set\s(.*)$/isu.exec(after)?.[1];
  if (set === undefined) return null;
  const parts: string[] = [""];
  let depth = 0;
  for (const token of set.match(/'(?:[^']|'')*'|[(),;]|\b(?:from|where|returning)\b|\s+|[^\s'(),;]+?(?=$|[\s'(),;])/giu) ?? []) {
    if (depth === 0 && /^(?:from|where|returning|;)$/iu.test(token)) break;
    if (token === "(") depth += 1;
    if (token === ")") depth -= 1;
    if (token === "," && depth === 0) parts.push("");
    else parts[parts.length - 1] = `${parts[parts.length - 1] ?? ""}${token}`;
  }
  const names = parts.map((part) => /^\s*"?([a-z_]+)"?\s*=/u.exec(part)?.[1]);
  return names.every((name) => name !== undefined) ? names : null;
}

/** The keys an object has, however it is put together, or null when they cannot all be read. */
function keysOf(expression: ts.Expression): readonly string[] | null {
  if (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression) || ts.isSatisfiesExpression(expression)) return keysOf(expression.expression);
  if (ts.isConditionalExpression(expression)) {
    const [yes, no] = [keysOf(expression.whenTrue), keysOf(expression.whenFalse)];
    return yes === null || no === null ? null : [...yes, ...no];
  }
  if (!ts.isObjectLiteralExpression(expression)) return null;
  const keys: string[] = [];
  for (const property of expression.properties) {
    if (ts.isSpreadAssignment(property)) {
      const spread = keysOf(property.expression);
      if (spread === null) return null;
      keys.push(...spread);
    } else if (property.name !== undefined && (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))) {
      keys.push(property.name.text);
    } else return null;
  }
  return keys;
}

/** The name a call goes by: `insert` in `tx.insert(…)`, `lockRows` in `lockRows(…)`. */
function calledName(call: ts.CallExpression): string {
  const callee = call.expression;
  return ts.isPropertyAccessExpression(callee) ? callee.name.text : callee.getText();
}

/** What a call writes through: `tx` in `tx.insert(…)` and `tx.execute(…)`, or the first argument of a helper that is handed it. */
function connectionOf(call: ts.CallExpression): string {
  return ts.isPropertyAccessExpression(call.expression) ? call.expression.expression.getText() : call.arguments[0]?.getText() ?? "";
}

/**
 * Whether such a statement stands before a write, on the way to it and not in
 * a branch beside it: in its own block or in one around it, out to the
 * function that is handed the connection. `next` is the statement after it,
 * where that still stands before the write.
 */
function onTheWay(write: ts.Node, connection: string, is: (statement: ts.Statement, next: ts.Statement | undefined) => boolean): boolean {
  let within: ts.Node = write;
  for (let around = write.parent as ts.Node | undefined; around !== undefined; within = around, around = around.parent as ts.Node | undefined) {
    if (ts.isBlock(around)) {
      const before = around.statements.slice(0, around.statements.findIndex((statement) => statement === within));
      if (before.some((statement, index) => is(statement, before[index + 1]))) return true;
    }
    if (ts.isFunctionLike(around) && around.parameters.some((parameter) => parameter.name.getText() === connection)) return false;
  }
  return false;
}

/** `await declarePlanRowsWriter(<connection>, "<writer>")`, before a write. */
function declaredBefore(write: ts.Node, connection: string, writer: string): boolean {
  return onTheWay(write, connection, (statement) => {
    if (!ts.isExpressionStatement(statement) || !ts.isAwaitExpression(statement.expression) || !ts.isCallExpression(statement.expression.expression)) return false;
    const call = statement.expression.expression;
    const word = call.arguments[1];
    return calledName(call) === "declarePlanRowsWriter" && connectionOf(call) === connection && word !== undefined && ts.isStringLiteral(word) && word.text === writer;
  });
}

/** What `const name = await call(…)` or `const [name] = await call(…)` binds and waits for. */
function awaited(statement: ts.Statement): { readonly name: string; readonly call: ts.CallExpression } | undefined {
  const [declared, second] = ts.isVariableStatement(statement) ? statement.declarationList.declarations : [];
  if (declared?.initializer === undefined || second !== undefined || !ts.isAwaitExpression(declared.initializer) || !ts.isCallExpression(declared.initializer.expression)) return undefined;
  const [first] = ts.isArrayBindingPattern(declared.name) ? declared.name.elements : [];
  const name = ts.isIdentifier(declared.name) ? declared.name.text : first !== undefined && ts.isBindingElement(first) ? first.name.getText() : undefined;
  return name === undefined ? undefined : { name, call: declared.initializer.expression };
}

/** Whether a statement is `if (<test>)` and leaves the function when the test holds. */
function leavesWhen(statement: ts.Statement | undefined, test: string): boolean {
  if (statement === undefined || !ts.isIfStatement(statement) || statement.expression.getText() !== test) return false;
  const last = ts.isBlock(statement.thenStatement) ? statement.thenStatement.statements.at(-1) : statement.thenStatement;
  return last !== undefined && (ts.isReturnStatement(last) || ts.isThrowStatement(last));
}

/** The plan held and its format judged under the lock (holdEditableRowPlan), and nothing written unless it is an editable row plan. */
function heldBefore(write: ts.Node, connection: string): boolean {
  return onTheWay(write, connection, (statement, next) => {
    const held = awaited(statement);
    return held !== undefined && calledName(held.call) === "holdEditableRowPlan" && held.call.arguments[0]?.getText() === connection
      && leavesWhen(next, `${held.name}.status !== "editable"`);
  });
}

/** The plan's own row written first and only while it is a row plan (rowPlanAtWrite), and nothing after it when it was not. */
function formatJudgedBefore(call: ts.Node, connection: string): boolean {
  return onTheWay(call, connection, (statement, next) => {
    const written = awaited(statement);
    if (written === undefined || !leavesWhen(next, `${written.name} === undefined`)) return false;
    let judged = false;
    for (let link: ts.Expression = written.call; ts.isCallExpression(link) && ts.isPropertyAccessExpression(link.expression); link = link.expression.expression) {
      const [argument] = link.arguments;
      if (link.expression.name.text === "where" && argument !== undefined && ts.isCallExpression(argument)) {
        const tests = calledName(argument) === "and" ? argument.arguments : [argument];
        judged = tests.some((test) => ts.isCallExpression(test) && calledName(test) === "rowPlanAtWrite");
      }
      if (link.expression.name.text === "update") return judged && link.expression.expression.getText() === connection && argument?.getText() === "configurations";
    }
    return false;
  });
}

/** The function at the top of its file that a node stands in. */
function functionAround(node: ts.Node): ts.FunctionDeclaration | undefined {
  let around = node;
  while (!ts.isSourceFile(around.parent)) around = around.parent;
  return ts.isFunctionDeclaration(around) ? around : undefined;
}

/** Every use of a name in a file, but the declaration of the function that has it. */
function usesOf(name: string, source: ts.SourceFile): ts.Identifier[] {
  const uses: ts.Identifier[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && node.text === name && !(ts.isFunctionDeclaration(node.parent) && node.parent.name === node)) uses.push(node);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return uses;
}

/** Whether nothing leads to a node but one exported function of its file: it stands in that one, or in one of the file's own that nothing else calls. */
function reachedOnlyThrough(node: ts.Node, called: string, on: readonly string[] = []): boolean {
  const around = functionAround(node);
  const name = around?.name?.text;
  if (around === undefined || name === undefined) return false;
  if (name === called || on.includes(name)) return true;
  if (around.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) === true) return false;
  return usesOf(name, node.getSourceFile()).every((use) => reachedOnlyThrough(use, called, [...on, name]));
}

/**
 * What is wrong with the callers of a function that writes pieces' rows for them: each has judged the plan's format in
 * its own write of the plan, or is on the list of those that declare themselves, and does.
 */
function callerFindings(source: ReadonlyMap<string, string>, called: string): string[] {
  const findings: string[] = [];
  for (const [file, text] of source) {
    if (!text.includes(called)) continue;
    const read = sourceOf(file, text);
    for (const use of usesOf(called, read)) {
      const at = `${file}:${String(read.getLineAndCharacterOfPosition(use.getStart()).line + 1)}`;
      if (ts.isImportSpecifier(use.parent) && use.parent.propertyName === undefined) continue;
      const callee = ts.isPropertyAccessExpression(use.parent) && use.parent.name === use ? use.parent : use;
      if (!ts.isCallExpression(callee.parent) || callee.parent.expression !== callee) findings.push(`${at} hands ${called} on, and who calls it cannot be followed`);
      else {
        const connection = callee.parent.arguments[0]?.getText() ?? "";
        const word = DECLARED_CALLERS[file];
        if (word === undefined && !formatJudgedBefore(callee.parent, connection)) {
          findings.push(`${at} calls ${called} without judging the plan's format in the write that goes before it`);
        }
        if (word !== undefined && !declaredBefore(callee.parent, connection, word)) findings.push(`${at} calls ${called} without declaring itself as "${word}" before it`);
      }
    }
  }
  return findings;
}

const sourceOf = (file: string, text: string): ts.SourceFile => ts.createSourceFile(file, text.replace(/\r\n/gu, "\n"), ts.ScriptTarget.Latest, true);
/** Where the tables and their columns are defined. */
const DEFINITIONS = /^db\/(?:plan-)?schema\.ts$/u;

/** Reads one file's source. */
function readFileWrites(file: string, text: string): PlanWritesRead {
  const source = sourceOf(file, text);
  const writes: Write[] = [];
  const formats: string[] = [];
  const unread: string[] = [];
  const lineOf = (node: ts.Node): number => source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
  const at = (node: ts.Node, what: string): string => `${file}:${String(lineOf(node))} ${what}`;

  const add = (node: ts.Node, statement: Statement, table: GuardedTable, columns: readonly string[] | null, through: ts.CallExpression | undefined): void => {
    writes.push({
      file, line: lineOf(node), statement, table, columns: statement === "update" ? columns : null,
      declared: (writer) => through !== undefined && declaredBefore(through, connectionOf(through), writer),
      holds: () => through !== undefined && heldBefore(through, connectionOf(through)),
      reachedThrough: (called) => reachedOnlyThrough(node, called),
    });
  };

  /** The call a template or a string stands in, as its argument. */
  const callAround = (node: ts.Node): ts.CallExpression | undefined => (ts.isCallExpression(node.parent) && node.parent.expression !== node ? node.parent : undefined);

  /** A guarded table, used as a value: `placedObjects` or `schema.placedObjects`. */
  const judgeUse = (use: ts.Expression, table: GuardedTable): void => {
    const parent = use.parent;
    if (ts.isPropertyAccessExpression(parent) && parent.expression === use) return;
    if (ts.isTypeQueryNode(parent) || ts.isQualifiedName(parent)) return;
    if (ts.isPropertyAssignment(parent) && parent.initializer === use && parent.name.getText() === "of") return;
    if (ts.isCallExpression(parent) && parent.arguments[0] === use) {
      const name = calledName(parent);
      if (READS.has(name)) return;
      if (WRITES.has(name) && ts.isPropertyAccessExpression(parent.expression)) {
        const next = parent.parent;
        const set = ts.isPropertyAccessExpression(next) && next.name.text === "set" && ts.isCallExpression(next.parent) ? next.parent.arguments[0] : undefined;
        add(use, name as Statement, table, set === undefined ? null : keysOf(set)?.map((key) => COLUMNS[key] ?? key) ?? null, parent);
        return;
      }
    }
    if (ts.isTemplateSpan(parent)) {
      const template = parent.parent;
      const index = template.templateSpans.indexOf(parent);
      const before = index === 0 ? template.head.text : template.templateSpans[index - 1]?.literal.text ?? "";
      const written = ENDS_IN_WRITE.exec(before)?.[1];
      if (written !== undefined) {
        const after = template.templateSpans.slice(index).map((span) => span.literal.text).join(HOLE);
        const tagged = ts.isTaggedTemplateExpression(template.parent) ? template.parent : template;
        add(use, statementOf(written), table, rawColumns(after), callAround(tagged));
        return;
      }
      if (ENDS_IN_READ.test(before)) return;
    }
    unread.push(at(use, `uses ${table} in a way that is neither a read nor a write known here: ${parent.getText().split("\n")[0] ?? ""}`));
  };

  const judgeText = (node: ts.StringLiteralLike | ts.TemplateExpression): void => {
    const said = ts.isTemplateExpression(node) ? [node.head.text, ...node.templateSpans.map((span) => span.literal.text)].join(HOLE) : node.text;
    const tagged = ts.isTaggedTemplateExpression(node.parent) ? node.parent : node;
    for (const found of said.matchAll(RAW_WRITE)) {
      add(node, statementOf(found[1] ?? ""), (found[2] ?? "").toLowerCase() as GuardedTable, rawColumns(said.slice(found.index + found[0].length)), callAround(tagged));
    }
    if (/\bset\b[^;]*\bplan_format"?\s*=|\binsert\s+into\b[^;]*\bplan_format\b/isu.test(said) || said === "planFormat" || said === "plan_format") {
      formats.push(at(node, "sets a plan's format, or keeps the column's name as data"));
    }
    if (SQL_NAMES.has(said) || Object.hasOwn(TABLES, said)) {
      const allowed = NAMED_AS_DATA.some((entry) => entry.file === file
        && (entry.calls === undefined || (ts.isCallExpression(node.parent) && calledName(node.parent) === entry.calls)));
      if (!allowed) unread.push(at(node, `keeps the name "${said}" as data, and what is done with it cannot be read`));
    }
  };

  const judgeFormat = (node: ts.ObjectLiteralElementLike | ts.BinaryExpression): void => {
    if (ts.isBinaryExpression(node)) {
      const assigned = node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(node.left) && node.left.name.text === "planFormat";
      if (assigned) formats.push(at(node, "sets a plan's format"));
      return;
    }
    if (node.name?.getText() !== "planFormat") return;
    // The format a plan was read with, named again beside what else was read, is no write; in what is written it is.
    const readAgain = ts.isPropertyAssignment(node) && /\.planFormat\b/u.test(node.initializer.getText());
    let around: ts.Node = node.parent;
    while (ts.isObjectLiteralExpression(around) || ts.isSpreadAssignment(around) || ts.isParenthesizedExpression(around)
      || ts.isConditionalExpression(around) || ts.isArrayLiteralExpression(around)) around = around.parent;
    const written = ts.isCallExpression(around) && ["values", "set", "onConflictDoUpdate"].includes(calledName(around));
    if (written || !readAgain) formats.push(at(node, "sets a plan's format"));
  };

  /** Where the tables are defined, each has its one name; what a definition needs beside it is a reference or a relation. */
  const judgeDefinition = (node: ts.Node): void => {
    const parent = node.parent;
    if (ts.isStringLiteralLike(node) && SQL_NAMES.has(node.text)) {
      const variable = ts.isCallExpression(parent) && calledName(parent) === "pgTable" && parent.arguments[0] === node ? parent.parent : undefined;
      if (variable === undefined || !ts.isVariableDeclaration(variable) || TABLES[variable.name.getText()] !== node.text) judgeText(node);
    }
    if (ts.isIdentifier(node) && Object.hasOwn(TABLES, node.text)) {
      if (ts.isVariableDeclaration(parent) && parent.name === node) return;
      if (ts.isCallExpression(parent) && parent.arguments[0] === node && ["relations", "one", "many"].includes(calledName(parent))) return;
      judgeUse(node, TABLES[node.text] as GuardedTable);
    }
  };

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const names = ts.isImportDeclaration(node) ? node.importClause?.namedBindings : node.exportClause;
      if (names !== undefined && (ts.isNamedImports(names) || ts.isNamedExports(names))) {
        for (const one of names.elements) {
          if (one.propertyName !== undefined && Object.hasOwn(TABLES, one.propertyName.text)) unread.push(at(one, `gives ${one.propertyName.text} another name`));
        }
      }
      return;
    }
    if (DEFINITIONS.test(file)) {
      judgeDefinition(node);
      ts.forEachChild(node, visit);
      return;
    }
    if (ts.isLiteralTypeNode(node)) return;
    if (ts.isIdentifier(node) && Object.hasOwn(TABLES, node.text)) {
      const table = TABLES[node.text] as GuardedTable;
      const parent = node.parent;
      if (ts.isPropertyAccessExpression(parent) && parent.name === node) {
        // `db.query.placedObjects` only reads.
        const base = parent.expression;
        if (!(ts.isPropertyAccessExpression(base) && base.name.text === "query")) judgeUse(parent, table);
      } else judgeUse(node, table);
    }
    if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) judgeText(node);
    if (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node) || ts.isBinaryExpression(node)) judgeFormat(node);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { writes, formats, unread };
}

const NAMES_ONE = new RegExp([...Object.keys(TABLES), ...SQL_NAMES, "planFormat", "plan_format"].join("|"), "iu");

/** Every write of a guarded table, and of a plan's format, in the source. */
export function planWritesIn(source: ReadonlyMap<string, string>): PlanWritesRead {
  const read = [...source].filter(([, text]) => NAMES_ONE.test(text)).map(([file, text]) => readFileWrites(file, text));
  return { writes: read.flatMap((one) => one.writes), formats: read.flatMap((one) => one.formats), unread: read.flatMap((one) => one.unread) };
}

// --- Migrations -----------------------------------------------------------

/** One migration as this reads it. */
interface MigrationRead {
  readonly tag: string;
  readonly writes: readonly string[];
  readonly setsFormat: boolean;
  readonly declares: boolean;
  readonly unread: boolean;
}

function readMigrationWrites(tag: string, sql: string): MigrationRead {
  const code = sqlWithoutComments(sql.replace(/\r\n/gu, "\n"));
  const setting = PLAN_ROWS_WRITER_SETTING.replaceAll(".", "\\.");
  return {
    tag,
    writes: [...code.matchAll(RAW_WRITE)].map((found) => `${statementOf(found[1] ?? "")} ${(found[2] ?? "").toLowerCase()}`),
    setsFormat: /\bupdate\s+(?:only\s+)?(?:"?public"?\.)?"?configurations"?(?!\w)[^;]*\bset\b[^;]*\bplan_format"?\s*=/isu.test(code)
      || /\binsert\s+into\s+(?:"?public"?\.)?"?configurations"?(?!\w)[^;]*\bplan_format\b/isu.test(code)
      || /\bplan_format"?\s+set\s+default\b/iu.test(code),
    declares: new RegExp(`\\bset_config\\(\\s*'${setting}'\\s*,\\s*'[a-z_]+'\\s*,\\s*true\\s*\\)|\\bSET\\s+LOCAL\\s+${setting}\\s*(?:=|TO)\\s*'[a-z_]+'`, "iu").test(code),
    unread: new RegExp(`'(?:public\\.)?(?:${[...SQL_NAMES].join("|")})'`, "iu").test(code),
  };
}

/** The first migration that lets a plan's format be 2, or anything at all; undefined when none does. */
export function migrationThatAdmitsDocumentPlans(migrations: ReadonlyMap<string, string>): string | undefined {
  for (const [tag, sql] of inOrder(migrations)) {
    const code = sqlWithoutComments(sql);
    const made = [...code.matchAll(new RegExp(`\\bADD\\s+CONSTRAINT\\s+"?${FORMAT_CHECK}"?\\s+CHECK\\s*\\(\\s*"?plan_format"?\\s*([^;]*?)\\)\\s*(?:NOT\\s+VALID\\s*)?(?:;|,|$)`, "giu"))].at(-1)?.[1];
    if (made !== undefined) {
      // The one form that is known to keep document plans out.
      if (!/^(?:=\s*1|IN\s*\(\s*1\s*\))\s*$/iu.test(made)) return tag;
    } else if (new RegExp(`\\b(?:DROP|RENAME|ALTER)\\s+CONSTRAINT\\s+(?:IF\\s+EXISTS\\s+)?"?${FORMAT_CHECK}`, "iu").test(code)) return tag;
  }
  return undefined;
}

const inOrder = (migrations: ReadonlyMap<string, string>): readonly (readonly [string, string])[] => [...migrations].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

/** Every migration file by its tag, journaled or not. */
export function migrationsUnder(folder: string): Map<string, string> {
  return new Map(readdirSync(folder).filter((name) => name.endsWith(".sql")).sort().map((name) => [name.slice(0, -".sql".length), readFileSync(join(folder, name), "utf8")]));
}

// --- The two inventories --------------------------------------------------

/** What an inventory is held against: the source by its path, the migrations by their tag. */
export interface PlanTree {
  readonly source: ReadonlyMap<string, string>;
  readonly migrations: ReadonlyMap<string, string>;
}

export function planTree(sourceRoot: string, migrationFolder: string): PlanTree {
  return { source: sourceUnder(sourceRoot), migrations: migrationsUnder(migrationFolder) };
}

const said = (write: Write): string => `${write.file}:${String(write.line)} ${write.statement} ${write.table}`;

/** What is wrong with the places that write a piece's row, each in a line; empty when every one is on the list and does what its class says. */
export function pieceRowFindings(tree: PlanTree, list: readonly PieceRowWriter[] = PIECE_ROW_WRITERS): string[] {
  const { writes, unread } = planWritesIn(tree.source);
  const admitted = migrationThatAdmitsDocumentPlans(tree.migrations);
  const pieces = writes.filter((write) => write.table === "placed_objects");
  const findings = [...unread];
  for (const write of pieces) {
    if (!list.some((entry) => entry.file === write.file && entry.statement === write.statement)) findings.push(`${said(write)} is not on the list`);
  }
  for (const entry of list) {
    const sites = pieces.filter((write) => write.file === entry.file && write.statement === entry.statement);
    const many = entry.class === 2 || entry.class === 4;
    if (sites.length === 0) findings.push(`${entry.file} is listed for a statement it no longer has: ${entry.statement}`);
    if (!many && sites.length > 1) findings.push(`${entry.file} has ${String(sites.length)} of a statement it is listed for once: ${entry.statement}`);
    if (entry.class === 1) {
      for (const site of sites) {
        if (entry.through === undefined && !site.holds()) findings.push(`${said(site)} does not hold the plan and judge its format before it writes`);
        if (entry.through !== undefined && !site.reachedThrough(entry.through)) findings.push(`${said(site)} can be reached by another way than ${entry.through}`);
      }
    }
    if (entry.class === 2 || (entry.class === 4 && admitted !== undefined)) {
      for (const site of sites) {
        if (entry.declares === undefined || !site.declared(entry.declares)) findings.push(`${said(site)} does not declare itself as "${entry.declares ?? "nobody"}" before it writes`);
      }
    }
  }
  for (const called of new Set(list.map((entry) => entry.through))) if (called !== undefined) findings.push(...callerFindings(tree.source, called));
  return [...findings, ...migrationFindings(tree.migrations, new Set(["placed_objects"]))];
}

/** What is wrong with the migrations that write rows of these tables. */
function migrationFindings(migrations: ReadonlyMap<string, string>, tables: ReadonlySet<string>): string[] {
  const admitted = migrationThatAdmitsDocumentPlans(migrations);
  const findings: string[] = [];
  for (const [tag, sql] of inOrder(migrations)) {
    const read = readMigrationWrites(tag, sql);
    if (read.unread) findings.push(`${tag} keeps a table's name as data, and what is done with it cannot be read`);
    const writes = read.writes.filter((write) => tables.has(write.split(" ")[1] ?? ""));
    if (writes.length === 0) continue;
    const listed = PLAN_MIGRATION_WRITERS.find((entry) => entry.tag === tag)?.writes.filter((write) => tables.has(write.split(" ")[1] ?? "")) ?? [];
    if (listed.join() !== writes.join()) findings.push(`${tag} (${writes.join(", ")}) is not on the list`);
    // Once a document plan can exist, its rows and its document change together or not at all.
    if (admitted !== undefined && tag > admitted && tables.has("placed_objects")) {
      if (!read.writes.some((write) => write.endsWith(" plan_documents"))) findings.push(`${tag} writes pieces' rows and not the documents they are written from`);
      if (!read.declares) findings.push(`${tag} writes pieces' rows and does not declare itself for its transaction`);
    }
  }
  return findings;
}

/** What is wrong with the places that write a stored document, a save record or a plan's format; empty when each is on the list and does only what it may. */
export function planDocumentFindings(tree: PlanTree, list: readonly PlanDocumentWriter[] = PLAN_DOCUMENT_WRITERS): string[] {
  const { writes, formats, unread } = planWritesIn(tree.source);
  const mayDo = (file: string, may: PlanDocumentWriter["may"]): boolean => list.some((entry) => entry.file === file && entry.may === may);
  const findings = [...unread];
  for (const write of writes) {
    if (!DOCUMENT_TABLES.has(write.table) || mayDo(write.file, "anything")) continue;
    if (mayDo(write.file, "make a plan") && write.table === "plan_documents" && write.statement === "insert") continue;
    const allowed = list.some(({ file, may }) => file === write.file && typeof may === "object" && may.statement === write.statement && may.table === write.table
      && (may.columns === undefined || (write.columns !== null && write.columns.length > 0 && write.columns.every((column) => may.columns?.includes(column) === true))));
    if (!allowed) findings.push(`${said(write)}${write.columns === null ? "" : ` (${write.columns.join(", ")})`} is not on the list`);
  }
  findings.push(...formats.filter((place) => {
    const file = place.slice(0, place.indexOf(":"));
    return !mayDo(file, "anything") && !mayDo(file, "make a plan");
  }));
  for (const [tag, sql] of inOrder(tree.migrations)) if (readMigrationWrites(tag, sql).setsFormat) findings.push(`${tag} sets a plan's format`);
  return [...findings, ...migrationFindings(tree.migrations, DOCUMENT_TABLES)];
}

/**
 * What makes a document plan: any place, the document's own writer among
 * them, that stores a first document or sets a plan's format.
 */
export function documentPlansMadeIn(tree: PlanTree): string[] {
  const { writes, formats } = planWritesIn(tree.source);
  const migrations = inOrder(tree.migrations).map(([tag, sql]) => readMigrationWrites(tag, sql));
  return [
    ...writes.filter((write) => write.table === "plan_documents" && ["insert", "merge", "copy"].includes(write.statement)).map(said),
    ...formats,
    ...migrations.flatMap((read) => read.writes.filter((write) => /^(?:insert|merge|copy) plan_documents$/u.test(write)).map((write) => `${read.tag} ${write}`)),
    ...migrations.filter((read) => read.setsFormat).map((read) => `${read.tag} sets a plan's format`),
  ];
}
