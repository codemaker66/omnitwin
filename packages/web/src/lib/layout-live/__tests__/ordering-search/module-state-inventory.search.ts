// @vitest-environment node
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { buildInventory, formatInventory, inventoryProblems, sourceReader } from "./module-state-inventory.js";

// ---------------------------------------------------------------------------
// The module-state inventory of the planner page, read from the source on disk:
// every top-level binding of every module the page loader can reach that may hold
// state, and its class. It fails on any binding no entry and no rule classes, on a
// line that names a binding that is gone, and on a constant classed as never written
// to that something in the closure writes to. It prints every binding, so that the
// log of a run is the inventory.
// ---------------------------------------------------------------------------

const SRC = resolve(import.meta.dirname, "..", "..", "..", "..");

describe("the module state of a planner page", () => {
  const inventory = buildInventory(sourceReader(SRC));

  it("is classed in full, and every class is as it says", () => {
    process.stdout.write(`${formatInventory(inventory)}\n`);
    expect(inventoryProblems(inventory)).toEqual([]);
  });

  it("holds the store's twenty-four top-level bindings of the kinds that are assigned or filled", () => {
    const store = inventory.bindings.filter((binding) => binding.file === "stores/editor-store.ts" && (binding.kind === "let" || binding.kind === "container"));
    expect(store.map((binding) => binding.name).sort()).toEqual([
      "activeHistoryGesture", "autosaveRequester", "autosaveWaiting", "changedOverColleague", "configurationLoadRequest", "configurationSession",
      "conflictPolicy", "conflictServerCopy", "healedCopies", "interactionEpoch", "keepMineInFlight", "lastRecordAt", "layoutChangeAttempt",
      "liveHooks", "localIdCounter", "pieceIdentities", "putBackMarks", "rebaseRetryDepth", "renamedPieces", "saveSendings", "signedInReadAsked",
      "signedOutUser", "unheardSavesKept", "yieldedIds",
    ]);
  });

  it("holds the live client's and the unheard saves' private fields, which are read through a peek", () => {
    const classes = inventory.bindings.filter((binding) => binding.kind === "class");
    expect(classes.map((binding) => `${binding.file} :: ${binding.name} ${String(binding.fields.length)}`)).toEqual([
      "lib/layout-live/live-client.ts :: LayoutLiveClient 18",
      "lib/unheard-save.ts :: UnheardSaves 1",
    ]);
  });
});
