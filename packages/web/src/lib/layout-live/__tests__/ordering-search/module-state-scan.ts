import { posix } from "node:path";
import ts from "typescript";

// ---------------------------------------------------------------------------
// Reading a planner module for the state it keeps between calls.
//
// A page of the planner is a graph of modules, and a module keeps state in its
// top-level bindings: a `let` that is assigned, a Map or Set that is filled, a
// store, an object whose fields change, a class whose instances hold private
// fields. The ordering search must reset all of it between strings of moves and
// read all of it into the key of a state, so it first finds every such binding,
// by reading the source, and fails on any it has not been told about.
// Everything here works on source text: no module is loaded.
// ---------------------------------------------------------------------------

export type BindingKind = "let" | "container" | "object" | "array" | "call" | "alias" | "class" | "statement";

/** A top-level binding that may hold state. */
export interface Binding {
  /** The module, as a path under the web package's source folder, with forward slashes. */
  readonly file: string;
  /** The name; for a statement, its first words. */
  readonly name: string;
  readonly kind: BindingKind;
  /** Whether the binding itself can be assigned (`let` and `var`). */
  readonly assignable: boolean;
  /** What it is made by: the constructor of a container, the callee of a call, the text of an alias. */
  readonly via: string;
  /** For a class: the private fields and the static fields its instances and the class itself keep. */
  readonly fields: readonly string[];
  readonly exported: boolean;
}

const READONLY_TYPE = /\b(?:Readonly\w*|readonly)\b/u;

function unwrap(expression: ts.Expression): ts.Expression {
  let current = expression;
  while (ts.isParenthesizedExpression(current) || ts.isAsExpression(current) || ts.isSatisfiesExpression(current)
    || ts.isNonNullExpression(current) || ts.isTypeAssertionExpression(current)) {
    current = current.expression;
  }
  return current;
}

function isConstAssertion(expression: ts.Expression): boolean {
  let current = expression;
  while (ts.isParenthesizedExpression(current) || ts.isSatisfiesExpression(current)) current = current.expression;
  return ts.isAsExpression(current) && ts.isTypeReferenceNode(current.type) && current.type.typeName.getText() === "const";
}

function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
  return ts.canHaveModifiers(node) && (ts.getModifiers(node)?.some((modifier) => modifier.kind === kind) ?? false);
}

function bindingNames(name: ts.BindingName): string[] {
  if (ts.isIdentifier(name)) return [name.text];
  const names: string[] = [];
  for (const element of name.elements) {
    if (!ts.isOmittedExpression(element)) names.push(...bindingNames(element.name));
  }
  return names;
}

