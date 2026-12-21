import { describe, expect, it } from "vitest";
import { dynamicImportsOf, importClosure, mutationsOf, relativeImports, resolveRelative, scanBindings } from "./module-state-scan.js";

// ---------------------------------------------------------------------------
// Reading a module for the state it keeps. Each case ends the other way when
// its rule is taken out.
// ---------------------------------------------------------------------------

const SAMPLE = [
  'import { thing } from "./thing.js";',
  'import type { Shape } from "./shape.js";',
  "export let counter = 0;",
  "var legacy: string | null = null;",
  "const seen = new Set<string>();",
  "const cache = new WeakMap<object, number>();",
  "const PLAIN = 5;",
  'const LABEL = "text";',
  "const handler = () => 1;",
  "const pattern = /x/u;",
  'const frozen = ["a", "b"] as const;',
  'const typed: readonly string[] = ["a"];',
  "const settings = { a: 1 };",
  "const shaped = Object.freeze({ a: 1 });",
  "const alias = thing;",
  "const store = create<State>()(() => ({}));",
  "const [first, second] = pair();",
  "class Holder { #a = 1; #b = new Map<string, string>(); static count = 0; static readonly LIMIT = 3; shown = 1; }",
  "class Plain { shown = 1; }",
  "function made(): void {}",
  "type Named = string;",
  "useStore.subscribe(() => {});",
  'if (typeof window !== "undefined") window.focus();',
].join("\n");

describe("the top-level bindings of a module that may hold state", () => {
  const found = scanBindings("stores/sample.ts", SAMPLE);
  const by = (name: string) => found.find((binding) => binding.name === name);

  it("are every let and var, whatever they start as", () => {
    expect(by("counter")).toMatchObject({ kind: "let", assignable: true, exported: true });
    expect(by("legacy")).toMatchObject({ kind: "let", assignable: true, exported: false });
  });

  it("are the constants that are containers, objects, arrays, calls or aliases", () => {
    expect(by("seen")).toMatchObject({ kind: "container", via: "Set", assignable: false });
    expect(by("cache")).toMatchObject({ kind: "container", via: "WeakMap" });
    expect(by("settings")).toMatchObject({ kind: "object" });
    expect(by("shaped")).toMatchObject({ kind: "call", via: "Object.freeze" });
    expect(by("alias")).toMatchObject({ kind: "alias", via: "thing" });
    expect(by("store")).toMatchObject({ kind: "call", via: "create<State>()" });
    expect(by("first")).toMatchObject({ kind: "call" });
    expect(by("second")).toMatchObject({ kind: "call" });
  });

  it("are not the constants that hold a plain value, a function or a pattern, nor one declared read-only", () => {
    for (const name of ["PLAIN", "LABEL", "handler", "pattern", "frozen", "typed"]) expect(by(name)).toBeUndefined();
  });

  it("are the classes with private or static fields, and no other class", () => {
    expect(by("Holder")).toMatchObject({ kind: "class", fields: ["#a", "#b", "static count"] });
    expect(by("Plain")).toBeUndefined();
  });

  it("are the statements that do something as the module loads, told by what they do", () => {
    expect(by("useStore.subscribe(…)")).toMatchObject({ kind: "statement" });
    expect(by('if (typeof window !== "undefined")')).toMatchObject({ kind: "statement" });
  });

  it("are not imports, functions or types", () => {
    for (const name of ["thing", "Shape", "made", "Named"]) expect(by(name)).toBeUndefined();
    expect(found).toHaveLength(13);
  });
});

describe("the modules a module imports", () => {
  const source = [
    'import { a } from "./a.js";',
    'import type { T } from "./type-only.js";',
    'import { type X, type Y } from "./both-types.js";',
    'import { type Z, w } from "./mixed.js";',
    'import "./side-effect.js";',
    'export * from "./reexport.js";',
    'export type { U } from "./types-reexport.js";',
    'import { z } from "zod";',
    'const later = () => import("./lazy.js");',
  ].join("\n");

  it("are the relative ones that bring a value, as the bundler keeps them", () => {
    expect(relativeImports("m.ts", source)).toEqual(["./a.js", "./mixed.js", "./side-effect.js", "./reexport.js", "./lazy.js"]);
  });

  it("are found by the loader function that names them, and by no other", () => {
    const loader = [
      'export async function loadPage() { return [await import("./one.js"), await import("../two.js")]; }',
      'export async function loadOther() { return import("./three.js"); }',
    ].join("\n");
    expect(dynamicImportsOf("lib/loader.ts", loader, "loadPage")).toEqual(["./one.js", "../two.js"]);
    expect(dynamicImportsOf("lib/loader.ts", loader, "missing")).toEqual([]);
  });
});

describe("the closure of imports", () => {
  const files = new Map<string, string>([
    ["lib/a.ts", 'import { b } from "./b.js"; import type { D } from "./d.js"; export const a = b;'],
    ["lib/b.ts", 'import { a } from "./a.js"; import { c } from "../stores/c.js"; export const b = a;'],
    ["stores/c.tsx", 'import { gone } from "./gone.js"; export const c = gone;'],
    ["lib/d.ts", "export type D = string;"],
  ]);
  const read = (file: string): string | undefined => files.get(file);

  it("is every module reached by a value import, each once, whatever a cycle does", () => {
    const closure = importClosure(["lib/a.ts"], read);
    expect(closure.files).toEqual(["lib/a.ts", "lib/b.ts", "stores/c.tsx"]);
  });

  it("names an import that resolves to no module", () => {
    expect(importClosure(["lib/a.ts"], read).missing).toEqual(["stores/c.tsx -> ./gone.js"]);
  });

  it("names an entry that is no module", () => {
    expect(importClosure(["lib/nowhere.ts"], read)).toEqual({ files: [], missing: ["lib/nowhere.ts"] });
  });

  it("resolves a .js import to the .ts or .tsx the bundler finds", () => {
    expect(resolveRelative("lib/a.ts", "./b.js", read)).toBe("lib/b.ts");
    expect(resolveRelative("lib/b.ts", "../stores/c.js", read)).toBe("stores/c.tsx");
    expect(resolveRelative("lib/a.ts", "./nothing.js", read)).toBeUndefined();
  });
});

describe("who changes a binding", () => {
  const source = [
    "const seen = new Set<string>();",
    "let counter = 0;",
    "const settings = { a: 1, b: 2 };",
    'function work() {',
    '  seen.add("x");',
    "  counter += 1;",
    "  settings.a = 2;",
    "  delete settings.b;",
    "  counter++;",
    "  Object.assign(settings, { c: 3 });",
    "  seen.clear();",
    "  settings.nested.deep.push(1);",
    '  return seen.has("x") || seen.size > counter || settings.a === 2;',
    "}",
    "counter = 9;",
  ].join("\n");

  it("is each call that fills or empties a collection, each write to a field, each deletion and increment, and each assignment", () => {
    expect(mutationsOf("m.ts", source, "seen")).toEqual([5, 11]);
    expect(mutationsOf("m.ts", source, "counter")).toEqual([6, 9, 15]);
    expect(mutationsOf("m.ts", source, "settings")).toEqual([7, 8, 10, 12]);
  });

  it("is not a read", () => {
    expect(mutationsOf("m.ts", "const seen = new Set<string>();\nconst n = seen.size + (seen.has('a') ? 1 : 0);", "seen")).toEqual([]);
  });

  it("is not a write to something of another name", () => {
    expect(mutationsOf("m.ts", source, "other")).toEqual([]);
  });
});
