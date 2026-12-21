import { runInNewContext } from "node:vm";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { HOOK, instrument, moduleFile, type Accessor } from "./registry-plugin.js";

// ---------------------------------------------------------------------------
// The text the registry plugin appends to a module, run for real: the module is
// instrumented, turned into script, and run with a hook installed, and what the
// hook is handed is used. Each case ends the other way when its rule is taken out.
// ---------------------------------------------------------------------------

const SAMPLE = [
  "let counter = 0;",
  "let renamed: { readonly session: number; readonly ids: Map<string, string> } = { session: -1, ids: new Map() };",
  "const seen = new Set<string>(['start']);",
  "const settings = { a: 1, nested: { list: [1, 2] } };",
  "const marks = new Map<string, { mark: string }>();",
  "const store = Object.freeze({ keep: 1 });",
  "const cache = new WeakMap<object, number>();",
  "class Holder { #a = 1; #b = new Map<string, number>([['x', 1]]); static count = 0; bump(): void { this.#a += 1; } }",
  "let holder: Holder | null = new Holder();",
].join("\n");

interface Ran {
  file: string | null;
  accessors: Readonly<Record<string, Accessor>> | null;
  called: number;
}

function toScript(code: string): ts.TranspileOutput {
  return ts.transpileModule(code, {
    reportDiagnostics: true,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
  });
}

/** Instruments a module, turns it into script and runs it with a hook that keeps what it is handed. */
function run(file: string, source: string, inClosure = true): Ran {
  const ran: Ran = { file: null, accessors: null, called: 0 };
  const script = toScript(instrument(file, source, inClosure).code);
  expect(script.diagnostics).toEqual([]);
  runInNewContext(script.outputText, {
    [HOOK]: (at: string, accessors: Readonly<Record<string, Accessor>> | null) => {
      ran.file = at;
      ran.accessors = accessors;
      ran.called += 1;
    },
  });
  return ran;
}

function accessor(ran: Ran, name: string): Accessor {
  const found = ran.accessors?.[name];
  if (found === undefined) throw new Error(`nothing registered under ${name}`);
  return found;
}

describe("the registration a module makes", () => {
  it("is one call, by the module's path, with every binding that may hold state, in the order they are written", () => {
    const ran = run("stores/sample.ts", SAMPLE);
    expect(ran.called).toBe(1);
    expect(ran.file).toBe("stores/sample.ts");
    expect(Object.keys(ran.accessors ?? {})).toEqual(["counter", "renamed", "seen", "settings", "marks", "store", "cache", "holder"]);
  });

  it("gives a let a getter, a setter and a reset to the value it had when the module finished loading", () => {
    const counter = accessor(run("stores/sample.ts", SAMPLE), "counter");
    expect(counter.get()).toBe(0);
    counter.set?.(5);
    expect(counter.get()).toBe(5);
    counter.reset?.();
    expect(counter.get()).toBe(0);
  });

  it("puts back an object that holds a collection as a fresh one, the collection empty again", () => {
    const renamed = accessor(run("stores/sample.ts", SAMPLE), "renamed");
    const first = renamed.get() as { ids: Map<string, string> };
    first.ids.set("a", "b");
    renamed.set?.({ session: 3, ids: new Map([["c", "d"]]) });
    renamed.reset?.();
    const after = renamed.get() as { session: number; ids: Map<string, string> };
    expect(after.session).toBe(-1);
    expect(after.ids.size).toBe(0);
    expect(after).not.toBe(first);
  });

  it("puts back a collection in place, so that code holding it sees the reset", () => {
    const ran = run("stores/sample.ts", SAMPLE);
    const seen = accessor(ran, "seen");
    const held = seen.get() as Set<string>;
    held.add("late");
    held.delete("start");
    seen.reset?.();
    expect(seen.get()).toBe(held);
    expect([...held]).toEqual(["start"]);
    const marks = accessor(ran, "marks");
    (marks.get() as Map<string, { mark: string }>).set("k", { mark: "m" });
    marks.reset?.();
    expect((marks.get() as Map<string, unknown>).size).toBe(0);
  });

  it("puts back an object in place with what it held, however deep", () => {
    const settings = accessor(run("stores/sample.ts", SAMPLE), "settings");
    const held = settings.get() as { a: number; extra?: number; nested: { list: number[] } };
    held.a = 9;
    held.extra = 1;
    held.nested.list.push(3);
    settings.reset?.();
    expect(settings.get()).toBe(held);
    // As text: the module ran in a realm of its own, and what it holds has that realm's prototypes.
    expect(JSON.stringify(held)).toBe('{"a":1,"nested":{"list":[1,2]}}');
  });

  it("gives a store or a call's result a getter only: it has its own reset", () => {
    const ran = run("stores/sample.ts", SAMPLE);
    expect(Object.keys(accessor(ran, "store"))).toEqual(["get"]);
  });

  it("gives a cache a getter and a reset that leaves it as it is", () => {
    const cache = accessor(run("stores/sample.ts", SAMPLE), "cache");
    const held = cache.get();
    cache.reset?.();
    expect(cache.get()).toBe(held);
  });

  it("is nothing but the module's own code when no hook is installed", () => {
    const script = toScript(instrument("stores/sample.ts", SAMPLE, true).code);
    expect(() => { runInNewContext(script.outputText, {}); }).not.toThrow();
  });
});

