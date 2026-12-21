import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import {
  CLASS_ENTRIES, CLASS_RULES, classify, staleEntries, unclassified,
  type ClassEntry, type ClassRule, type Classification,
} from "./registry-classes.js";
import { dynamicImportsOf, importClosure, mutationsIn, resolveRelative, scanBindings, type Binding } from "./module-state-scan.js";

// ---------------------------------------------------------------------------
// The module-state inventory.
//
// The modules a planner page is made of are found by reading: the page loader of
// the stand-in names them with `import()`, and the closure of what they import
// as values is every module the page can load. Every top-level binding of every
// one of them that may hold state is listed and classed by registry-classes.ts.
// The inventory is clean only when no binding is unclassed, no entry names a
// binding that is gone, and no constant that is classed "never written to" is
// written to anywhere in the closure.
// ---------------------------------------------------------------------------

/** Where the page loader lives, and its name: the modules it imports are the page. */
export const LOADER_FILE = "lib/layout-live/__tests__/stand-in-layout.ts";
export const LOADER_FUNCTION = "loadPlannerPage";

export interface Classed {
  readonly binding: Binding;
  readonly classification: Classification;
}

export interface Mutated {
  readonly binding: Binding;
  readonly file: string;
  readonly lines: readonly number[];
}

export interface Inventory {
  readonly entries: readonly string[];
  readonly files: readonly string[];
  /** Relative imports that resolve to no module. */
  readonly missing: readonly string[];
  readonly bindings: readonly Binding[];
  readonly classed: readonly Classed[];
  readonly unclassified: readonly Binding[];
  readonly gone: readonly ClassEntry[];
  readonly twice: readonly ClassEntry[];
  readonly mutated: readonly Mutated[];
}

export interface InventoryOptions {
  readonly entries?: readonly ClassEntry[];
  readonly rules?: readonly ClassRule[];
}

/** The modules the page loader imports, found by reading it. */
export function plannerEntries(read: (file: string) => string | undefined): string[] {
  const source = read(LOADER_FILE);
  if (source === undefined) return [];
  return dynamicImportsOf(LOADER_FILE, source, LOADER_FUNCTION)
    .map((specifier) => resolveRelative(LOADER_FILE, specifier, read))
    .filter((file): file is string => file !== undefined);
}

export function buildInventory(read: (file: string) => string | undefined, options: InventoryOptions = {}): Inventory {
  const entries = plannerEntries(read);
  const closure = importClosure(entries, read);
  const classEntries = options.entries ?? CLASS_ENTRIES;
  const classRules = options.rules ?? CLASS_RULES;
  const bindings = closure.files.flatMap((file) => scanBindings(file, read(file) ?? ""));
  const classed: Classed[] = [];
  for (const binding of bindings) {
    const classification = classify(binding, classEntries, classRules);
    if (classification !== null) classed.push({ binding, classification });
  }
  const stale = staleEntries(bindings, classEntries);
  const mutated: Mutated[] = [];
  const watched = classed.filter(({ classification }) => classification.check === "never-mutated");
  const names = new Set(watched.map(({ binding }) => binding.name));
  for (const file of closure.files) {
    const lines = mutationsIn(file, read(file) ?? "", names);
    for (const { binding } of watched) {
      const hit = lines.get(binding.name);
      if (hit !== undefined) mutated.push({ binding, file, lines: hit });
    }
  }
  return {
    entries, files: closure.files, missing: closure.missing, bindings, classed,
    unclassified: unclassified(bindings, classEntries, classRules), gone: stale.gone, twice: stale.twice, mutated,
  };
}

/** What is wrong with an inventory, one line each; empty when it is clean. */
export function inventoryProblems(inventory: Inventory): string[] {
  const problems: string[] = [];
  if (inventory.entries.length === 0) problems.push(`the page loader (${LOADER_FUNCTION} in ${LOADER_FILE}) names no module`);
  for (const line of inventory.missing) problems.push(`an import that resolves to no module: ${line}`);
  for (const binding of inventory.unclassified) {
    problems.push(`not classed: ${binding.file} :: ${binding.name} (${binding.kind}${binding.via.length > 0 ? `, ${binding.via}` : ""})`);
  }
  for (const entry of inventory.gone) problems.push(`classed but not there: ${entry.file} :: ${entry.name}`);
  for (const entry of inventory.twice) problems.push(`classed twice: ${entry.file} :: ${entry.name}`);
  for (const one of inventory.mutated) {
    problems.push(`${one.binding.file} :: ${one.binding.name} is classed as never written to, and ${one.file} writes to a binding of that name at line ${one.lines.join(", ")}`);
  }
  return problems;
}

/** Every binding with its class, one line each, for the log of a run. */
export function formatInventory(inventory: Inventory): string {
  const rows = inventory.classed.map(({ binding, classification }) => {
    const detail = binding.fields.length > 0 ? ` [${binding.fields.join(" ")}]` : "";
    return `${classification.class.padEnd(14)} ${binding.file} :: ${binding.name} (${binding.kind}${detail}) - ${classification.reason}`;
  });
  const counts = new Map<string, number>();
  for (const { classification } of inventory.classed) counts.set(classification.class, (counts.get(classification.class) ?? 0) + 1);
  const totals = [...counts].sort().map(([name, count]) => `${name} ${String(count)}`).join(", ");
  return [
    `modules ${String(inventory.files.length)} from ${String(inventory.entries.length)} the page loader names; bindings ${String(inventory.bindings.length)}: ${totals}`,
    ...rows.sort(),
  ].join("\n");
}

/** The bindings of one module, by name, of those classed as state the search puts back and reads. */
export function stateOf(inventory: Inventory, file: string): string[] {
  return inventory.classed
    .filter(({ binding, classification }) => binding.file === file && classification.class === "reset-and-read")
    .map(({ binding }) => binding.name);
}

/** A reader of the web package's source folder, by path under it with forward slashes. */
export function sourceReader(srcRoot: string): (file: string) => string | undefined {
  return (file) => {
    const path = resolve(srcRoot, file);
    try {
      return statSync(path).isFile() ? readFileSync(path, "utf8") : undefined;
    } catch {
      return undefined;
    }
  };
}
