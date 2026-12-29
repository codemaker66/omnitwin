import { describe, expect, it } from "vitest";
import { ACCESSORY_RULES } from "../hallkeeper-accessories.js";
import { CANONICAL_ASSETS } from "../asset-catalogue.js";
import { ManifestRowV2Schema, type ManifestRowV2 } from "../hallkeeper-v2.js";
import { TABLE_SETTING_TOKENS } from "../plan-table-service.js";
import { dressingWords } from "../sheet-brief.js";
import {
  canApplyTableLinenToItem,
  isBlackLinen,
  isDiningTableItem,
  lineDressing,
  pieceDressing,
  type LineTable,
} from "../table-dressing.js";

// What a table is dressed with, as the crew reads it on the page, on paper and
// in the handoff pack.

const ROUND = { assetName: "6ft Round Table", assetCategory: "table" };

/** What the planner saves for a table that nobody has dressed, and for one set back to "None". */
const UNDRESSED = { clothed: false, clothStyle: null, tableSetting: null, chairStyle: null, centerpiece: null };

const wordsOf = (details: unknown, piece: Parameters<typeof pieceDressing>[0] = ROUND): readonly string[] =>
  pieceDressing(piece, details)?.says.map((said) => said.words) ?? [];

describe("pieceDressing: what one table is dressed with", () => {
  it("says the linen that was chosen", () => {
    expect(wordsOf({ clothed: true, clothStyle: "white" })).toEqual(["White linen"]);
    expect(wordsOf({ clothed: true, clothStyle: "black" })).toEqual(["Black linen"]);
    // The planner draws a cloth with no colour recorded black.
    expect(wordsOf({ clothed: true, clothStyle: null })).toEqual(["Black linen"]);
    expect(wordsOf({ clothed: true })).toEqual(["Black linen"]);
  });

  it("says nothing of a table that nobody has dressed", () => {
    expect(pieceDressing(ROUND, UNDRESSED)).toBeNull();
    expect(pieceDressing(ROUND, {})).toBeNull();
    // A colour left behind by a cloth that was taken off.
    expect(pieceDressing(ROUND, { clothed: false, clothStyle: "white" })).toBeNull();
    for (const details of [null, undefined, "white", 3, []]) expect(pieceDressing(ROUND, details)).toBeNull();
  });

  it("says all of it in the order a crew lays it", () => {
    expect(wordsOf({ centerpiece: "low white florals", chairStyle: "Chiavari gold", tableSetting: "dinner", clothStyle: "white", clothed: true }))
      .toEqual(["White linen", "Dinner place setting", "Chairs: Chiavari gold", "Centrepiece: low white florals"]);
  });

  it("keeps typed words as they were typed, but for the blanks around them", () => {
    expect(wordsOf({ chairStyle: "  Victoria, GOLD  ", centerpiece: "\tCandelabra (tall)\n" })).toEqual(["Chairs: Victoria, GOLD", "Centrepiece: Candelabra (tall)"]);
    expect(pieceDressing(ROUND, { chairStyle: "   ", centerpiece: "" })).toBeNull();
    expect(pieceDressing(ROUND, { chairStyle: 7, centerpiece: { words: "roses" } })).toBeNull();
  });

  it("keeps the longest words the planner takes, 40 and 80 letters, and cuts longer ones without half a character", () => {
    const [chairs, centrepiece] = ["c".repeat(40), "f".repeat(80)];
    expect(wordsOf({ chairStyle: chairs, centerpiece: centrepiece })).toEqual([`Chairs: ${chairs}`, `Centrepiece: ${centrepiece}`]);
    expect(wordsOf({ centerpiece: "f".repeat(300) })).toEqual([`Centrepiece: ${centrepiece}`]);
    // The blanks before them take none of their room.
    expect(wordsOf({ centerpiece: `   ${centrepiece}` })).toEqual([`Centrepiece: ${centrepiece}`]);
    expect(wordsOf({ centerpiece: `${"f".repeat(79)}\u{1F33C}` })).toEqual([`Centrepiece: ${"f".repeat(79)}`]);
  });

  it("names the parts of a service, and not a dinner setting as well", () => {
    expect(wordsOf({ tableSetting: "dinner", serviceToken: "service-7" })).toEqual(["Place setting: plates, cutlery and glasses"]);
    expect(wordsOf({ tableSetting: "dinner", serviceToken: "service-1" })).toEqual(["Place setting: plates"]);
    expect(wordsOf({ tableSetting: null, serviceToken: "service-20" })).toEqual(["Place setting: glasses and flowers"]);
    expect(wordsOf({ tableSetting: "dinner", serviceToken: "service-63" })).toEqual(["Place setting: plates, cutlery, glasses, napkins, flowers and candles"]);
    expect(pieceDressing(ROUND, { tableSetting: null, serviceToken: "service-0" })).toBeNull();
  });

  it("reads every service the plan can hold, each in its own words", () => {
    const said = TABLE_SETTING_TOKENS.map((token) => {
      const number = token === "dinner" ? null : Number(token.slice("service-".length));
      return wordsOf(number === null ? { tableSetting: token } : { tableSetting: number % 2 === 1 ? "dinner" : null, serviceToken: token }).join();
    });
    expect(new Set(said).size).toBe(TABLE_SETTING_TOKENS.length);
    expect(said.filter((words) => words === "")).toHaveLength(1);
  });

  it("keeps to the setting it knows beside a service that it does not know, or that an older plan left behind", () => {
    for (const unknown of ["service-64", "service-65"]) expect(wordsOf({ tableSetting: "dinner", serviceToken: unknown })).toEqual(["Dinner place setting"]);
    expect(wordsOf({ tableSetting: "dinner", serviceToken: "banquet" })).toEqual(["Dinner place setting"]);
    expect(pieceDressing(ROUND, { tableSetting: "supper", serviceToken: 7 })).toBeNull();
    // The older planner took the setting off and left the service.
    expect(pieceDressing(ROUND, { tableSetting: null, serviceToken: "service-7" })).toBeNull();
    // It laid a dinner over a service of glasses only.
    expect(wordsOf({ tableSetting: "dinner", serviceToken: "service-4" })).toEqual(["Dinner place setting"]);
  });

  it("says only what the planner offers for the piece", () => {
    const all = { clothed: true, clothStyle: "white", tableSetting: "dinner", chairStyle: "Victoria", centerpiece: "Roses" };
    const dining = ["Dinner place setting", "Chairs: Victoria", "Centrepiece: Roses"];
    const of = (assetName: string, assetCategory = "table"): readonly string[] => wordsOf(all, { assetName, assetCategory });
    expect(of("6ft Trestle Table")).toEqual(["White linen", ...dining]);
    // Its own cloth is in its name, and no other can be laid over it.
    expect(of("Trestle Table (White Cloth)")).toEqual(dining);
    expect(of("Poseur Table")).toEqual(["White linen"]);
    expect(of("Poseur Table (Black)")).toEqual([]);
    expect(of("Cake Cutting Table")).toEqual([]);
    expect(of("Banquet Chair", "chair")).toEqual([]);
    // A venue's own table that the shared catalogue does not hold.
    expect(of("Oak refectory table")).toEqual(["White linen", ...dining]);
  });

  it("knows a piece by its catalogue id before its name", () => {
    const poseur = CANONICAL_ASSETS.find((asset) => asset.name === "Poseur Table");
    expect(poseur).toBeDefined();
    expect(wordsOf({ clothed: true, tableSetting: "dinner" }, { ...ROUND, assetDefinitionId: poseur?.id })).toEqual(["Black linen"]);
  });

  it("agrees with the rules for which of the catalogue's tables take linen and a place setting", () => {
    for (const asset of CANONICAL_ASSETS) {
      const parts = pieceDressing({ assetName: asset.name, assetDefinitionId: asset.id, assetCategory: asset.category }, { clothed: true, tableSetting: "dinner" })?.says.map((said) => said.part) ?? [];
      expect([asset.slug, parts.includes("linen"), parts.includes("setting")]).toEqual([asset.slug, canApplyTableLinenToItem(asset), isDiningTableItem(asset)]);
    }
  });
});