describe("a class with private fields", () => {
  it("is given a peek that reads them, and the class is otherwise as it was", () => {
    const holder = accessor(run("stores/sample.ts", SAMPLE), "holder").get() as {
      bump(): void;
      __venPeek(): Record<string, unknown>;
    };
    holder.bump();
    const peeked = holder.__venPeek();
    expect(Object.keys(peeked)).toEqual(["#a", "#b"]);
    expect(peeked["#a"]).toBe(2);
    expect(JSON.stringify([...(peeked["#b"] as Map<string, number>)])).toBe('[["x",1]]');
  });

  it("is named by the instrumenting, and no class without private fields is", () => {
    expect(instrument("stores/sample.ts", SAMPLE, true).peeked).toEqual(["Holder"]);
    expect(instrument("stores/plain.ts", "class Plain { shown = 1; }\nlet one = new Plain();", true).peeked).toEqual([]);
  });
});

describe("a module outside the closure, and one with markup", () => {
  it("only says it was loaded, with no accessors", () => {
    const ran = run("lib/other.ts", "const q = new Map<string, string>();\nlet p = 1;", false);
    expect(ran).toEqual({ file: "lib/other.ts", accessors: null, called: 1 });
  });

  it("is still a module that parses, with the markup as it was", () => {
    const ran = run("components/sample.tsx", "let shown = 1;\nconst element = (): unknown => <div>{shown}</div>;", true);
    expect(Object.keys(ran.accessors ?? {})).toEqual(["shown"]);
  });
});

describe("the modules the plugin takes", () => {
  it("are those under the source folder, by their path under it, whatever the slashes and any query", () => {
    expect(moduleFile("/work/web/src", "/work/web/src/stores/a.ts")).toBe("stores/a.ts");
    expect(moduleFile("C:\\work\\web\\src", "C:\\work\\web\\src\\stores\\a.tsx?v=2")).toBe("stores/a.tsx");
  });

  it("are not tests, declarations, other kinds of file or other folders", () => {
    expect(moduleFile("/work/web/src", "/work/web/src/stores/__tests__/a.ts")).toBeNull();
    expect(moduleFile("/work/web/src", "/work/web/src/a.d.ts")).toBeNull();
    expect(moduleFile("/work/web/src", "/work/web/src/a.css")).toBeNull();
    expect(moduleFile("/work/web/src", "/work/web/node_modules/a.ts")).toBeNull();
    expect(moduleFile("/work/web/src", "/work/web/src2/a.ts")).toBeNull();
  });
});
