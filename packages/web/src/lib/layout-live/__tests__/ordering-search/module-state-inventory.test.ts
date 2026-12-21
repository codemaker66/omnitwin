import { describe, expect, it } from "vitest";
import {
  LOADER_FILE, buildInventory, formatInventory, inventoryProblems, plannerEntries, stateOf,
} from "./module-state-inventory.js";
import { CLASS_ENTRIES, CLASS_RULES, classify, staleEntries, type ClassEntry } from "./registry-classes.js";
import type { Binding } from "./module-state-scan.js";

// ---------------------------------------------------------------------------
// The inventory over a small made-up planner, so that each way it fails is shown
// to fail: a binding no one classed, an entry for a binding that is gone, a
// constant that is written to, an import that leads nowhere, a loader that names
// nothing.
// ---------------------------------------------------------------------------

const LOADER = [
  "export async function loadPlannerPage() {",
  '  return { store: await import("../../../stores/store.js"), api: await import("../../../api/api.js") };',
  "}",
].join("\n");

const STORE = [
  'import { helper } from "../lib/helper.js";',
  "let counter = 0;",
  "const seen = new Set<string>();",
  'export const TABLE = new Map([["x", 1]]);',
  "const schema = z.object({});",
  'export function bump(): void { counter += helper; seen.add("x"); }',
].join("\n");

function planner(changes: Readonly<Record<string, string | null>> = {}): (file: string) => string | undefined {
  const files = new Map<string, string>([
    [LOADER_FILE, LOADER],
    ["stores/store.ts", STORE],
    ["lib/helper.ts", "export const helper = 1;"],
    ["api/api.ts", "let token: string | null = null;\nexport function setToken(next: string): void { token = next; }"],
  ]);
  for (const [file, source] of Object.entries(changes)) {
    if (source === null) files.delete(file);
    else files.set(file, source);
  }
  return (file) => files.get(file);
}

const ENTRIES: readonly ClassEntry[] = [
  { file: "stores/store.ts", name: "counter", class: "reset-and-read", reason: "a count" },
  { file: "stores/store.ts", name: "seen", class: "reset-and-read", reason: "a set" },
  { file: "api/api.ts", name: "token", class: "read-only", reason: "set once" },
];

describe("the modules the page loader names", () => {
  it("are found by reading the loader", () => {
    expect(plannerEntries(planner())).toEqual(["stores/store.ts", "api/api.ts"]);
  });

  it("are none when the loader is not where it was", () => {
    expect(plannerEntries(planner({ [LOADER_FILE]: null }))).toEqual([]);
  });
});

