import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isSent, namesPieces, RECORD_NAMES, recordNamed, standingLines } from "../../core/records/names.js";
import { deviceKey, NOBODY, scopeOf } from "../../core/records/scope.js";

const files = (folder: string): readonly string[] => readdirSync(folder, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(join(folder, entry.name)) : [join(folder, entry.name)]));

describe("the one table of record names", () => {
  it("has each name once, and says of each whether it is sent", () => {
    const names = RECORD_NAMES.map((known) => known.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names.filter(isSent)).toEqual(["room", "groups", "count", "event"]);
  });

  it("a name under a family is the family's, and one nobody has placed is taken to name pieces and is never sent", () => {
    expect([recordNamed("market/fair")?.name, recordNamed("marketing"), recordNamed("list/one")]).toEqual(["market", null, null]);
    expect([namesPieces("new thing"), isSent("new thing"), namesPieces("event")]).toEqual([true, false, false]);
  });

  it("a kind that has two records has its line once, in the table's order", () => {
    expect(standingLines(["market/fair", "cards", "list", "room"])).toEqual(["Guest names stay on this device", "Stall lists stay on this device"]);
  });

  it("what its own tool says is named before a send and not on the plan's line", () => {
    const names = ["marks", "scenes", "room"];
    expect([standingLines(names), standingLines(names, true)]).toEqual([["Light scenes stay on this device"], ["Light scenes stay on this device", "Drawings on the floor stay on this device"]]);
  });

  it("is the only place in the saving half that names a record of Studio's", () => {
    const quoted = RECORD_NAMES.filter((known) => known.area !== "inside" && !["room", "count", "event", "list", "people", "request"].includes(known.name)).map((known) => `"${known.name}"`);
    for (const file of files(join(import.meta.dirname, "../../core"))) {
      if (file.endsWith("names.ts")) continue;
      const text = readFileSync(file, "utf8");
      for (const name of quoted) expect(text.includes(name), `${file} names ${name}`).toBe(false);
    }
  });
});

describe("whose working copy it is", () => {
  it("one person and one plan have one, and no two scopes share a key, whatever their ids hold", () => {
    const scopes = [scopeOf("anna", "v", "p"), scopeOf(NOBODY, "v", "p"), scopeOf("anna", "v", "p2"), scopeOf("anna/v", "p", "p"), scopeOf("anna", "v/p", "p")];
    const keys = scopes.map((scope) => deviceKey(scope, "studio", "room"));
    expect(new Set(keys).size).toBe(keys.length);
    for (const [index, key] of keys.entries()) for (const [other, scope] of scopes.entries()) if (index !== other) expect(key.startsWith(deviceKey(scope, "studio", ""))).toBe(false);
  });
});
