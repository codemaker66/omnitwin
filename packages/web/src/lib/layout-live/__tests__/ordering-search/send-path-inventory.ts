import ts from "typescript";
import { plannerEntries } from "./module-state-inventory.js";
import { importClosure } from "./module-state-scan.js";
import {
  CALL_PATHS, EXTERNAL_WRITERS, SEND_PATHS, SERVER_WRITE_MOVES, UNREPRODUCED,
  type CallPath, type SendPath,
} from "./send-paths.js";

// ---------------------------------------------------------------------------
// The send-path inventory.
//
// The deep sweep plays one real page against a colleague who is only a writer to
// the server. Its soundness rests on one claim: every write a real page can send
// is reproduced by a move of that writer. This reads the planner's source, finds
// every place that sends something to the server and every reference to the layout
// save, and fails on any that send-paths.ts does not map to a move (or to none, with
// the reason), on a map entry whose place has gone, and on a map that contradicts
// itself. The source read is the closure of value imports from the planner page and
// from the modules the page loader of the stand-in names.
// ---------------------------------------------------------------------------

/** The planner page's own entry modules, besides the ones the page loader of the stand-in names. */
export const PLANNER_PAGES: readonly string[] = ["pages/EditorPage.tsx", "pages/PlannerLabPage.tsx"];

export type SendVia = "api" | "fetch" | "beacon" | "socket";

/** A place in the source that sends something to the server, told by its module, its function and how it sends. */
export interface SendSite {
  readonly file: string;
  readonly fn: string;
  readonly kind: SendVia;
  /** post, put, patch or delete for the API client; the method for a fetch; frame for a socket; dynamic when the method is not a literal. */
  readonly verb: string;
  /** What each call at this place sends to, as the source writes it. */
  readonly routes: readonly string[];
}

export const siteKey = (site: Pick<SendSite, "file" | "fn" | "kind" | "verb">): string => `${site.file} :: ${site.fn} :: ${site.kind} ${site.verb}`;

const API_VERBS = new Set(["post", "put", "patch", "delete"]);
const API_READS = new Set(["get", "getPublic", "getEnvelope"]);
const READ_METHODS = new Set(["get", "head", "options"]);

function parse(file: string, source: string): ts.SourceFile {
  return ts.createSourceFile(file, source, ts.ScriptTarget.ES2022, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
}

/** The name of the function a node stands in: the nearest one that has a name, by declaration, method, variable or property. */
function enclosing(node: ts.Node): string {
  for (let parent: ts.Node | undefined = node.parent; parent !== undefined; parent = parent.parent) {
    if ((ts.isFunctionDeclaration(parent) || ts.isMethodDeclaration(parent)) && parent.name !== undefined) return parent.name.getText();
    if ((ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent)) && parent.initializer !== undefined
      && (ts.isArrowFunction(parent.initializer) || ts.isFunctionExpression(parent.initializer))) {
      return parent.name.getText();
    }
  }
  return "(module)";
}

function methodOf(init: ts.Expression | undefined): string {
  if (init === undefined) return "get";
  if (!ts.isObjectLiteralExpression(init)) return "dynamic";
  for (const property of init.properties) {
    if (ts.isSpreadAssignment(property)) return "dynamic";
    if (ts.isPropertyAssignment(property) && property.name.getText() === "method") {
      return ts.isStringLiteralLike(property.initializer) ? property.initializer.text.toLowerCase() : "dynamic";
    }
  }
  return "get";
}

const words = (node: ts.Node, limit = 70): string => node.getText().replace(/\s+/gu, " ").slice(0, limit);

/** Whether a module imports the API client, by the name every caller gives it. */
function importsApiClient(sourceFile: ts.SourceFile): boolean {
  return sourceFile.statements.some((statement) => ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)
    && /(?:^|\/)client(?:\.js)?$/u.test(statement.moduleSpecifier.text)
    && statement.importClause?.namedBindings !== undefined && ts.isNamedImports(statement.importClause.namedBindings)
    && statement.importClause.namedBindings.elements.some((element) => element.name.text === "api"));
}

