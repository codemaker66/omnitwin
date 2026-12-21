import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { buildInventory, sourceReader } from "./module-state-inventory.js";
import { HOOK, type Accessor } from "./registry-plugin.js";
import { loadPlannerPage } from "../stand-in-layout.js";

// ---------------------------------------------------------------------------
// The closure found by reading, set beside the modules a page really loads. The
// registry plugin makes each module announce itself as it loads. Every module the
// page loads must be in the closure the inventory read (one that is not names a way
// into the page the reading missed), and every binding the inventory classes as
// state to put back or read must have been handed to the hook, by the plugin, under
// the name the reading found.
// ---------------------------------------------------------------------------

const SRC = resolve(import.meta.dirname, "..", "..", "..", "..");

type Announced = Readonly<Record<string, Accessor>> | null;

describe("the modules a planner page loads", () => {
  it("are all in the closure, and every binding classed as state is handed to the hook", async () => {
    const announced = new Map<string, Announced>();
    Object.assign(globalThis, { [HOOK]: (file: string, accessors: Announced) => { announced.set(file, accessors); } });
    try {
      await loadPlannerPage();
    } finally {
      Reflect.deleteProperty(globalThis, HOOK);
    }
    const inventory = buildInventory(sourceReader(SRC));
    const closure = new Set(inventory.files);
    const outside = [...announced].filter(([file, accessors]) => accessors === null || !closure.has(file)).map(([file]) => file).sort();
    const neverLoaded = inventory.files.filter((file) => !announced.has(file));
    const lacking: string[] = [];
    for (const { binding, classification } of inventory.classed) {
      const wanted = classification.class === "reset-and-read" || classification.class === "read-only";
      if (!wanted || binding.kind === "class" || binding.kind === "statement") continue;
      if (announced.get(binding.file)?.[binding.name] === undefined) lacking.push(`${binding.file} :: ${binding.name}`);
    }
    process.stdout.write(`closure ${String(closure.size)} modules, loaded ${String(announced.size)}, never loaded by this page: ${neverLoaded.join(", ")}\n`);
    expect(outside).toEqual([]);
    expect(lacking).toEqual([]);
    expect(announced.size).toBeGreaterThan(40);
  });
});
