import ts from "typescript";
import type { Plugin } from "vite";
import { scanBindings, type Binding } from "./module-state-scan.js";

// ---------------------------------------------------------------------------
// The registry plugin: a Vite plugin that is used only by the ordering search's
// own test configuration, never by the product's build or the ordinary tests.
//
// For each module of the planner's import closure it appends, after all the
// module's own code, one call that hands a global hook the module's state:
//   - a getter for each top-level binding that may hold state, a setter for each
//     `let`, and a `reset` that puts the binding back as it was when the module
//     finished loading (the value is copied then; a collection is emptied and
//     filled again, so that code holding the collection sees the reset);
//   - inside a class with private fields, a read-only `__venPeek()` returning them.
// A module outside the closure only announces that it was loaded, so that the
// closure found by reading can be set beside the one the module system loaded.
// With no hook installed the appended call does nothing. The product's source is
// never edited: the added text exists only in the module the test run loads.
// ---------------------------------------------------------------------------

/** What the hook is handed for one binding. */
export interface Accessor {
  readonly get: () => unknown;
  readonly set?: (value: unknown) => void;
  /** Absent for a binding that is not a plain value or collection: a store, which has its own reset. */
  readonly reset?: () => void;
}

export type Register = (file: string, accessors: Readonly<Record<string, Accessor>> | null) => void;

export const HOOK = "__venRegister";
export const PEEK = "__venPeek";

export interface Instrumented {
  readonly code: string;
  /** The names registered, in order. */
  readonly registered: readonly string[];
  /** The classes given a peek, by name. */
  readonly peeked: readonly string[];
}

const HELPERS = `
function __venClone(value: unknown, seen: Map<object, unknown> = new Map()): unknown {
  if (value === null || typeof value !== "object") return value;
  const known = seen.get(value);
  if (known !== undefined) return known;
  if (value instanceof Map) {
    const copy = new Map<unknown, unknown>();
    seen.set(value, copy);
    for (const [key, item] of value) copy.set(key, __venClone(item, seen));
    return copy;
  }
  if (value instanceof Set) {
    const copy = new Set<unknown>();
    seen.set(value, copy);
    for (const item of value) copy.add(__venClone(item, seen));
    return copy;
  }
  if (Array.isArray(value)) {
    const copy: unknown[] = [];
    seen.set(value, copy);
    for (const item of value) copy.push(__venClone(item, seen));
    return copy;
  }
  if (Object.getPrototypeOf(value) === Object.prototype) {
    const copy: Record<string, unknown> = {};
    seen.set(value, copy);
    for (const [key, item] of Object.entries(value)) copy[key] = __venClone(item, seen);
    return copy;
  }
  return value;
}
function __venRestore(target: unknown, source: unknown): void {
  if (target instanceof Map && source instanceof Map) {
    target.clear();
    for (const [key, item] of source) target.set(key, __venClone(item));
  } else if (target instanceof Set && source instanceof Set) {
    target.clear();
    for (const item of source) target.add(__venClone(item));
  } else if (Array.isArray(target) && Array.isArray(source)) {
    target.length = 0;
    for (const item of source) target.push(__venClone(item));
  } else if (target !== null && typeof target === "object" && source !== null && typeof source === "object"
    && Object.getPrototypeOf(target) === Object.prototype && Object.getPrototypeOf(source) === Object.prototype) {
    for (const key of Object.keys(target)) delete (target as Record<string, unknown>)[key];
    Object.assign(target, __venClone(source));
  }
}
`;

const quote = (text: string): string => JSON.stringify(text);

/** Whether a binding is a value or collection the search can put back by itself. */
function resettable(binding: Binding): boolean {
  return binding.assignable || binding.kind === "container" || binding.kind === "array" || binding.kind === "object";
}