describe("isBlackLinen: the cloth a rule brings with a table", () => {
  it("knows the hall's two, and nothing else that comes with a piece", () => {
    const brought = Object.values(ACCESSORY_RULES).flatMap((rules) => rules.map((rule) => rule.name));
    expect(brought.filter(isBlackLinen)).toEqual(["Black Round Table Linen", "Black Poseur Table Linen"]);
    for (const other of ["White Poseur Table Linen", "Black Stage Skirt", "Blackout Linen Press", "Runner over black linen", "Table Number"]) expect(isBlackLinen(other)).toBe(false);
  });
});

/** A row of the sheet that counts these tables, as the generator writes it. */
function rowOf(tables: readonly LineTable[]): Pick<ManifestRowV2, "qty" | "labels" | "dressing"> {
  const labels = [...new Set(tables.flatMap(({ name }) => (name === null ? [] : [name])))];
  const dressing = lineDressing(tables);
  return { qty: tables.length, ...(labels.length > 0 ? { labels } : {}), ...(dressing.length > 0 ? { dressing } : {}) };
}
const table = (name: string | null, details: object = UNDRESSED): LineTable => ({ name, dressing: pieceDressing(ROUND, details) });
const WHITE = { clothed: true, clothStyle: "white" };
const BLACK = { clothed: true, clothStyle: "black" };
const read = (...rows: readonly (readonly LineTable[])[]): readonly string[] => dressingWords(rows.map(rowOf));