function sourceFileOf(file: string, source: string): ts.SourceFile {
  return ts.createSourceFile(file, source, ts.ScriptTarget.ES2022, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
}

function words(node: ts.Node, limit: number): string {
  return node.getText().replace(/\s+/gu, " ").slice(0, limit);
}

/** A statement told by what it does: the call it makes, or the condition it tests. */
function statementName(statement: ts.Statement): string {
  if (ts.isExpressionStatement(statement) && ts.isCallExpression(statement.expression)) return `${words(statement.expression.expression, 60)}(…)`;
  if (ts.isIfStatement(statement)) return `if (${words(statement.expression, 60)})`;
  return words(statement, 48);
}

function constBinding(file: string, declaration: ts.VariableDeclaration, name: string, exported: boolean): Binding | null {
  const initializer = declaration.initializer;
  if (initializer === undefined) return null;
  if (isConstAssertion(initializer)) return null;
  if (declaration.type !== undefined && READONLY_TYPE.test(declaration.type.getText())) return null;
  const value = unwrap(initializer);
  const make = (kind: BindingKind, via: string): Binding => ({ file, name, kind, assignable: false, via, fields: [], exported });
  if (ts.isNewExpression(value)) return make("container", words(value.expression, 40));
  if (ts.isArrayLiteralExpression(value)) return make("array", "");
  if (ts.isObjectLiteralExpression(value)) return make("object", "");
  if (ts.isCallExpression(value)) return make("call", words(value.expression, 60));
  if (ts.isIdentifier(value) || ts.isPropertyAccessExpression(value) || ts.isElementAccessExpression(value)) return make("alias", words(value, 60));
  return null;
}

function classBinding(file: string, declaration: ts.ClassDeclaration): Binding | null {
  if (declaration.name === undefined) return null;
  const fields: string[] = [];
  for (const member of declaration.members) {
    if (!ts.isPropertyDeclaration(member)) continue;
    if (ts.isPrivateIdentifier(member.name)) fields.push(member.name.text);
    else if (hasModifier(member, ts.SyntaxKind.StaticKeyword) && !hasModifier(member, ts.SyntaxKind.ReadonlyKeyword)) fields.push(`static ${member.name.getText()}`);
  }
  if (fields.length === 0) return null;
  return {
    file, name: declaration.name.text, kind: "class", assignable: false, via: "", fields, exported: hasModifier(declaration, ts.SyntaxKind.ExportKeyword),
  };
}

/**
 * Every top-level binding of a module that may hold state: each `let` and `var`; each `const` that is a container (a
 * `new` expression), an array or an object not declared read-only, a call, or an alias of another binding; each class
 * with private or static fields; and each statement that does something as the module loads. A constant of a plain value, a
 * function, a pattern, or anything declared `readonly` or `as const` is not state and is not listed.
 */
export function scanBindings(file: string, source: string): Binding[] {
  const found: Binding[] = [];
  for (const statement of sourceFileOf(file, source).statements) {
    if (ts.isVariableStatement(statement)) {
      const flags = statement.declarationList.flags;
      const constant = (flags & ts.NodeFlags.Const) !== 0;
      const exported = hasModifier(statement, ts.SyntaxKind.ExportKeyword);
      for (const declaration of statement.declarationList.declarations) {
        for (const name of bindingNames(declaration.name)) {
          if (!constant) {
            found.push({
              file, name, kind: "let", assignable: true, via: declaration.initializer === undefined ? "" : words(declaration.initializer, 40),
              fields: [], exported,
            });
          } else {
            const binding = constBinding(file, declaration, name, exported);
            if (binding !== null) found.push(binding);
          }
        }
      }
    } else if (ts.isClassDeclaration(statement)) {
      const binding = classBinding(file, statement);
      if (binding !== null) found.push(binding);
    } else if (!ts.isImportDeclaration(statement) && !ts.isFunctionDeclaration(statement) && !ts.isTypeAliasDeclaration(statement)
      && !ts.isInterfaceDeclaration(statement) && !ts.isExportDeclaration(statement) && !ts.isEnumDeclaration(statement)
      && !ts.isEmptyStatement(statement) && !ts.isExportAssignment(statement) && !ts.isModuleDeclaration(statement)) {
      found.push({ file, name: statementName(statement), kind: "statement", assignable: false, via: "", fields: [], exported: false });
    }
  }
  return found;
}

// --- the import closure ---------------------------------------------------------------------------------------------------

/** The relative modules a module imports as values (an import only of types is erased and leaves nothing behind). */
export function relativeImports(file: string, source: string): string[] {
  const specifiers: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause;
      const bindings = clause?.namedBindings;
      const typesOnly = clause !== undefined && (clause.isTypeOnly
        || (clause.name === undefined && bindings !== undefined && ts.isNamedImports(bindings)
          && bindings.elements.length > 0 && bindings.elements.every((element) => element.isTypeOnly)));
      if (!typesOnly) specifiers.push(node.moduleSpecifier.text);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined && ts.isStringLiteral(node.moduleSpecifier)) {
      if (!node.isTypeOnly) specifiers.push(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const first = node.arguments[0];
      if (first !== undefined && ts.isStringLiteral(first)) specifiers.push(first.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFileOf(file, source));
  return specifiers.filter((specifier) => specifier.startsWith("."));
}

/** The modules a function of a module imports with `import()`: how the page loader says what a page is made of. */
export function dynamicImportsOf(file: string, source: string, functionName: string): string[] {
  const specifiers: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const first = node.arguments[0];
      if (first !== undefined && ts.isStringLiteral(first)) specifiers.push(first.text);
    }
    ts.forEachChild(node, visit);
  };
  for (const statement of sourceFileOf(file, source).statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name?.text === functionName) visit(statement);
  }
  return specifiers;
}