/** Every place in a module that sends something to the server, grouped by module, function and way of sending. */
export function scanSendSites(file: string, source: string): SendSite[] {
  const sourceFile = parse(file, source);
  const holdsClient = importsApiClient(sourceFile);
  const found = new Map<string, { site: Omit<SendSite, "routes">; routes: string[] }>();
  const add = (node: ts.Node, kind: SendVia, verb: string, route: string): void => {
    const site = { file, fn: enclosing(node), kind, verb };
    const key = siteKey(site);
    const known = found.get(key);
    if (known === undefined) found.set(key, { site, routes: [route] });
    else if (!known.routes.includes(route)) known.routes.push(route);
  };
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const first = node.arguments[0];
      if (ts.isPropertyAccessExpression(callee)) {
        const receiver = callee.expression.getText();
        const name = callee.name.text;
        if (receiver === "api" && API_VERBS.has(name)) add(node, "api", name, first === undefined ? "" : words(first));
        else if (name === "sendBeacon") add(node, "beacon", "beacon", first === undefined ? "" : words(first));
        else if (name === "send" && /socket|^ws$/iu.test(receiver)) add(node, "socket", "frame", first === undefined ? "" : words(first, 50));
      } else if (ts.isIdentifier(callee) && callee.text === "fetch") {
        const method = methodOf(node.arguments[1]);
        if (!READ_METHODS.has(method)) add(node, "fetch", method, first === undefined ? "" : words(first));
      }
      if (ts.isPropertyAccessExpression(callee) && callee.name.text === "fetch" && /^(?:window|globalThis|self)$/u.test(callee.expression.getText())) {
        const method = methodOf(node.arguments[1]);
        if (!READ_METHODS.has(method)) add(node, "fetch", method, first === undefined ? "" : words(first));
      }
    } else if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "XMLHttpRequest") {
      add(node, "fetch", "dynamic", "XMLHttpRequest");
    } else if (holdsClient && ts.isIdentifier(node) && node.text === "api" && !isDeclaration(node)) {
      // The client held by anything but a call of one of its methods could send from anywhere: it is a send path of its own.
      const parent = node.parent;
      const called = ts.isPropertyAccessExpression(parent) && parent.expression === node && (API_VERBS.has(parent.name.text) || API_READS.has(parent.name.text));
      if (!called) add(node, "api", "alias", words(parent));
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return [...found.values()].map(({ site, routes }) => ({ ...site, routes }));
}

function isDeclaration(node: ts.Identifier): boolean {
  const parent = node.parent;
  return (ts.isFunctionDeclaration(parent) && parent.name === node) || (ts.isMethodDeclaration(parent) && parent.name === node)
    || (ts.isPropertySignature(parent) && parent.name === node) || (ts.isMethodSignature(parent) && parent.name === node)
    || (ts.isVariableDeclaration(parent) && parent.name === node) || (ts.isPropertyAssignment(parent) && parent.name === node)
    || (ts.isParameter(parent) && parent.name === node) || ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent);
}

export const callPathKey = (name: string, file: string, fn: string): string => `${name} <- ${file} :: ${fn}`;

/** Every reference in a module to one of these names that is not its declaration, by the name and the function it stands in. */
export function scanReferences(file: string, source: string, names: ReadonlySet<string>): string[] {
  const found = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && names.has(node.text) && !isDeclaration(node)) found.add(callPathKey(node.text, file, enclosing(node)));
    ts.forEachChild(node, visit);
  };
  visit(parse(file, source));
  return [...found].sort();
}

// --- the inventory --------------------------------------------------------------------------------------------------------

export interface SendInventory {
  readonly entries: readonly string[];
  readonly files: readonly string[];
  readonly missing: readonly string[];
  readonly sites: readonly SendSite[];
  readonly unmapped: readonly SendSite[];
  readonly gone: readonly SendPath[];
  readonly references: readonly string[];
  readonly unmappedReferences: readonly string[];
  readonly goneReferences: readonly CallPath[];
  readonly inconsistent: readonly string[];
}

export interface SendInventoryOptions {
  readonly paths?: readonly SendPath[];
  readonly callPaths?: readonly CallPath[];
}

