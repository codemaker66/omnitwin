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
// The source is read as TypeScript, and closed: a table here is only ever
// read (in a from, a join, a column) or written (insert, update, delete, or
// the same in raw SQL), and a use that is neither, such as a table handed on
// as a value or its name kept as data, is refused, because what is done with
// it later cannot be followed. So a new way of writing fails until somebody
// has judged it. What it cannot see: a plan's row changed from a value built
// elsewhere, where only a key written out is read. The database holds that
// one itself: its check admits no other format (migration plan_documents).
// ---------------------------------------------------------------------------

export type Statement = "insert" | "update" | "delete" | "truncate" | "merge" | "copy";
type GuardedTable = "placed_objects" | "plan_documents" | "plan_document_saves";

/**
 * How a place that writes a piece's row stands to a plan kept as one document:
 *
 * 1 refuses such a plan, in the transaction that writes;
 * 2 declares itself to the row guard;
 * 3 can only meet a row plan, or no plan at all;
 * 4 declares itself from the release that rewords such plans. Until a
 *   migration admits their format there is none to meet, so it passes with
 *   its declaration or without; from that migration on, it has to declare.
 */
export type PieceWriterClass = 1 | 2 | 3 | 4;

export interface PieceRowWriter {
  readonly file: string;
  readonly statement: Statement;
  readonly class: PieceWriterClass;
  readonly because: string;
  /** Classes 2 and 4: the word it declares itself with. */
  readonly declares?: "document" | "retention" | "erasure";
}

/**
 * Every place that writes a row of placed_objects. In classes 1 and 3 an
 * entry is one place; in 2 and 4 it is every such statement of the file,
 * since each has to declare itself.
 */
export const PIECE_ROW_WRITERS: readonly PieceRowWriter[] = [
  { file: "lib/placed-object-batch.ts", statement: "delete", class: 1, because: "Both batch routes refuse a document plan under its row's lock, before they call it" },
  { file: "lib/placed-object-batch.ts", statement: "update", class: 1, because: "As its delete" },
  { file: "lib/placed-object-batch.ts", statement: "insert", class: 1, because: "As its delete" },
  { file: "routes/placed-objects.ts", statement: "insert", class: 1, because: "A single piece added: the plan is locked and its format judged in the same transaction" },
  { file: "routes/placed-objects.ts", statement: "update", class: 1, because: "A single piece changed: as its insert" },
  { file: "routes/placed-objects.ts", statement: "delete", class: 1, because: "A single piece removed: as its insert" },
  { file: "services/cleanup.ts", statement: "delete", class: 3, because: "The sweep deletes the plans first, so their pieces are gone with them and this meets none" },
  { file: "services/event-architect.ts", statement: "insert", class: 3, because: "The pieces of a plan made in the same transaction, which is a row plan" },
  { file: "services/people-erasure.ts", statement: "update", class: 4, declares: "erasure", because: "Takes a person's words out of the rows" },
  { file: "services/piece-note-retention.ts", statement: "update", class: 4, declares: "retention", because: "Takes the notes off the rows" },
];

export interface PlanDocumentWriter {
  readonly file: string;
  readonly from: string;
  /** What it may do: anything, or one statement on one table, and for an update these columns and no other. */
  readonly may: "anything" | { readonly statement: Statement; readonly table: GuardedTable; readonly columns?: readonly string[] };
}

