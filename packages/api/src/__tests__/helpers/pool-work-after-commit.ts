import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import ts from "typescript";

// Reads the API's source as TypeScript's own parser sees it (syntax only, no types) and names every place where a
// request writes on the pool, so that the write has committed, and then waits for the pool again before it answers.
//
// It follows each route's handler and each socket's listener through its statements, and through every function of
// the API's own that is handed the pool, whatever its name. A connection is a name that holds one (`db`, or the
// parameter it was handed to) or `something.db`; a transaction's own connection is not the pool. Where a write's
// answer says that nothing was written (no row, or an answer the write gives only where it wrote nothing), what
// follows is not after a commit. Work handed to besideTheRequest and its kin is not waited for.

/** One place: a write that has committed, and the pool work the same request then waits for. */
export interface PoolWorkAfterACommit {
  readonly file: string;
  /** The route ("POST /:id/issues") or the function it stands in. */
  readonly where: string;
  /** What the request then waits for on the pool. */
  readonly then: string;
  readonly line: number;
  /** The writes that may have committed before it. */
  readonly after: readonly string[];
}

type FunctionNode = ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction | ts.MethodDeclaration;

/** How a connection reaches a function: `"0"`, its first argument; `"0.db"`, `db` in its first argument; or `"around"`, the `db` of the scope around it. */
type Way = string;

interface Known {
  readonly file: string;
  readonly name: string;
  readonly node: FunctionNode;
}

/** What a piece of a body does with the pool: nothing, reads it, or writes on it (which commits). */
type Effect = "none" | "reads" | "writes";

/** Work handed to these runs beside the request or with nobody waiting: the request does not wait for the pool there. */
const BESIDE = new Set(["besideTheRequest", "noticesAfterMove", "unattended", "keptUntilClosed", "setImmediate", "setTimeout", "setInterval"]);
const WRITES = new Set(["insert", "update", "delete", "transaction"]);
const PROMISE_STEPS = new Set(["then", "catch", "finally"]);
const READS = new Set(["select", "selectDistinct", "selectDistinctOn", "query", "with", "$count"]);

/** A write's place and what is known of its result: the names it was bound to, and the answers that mean nothing was written. */
interface Written {
  readonly text: string;
  readonly at: ts.Node;
  readonly names: readonly string[];
  readonly answers: Answers;
}

/** The plain answers a write's code gives: those given before it wrote anything, and those given after (null: not all are plain). */
interface Answers {
  readonly before: ReadonlySet<string>;
  readonly after: ReadonlySet<string> | null;
}
const NO_ANSWERS: Answers = { before: new Set(), after: null };

/** The writes that may have committed on the way here; null where the way has ended (a return, a throw). */
type State = readonly Written[] | null;

const worst = (a: Effect, b: Effect): Effect => (a === "writes" || b === "writes" ? "writes" : a === "reads" || b === "reads" ? "reads" : "none");
const either = (a: State, b: State): State => (a === null ? b : b === null ? a : [...new Set([...a, ...b])]);

function isFunction(node: ts.Node): node is FunctionNode {
  return ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node) || ts.isMethodDeclaration(node);
}

function bare(node: ts.Expression): ts.Expression {
  let at = node;
  while (ts.isParenthesizedExpression(at) || ts.isAsExpression(at) || ts.isNonNullExpression(at) || ts.isSatisfiesExpression(at)) at = at.expression;
  return at;
}

function pathsUnder(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) return entry.name === "__tests__" || entry.name === "test-support" ? [] : pathsUnder(join(folder, entry.name));
    return entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts") ? [join(folder, entry.name)] : [];
  });
}

/** The source under a folder, tests left out: each file's path from it, and its text. */
export function sourceUnder(root: string): Map<string, string> {
  return new Map(pathsUnder(root).map((path) => [relative(root, path).replaceAll("\\", "/"), readFileSync(path, "utf8")]));
}