describe("the inventory of a planner", () => {
  it("is clean when every binding is classed, and says what each is", () => {
    const inventory = buildInventory(planner(), { entries: ENTRIES });
    expect(inventoryProblems(inventory)).toEqual([]);
    expect(inventory.files).toEqual(["api/api.ts", "lib/helper.ts", "stores/store.ts"]);
    expect(inventory.bindings.map((binding) => binding.name)).toEqual(["token", "counter", "seen", "TABLE", "schema"]);
    expect(stateOf(inventory, "stores/store.ts")).toEqual(["counter", "seen"]);
    const printed = formatInventory(inventory);
    expect(printed).toContain("reset-and-read 2");
    expect(printed).toContain("read-only 1");
    expect(printed).toContain("ignored 2");
    expect(printed).toContain("stores/store.ts :: counter (let) - a count");
  });

  it("fails on a binding no entry and no rule classes", () => {
    const inventory = buildInventory(planner(), { entries: ENTRIES.filter((entry) => entry.name !== "seen") });
    expect(inventoryProblems(inventory)).toEqual(["not classed: stores/store.ts :: seen (container, Set)"]);
  });

  it("fails on an entry that names a binding no module has any more", () => {
    const gone: ClassEntry = { file: "stores/store.ts", name: "forgotten", class: "ignored", reason: "was a cache" };
    expect(inventoryProblems(buildInventory(planner(), { entries: [...ENTRIES, gone] }))).toEqual(["classed but not there: stores/store.ts :: forgotten"]);
  });

  it("fails on a binding classed twice", () => {
    const twice = inventoryProblems(buildInventory(planner(), { entries: [...ENTRIES, ...ENTRIES.slice(0, 1)] }));
    expect(twice).toEqual(["classed twice: stores/store.ts :: counter"]);
  });

  it("fails on a constant classed as never written to that something writes to", () => {
    const written = planner({ "stores/store.ts": `${STORE}\nexport function grow(): void { TABLE.set("y", 2); }` });
    const problems = inventoryProblems(buildInventory(written, { entries: ENTRIES }));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("stores/store.ts :: TABLE is classed as never written to");
    expect(problems[0]).toContain("line 7");
  });

  it("fails on a binding of another module that writes to a constant of that name", () => {
    const written = planner({ "api/api.ts": "let token: string | null = null;\nexport function wipe(): void { TABLE.clear(); }" });
    const problems = inventoryProblems(buildInventory(written, { entries: ENTRIES }));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("api/api.ts writes to a binding of that name");
  });

  it("fails on an import that leads to no module", () => {
    const broken = planner({ "api/api.ts": 'import { nothing } from "./nowhere.js";\nlet token: string | null = null;' });
    expect(inventoryProblems(buildInventory(broken, { entries: ENTRIES }))).toEqual(["an import that resolves to no module: api/api.ts -> ./nowhere.js"]);
  });

  it("fails when the loader names no module", () => {
    const problems = inventoryProblems(buildInventory(planner({ [LOADER_FILE]: null }), { entries: ENTRIES }));
    expect(problems[0]).toContain("names no module");
  });

  it("takes a binding that is new to a module as unclassed: state added later cannot be left out of the key unseen", () => {
    const grown = planner({ "api/api.ts": "let token: string | null = null;\nlet fresh = 0;\nexport function setToken(next: string): void { token = next; fresh += 1; }" });
    expect(inventoryProblems(buildInventory(grown, { entries: ENTRIES }))).toEqual(["not classed: api/api.ts :: fresh (let, 0)"]);
  });
});

describe("the classes", () => {
  const binding = (over: Partial<Binding>): Binding => ({
    file: "lib/x.ts", name: "x", kind: "container", assignable: false, via: "Map", fields: [], exported: false, ...over,
  });

  it("class a schema, and a constant in capitals, by rule, and check the constant", () => {
    expect(classify(binding({ name: "SchemaOne", kind: "call", via: "z.object" }))).toMatchObject({ class: "ignored", by: "rule: a schema", check: null });
    expect(classify(binding({ name: "LimitedBy", kind: "call", via: "ConfigurationResponseSchema.extend" }))).toMatchObject({ by: "rule: a schema" });
    expect(classify(binding({ name: "ROOM_TABLE" }))).toMatchObject({ class: "ignored", by: "rule: a named constant", check: "never-mutated" });
  });

  it("do not class a let, a lower-case container, a store or a class by rule", () => {
    expect(classify(binding({ name: "TABLE", kind: "let", assignable: true }), [], CLASS_RULES)).toBeNull();
    expect(classify(binding({ name: "cache" }), [], CLASS_RULES)).toBeNull();
    expect(classify(binding({ name: "useStore", kind: "call", via: "create" }), [], CLASS_RULES)).toBeNull();
    expect(classify(binding({ name: "HOLDER", kind: "class", fields: ["#a"] }), [], CLASS_RULES)).toBeNull();
  });

  it("let an entry beat a rule", () => {
    const entry: ClassEntry = { file: "lib/x.ts", name: "ROOM_TABLE", class: "reset-and-read", reason: "this one changes" };
    expect(classify(binding({ name: "ROOM_TABLE" }), [entry], CLASS_RULES)).toMatchObject({ class: "reset-and-read", by: "listed", check: null });
  });

  it("are committed with a reason for each, a check only on an ignored one, and no binding twice", () => {
    for (const entry of CLASS_ENTRIES) {
      expect(entry.reason.length).toBeGreaterThan(10);
      if (entry.check !== undefined) expect(entry.class).toBe("ignored");
    }
    expect(staleEntries([], CLASS_ENTRIES).twice).toEqual([]);
  });
});