/** The module a relative import of a module names: the place it would be found, tried as the bundler tries it. */
export function resolveRelative(from: string, specifier: string, read: (file: string) => string | undefined): string | undefined {
  const target = posix.normalize(posix.join(posix.dirname(from), specifier));
  const bare = target.replace(/\.js$/u, "");
  return [`${bare}.ts`, `${bare}.tsx`, target, posix.join(target, "index.ts"), posix.join(bare, "index.ts")].find((path) => read(path) !== undefined);
}

export interface Closure {
  readonly files: readonly string[];
  /** Relative imports that resolve to no module the reader holds. */
  readonly missing: readonly string[];
}

/** Every module reachable from `entries` by value imports; `read` gives a module's source by its path, or undefined. */
export function importClosure(entries: readonly string[], read: (file: string) => string | undefined): Closure {
  const seen = new Set<string>();
  const missing = new Set<string>();
  const queue = [...entries];
  for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
    if (seen.has(file)) continue;
    const source = read(file);
    if (source === undefined) {
      missing.add(file);
      continue;
    }
    seen.add(file);
    for (const specifier of relativeImports(file, source)) {
      const resolved = resolveRelative(file, specifier, read);
      if (resolved === undefined) missing.add(`${file} -> ${specifier}`);
      else queue.push(resolved);
    }
  }
  return { files: [...seen].sort(), missing: [...missing].sort() };
}

// --- who changes a binding ------------------------------------------------------------------------------------------------

const MUTATORS = new Set(["add", "set", "delete", "clear", "push", "pop", "shift", "unshift", "splice", "sort", "reverse", "fill", "copyWithin"]);

function rootName(expression: ts.Expression): string | null {
  let current = expression;
  for (;;) {
    if (ts.isIdentifier(current)) return current.text;
    if (ts.isPropertyAccessExpression(current) || ts.isElementAccessExpression(current) || ts.isNonNullExpression(current) || ts.isParenthesizedExpression(current)) {
      current = current.expression;
    } else {
      return null;
    }
  }
}

function isAssignment(operator: ts.SyntaxKind): boolean {
  return operator >= ts.SyntaxKind.FirstAssignment && operator <= ts.SyntaxKind.LastAssignment;
}

/**
 * The lines where each of some names is changed: a call of a method that fills or empties a collection, a write to one of its
 * fields or elements, a deletion from it, an increment of one, or an assignment to the name itself. By name alone, so a
 * different binding of the same name in the same module is counted too: it over-reports, never under. One reading of the module
 * answers for every name.
 */
export function mutationsIn(file: string, source: string, names: ReadonlySet<string>): Map<string, number[]> {
  const sourceFile = sourceFileOf(file, source);
  const found = new Map<string, number[]>();
  const note = (name: string | null, node: ts.Node): void => {
    if (name === null || !names.has(name)) return;
    const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
    found.set(name, [...(found.get(name) ?? []), line]);
  };
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (ts.isPropertyAccessExpression(callee) && MUTATORS.has(callee.name.text)) note(rootName(callee.expression), node);
      if (ts.isPropertyAccessExpression(callee) && callee.name.text === "assign" && callee.expression.getText() === "Object") {
        const first = node.arguments[0];
        if (first !== undefined) note(rootName(first), node);
      }
    } else if (ts.isBinaryExpression(node) && isAssignment(node.operatorToken.kind)) {
      note(rootName(node.left), node);
    } else if ((ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node))
      && (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)) {
      note(rootName(node.operand), node);
    } else if (ts.isDeleteExpression(node)) {
      note(rootName(node.expression), node);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return found;
}

/** The lines where one name is changed in a module; see mutationsIn. */
export function mutationsOf(file: string, source: string, name: string): number[] {
  return mutationsIn(file, source, new Set([name])).get(name) ?? [];
}
