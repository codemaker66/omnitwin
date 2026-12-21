// @vitest-environment node
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { sourceReader } from "./module-state-inventory.js";
import { buildSendInventory, formatSendPaths, sendPathProblems } from "./send-path-inventory.js";

// ---------------------------------------------------------------------------
// The send-path inventory of the planner, read from the source on disk: every place
// that sends something to the server, and every way into the layout save, each mapped
// to a move of the colleague who is only a writer to the server, or to none with the
// reason. It fails on any that is not mapped, on a map for one that has gone, and on a
// map that contradicts itself; and it prints the map and what no move reproduces.
// ---------------------------------------------------------------------------

const SRC = resolve(import.meta.dirname, "..", "..", "..", "..");

describe("what a planner page can send", () => {
  it("is mapped in full to the moves of the colleague who is only a writer", () => {
    const inventory = buildSendInventory(sourceReader(SRC));
    process.stdout.write(`${formatSendPaths(inventory)}\n`);
    expect(sendPathProblems(inventory)).toEqual([]);
  });
});