export function buildSendInventory(read: (file: string) => string | undefined, options: SendInventoryOptions = {}): SendInventory {
  const paths = options.paths ?? SEND_PATHS;
  const callPaths = options.callPaths ?? CALL_PATHS;
  const entries = [...PLANNER_PAGES, ...plannerEntries(read)];
  const closure = importClosure(entries, read);
  const names = new Set(callPaths.map((path) => path.name));
  const sites: SendSite[] = [];
  const references: string[] = [];
  for (const file of closure.files) {
    const source = read(file) ?? "";
    sites.push(...scanSendSites(file, source));
    references.push(...scanReferences(file, source, names));
  }
  const keys = new Set(sites.map(siteKey));
  const mapped = new Set(paths.map((path) => path.site));
  const wantedList = callPaths.map((path) => callPathKey(path.name, path.file, path.fn));
  const wanted = new Set(wantedList);
  const seen = new Set(references);
  const known = new Set(SERVER_WRITE_MOVES.map((move) => move.id));
  const inconsistent: string[] = [];
  for (const path of paths) {
    if (path.kind === "layout-rows" && path.moves.length === 0) inconsistent.push(`${path.site}: a write of the layout's rows names no move`);
    if (path.kind !== "layout-rows" && path.moves.length > 0) inconsistent.push(`${path.site}: not a write of the layout's rows, and it names moves`);
    for (const move of path.moves) if (!known.has(move)) inconsistent.push(`${path.site}: names a move the alphabet does not have: ${move}`);
  }
  for (const path of callPaths) {
    for (const move of path.moves) if (!known.has(move)) inconsistent.push(`${path.name} <- ${path.file} :: ${path.fn}: names a move the alphabet does not have: ${move}`);
    if (path.moves.length === 0 && path.outside !== true) inconsistent.push(`${path.name} <- ${path.file} :: ${path.fn}: reaches the layout save and names no move`);
  }
  const duplicated = (list: readonly string[]): string[] => list.filter((one, at) => list.indexOf(one) !== at);
  for (const key of duplicated(paths.map((path) => path.site))) inconsistent.push(`${key}: mapped twice`);
  for (const key of duplicated(wantedList)) inconsistent.push(`${key}: mapped twice`);
  return {
    entries, files: closure.files, missing: closure.missing, sites,
    unmapped: sites.filter((site) => !mapped.has(siteKey(site))),
    gone: paths.filter((path) => !keys.has(path.site)),
    references: [...seen].sort(),
    unmappedReferences: [...seen].filter((key) => !wanted.has(key)).sort(),
    goneReferences: callPaths.filter((path) => !seen.has(callPathKey(path.name, path.file, path.fn))),
    inconsistent,
  };
}

/** What is wrong with a send-path inventory, one line each; empty when it is clean. */
export function sendPathProblems(inventory: SendInventory): string[] {
  const problems: string[] = [];
  if (inventory.entries.length <= PLANNER_PAGES.length) problems.push("the page loader of the stand-in names no module");
  for (const line of inventory.missing) problems.push(`an import that resolves to no module: ${line}`);
  for (const site of inventory.unmapped) problems.push(`a send path no entry maps: ${siteKey(site)} (${site.routes.join("; ")})`);
  for (const path of inventory.gone) problems.push(`mapped but not there: ${path.site}`);
  for (const key of inventory.unmappedReferences) problems.push(`a way into the layout save no entry maps: ${key}`);
  for (const path of inventory.goneReferences) problems.push(`mapped but not there: ${path.name} <- ${path.file} :: ${path.fn}`);
  problems.push(...inventory.inconsistent);
  return problems;
}

/** The map as printed in the log of a run: the alphabet, each send path with its move and reason, each way into the layout save, and what is not reproduced. */
export function formatSendPaths(inventory: SendInventory, paths: readonly SendPath[] = SEND_PATHS, callPaths: readonly CallPath[] = CALL_PATHS): string {
  const lines: string[] = [];
  lines.push(`the writer's moves: ${SERVER_WRITE_MOVES.map((move) => `${move.id}${move.fromDesign ? "" : " (added by this inventory)"}`).join(", ")}`);
  lines.push(`modules read ${String(inventory.files.length)}; send paths ${String(inventory.sites.length)}; ways into the layout save ${String(inventory.references.length)}`);
  for (const path of [...paths].sort((one, other) => (one.site < other.site ? -1 : 1))) {
    lines.push(`${path.kind.padEnd(14)} ${path.site} -> ${path.moves.length > 0 ? path.moves.join(", ") : "none"} - ${path.reason}`);
  }
  for (const path of [...callPaths].sort((one, other) => (callPathKey(one.name, one.file, one.fn) < callPathKey(other.name, other.file, other.fn) ? -1 : 1))) {
    lines.push(`way in         ${callPathKey(path.name, path.file, path.fn)} -> ${path.moves.length > 0 ? path.moves.join(", ") : "none"} - ${path.reason}`);
  }
  for (const writer of EXTERNAL_WRITERS) lines.push(`not in source  ${writer.who} -> ${writer.moves.join(", ")} - ${writer.reason}`);
  for (const one of UNREPRODUCED) lines.push(`NOT REPRODUCED ${one.what} - ${one.why}; it leaves: ${one.leaves}`);
  return lines.join("\n");
}