describe("dressingWords: what a line's tables are dressed with", () => {
  it("says it once where every table has the same", () => {
    expect(read([table("Table 1", { ...WHITE, tableSetting: "dinner" }), table("Table 2", { ...WHITE, tableSetting: "dinner" }), table(null, { ...WHITE, tableSetting: "dinner" })]))
      .toEqual(["White linen", "Dinner place setting"]);
    expect(read([table(null, WHITE)])).toEqual(["White linen"]);
  });

  it("says nothing where no table has any", () => {
    expect(rowOf([table("Table 1"), table(null)])).toEqual({ qty: 2, labels: ["Table 1"] });
    expect(read([table("Table 1"), table(null)])).toEqual([]);
    expect(dressingWords([{ qty: 8 }])).toEqual([]);
    expect(dressingWords([])).toEqual([]);
  });

  it("names the tables where only some have it and each has a name of its own", () => {
    const candelabra = { centerpiece: "candelabra" };
    expect(read([table("Table 1", candelabra), table("Table 2"), table("Table 3"), table("Table 4", candelabra)])).toEqual(["Centrepiece: candelabra (Tables 1, 4)"]);
    expect(read([table("Top table", candelabra), table("Table 2"), table(null)])).toEqual(["Centrepiece: candelabra (Top table)"]);
  });

  it("counts them where one of them has no name, or a name that another table of the line has too", () => {
    const oneUnnamed = [table("Table 1", WHITE), table(null, WHITE), table("Table 3"), table("Table 4")];
    expect(read(oneUnnamed)).toEqual(["White linen (2 of 4 tables)"]);
    // No list of names that leaves one of them out.
    expect(lineDressing(oneUnnamed)).toEqual([{ part: "linen", words: "White linen", tables: 2 }]);
    expect(read([table("Table 1", WHITE), table("Table 1"), table("Table 2")])).toEqual(["White linen (1 of 3 tables)"]);
    expect(read([table("Table 1", WHITE), table("Table 1", WHITE), table("Table 2")])).toEqual(["White linen (2 of 3 tables)"]);
  });

  it("puts what most tables have first, and reads the same whatever order the pieces come in", () => {
    const tables = [table("Table 10", BLACK), table("Table 2", WHITE), table("Table 1", { ...WHITE, centerpiece: "Roses" }), table("Table 3", { ...BLACK, centerpiece: "Ivy" }), table("Table 9", WHITE)];
    const said = ["White linen (Tables 1–2, 9)", "Black linen (Tables 3, 10)", "Centrepiece: Ivy (Table 3)", "Centrepiece: Roses (Table 1)"];
    expect(read(tables)).toEqual(said);
    expect(read([...tables].reverse())).toEqual(said);
    expect(lineDressing([...tables].reverse())).toEqual(lineDressing(tables));
  });

  it("adds up the rows that one printed line counts", () => {
    const four = (from: number, details: object): LineTable[] => [0, 1, 2, 3].map((index) => table(`Table ${String(from + index)}`, details));
    // All of one part of the room and none of the other is not all of them.
    expect(read(four(1, WHITE), four(5, UNDRESSED))).toEqual(["White linen (Tables 1–4)"]);
    expect(read(four(1, WHITE), four(5, WHITE))).toEqual(["White linen"]);
    expect(read(four(1, WHITE), [table(null, WHITE), table(null)])).toEqual(["White linen (5 of 6 tables)"]);
    // Both parts of the room have a Table 1, and only one of the two has the linen.
    expect(read([table("Table 1", WHITE)], [table("Table 1"), table("Table 2")])).toEqual(["White linen (1 of 3 tables)"]);
    expect(read([table("Table 1", WHITE)], [table("Table 1", WHITE), table("Table 2")])).toEqual(["White linen (2 of 3 tables)"]);
  });

  it("counts two tables whose names an erasure has made one", () => {
    const [entry] = lineDressing([table("Erased", WHITE)]);
    expect(entry).toBeDefined();
    if (entry === undefined) return;
    expect(dressingWords([{ qty: 3, labels: ["Erased", "Erased", "Table 3"], dressing: [{ ...entry, tables: 2, names: ["Erased", "Erased"] }] }])).toEqual(["White linen (2 of 3 tables)"]);
  });
});

describe("a row of the sheet with its dressing", () => {
  const row = { key: "furniture|Centre|6ft Round Table|0", name: "6ft Round Table", category: "table", qty: 2, afterDepth: 0, isAccessory: false, notes: "", positions: [] };

  it("keeps it apart from the notes", () => {
    const dressing = lineDressing([table("Table 1", { ...WHITE, chairStyle: "c".repeat(40), centerpiece: "f".repeat(80) }), table("Table 2", WHITE)]);
    const read = ManifestRowV2Schema.parse({ ...row, dressing });
    expect(read.dressing).toEqual(dressing);
    expect(read.notes).toBe("");
  });

  it("reads a row frozen before there was any as it was", () => {
    expect(ManifestRowV2Schema.parse(row)).toEqual(row);
    expect(Object.hasOwn(ManifestRowV2Schema.parse(row), "dressing")).toBe(false);
  });
});