/** Every place, in the routes and the live sockets and in whatever they call while a request waits. */
export function poolWorkAfterACommit(source: ReadonlyMap<string, string>): PoolWorkAfterACommit[] {
  return new PoolReading(source).places();
}

class PoolReading {
  private readonly files = new Map<string, ts.SourceFile>();
  private readonly functions = new Map<string, Known>();
  private readonly imports = new Map<string, Map<string, string>>();
  private readonly effects = new Map<string, Effect>();
  private readonly answers = new Map<string, Answers>();
  private readonly hits = new Map<string, Omit<PoolWorkAfterACommit, "after"> & { readonly after: Set<string> }>();
  private readonly walked = new Set<string>();

  constructor(source: ReadonlyMap<string, string>) {
    for (const [file, text] of source) {
      const parsed = ts.createSourceFile(file, text.replace(/\r\n/gu, "\n"), ts.ScriptTarget.Latest, true);
      this.files.set(file, parsed);
      this.index(file, parsed);
    }
  }

  places(): PoolWorkAfterACommit[] {
    for (const [file, source] of this.files) {
      if (!/^(?:routes|ws)\//u.test(file)) continue;
      const visit = (node: ts.Node): void => {
        if (isFunction(node) && this.isHandler(node)) this.walkFunction({ file, name: this.whereOf(node), node }, new Set(["db"]));
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
    return [...this.hits.values()].map((place) => ({ ...place, after: [...place.after] }))
      .sort((a, b) => (a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1));
  }

  // --- Finding functions -----------------------------------------------------

  private index(file: string, source: ts.SourceFile): void {
    const imported = new Map<string, string>();
    for (const statement of source.statements) {
      if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
      const from = statement.moduleSpecifier.text;
      const bindings = statement.importClause?.namedBindings;
      if (!from.startsWith(".") || bindings === undefined || !ts.isNamedImports(bindings)) continue;
      const target = join(dirname(file), from).replaceAll("\\", "/").replace(/\.js$/u, ".ts");
      for (const element of bindings.elements) imported.set(element.name.text, `${target}#${(element.propertyName ?? element.name).text}`);
    }
    this.imports.set(file, imported);
    const visit = (node: ts.Node): void => {
      if (ts.isFunctionDeclaration(node) && node.name !== undefined && node.body !== undefined) this.functions.set(`${file}#${node.name.text}`, { file, name: node.name.text, node });
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer !== undefined) {
        const value = bare(node.initializer);
        if (isFunction(value)) this.functions.set(`${file}#${node.name.text}`, { file, name: node.name.text, node: value });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }

  private called(file: string, call: ts.CallExpression): Known | undefined {
    const callee = bare(call.expression);
    if (!ts.isIdentifier(callee)) return undefined;
    return this.functions.get(`${file}#${callee.text}`) ?? this.functions.get(this.imports.get(file)?.get(callee.text) ?? "");
  }

  /** A function handed to a call nobody waits for (a route, a hook, a socket's listener, a detached body): a request begins in it. */
  private isHandler(node: FunctionNode): boolean {
    if (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) return false;
    let at: ts.Node = node.parent;
    while (ts.isParenthesizedExpression(at)) at = at.parent;
    if (!ts.isCallExpression(at)) return false;
    let out: ts.Node = at.parent;
    while (ts.isParenthesizedExpression(out) || ts.isVoidExpression(out) || ts.isPropertyAccessExpression(out) || ts.isCallExpression(out)) out = out.parent;
    return ts.isExpressionStatement(out) && !BESIDE.has(calleeName(at));
  }

  private whereOf(node: FunctionNode): string {
    for (let at: ts.Node = node; !ts.isSourceFile(at); at = at.parent) {
      if (ts.isCallExpression(at) && ts.isPropertyAccessExpression(at.expression)) {
        const [path] = at.arguments;
        if (path !== undefined && ts.isStringLiteral(path) && /^(?:get|post|put|patch|delete)$/u.test(at.expression.name.text)) {
          return `${at.expression.name.text.toUpperCase()} ${path.text}`;
        }
      }
      if (ts.isFunctionDeclaration(at) && at.name !== undefined) return at.name.text;
    }
    return "the file";
  }

  // --- What a call does with the pool -----------------------------------------

  /** Whether an expression is a connection: a name that holds one, or `something.db`. */
  private isPool(node: ts.Expression, pools: ReadonlySet<string>): boolean {
    const at = bare(node);
    if (ts.isIdentifier(at)) return pools.has(at.text);
    return ts.isPropertyAccessExpression(at) && at.name.text === "db" && ts.isIdentifier(bare(at.expression)) && pools.has("db");
  }

  /** The method a chain begins with on a connection (`db.update(…).set(…)` begins with update), and that first call. */
  private chain(node: ts.CallExpression, pools: ReadonlySet<string>): { readonly method: string; readonly first: ts.CallExpression } | undefined {
    let call: ts.CallExpression = node;
    for (;;) {
      const callee = bare(call.expression);
      if (!ts.isPropertyAccessExpression(callee) || PROMISE_STEPS.has(callee.name.text)) return undefined;
      const on = bare(callee.expression);
      if (this.isPool(on, pools)) return { method: callee.name.text, first: call };
      if (ts.isPropertyAccessExpression(on) && this.isPool(on.expression, pools)) return { method: on.name.text, first: call };
      if (!ts.isCallExpression(on)) return undefined;
      call = on;
    }
  }

  private chainEffect(file: string, chain: { readonly method: string; readonly first: ts.CallExpression }): Effect {
    if (chain.method === "transaction") {
      const callback = callbackOf(chain.first);
      if (callback === undefined) return "writes";
      return this.bodyEffect(file, callback, firstOf(callback)) === "writes" ? "writes" : "reads";
    }
    if (WRITES.has(chain.method)) return "writes";
    if (READS.has(chain.method)) return "reads";
    if (chain.method !== "execute") return "none";
    // A raw statement: what it begins with says what it does.
    const words = (chain.first.arguments[0]?.getText() ?? "").replace(/^sql(?:<[^`]*>)?`/u, "").trim().toLowerCase();
    return /^(?:insert|update|delete)\b/u.test(words) || /\b(?:insert into|delete from)\b|\bupdate\s+\S+\s+set\b/u.test(words) ? "writes" : "reads";
  }

  private waysIn(call: ts.CallExpression, pools: ReadonlySet<string>): Way[] {
    const ways: Way[] = [];
    for (const [index, argument] of call.arguments.entries()) {
      const value = bare(argument);
      if (this.isPool(value, pools)) ways.push(String(index));
      else if (ts.isObjectLiteralExpression(value) && value.properties.some((property) => property.name?.getText() === "db")) ways.push(`${String(index)}.db`);
    }
    return ways;
  }

  /** The names that hold a connection inside a function, given how one reaches it. */
  private poolsIn(node: FunctionNode, ways: readonly Way[]): Set<string> {
    const pools = new Set<string>();
    for (const way of ways) {
      if (way === "around") { pools.add("db"); continue; }
      const parameter = node.parameters[Number.parseInt(way, 10)];
      if (parameter === undefined) continue;
      if (way.endsWith(".db")) pools.add("db");
      else if (ts.isIdentifier(parameter.name)) pools.add(parameter.name.text);
    }
    return pools;
  }

  private takesDb(node: FunctionNode): boolean {
    return node.parameters.some((parameter) => parameter.name.getText() === "db");
  }

  private ways(known: Known, call: ts.CallExpression, pools: ReadonlySet<string>, file: string): Way[] {
    const ways = this.waysIn(call, pools);
    // A function of the same file that uses the `db` around it, not one of its own.
    if (ways.length === 0 && known.file === file && pools.has("db") && !this.takesDb(known.node) && !isTopLevel(known.node)) ways.push("around");
    return ways;
  }

  /** What a function does with the connection handed to it, through whatever it calls. */
  private effectOf(known: Known, ways: readonly Way[]): Effect {
    const key = `${known.file}#${known.name}@${String(known.node.pos)}(${ways.join()})`;
    const done = this.effects.get(key);
    if (done !== undefined) return done;
    this.effects.set(key, "none");
    const effect = this.bodyEffect(known.file, known.node, this.poolsIn(known.node, ways));
    this.effects.set(key, effect);
    return effect;
  }

  private bodyEffect(file: string, node: FunctionNode, pools: ReadonlySet<string>): Effect {
    let effect: Effect = "none";
    const visit = (at: ts.Node): void => {
      if (ts.isCallExpression(at)) {
        if (BESIDE.has(calleeName(at))) return;
        effect = worst(effect, this.callEffect(file, at, pools));
      }
      ts.forEachChild(at, visit);
    };
    if (pools.size > 0 && node.body !== undefined) visit(node.body);
    return effect;
  }

  /** The plain answers of a function that writes: those on the ways that wrote nothing, and those on the ways that did. */
  private answersOf(file: string, node: FunctionNode | undefined, pools: ReadonlySet<string>): Answers {
    if (node?.body === undefined) return NO_ANSWERS;
    const key = `${file}@${String(node.pos)}(${[...pools].sort().join()})`;
    const done = this.answers.get(key);
    if (done !== undefined) return done;
    this.answers.set(key, NO_ANSWERS);
    const before = new Set<string>();
    const after = new Set<string>();
    let plain = true;
    const follower = new Follower(this, { file, name: "", node }, pools, (returned, state) => {
      const value = unwrapped(returned);
      // `return outcome`, or `return db.transaction(…)`: the answers of the write it hands on.
      const handed = ts.isIdentifier(value) ? state.find((write) => write.names.includes(value.text)) : state.find((write) => write.at === value);
      if (handed !== undefined) {
        for (const answer of handed.answers.before) before.add(answer);
        if (handed.answers.after === null) plain = false;
        else for (const answer of handed.answers.after) after.add(answer);
        return;
      }
      const answers = plainAnswers(returned);
      for (const answer of answers ?? []) (state.length === 0 ? before : after).add(answer);
      if (answers === null && state.length > 0) plain = false;
    });
    follower.follow(node.body);
    const answers = { before: new Set([...before].filter((answer) => !after.has(answer))), after: plain ? after : null };
    this.answers.set(key, answers);
    return answers;
  }

  private callEffect(file: string, call: ts.CallExpression, pools: ReadonlySet<string>): Effect {
    const chain = this.chain(call, pools);
    if (chain !== undefined) return chain.first === call || isOutermost(call) ? this.chainEffect(file, chain) : "none";
    const known = this.called(file, call);
    // A function handed in as an argument and given a connection (`make(tx)`): what it does is its caller's, so it may write.
    if (known === undefined) return isHandedIn(call) && this.waysIn(call, pools).length > 0 ? "writes" : "none";
    const ways = this.ways(known, call, pools, file);
    return ways.length === 0 ? "none" : this.effectOf(known, ways);
  }

  // --- Following a request ----------------------------------------------------

  private walkFunction(known: Known, pools: ReadonlySet<string>): void {
    const key = `${known.file}@${String(known.node.pos)}(${[...pools].sort().join()})`;
    if (this.walked.has(key) || known.node.body === undefined || pools.size === 0) return;
    this.walked.add(key);
    new Follower(this, known, pools).follow(known.node.body);
  }

  /** What one call means for the request that makes it. */
  meets(known: Known, call: ts.CallExpression, pools: ReadonlySet<string>, quiet: boolean): { readonly effect: Effect; readonly text: string; readonly answers: Answers } {
    const chain = this.chain(call, pools);
    if (chain !== undefined) {
      const what = chain.first.arguments[0];
      const named = chain.method === "insert" || chain.method === "update" || chain.method === "delete" ? `(${what?.getText() ?? ""})` : "";
      const table = chain.method.startsWith("select") ? /\.from\(\s*(\w+)/u.exec(call.getText())?.[1] : undefined;
      return { effect: this.chainEffect(known.file, chain), answers: chain.method === "transaction" ? this.answersOf(known.file, callbackOf(chain.first), firstOf(callbackOf(chain.first))) : NO_ANSWERS, text: `${chain.method}${table === undefined ? named : `(${table})`}` };
    }
    const called = this.called(known.file, call);
    if (called === undefined) return { effect: this.callEffect(known.file, call, pools), text: calleeName(call), answers: NO_ANSWERS };
    const ways = this.ways(called, call, pools, known.file);
    if (ways.length === 0) return { effect: "none", text: "", answers: NO_ANSWERS };
    const effect = this.effectOf(called, ways);
    // What it calls is part of the same request: followed on its own, from its own beginning.
    if (effect !== "none" && !quiet) this.walkFunction(called, this.poolsIn(called.node, ways));
    return { effect, text: called.name, answers: effect === "writes" ? this.answersOf(called.file, called.node, this.poolsIn(called.node, ways)) : NO_ANSWERS };
  }

  inChain(call: ts.CallExpression, pools: ReadonlySet<string>): boolean {
    return this.chain(call, pools) !== undefined && !isOutermost(call);
  }

  found(known: Known, write: string, then: string, at: ts.Node): void {
    const line = at.getSourceFile().getLineAndCharacterOfPosition(at.getStart()).line + 1;
    const key = `${known.file}@${String(at.getStart())}`;
    const place = this.hits.get(key) ?? { file: known.file, where: known.name, then, line, after: new Set<string>() };
    place.after.add(write);
    this.hits.set(key, place);
  }
}

function calleeName(call: ts.CallExpression): string {
  const callee = bare(call.expression);
  return ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : "";
}

function callbackOf(call: ts.CallExpression): FunctionNode | undefined {
  const [first] = call.arguments;
  const value = first === undefined ? undefined : bare(first);
  return value !== undefined && isFunction(value) ? value : undefined;
}

function unwrapped(node: ts.Expression): ts.Expression {
  const at = bare(node);
  return ts.isAwaitExpression(at) ? bare(at.expression) : at;
}

/** The name a transaction's callback gives its connection. */
function firstOf(callback: FunctionNode | undefined): ReadonlySet<string> {
  return new Set(callback?.parameters.slice(0, 1).map((parameter) => parameter.name.getText()));
}

/** Whether a call runs a function its own function was handed: `make(tx)` inside `change(make)`. */
function isHandedIn(call: ts.CallExpression): boolean {
  const callee = bare(call.expression);
  if (!ts.isIdentifier(callee)) return false;
  for (let at: ts.Node = call; !ts.isSourceFile(at); at = at.parent) {
    if (isFunction(at) && at.parameters.some((parameter) => parameter.name.getText() === callee.text)) return true;
  }
  return false;
}

/** Whether a call is the end of its chain: `db.update(…).set(…)` is one piece of work, at its last call. */
function isOutermost(call: ts.CallExpression): boolean {
  return !(ts.isPropertyAccessExpression(call.parent) && ts.isCallExpression(call.parent.parent) && call.parent.parent.expression === call.parent
    && !PROMISE_STEPS.has(call.parent.name.text));
}

function isTopLevel(node: FunctionNode): boolean {
  for (let at: ts.Node = node.parent; !ts.isSourceFile(at); at = at.parent) if (isFunction(at)) return false;
  return true;
}

/** Follows one body from its beginning, knowing at each step which writes may have committed. */
class Follower {
  private readonly loops: State[] = [];

  /** With `returned`, only what each way returns is asked for: nothing is reported, and nothing it calls is followed. */
  constructor(
    private readonly reading: PoolReading,
    private readonly known: Known,
    private readonly pools: ReadonlySet<string>,
    private readonly returned?: (value: ts.Expression, state: readonly Written[]) => void,
    private readonly ends?: (state: readonly Written[]) => void,
  ) {}

  follow(body: ts.ConciseBody): void {
    if (ts.isBlock(body)) {
      this.statement(body, []);
      return;
    }
    const after = this.expression(body, []);
    this.returned?.(body, after);
  }

  private statements(list: readonly ts.Statement[], state: State): State {
    let at = state;
    for (const statement of list) {
      if (at === null) return null;
      at = this.statement(statement, at);
    }
    return at;
  }

  private statement(node: ts.Statement, state: readonly Written[]): State {
    if (ts.isBlock(node)) return this.statements(node.statements, state);
    if (ts.isIfStatement(node)) {
      const tested = this.expression(node.expression, state);
      const then = this.statement(node.thenStatement, narrowed(node.expression, true, tested));
      const otherwise = narrowed(node.expression, false, tested);
      return either(then, node.elseStatement === undefined ? otherwise : this.statement(node.elseStatement, otherwise));
    }
    if (ts.isReturnStatement(node) || ts.isThrowStatement(node)) {
      const after = node.expression === undefined ? state : this.expression(node.expression, state);
      if (node.expression !== undefined && ts.isReturnStatement(node)) this.returned?.(node.expression, after);
      if (ts.isReturnStatement(node)) this.ends?.(after);
      return null;
    }
    if (ts.isBreakStatement(node) || ts.isContinueStatement(node)) {
      const last = this.loops.length - 1;
      if (last >= 0) this.loops[last] = either(this.loops[last] ?? null, state);
      return null;
    }
    if (ts.isVariableStatement(node)) {
      return node.declarationList.declarations.reduce<readonly Written[]>((at, each) => {
        if (each.initializer === undefined) return at;
        const root = rootName(each.initializer);
        // `const fresh = inserted[0]` is another name for the same write's answer.
        if (root !== undefined) return at.map((write) => (write.names.includes(root) ? { ...write, names: [...write.names, ...namesIn(each.name)] } : write));
        return this.expression(each.initializer, at, namesIn(each.name));
      }, state);
    }
    if (ts.isExpressionStatement(node)) return this.expression(node.expression, state);
    if (ts.isTryStatement(node)) {
      const tried = this.statement(node.tryBlock, state);
      // What is caught is taken as the write's own failure: nothing the try wrote stands.
      const caught = node.catchClause === undefined ? null : this.statement(node.catchClause.block, state);
      const after = either(tried, caught);
      if (node.finallyBlock === undefined) return after;
      const last = this.statement(node.finallyBlock, after ?? state);
      return after === null ? null : last;
    }
    if (ts.isSwitchStatement(node)) return this.switched(node, this.expression(node.expression, state));
    if (ts.isForOfStatement(node) || ts.isForInStatement(node)) return this.loop(node.statement, this.expression(node.expression, state));
    if (ts.isForStatement(node) || ts.isWhileStatement(node) || ts.isDoStatement(node)) return this.loop(node.statement, state);
    if (ts.isLabeledStatement(node)) return this.statement(node.statement, state);
    return state;
  }

  /** A loop's body is gone through twice: what one turn writes has committed by the next. */
  private loop(body: ts.Statement, state: readonly Written[]): readonly Written[] {
    this.loops.push(null);
    const once = this.statement(body, state);
    const turned = either(either(once, this.loops.at(-1) ?? null), state) ?? state;
    const twice = this.statement(body, turned);
    return either(either(twice, this.loops.pop() ?? null), turned) ?? turned;
  }

  private switched(node: ts.SwitchStatement, state: readonly Written[]): State {
    this.loops.push(null);
    let falls: State = null;
    let open = true;
    for (const clause of node.caseBlock.clauses) {
      if (ts.isDefaultClause(clause)) open = false;
      const entered = ts.isCaseClause(clause) ? withAnswer(node.expression, clause.expression, true, state) : state;
      falls = this.statements(clause.statements, either(falls, entered));
    }
    const out = either(falls, this.loops.pop() ?? null);
    return open ? either(out, state) : out;
  }

  /** An expression's calls in the order they run; `names` are what its value is bound to. */
  private expression(node: ts.Expression, state: readonly Written[], names: readonly string[] = []): readonly Written[] {
    const at = bare(node);
    if (isFunction(at)) return state;
    if (ts.isVoidExpression(at)) return state;
    if (ts.isConditionalExpression(at)) {
      const tested = this.expression(at.condition, state);
      return either(this.expression(at.whenTrue, narrowed(at.condition, true, tested), names), this.expression(at.whenFalse, narrowed(at.condition, false, tested), names)) ?? tested;
    }
    if (ts.isBinaryExpression(at)) {
      const left = this.expression(at.left, state);
      const kind = at.operatorToken.kind;
      if (kind === ts.SyntaxKind.AmpersandAmpersandToken) return either(left, this.expression(at.right, narrowed(at.left, true, left))) ?? left;
      if (kind === ts.SyntaxKind.BarBarToken) return either(left, this.expression(at.right, narrowed(at.left, false, left))) ?? left;
      if (kind === ts.SyntaxKind.QuestionQuestionToken) return either(left, this.expression(at.right, left)) ?? left;
      return this.expression(at.right, left, kind === ts.SyntaxKind.EqualsToken ? namesIn(at.left) : []);
    }
    if (ts.isCallExpression(at)) return this.call(at, state, names);
    if (ts.isAwaitExpression(at)) return this.expression(at.expression, state, names);
    let after = state;
    ts.forEachChild(at, (child) => {
      if (ts.isExpression(child)) after = this.expression(child, after, names);
      else if (ts.isTemplateSpan(child)) after = this.expression(child.expression, after);
      else if (ts.isPropertyAssignment(child)) after = this.expression(child.initializer, after);
      else if (ts.isSpreadAssignment(child)) after = this.expression(child.expression, after);
    });
    return after;
  }

  private call(node: ts.CallExpression, state: readonly Written[], names: readonly string[]): readonly Written[] {
    if (BESIDE.has(calleeName(node))) return state;
    const callee = bare(node.expression);
    // `work.catch(handler)` runs its handler when the work failed, so from before it; `then` and `finally` after it.
    const chained = ts.isPropertyAccessExpression(callee) && PROMISE_STEPS.has(callee.name.text);
    let after = ts.isPropertyAccessExpression(callee) ? this.expression(callee.expression, state, names) : state;
    const from = chained && callee.name.text === "catch" ? state : after;
    const meeting = this.reading.inChain(node, this.pools) ? undefined : this.reading.meets(this.known, node, this.pools, this.returned !== undefined);
    // What the call itself waits for comes before what it runs of ours.
    if (meeting !== undefined && meeting.effect !== "none" && this.returned === undefined) for (const write of after) this.reading.found(this.known, write.text, meeting.text, node);
    for (const argument of node.arguments) {
      const value = bare(argument);
      // A callback is taken as run where it is handed over, and as run more than once unless it handles one promise.
      if (isFunction(value)) {
        if (value.body === undefined) continue;
        const ran = ts.isBlock(value.body) ? (this.inCallback(value.body, from)) : this.expression(value.body, from);
        after = either(after, ran) ?? after;
      } else after = this.expression(value, after);
    }
    return meeting?.effect === "writes" ? [...after, { text: meeting.text, at: node, names, answers: meeting.answers }] : after;
  }

  private inCallback(body: ts.Block, state: readonly Written[]): State {
    // Its returns end the callback, not what it was handed to.
    let ended: State = null;
    const inside = new Follower(this.reading, this.known, this.pools, this.returned === undefined ? undefined : () => undefined,
      (at) => { ended = either(ended, at); });
    const ran = inside.statement(body, state);
    return either(ended, ran);
  }
}

/** The names a declaration or an assignment binds. */
function namesIn(node: ts.Node): string[] {
  if (ts.isIdentifier(node)) return [node.text];
  const names: string[] = [];
  ts.forEachChild(node, (child) => { names.push(...namesIn(child)); });
  return names;
}

/** The plain answers in a returned value: `"gone"`, `null`, or each plain property of `{ kind: "gone", ok: false }`. Null when it has none. */
function plainAnswers(node: ts.Expression): string[] | null {
  const at = unwrapped(node);
  const plain = plainOf(at);
  if (plain !== undefined) return [`=${plain}`];
  if (ts.isConditionalExpression(at)) {
    const [one, other] = [plainAnswers(at.whenTrue), plainAnswers(at.whenFalse)];
    return one === null || other === null ? null : [...one, ...other];
  }
  if (!ts.isObjectLiteralExpression(at)) return null;
  const answers = at.properties.flatMap((property) => {
    const value = ts.isPropertyAssignment(property) ? plainOf(bare(property.initializer)) : undefined;
    return value === undefined ? [] : [`${property.name?.getText() ?? ""}=${value}`];
  });
  return answers.length === 0 ? null : answers;
}

function plainOf(node: ts.Expression): string | undefined {
  if (ts.isStringLiteral(node)) return JSON.stringify(node.text);
  if (ts.isNumericLiteral(node)) return node.text;
  if (node.kind === ts.SyntaxKind.NullKeyword) return "null";
  if (node.kind === ts.SyntaxKind.TrueKeyword) return "true";
  if (node.kind === ts.SyntaxKind.FalseKeyword) return "false";
  return ts.isIdentifier(node) && node.text === "undefined" ? "undefined" : undefined;
}

/** What stands once `subject === answer` is known to hold (or not to): a write whose answer says it wrote nothing has not. */
function withAnswer(subject: ts.Expression, answer: ts.Expression, holds: boolean, state: readonly Written[]): readonly Written[] {
  const root = rootName(subject);
  const value = plainOf(bare(answer));
  if (root === undefined || value === undefined) return state;
  const on = bare(subject);
  const asked = `${ts.isPropertyAccessExpression(on) ? on.name.text : ""}=${value}`;
  const property = asked.slice(0, asked.indexOf("=") + 1);
  return state.filter((write) => {
    if (!write.names.includes(root)) return true;
    const { before, after } = write.answers;
    // Known to be an answer given only where nothing was written, or no row at all.
    if (holds) return !(before.has(asked) || asked === "length=0" || (property === "=" && (value === "undefined" || value === "null") && after?.has(asked) !== true));
    // Known not to be the one answer given once something was: `outcome.kind !== "moved"`.
    const given = [...(after ?? [])].filter((each) => each.startsWith(property));
    return after === null || given.length === 0 || given.some((each) => each !== asked);
  });
}

function rootName(node: ts.Expression): string | undefined {
  let at = bare(node);
  while (ts.isPropertyAccessExpression(at) || ts.isElementAccessExpression(at)) at = bare(at.expression);
  return ts.isIdentifier(at) ? at.text : undefined;
}

/** What stands on the side of a test where it holds (or does not). */
function narrowed(test: ts.Expression, holds: boolean, state: readonly Written[]): readonly Written[] {
  const at = bare(test);
  if (ts.isPropertyAccessExpression(at)) return withAnswer(at, holds ? ts.factory.createTrue() : ts.factory.createFalse(), true, state);
  if (ts.isPrefixUnaryExpression(at) && at.operator === ts.SyntaxKind.ExclamationToken) return narrowed(at.operand, !holds, state);
  if (!ts.isBinaryExpression(at)) return state;
  const kind = at.operatorToken.kind;
  if (kind === ts.SyntaxKind.EqualsEqualsEqualsToken) return withAnswer(at.left, at.right, holds, state);
  if (kind === ts.SyntaxKind.ExclamationEqualsEqualsToken) return withAnswer(at.left, at.right, !holds, state);
  if (kind === ts.SyntaxKind.AmpersandAmpersandToken && holds) return narrowed(at.right, true, narrowed(at.left, true, state));
  if (kind === ts.SyntaxKind.BarBarToken && !holds) return narrowed(at.right, false, narrowed(at.left, false, state));
  return state;
}