/** Every file that may write a stored document, a save record, or a plan's format. */
export const PLAN_DOCUMENT_WRITERS: readonly PlanDocumentWriter[] = [
  { file: "services/plan-document-write.ts", from: "the release that opens saving", may: "anything" },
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
const READS = new Set(["from", "leftJoin", "rightJoin", "innerJoin", "fullJoin", "crossJoin", "leftJoinLateral", "innerJoinLateral", "$count", "getTableColumns", "getTableName"]);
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
 * Whether `await declarePlanRowsWriter(<connection>, "<writer>")` stands
 * before a write, on the way to it and not in a branch beside it: in its own
 * block or in one around it, out to the function that is handed the connection.
 */
function declaredBefore(write: ts.Node, connection: string, writer: string): boolean {
  let within: ts.Node = write;
  for (let around = write.parent as ts.Node | undefined; around !== undefined; within = around, around = around.parent as ts.Node | undefined) {
    if (ts.isBlock(around)) {
      const before = around.statements.slice(0, around.statements.findIndex((statement) => statement === within));
      if (before.some((statement) => ts.isExpressionStatement(statement) && ts.isAwaitExpression(statement.expression)
        && ts.isCallExpression(statement.expression.expression) && calledName(statement.expression.expression) === "declarePlanRowsWriter"
        && connectionOf(statement.expression.expression) === connection
        && ((word) => word !== undefined && ts.isStringLiteral(word) && word.text === writer)(statement.expression.expression.arguments[1]))) return true;
    }
    if (ts.isFunctionLike(around) && around.parameters.some((parameter) => parameter.name.getText() === connection)) return false;
  }
  return false;
}

/** Reads one file's source. */
function readFileWrites(file: string, text: string): PlanWritesRead {
  const source = ts.createSourceFile(file, text.replace(/\r\n/gu, "\n"), ts.ScriptTarget.Latest, true);
  const writes: Write[] = [];
  const formats: string[] = [];
  const unread: string[] = [];
  const lineOf = (node: ts.Node): number => source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
  const at = (node: ts.Node, what: string): string => `${file}:${String(lineOf(node))} ${what}`;

  const add = (node: ts.Node, statement: Statement, table: GuardedTable, columns: readonly string[] | null, through: ts.CallExpression | undefined): void => {
    writes.push({
      file, line: lineOf(node), statement, table, columns: statement === "update" ? columns : null,
      declared: (writer) => through !== undefined && declaredBefore(through, connectionOf(through), writer),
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
    // The tables' and the column's own definitions.
    if (/^db\/(?:plan-)?schema\.ts$/u.test(file)) return;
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
    if (entry.class === 2 || (entry.class === 4 && admitted !== undefined)) {
      for (const site of sites) {
        if (entry.declares === undefined || !site.declared(entry.declares)) findings.push(`${said(site)} does not declare itself as "${entry.declares ?? "nobody"}" before it writes`);
      }
    }
  }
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
  const anything = (file: string): boolean => list.some((entry) => entry.file === file && entry.may === "anything");
  const findings = [...unread];
  for (const write of writes) {
    if (!DOCUMENT_TABLES.has(write.table) || anything(write.file)) continue;
    const allowed = list.some(({ file, may }) => file === write.file && may !== "anything" && may.statement === write.statement && may.table === write.table
      && (may.columns === undefined || (write.columns !== null && write.columns.length > 0 && write.columns.every((column) => may.columns?.includes(column) === true))));
    if (!allowed) findings.push(`${said(write)}${write.columns === null ? "" : ` (${write.columns.join(", ")})`} is not on the list`);
  }
  findings.push(...formats.filter((place) => !anything(place.slice(0, place.indexOf(":")))));
  for (const [tag, sql] of inOrder(tree.migrations)) if (readMigrationWrites(tag, sql).setsFormat) findings.push(`${tag} sets a plan's format`);
  return [...findings, ...migrationFindings(tree.migrations, DOCUMENT_TABLES)];
}

/**
 * What would let a document plan come to be in a tree whose database admits
 * none: any file, the document's own writer among them, that inserts into
 * either table or sets a plan's format. Empty in a tree that admits them.
 */
export function closedReleaseFindings(tree: PlanTree): string[] {
  if (migrationThatAdmitsDocumentPlans(tree.migrations) !== undefined) return [];
  const { writes, formats } = planWritesIn(tree.source);
  const migrations = inOrder(tree.migrations).map(([tag, sql]) => readMigrationWrites(tag, sql));
  return [
    ...writes.filter((write) => DOCUMENT_TABLES.has(write.table) && ["insert", "merge", "copy"].includes(write.statement)).map(said),
    ...formats,
    ...migrations.flatMap((read) => read.writes.filter((write) => /^(?:insert|merge|copy) plan_document/u.test(write)).map((write) => `${read.tag} ${write}`)),
    ...migrations.filter((read) => read.setsFormat).map((read) => `${read.tag} sets a plan's format`),
  ];
}