function accessorText(binding: Binding): string {
  const name = binding.name;
  const parts = [`get: () => ${name}`];
  if (binding.assignable) parts.push(`set: (value: unknown) => { ${name} = value as never; }`);
  if (binding.assignable) parts.push(`reset: () => { ${name} = __venClone(__venInit[${quote(name)}]) as never; }`);
  else if (resettable(binding)) parts.push(`reset: () => { __venRestore(${name}, __venInit[${quote(name)}]); }`);
  return `${quote(name)}: { ${parts.join(", ")} }`;
}

/** The bindings a module registers: those with a plain name (a statement or a class has none to register). */
function registrable(bindings: readonly Binding[]): Binding[] {
  return bindings.filter((binding) => binding.kind !== "statement" && binding.kind !== "class");
}

/** The text inserted before a class's closing brace: the private fields, read. */
function peekText(fields: readonly string[]): string {
  const privates = fields.filter((field) => field.startsWith("#"));
  return `\n  ${PEEK}(): Record<string, unknown> {\n    return { ${privates.map((field) => `${quote(field)}: this.${field}`).join(", ")} };\n  }\n`;
}

/**
 * The module's source with the registration appended and a peek put in each class that keeps private fields. A module
 * outside the planner's closure announces that it loaded and nothing more.
 */
export function instrument(file: string, source: string, inClosure: boolean): Instrumented {
  if (!inClosure) {
    return { code: `${source}\n;(globalThis as any).${HOOK}?.(${quote(file)}, null);\n`, registered: [], peeked: [] };
  }
  const bindings = scanBindings(file, source);
  const registered = registrable(bindings);
  const classes = bindings.filter((binding) => binding.kind === "class" && binding.fields.some((field) => field.startsWith("#")));
  const edits: { readonly at: number; readonly text: string }[] = [];
  if (classes.length > 0) {
    const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.ES2022, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    for (const statement of parsed.statements) {
      if (!ts.isClassDeclaration(statement) || statement.name === undefined) continue;
      const wanted = classes.find((binding) => binding.name === statement.name?.text);
      if (wanted !== undefined) edits.push({ at: statement.getEnd() - 1, text: peekText(wanted.fields) });
    }
  }
  let code = source;
  for (const edit of [...edits].sort((one, other) => other.at - one.at)) code = `${code.slice(0, edit.at)}${edit.text}${code.slice(edit.at)}`;
  const initial = registered.filter(resettable).map((binding) => `${quote(binding.name)}: __venClone(${binding.name})`).join(", ");
  const accessors = registered.map(accessorText).join(", ");
  code += `${HELPERS}const __venInit: Record<string, unknown> = { ${initial} };\n`;
  code += `;(globalThis as any).${HOOK}?.(${quote(file)}, { ${accessors} });\n`;
  return { code, registered: registered.map((binding) => binding.name), peeked: edits.length > 0 ? classes.map((binding) => binding.name) : [] };
}

export interface RegistryPluginOptions {
  /** The web package's source folder, as an absolute path. */
  readonly srcRoot: string;
  /** The modules of the planner's import closure, by path under the source folder. */
  readonly closure: ReadonlySet<string>;
}

/** The module a loader id names, by its path under the source folder; null for anything the plugin leaves alone: another folder, a test, a declaration. */
export function moduleFile(srcRoot: string, id: string): string | null {
  const root = srcRoot.replace(/\\/gu, "/").replace(/\/$/u, "");
  const path = (id.split("?")[0] ?? "").replace(/\\/gu, "/");
  if (!path.startsWith(`${root}/`) || !/\.tsx?$/u.test(path) || path.endsWith(".d.ts") || path.includes("/__tests__/")) return null;
  return path.slice(root.length + 1);
}

/** The plugin: it transforms every module under the source folder (but not the test folders) and leaves the rest as they are. */
export function orderingRegistry(options: RegistryPluginOptions): Plugin {
  return {
    name: "ordering-search-registry",
    enforce: "pre",
    transform(code, id) {
      const file = moduleFile(options.srcRoot, id);
      if (file === null) return null;
      return { code: instrument(file, code, options.closure.has(file)).code, map: null };
    },
  };
}
