import { describe, it, expect } from "vitest";
import { ACCESSORY_RULES, dressingWords, formatTableLabels, pieceDressing } from "@omnitwin/types";
import {
  generateManifestV2,
  manifestKey,
  type ManifestObjectV2,
  type AccessoryMap,
  type AccessoryRule,
} from "../services/manifest-generator-v2.js";

const ROOM = { widthM: 21, lengthM: 10.5 };

function obj(partial: Partial<ManifestObjectV2> & { id: string; assetName: string; assetCategory: string }): ManifestObjectV2 {
  return {
    positionX: 0,
    positionY: 0,
    positionZ: 0,
    rotationY: 0,
    chairCount: 0,
    groupId: null,
    ...partial,
  };
}

// ---------------------------------------------------------------------------
// Test accessory map — matches the Trades Hall seed data.
// In production this comes from the asset_accessories DB table.
// ---------------------------------------------------------------------------

function buildTestAccessories(): AccessoryMap {
  const m = new Map<string, AccessoryRule[]>();
  m.set("6ft Round Table", [
    { name: "Ivory Tablecloth", category: "decor", quantityPerParent: 1, phase: "dress", afterDepth: 0 },
    { name: "Gold Organza Runner", category: "decor", quantityPerParent: 1, phase: "dress", afterDepth: 1 },
    { name: "Floral Centrepiece (low)", category: "decor", quantityPerParent: 1, phase: "dress", afterDepth: 2 },
    { name: "Acrylic Table Number", category: "decor", quantityPerParent: 1, phase: "dress", afterDepth: 2 },
    { name: "LED Pillar Candle", category: "decor", quantityPerParent: 3, phase: "final", afterDepth: 0 },
  ]);
  m.set("Banquet Chair", [
    { name: "Gold Chair Sash", category: "decor", quantityPerParent: 1, phase: "dress", afterDepth: 0 },
  ]);
  m.set("Laser Projector", [
    { name: "HDMI Cable (5m)", category: "av", quantityPerParent: 1, phase: "technical", afterDepth: 1 },
  ]);
  return m;
}

const ACC = buildTestAccessories();

describe("manifestKey — stability", () => {
  it("produces the same key across equivalent rows", () => {
    const a = manifestKey({ phase: "furniture", zone: "Centre", name: "6ft Round Table with 10 chairs", afterDepth: 0 });
    const b = manifestKey({ phase: "furniture", zone: "Centre", name: "6ft Round Table with 10 chairs", afterDepth: 0 });
    expect(a).toBe(b);
  });

  it("differs when any field differs", () => {
    const base = { phase: "furniture", zone: "Centre", name: "X", afterDepth: 0 } as const;
    expect(manifestKey(base)).not.toBe(manifestKey({ ...base, phase: "dress" }));
    expect(manifestKey(base)).not.toBe(manifestKey({ ...base, zone: "North wall" }));
    expect(manifestKey(base)).not.toBe(manifestKey({ ...base, name: "Y" }));
    expect(manifestKey(base)).not.toBe(manifestKey({ ...base, afterDepth: 1 }));
  });
});

describe("generateManifestV2 — empty input", () => {
  it("returns zero phases, zero totals", () => {
    const out = generateManifestV2([], ROOM, ACC);
    expect(out.phases).toHaveLength(0);
    expect(out.totals.totalRows).toBe(0);
    expect(out.totals.totalItems).toBe(0);
  });
});

describe("generateManifestV2 — single round table with chairs", () => {
  const placed: readonly ManifestObjectV2[] = [
    obj({ id: "t1", assetName: "6ft Round Table", assetCategory: "table", groupId: "g1", positionX: 0, positionZ: 0 }),
    obj({ id: "c1", assetName: "Banquet Chair", assetCategory: "chair", groupId: "g1", positionX: 0, positionZ: 0 }),
    obj({ id: "c2", assetName: "Banquet Chair", assetCategory: "chair", groupId: "g1", positionX: 0, positionZ: 0 }),
  ];

  const out = generateManifestV2(placed, ROOM, ACC);

  it("emits a furniture phase with one table row named 'with 2 chairs'", () => {
    const furniture = out.phases.find((p) => p.phase === "furniture");
    expect(furniture).toBeDefined();
    const row = furniture?.zones.flatMap((z) => z.rows).find((r) => !r.isAccessory);
    expect(row?.name).toBe("6ft Round Table with 2 chairs");
    expect(row?.qty).toBe(1);
  });

  it("emits a dress phase with cloth/runner/centrepiece (accessories)", () => {
    const dress = out.phases.find((p) => p.phase === "dress");
    expect(dress).toBeDefined();
    const names = dress?.zones.flatMap((z) => z.rows.map((r) => r.name)) ?? [];
    expect(names).toContain("Ivory Tablecloth");
    expect(names).toContain("Gold Organza Runner");
    expect(names).toContain("Floral Centrepiece (low)");
  });

  it("emits exactly 2 chair sashes (one per chair) in the dress phase", () => {
    const dress = out.phases.find((p) => p.phase === "dress");
    const sashRow = dress?.zones.flatMap((z) => z.rows).find((r) => r.name === "Gold Chair Sash");
    expect(sashRow).toBeDefined();
    expect(sashRow?.qty).toBe(2);
  });

  it("emits LED candles in the final phase (qty = 3 per table)", () => {
    const final = out.phases.find((p) => p.phase === "final");
    const candles = final?.zones.flatMap((z) => z.rows).find((r) => r.name === "LED Pillar Candle");
    expect(candles?.qty).toBe(3);
  });

  it("within the dress zone, afterDepth 0 rows come before afterDepth 1 rows", () => {
    const dress = out.phases.find((p) => p.phase === "dress");
    const rows = dress?.zones[0]?.rows ?? [];
    for (let i = 1; i < rows.length; i++) {
      const prev = rows[i - 1];
      const curr = rows[i];
      if (prev === undefined || curr === undefined) continue;
      expect(prev.afterDepth).toBeLessThanOrEqual(curr.afterDepth);
    }
  });
});

describe("generateManifestV2 — accessories collapse across same-zone parents", () => {
  const placed: readonly ManifestObjectV2[] = [
    obj({ id: "t1", assetName: "6ft Round Table", assetCategory: "table", groupId: "g1", positionX: 0, positionZ: 0 }),
    obj({ id: "t2", assetName: "6ft Round Table", assetCategory: "table", groupId: "g2", positionX: 1, positionZ: 0.5 }),
  ];
  const out = generateManifestV2(placed, ROOM, ACC);

  it("two same-zone tables produce ONE cloth row with qty=2, not two rows", () => {
    const dress = out.phases.find((p) => p.phase === "dress");
    const clothRows = dress?.zones.flatMap((z) => z.rows).filter((r) => r.name === "Ivory Tablecloth");
    expect(clothRows).toHaveLength(1);
    expect(clothRows?.[0]?.qty).toBe(2);
  });
});

describe("generateManifestV2 — distinct zones do NOT collapse", () => {
  const placed: readonly ManifestObjectV2[] = [
    obj({ id: "t1", assetName: "6ft Round Table", assetCategory: "table", groupId: "g1", positionX: 0, positionZ: -4.8 }),
    obj({ id: "t2", assetName: "6ft Round Table", assetCategory: "table", groupId: "g2", positionX: 0, positionZ: 4.5 }),
  ];
  const out = generateManifestV2(placed, ROOM, ACC);

  it("two different-zone tables produce two cloth rows (one per zone)", () => {
    const dress = out.phases.find((p) => p.phase === "dress");
    const clothRows = dress?.zones.flatMap((z) => z.rows).filter((r) => r.name === "Ivory Tablecloth");
    expect(clothRows).toHaveLength(2);
    expect(clothRows?.every((r) => r.qty === 1)).toBe(true);
  });
});

describe("generateManifestV2 — Laser Projectors imply HDMI cables", () => {
  const placed: readonly ManifestObjectV2[] = [
    obj({ id: "proj1", assetName: "Laser Projector", assetCategory: "av", positionX: -8, positionZ: -4.8 }),
    obj({ id: "proj2", assetName: "Laser Projector", assetCategory: "av", positionX: 8, positionZ: -4.8 }),
  ];
  const out = generateManifestV2(placed, ROOM, ACC);

  it("lands projectors in technical phase North wall", () => {
    const tech = out.phases.find((p) => p.phase === "technical");
    const proj = tech?.zones.flatMap((z) => z.rows).find((r) => r.name === "Laser Projector");
    expect(proj?.qty).toBe(2);
  });

  it("emits 2 HDMI cables (one per projector) in the SAME zone, technical phase", () => {
    const tech = out.phases.find((p) => p.phase === "technical");
    const cable = tech?.zones.flatMap((z) => z.rows).find((r) => r.name === "HDMI Cable (5m)");
    expect(cable?.qty).toBe(2);
  });
});

describe("generateManifestV2 — empty accessory map produces no accessories", () => {
  const placed: readonly ManifestObjectV2[] = [
    obj({ id: "t1", assetName: "6ft Round Table", assetCategory: "table" }),
  ];
  const out = generateManifestV2(placed, ROOM, new Map());

  it("only the parent item appears, no accessories", () => {
    const allRows = out.phases.flatMap((p) => p.zones.flatMap((z) => z.rows));
    expect(allRows).toHaveLength(1);
    expect(allRows[0]?.isAccessory).toBe(false);
  });
});

describe("generateManifestV2 — a chair not grouped with a table", () => {
  const placed: readonly ManifestObjectV2[] = [
    obj({ id: "h1", assetName: "Banquet Chair", assetCategory: "chair", positionX: 0, positionZ: 0 }),
  ];
  const out = generateManifestV2(placed, ROOM, ACC);
  const rows = out.phases.flatMap((p) => p.zones.flatMap((z) => z.rows));

  it("is listed once, as one chair", () => {
    const chairRows = rows.filter((r) => r.name === "Banquet Chair");
    expect(chairRows).toHaveLength(1);
    expect(chairRows[0]?.qty).toBe(1);
  });

  it("brings its accessories once", () => {
    expect(rows.find((r) => r.name === "Gold Chair Sash")?.qty).toBe(1);
    expect(out.totals.totalItems).toBe(2);
  });
});

describe("generateManifestV2 — totals", () => {
  const placed: readonly ManifestObjectV2[] = [
    obj({ id: "t1", assetName: "6ft Round Table", assetCategory: "table", groupId: "g1", positionX: 0, positionZ: 0 }),
    obj({ id: "c1", assetName: "Banquet Chair", assetCategory: "chair", groupId: "g1", positionX: 0, positionZ: 0 }),
  ];
  const out = generateManifestV2(placed, ROOM, ACC);

  it("totalRows matches the number of distinct (phase, zone, name, depth) rows", () => {
    let count = 0;
    for (const p of out.phases) for (const z of p.zones) count += z.rows.length;
    expect(out.totals.totalRows).toBe(count);
  });

  it("totalItems sums qty across every row", () => {
    let sum = 0;
    for (const p of out.phases) for (const z of p.zones) for (const r of z.rows) sum += r.qty;
    expect(out.totals.totalItems).toBe(sum);
  });

  it("entries contains one record per distinct item name, summed", () => {
    const cloth = out.totals.entries.find((e) => e.name === "Ivory Tablecloth");
    expect(cloth?.qty).toBe(1);
  });
});

describe("generateManifestV2 — per-row positions", () => {
  const UUID_A = "00000000-0000-4000-8000-00000000000a";
  const UUID_B = "00000000-0000-4000-8000-00000000000b";
  const UUID_C = "00000000-0000-4000-8000-00000000000c";

  it("emits one position per non-accessory placement, none per accessory", () => {
    const placed: readonly ManifestObjectV2[] = [
      obj({ id: UUID_A, assetName: "6ft Round Table", assetCategory: "table", groupId: "g1", positionX: 2, positionZ: 1, rotationY: 0.5 }),
    ];
    const out = generateManifestV2(placed, ROOM, ACC);
    const furniture = out.phases.find((p) => p.phase === "furniture");
    const tableRow = furniture?.zones.flatMap((z) => z.rows).find((r) => !r.isAccessory);
    expect(tableRow?.positions).toHaveLength(1);
    expect(tableRow?.positions[0]?.objectId).toBe(UUID_A);
    expect(tableRow?.positions[0]?.x).toBe(2);
    expect(tableRow?.positions[0]?.z).toBe(1);
    expect(tableRow?.positions[0]?.rotationY).toBe(0.5);

    const dress = out.phases.find((p) => p.phase === "dress");
    const cloth = dress?.zones.flatMap((z) => z.rows).find((r) => r.name === "Ivory Tablecloth");
    expect(cloth?.positions).toEqual([]);
  });

  it("aggregated parent rows accumulate one position per placement", () => {
    const placed: readonly ManifestObjectV2[] = [
      obj({ id: UUID_A, assetName: "6ft Round Table", assetCategory: "table", groupId: "g1", positionX: 0, positionZ: 0 }),
      obj({ id: UUID_B, assetName: "6ft Round Table", assetCategory: "table", groupId: "g2", positionX: 0.2, positionZ: 0.2 }),
      obj({ id: UUID_C, assetName: "6ft Round Table", assetCategory: "table", groupId: "g3", positionX: -0.2, positionZ: -0.2 }),
    ];
    const out = generateManifestV2(placed, ROOM, ACC);
    const furniture = out.phases.find((p) => p.phase === "furniture");
    const tableRow = furniture?.zones.flatMap((z) => z.rows).find((r) => !r.isAccessory);
    expect(tableRow?.qty).toBe(3);
    expect(tableRow?.positions).toHaveLength(3);
    const ids = tableRow?.positions.map((p) => p.objectId).sort();
    expect(ids).toEqual([UUID_A, UUID_B, UUID_C].sort());
  });
});

describe("generateManifestV2 — per-row notes", () => {
  const UUID_A = "00000000-0000-4000-8000-00000000000a";
  const UUID_B = "00000000-0000-4000-8000-00000000000b";

  it("row notes carry the planner's annotation", () => {
    const placed: readonly ManifestObjectV2[] = [
      obj({
        id: UUID_A,
        assetName: "6ft Round Table",
        assetCategory: "table",
        groupId: "g1",
        notes: "VIP table — reserved for the Anderson family",
      }),
    ];
    const out = generateManifestV2(placed, ROOM, ACC);
    const tableRow = out.phases.find((p) => p.phase === "furniture")?.zones[0]?.rows[0];
    expect(tableRow?.notes).toBe("VIP table — reserved for the Anderson family");
  });

  it("accessories inherit the parent's note (so the hallkeeper knows the VIP tablecloth is VIP too)", () => {
    const placed: readonly ManifestObjectV2[] = [
      obj({
        id: UUID_A,
        assetName: "6ft Round Table",
        assetCategory: "table",
        groupId: "g1",
        notes: "VIP table",
      }),
    ];
    const out = generateManifestV2(placed, ROOM, ACC);
    const cloth = out.phases.find((p) => p.phase === "dress")?.zones.flatMap((z) => z.rows).find((r) => r.name === "Ivory Tablecloth");
    expect(cloth?.notes).toBe("VIP table");
  });

  it("distinct notes from aggregated placements are joined with a separator", () => {
    const placed: readonly ManifestObjectV2[] = [
      obj({ id: UUID_A, assetName: "6ft Round Table", assetCategory: "table", groupId: "g1", notes: "VIP" }),
      obj({ id: UUID_B, assetName: "6ft Round Table", assetCategory: "table", groupId: "g2", notes: "Needs extra chair" }),
    ];
    const out = generateManifestV2(placed, ROOM, ACC);
    const tableRow = out.phases.find((p) => p.phase === "furniture")?.zones[0]?.rows[0];
    expect(tableRow?.notes).toContain("VIP");
    expect(tableRow?.notes).toContain("Needs extra chair");
    expect(tableRow?.notes).toContain(" · ");
  });

  it("duplicate notes are deduplicated", () => {
    const placed: readonly ManifestObjectV2[] = [
      obj({ id: UUID_A, assetName: "6ft Round Table", assetCategory: "table", groupId: "g1", notes: "VIP" }),
      obj({ id: UUID_B, assetName: "6ft Round Table", assetCategory: "table", groupId: "g2", notes: "VIP" }),
    ];
    const out = generateManifestV2(placed, ROOM, ACC);
    const tableRow = out.phases.find((p) => p.phase === "furniture")?.zones[0]?.rows[0];
    expect(tableRow?.notes).toBe("VIP");
  });

  it("empty / whitespace notes are ignored", () => {
    const placed: readonly ManifestObjectV2[] = [
      obj({ id: UUID_A, assetName: "6ft Round Table", assetCategory: "table", groupId: "g1", notes: "   " }),
      obj({ id: UUID_B, assetName: "6ft Round Table", assetCategory: "table", groupId: "g2", notes: null }),
    ];
    const out = generateManifestV2(placed, ROOM, ACC);
    const tableRow = out.phases.find((p) => p.phase === "furniture")?.zones[0]?.rows[0];
    expect(tableRow?.notes).toBe("");
  });
});

describe("generateManifestV2 — stable keys survive re-save", () => {
  it("same placement input produces identical keys across two calls", () => {
    const placed: readonly ManifestObjectV2[] = [
      obj({ id: "t1", assetName: "6ft Round Table", assetCategory: "table", groupId: "g1", positionX: 0, positionZ: 0 }),
    ];
    const a = generateManifestV2(placed, ROOM, ACC);
    const b = generateManifestV2(placed, ROOM, ACC);
    const keysA = a.phases.flatMap((p) => p.zones.flatMap((z) => z.rows.map((r) => r.key)));
    const keysB = b.phases.flatMap((p) => p.zones.flatMap((z) => z.rows.map((r) => r.key)));
    expect(keysA).toEqual(keysB);
  });

  it("re-saving with a different placed-object id does NOT change the keys", () => {
    const a = generateManifestV2(
      [obj({ id: "first", assetName: "6ft Round Table", assetCategory: "table", groupId: "g1" })],
      ROOM, ACC,
    );
    const b = generateManifestV2(
      [obj({ id: "second-after-save", assetName: "6ft Round Table", assetCategory: "table", groupId: "g9" })],
      ROOM, ACC,
    );
    const keysA = a.phases.flatMap((p) => p.zones.flatMap((z) => z.rows.map((r) => r.key))).sort();
    const keysB = b.phases.flatMap((p) => p.zones.flatMap((z) => z.rows.map((r) => r.key))).sort();
    expect(keysA).toEqual(keysB);
  });
});

// ---------------------------------------------------------------------------
// Release audit hallkeeper-ops-3 / planner-qol E-13: every chair the planner
// placed is on the sheet once, at the right table, and the crew can read the
// tables' numbers and the dance floor's size.
// ---------------------------------------------------------------------------

/** Chairs the sheet asks for: "with N chairs" rows and the chairs listed as themselves. */
function chairsOnSheet(result: ReturnType<typeof generateManifestV2>): number {
  let total = 0;
  for (const phase of result.phases) for (const zone of phase.zones) for (const row of zone.rows) {
    if (row.isAccessory) continue;
    const seated = /^.* with (\d+) chairs?$/u.exec(row.name);
    if (seated?.[1] !== undefined) total += row.qty * Number(seated[1]);
    else if (row.category === "chair") total += row.qty;
  }
  return total;
}

describe("generateManifestV2 — chairs grouped with no table", () => {
  const rowOfChairs = Array.from({ length: 12 }, (_, seat) => obj({
    id: `c${String(seat).padStart(2, "0")}`, assetName: "Banquet Chair", assetCategory: "chair",
    groupId: "ceremony-row", positionX: -3 + seat * 0.5, positionZ: 0,
  }));

  it("keeps every chair on the sheet, listed as chairs", () => {
    const result = generateManifestV2(rowOfChairs, ROOM, ACC);
    const chairRows = result.phases.flatMap((p) => p.zones.flatMap((z) => z.rows))
      .filter((row) => row.name === "Banquet Chair" && !row.isAccessory);
    expect(chairRows.reduce((sum, row) => sum + row.qty, 0)).toBe(12);
    expect(chairsOnSheet(result)).toBe(12);
  });
});

describe("generateManifestV2 — two tables in one group", () => {
  const layout = [
    obj({ id: "t1", assetName: "6ft Round Table", assetCategory: "table", groupId: "g1", positionX: -2, positionZ: 0 }),
    obj({ id: "t2", assetName: "6ft Round Table", assetCategory: "table", groupId: "g1", positionX: 2, positionZ: 0 }),
    ...Array.from({ length: 4 }, (_, seat) => obj({ id: `a${String(seat)}`, assetName: "Banquet Chair", assetCategory: "chair", groupId: "g1", positionX: -2.9, positionZ: -0.6 + seat * 0.4 })),
    ...Array.from({ length: 6 }, (_, seat) => obj({ id: `b${String(seat)}`, assetName: "Banquet Chair", assetCategory: "chair", groupId: "g1", positionX: 2.9, positionZ: -1 + seat * 0.4 })),
  ];

  it("counts each table's own chairs, not the whole group's twice", () => {
    const result = generateManifestV2(layout, ROOM, ACC);
    const names = result.phases.flatMap((p) => p.zones.flatMap((z) => z.rows)).filter((row) => row.category === "table").map((row) => row.name).sort();
    expect(names).toEqual(["6ft Round Table with 4 chairs", "6ft Round Table with 6 chairs"]);
    expect(chairsOnSheet(result)).toBe(10);
  });
});

describe("generateManifestV2 — the sheet's chairs equal the chairs placed", () => {
  it("holds for 200 random layouts of tables, chairs and groups", () => {
    // A small seeded generator, so a failure names a layout that can be replayed.
    let seed = 20261026;
    const next = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    for (let layoutIndex = 0; layoutIndex < 200; layoutIndex += 1) {
      const objects: ManifestObjectV2[] = [];
      let chairs = 0;
      const groups = Math.floor(next() * 6);
      for (let group = 0; group < groups; group += 1) {
        const groupId = `g${String(group)}`;
        const tables = Math.floor(next() * 3);
        for (let table = 0; table < tables; table += 1) {
          objects.push(obj({ id: `${groupId}t${String(table)}`, assetName: "6ft Round Table", assetCategory: "table", groupId, positionX: next() * 18 - 9, positionZ: next() * 8 - 4 }));
        }
        const seats = Math.floor(next() * 12);
        for (let seat = 0; seat < seats; seat += 1) {
          objects.push(obj({ id: `${groupId}c${String(seat)}`, assetName: "Banquet Chair", assetCategory: "chair", groupId, positionX: next() * 18 - 9, positionZ: next() * 8 - 4 }));
          chairs += 1;
        }
      }
      const loose = Math.floor(next() * 5);
      for (let seat = 0; seat < loose; seat += 1) {
        objects.push(obj({ id: `loose${String(seat)}`, assetName: "Banquet Chair", assetCategory: "chair", positionX: next() * 18 - 9, positionZ: next() * 8 - 4 }));
        chairs += 1;
      }
      expect(chairsOnSheet(generateManifestV2(objects, ROOM, ACC)), `layout ${String(layoutIndex)}`).toBe(chairs);
    }
  });
});

describe("generateManifestV2 — a laid dance floor", () => {
  const panel = (i: number, j: number, groupId: string | null = "floor"): ManifestObjectV2 => obj({
    id: `p${String(i)}${String(j)}`, assetName: "Parquet Dance Floor Panel", assetCategory: "stage", groupId,
    positionX: 2 + i * 0.91, positionZ: -1 + j * 0.91, widthM: 0.91, depthM: 0.91, scale: 1,
  });
  const grid = (cols: number, rows: number): ManifestObjectV2[] =>
    Array.from({ length: cols }, (_, i) => Array.from({ length: rows }, (_, j) => panel(i, j))).flat();

  it("is one row of its panels, with the floor's size as it is built", () => {
    const rows = generateManifestV2(grid(6, 4), ROOM, ACC).phases.flatMap((p) => p.zones.flatMap((z) => z.rows));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: "Parquet Dance Floor Panel", qty: 24, labels: ["Laid as one floor, 6 × 4 panels, 5.46 × 3.64 m"] });
    expect(rows[0]?.positions).toHaveLength(24);
  });

  it("says only that it is one floor when the panels do not make a rectangle", () => {
    const rows = generateManifestV2(grid(6, 4).slice(1), ROOM, ACC).phases.flatMap((p) => p.zones.flatMap((z) => z.rows));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ qty: 23, labels: ["Laid as one floor"] });
  });

  it("leaves loose panels as they were", () => {
    const rows = generateManifestV2([panel(0, 0, null), panel(9, 0, null)], ROOM, ACC).phases.flatMap((p) => p.zones.flatMap((z) => z.rows));
    expect(rows.every((row) => row.labels === undefined)).toBe(true);
  });

  // Two floors of one size had the same words, said once: "50 panels, laid as one floor, 5 × 5 panels".
  describe("beside another", () => {
    /** A floor of 5 × 5 panels with its middle at `x`, on the room's middle line unless `z` says, turned as three.js turns it. */
    const floorAt = (x: number, groupId: string, z = 0, turn = 0): ManifestObjectV2[] => Array.from({ length: 25 }, (_, n) => {
      const [u, v] = [(n % 5 - 2) * 0.91, (Math.floor(n / 5) - 2) * 0.91];
      return obj({
        id: `${groupId}-${String(n)}`, assetName: "Parquet Dance Floor Panel", assetCategory: "stage", groupId, rotationY: turn, widthM: 0.91, depthM: 0.91, scale: 1,
        positionX: x + Math.cos(turn) * u + Math.sin(turn) * v, positionZ: z - Math.sin(turn) * u + Math.cos(turn) * v,
      });
    });
    const inOneGroup = (pieces: readonly ManifestObjectV2[]): ManifestObjectV2[] => pieces.map((piece) => ({ ...piece, groupId: "all" }));
    const rowsOf = (objects: readonly ManifestObjectV2[]) => generateManifestV2(objects, ROOM, ACC).phases.flatMap((p) => p.zones.flatMap((z) => z.rows.map((row) => ({ zone: z.zone, ...row }))));
    const FIRST = "Dance floor 1 of 2 (5 × 5 panels, 4.55 × 4.55 m)";
    const SECOND = "Dance floor 2 of 2 (5 × 5 panels, 4.55 × 4.55 m)";

    it("of the same size is two floors on the one row they share, under the key its ticks are stored by", () => {
      const rows = rowsOf([...floorAt(-2.5, "b"), ...floorAt(2.5, "a")]);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ zone: "Centre", qty: 50, key: manifestKey({ phase: "structure", zone: "Centre", name: "Parquet Dance Floor Panel", afterDepth: 0 }), labels: [FIRST, SECOND] });
      expect(formatTableLabels(rows[0]?.labels ?? [])).toBe(`${FIRST}, ${SECOND}`);
    });

    it("of the same size in another part of the room is told apart where a line gathers both", () => {
      const rows = rowsOf([...floorAt(8.2, "a"), ...floorAt(-1, "b")]);
      expect(rows.map((row) => [row.zone, row.qty, row.labels])).toEqual([["East wall", 25, [SECOND]], ["Centre", 25, [FIRST]]]);
      expect(formatTableLabels(rows.flatMap((row) => row.labels ?? []))).toBe(`${FIRST}, ${SECOND}`);
    });

    it("keeps its number however the pieces are listed", () => {
      const pieces = [...floorAt(-2.5, "b"), ...floorAt(2.5, "a").slice(1)];
      const words = [FIRST, "Dance floor 2 of 2 (24 panels)"];
      expect([...rowsOf(pieces)[0]?.labels ?? []].sort()).toEqual(words);
      expect([...rowsOf([...pieces].reverse())[0]?.labels ?? []].sort()).toEqual(words);
    });

    it("numbers the far floor first when one lies behind the other", () => {
      const inLine = [...floorAt(-0.9, "b", -2.4), ...floorAt(-0.9, "a", 2.4).slice(5)];
      for (const pieces of [inLine, [...inLine].reverse()]) {
        expect(rowsOf(pieces).flatMap((row) => row.labels ?? []).sort()).toEqual([FIRST, "Dance floor 2 of 2 (5 × 4 panels, 4.55 × 3.64 m)"]);
      }
    });

    // The planner's Group button joins whatever is selected; a hand lays what lies side against side.
    it("is still two when the planner put both in one group, whichever way they are turned", () => {
      const rows = rowsOf(inOneGroup([...floorAt(-4, "a"), ...floorAt(4, "b")]));
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ zone: "Centre", qty: 50, key: "structure|Centre|Parquet Dance Floor Panel|0", labels: [FIRST, SECOND] });
      const slanted = rowsOf(inOneGroup([...floorAt(-4, "a", 0, Math.PI / 6), ...floorAt(4, "b", 0, Math.PI / 6)]));
      expect(slanted.map((row) => row.labels)).toEqual([["Dance floor 1 of 2 (25 panels)", "Dance floor 2 of 2 (25 panels)"]]);
      const lectern = obj({ id: "lectern", assetName: "Lectern", assetCategory: "lectern", positionZ: 4 });
      const mixed = rowsOf(inOneGroup([...floorAt(-4, "a"), ...floorAt(4, "b"), lectern])).filter((row) => row.name !== "Lectern");
      expect(mixed.reduce((sum, row) => sum + row.qty, 0)).toBe(50);
      expect(formatTableLabels(mixed.flatMap((row) => row.labels ?? []))).toBe(`${FIRST}, ${SECOND}`);
    });

    it("is one floor with it when they lie side against side, in however many groups", () => {
      for (const pieces of [[...floorAt(-2.275, "a"), ...floorAt(2.275, "b")], [...floorAt(-2.33, "a"), ...floorAt(2.33, "b")]]) {
        expect(rowsOf(pieces).map((row) => [row.qty, row.labels])).toEqual([[50, ["Laid as one floor, 10 × 5 panels, 9.10 × 4.55 m"]]]);
      }
      expect(rowsOf([...floorAt(-2.275, "a", -2.275), ...floorAt(2.275, "b", 2.275)]).flatMap((row) => row.labels)).toEqual([FIRST, SECOND]);
    });

    it("tells a panel laid against a floor from one by itself", () => {
      const loose = (x: number): ManifestObjectV2 => obj({ id: "loose", assetName: "Parquet Dance Floor Panel", assetCategory: "stage", positionX: x, widthM: 0.91, depthM: 0.91, scale: 1 });
      const lineOf = (objects: readonly ManifestObjectV2[]) => rowsOf(objects).map((row) => [row.qty, formatTableLabels(row.labels ?? [])]);
      const FLOOR = "Laid as one floor, 5 × 5 panels, 4.55 × 4.55 m";
      expect(lineOf([...floorAt(0, "a"), loose(2.73)])).toEqual([[26, "Laid as one floor"]]);
      expect(lineOf([...floorAt(0, "a"), loose(3.8)])).toEqual([[26, `${FLOOR}, Other panels laid singly`]]);
      expect(lineOf(inOneGroup([...floorAt(0, "a"), loose(3.8)]))).toEqual([[26, `${FLOOR}, Other panels laid singly`]]);
      // The planner's own name for a panel stays.
      expect(lineOf([...floorAt(0, "a"), { ...loose(3.8), displayLabel: "Under the cake" }])).toEqual([[26, `${FLOOR}, Under the cake`]]);
    });
  });
});

describe("generateManifestV2 — the planner's table numbers", () => {
  it("carries each table's name on its row, and none on the linen", () => {
    const tables = [1, 2, 3].map((n) => obj({ id: `t${String(n)}`, assetName: "6ft Round Table", assetCategory: "table", positionX: 0, positionZ: 0, displayLabel: `Table ${String(n)}` }));
    const rows = generateManifestV2(tables, ROOM, ACC).phases.flatMap((p) => p.zones.flatMap((z) => z.rows));
    const tableRow = rows.find((row) => row.category === "table");
    expect(tableRow?.labels).toEqual(["Table 1", "Table 2", "Table 3"]);
    expect(rows.filter((row) => row.isAccessory).every((row) => row.labels === undefined)).toBe(true);
  });
});

// Staff chose white linen and the sheet ordered black: what the planner dresses
// a table with reached no line, and the rule for the cloth looked at nothing
// but the table's name.
describe("generateManifestV2: what its tables are dressed with", () => {
  const RULES: AccessoryMap = new Map(Object.entries(ACCESSORY_RULES));
  const WHITE = { clothed: true, clothStyle: "white" };
  const BLACK = { clothed: true, clothStyle: "black" };
  /** What the planner saves for "None", and for a table nobody has chosen anything for. */
  const NONE = { clothed: false, clothStyle: null, tableSetting: null, chairStyle: null, centerpiece: null };
  const table = (id: string, details: object, more: Partial<ManifestObjectV2> = {}): ManifestObjectV2 => {
    const piece = { assetName: "6ft Round Table", assetCategory: "table", ...more };
    return obj({ id, ...piece, dressing: pieceDressing(piece, details) });
  };
  const rowsOf = (objects: readonly ManifestObjectV2[], rules = RULES) => generateManifestV2(objects, ROOM, rules).phases.flatMap((p) => p.zones.flatMap((z) => z.rows));
  /** Every line as the crew reads it: how many of what, and what it is dressed with. */
  const read = (objects: readonly ManifestObjectV2[]) => rowsOf(objects).map((row) => [row.qty, row.name, ...dressingWords([row])]);

  it("orders a white cloth where white linen was chosen, and not the black one of the rule", () => {
    expect(read([table("t1", WHITE), table("t2", WHITE)])).toEqual([[2, "6ft Round Table", "White linen"], [2, "White linen (6ft Round Table)"]]);
    expect(read([table("p1", WHITE, { assetName: "Poseur Table" })])).toEqual([[1, "Poseur Table", "White linen"], [1, "White Poseur Table Linen"]]);
  });

  it("orders the cloth that was chosen for a table to which the rule gives none", () => {
    const trestle = { assetName: "6ft Trestle Table" };
    expect(read([table("t1", BLACK, trestle), table("t2", BLACK, trestle)])).toEqual([[2, "6ft Trestle Table", "Black linen"], [2, "Black linen (6ft Trestle Table)"]]);
    expect(read([table("t1", WHITE, trestle)])).toEqual([[1, "6ft Trestle Table", "White linen"], [1, "White linen (6ft Trestle Table)"]]);
    expect(read([table("t1", NONE, trestle)])).toEqual([[1, "6ft Trestle Table"]]);
    // Nor does it need the venue's list to name the table at all.
    expect(rowsOf([table("t1", WHITE, trestle)], new Map()).map((row) => row.name)).toEqual(["6ft Trestle Table", "White linen (6ft Trestle Table)"]);
    // A cloth of its own is in its name, and no other can be laid over it.
    expect(read([table("t1", WHITE, { assetName: "Trestle Table (White Cloth)" })])).toEqual([[1, "Trestle Table (White Cloth)"]]);
  });

  it("writes the cloth's line as the rule's own are written: with the table's note, and no place, name or dressing of its own", () => {
    const cloth = rowsOf([table("t1", WHITE, { notes: "To the floor", displayLabel: "Table 1" }), table("t2", WHITE, { notes: "To the floor" })]).find((row) => row.isAccessory);
    expect(cloth).toEqual({ key: "dress|Centre|White linen (6ft Round Table)|0", name: "White linen (6ft Round Table)", category: "decor", qty: 2, afterDepth: 0, isAccessory: true, notes: "To the floor", positions: [] });
  });

  it("gives a table one cloth, the one that was chosen, and all else that its rule names", () => {
    const decor = (name: string, afterDepth = 0): AccessoryRule => ({ name, category: "decor", quantityPerParent: 1, phase: "dress", afterDepth });
    const brought = (details: object, ...rules: readonly AccessoryRule[]): readonly string[] =>
      generateManifestV2([table("t1", details)], ROOM, new Map([["6ft Round Table", rules]])).phases.flatMap((p) => p.zones.flatMap((z) => z.rows)).filter((row) => row.isAccessory).map((row) => row.name);
    const both = [...(ACCESSORY_RULES["6ft Round Table"] ?? []), decor("White Round Table Linen"), decor("Table Number Stand", 1)];
    expect(brought(WHITE, ...both)).toEqual(["White Round Table Linen", "Table Number Stand"]);
    expect(brought(BLACK, ...both)).toEqual(["Black Round Table Linen", "Table Number Stand"]);
    expect(brought(NONE, ...both)).toEqual(["Black Round Table Linen", "White Round Table Linen", "Table Number Stand"]);
    // A cloth of another colour gives way to the one that was chosen, and so does a second one of the same.
    expect(brought(WHITE, decor("Ivory Tablecloth"), decor("Gold Runner", 1))).toEqual(["White linen (6ft Round Table)", "Gold Runner"]);
    expect(brought(NONE, decor("Ivory Tablecloth"))).toEqual(["Ivory Tablecloth"]);
    // As the live site's older list has it for a 6ft round table.
    const older = [decor("Ivory Tablecloth"), decor("Gold Organza Runner", 1), decor("Acrylic Table Number", 2), decor("Floral Centrepiece (low)", 2)];
    expect(brought(BLACK, ...older)).toEqual(["Black linen (6ft Round Table)", "Gold Organza Runner", "Acrylic Table Number", "Floral Centrepiece (low)"]);
    expect(brought(NONE, ...older)).toEqual(older.map((rule) => rule.name));
    expect(brought(WHITE, decor("White Round Table Linen"), decor("White Cloth"))).toEqual(["White Round Table Linen"]);
  });

  it("orders the black cloth once where black was chosen, and says so at the table", () => {
    expect(read([table("t1", BLACK)])).toEqual([[1, "6ft Round Table", "Black linen"], [1, "Black Round Table Linen"]]);
    expect(read([table("p1", BLACK, { assetName: "Poseur Table" })])).toEqual([[1, "Poseur Table", "Black linen"], [1, "Black Poseur Table Linen"]]);
  });

  it("leaves the rule as it was where nothing was chosen, and says nothing at the table", () => {
    const [round, cloth] = rowsOf([table("t1", NONE)]);
    expect([round?.name, cloth?.name, cloth?.qty]).toEqual(["6ft Round Table", "Black Round Table Linen", 1]);
    // Left out, not an empty list: the row is what it was before there was any dressing.
    for (const row of [round, cloth]) expect(Object.hasOwn(row ?? {}, "dressing")).toBe(false);
    expect(rowsOf([table("t1", NONE)])).toEqual(rowsOf([obj({ id: "t1", assetName: "6ft Round Table", assetCategory: "table" })]));
  });

  it("orders each table's own cloth, among tables on one line", () => {
    const names = (n: number) => ({ displayLabel: `Table ${String(n)}` });
    expect(read([table("t1", WHITE, names(1)), table("t2", BLACK, names(2)), table("t3", NONE, names(3)), table("t4", WHITE, names(4))])).toEqual([
      [4, "6ft Round Table", "White linen (Tables 1, 4)", "Black linen (Table 2)"], [2, "Black Round Table Linen"], [2, "White linen (6ft Round Table)"],
    ]);
  });

  it("counts every cloth in the totals, once for each table", () => {
    const { totals } = generateManifestV2([table("t1", WHITE), table("t2", BLACK), table("p1", WHITE, { assetName: "Poseur Table" }), table("t3", BLACK, { assetName: "6ft Trestle Table" })], ROOM, RULES);
    expect(totals.entries.filter((entry) => entry.category === "decor").map((entry) => [entry.name, entry.qty]).sort()).toEqual([
      ["Black Round Table Linen", 1], ["Black linen (6ft Trestle Table)", 1], ["White Poseur Table Linen", 1], ["White linen (6ft Round Table)", 1],
    ]);
  });

  it("says how many more there are where one of those meant has no name", () => {
    expect(read([table("t1", { ...NONE, centerpiece: "candelabra" }, { displayLabel: "Table 1" }), table("t2", { ...NONE, centerpiece: " candelabra " }), table("t3", NONE)]))
      .toEqual([[3, "6ft Round Table", "Centrepiece: candelabra (Table 1 and 1 more)"], [3, "Black Round Table Linen"]]);
  });

  // "Name table" in the planner opens with the piece's own name filled in, and saving it gives the table that name.
  it("counts a table among the unnamed where its name is only what the planner calls such a piece", () => {
    const head = { ...NONE, chairStyle: "gold chiavari" };
    const rounds = (displayLabel: string) => [table("t0", head, { displayLabel }), ...Array.from({ length: 9 }, (_, index) => table(`t${String(index + 1)}`, NONE))];
    for (const kept of ["6ft Round Table", " 6FT round table ", "6ft Trestle Table", "Poseur Table"]) {
      expect(read(rounds(kept))[0], kept).toEqual([10, "6ft Round Table", "Chairs: gold chiavari (1 of 10 tables)"]);
      // Its place on the line's own list of names is what it was: the hash of a plan without any dressing holds it.
      expect(rowsOf(rounds(kept))[0]?.labels, kept).toEqual([kept.trim()]);
    }
    // One that somebody typed tells its table from the others, also with the piece's name in it, or with that of a piece that is no table.
    for (const typed of ["Head table", "6ft Round Table 1", "Bar"]) expect(read(rounds(typed))[0]).toEqual([10, "6ft Round Table", `Chairs: gold chiavari (${typed})`]);
    // Among tables that have names it is one more.
    expect(read([table("t1", head, { displayLabel: "Table 1" }), table("t2", head, { displayLabel: "6ft Round Table" }), table("t3", NONE)])[0]).toEqual([3, "6ft Round Table", "Chairs: gold chiavari (Table 1 and 1 more)"]);
    // A piece of the hall's own that the list here does not know is called by its own name.
    const own = { assetName: "Craftsmen's Oval" };
    expect(read([table("t1", head, { ...own, displayLabel: "Craftsmen's Oval" }), table("t2", NONE, own)])[0]).toEqual([2, "Craftsmen's Oval", "Chairs: gold chiavari (1 of 2 tables)"]);
  });

  it("says a run of trestles in one group once, or which of them it is", () => {
    const run = (dressed: (index: number) => object) => [0, 1, 2, 3, 4].map((index) =>
      table(`t${String(index)}`, dressed(index), { assetName: "6ft Trestle Table", groupId: "top", positionX: (index - 2) * 1.83, ...(index === 2 ? { displayLabel: "Top table" } : {}) }));
    const said = (dressed: (index: number) => object) => dressingWords(rowsOf(run(dressed)).filter((row) => !row.isAccessory));
    expect(said(() => ({ ...WHITE, tableSetting: "dinner" }))).toEqual(["White linen", "Dinner place setting"]);
    // The planner's panel gives one trestle of a group its linen, and the plan shows it on that one.
    expect(said((index) => (index === 0 ? WHITE : NONE))).toEqual(["White linen (1 of 5 tables)"]);
    expect(said((index) => (index === 2 ? { ...NONE, centerpiece: "Low white florals" } : NONE))).toEqual(["Centrepiece: Low white florals (Top table)"]);
  });

  it("keeps a table's dressing out of its notes, and off the lines of its chairs and its cloth", () => {
    const rows = rowsOf([
      table("t1", { ...BLACK, chairStyle: "Chiavari gold", tableSetting: "dinner", serviceToken: "service-7" }, { groupId: "g1", notes: "Keep the aisle clear" }),
      obj({ id: "c1", assetName: "Chiavari Wedding Chair", assetCategory: "chair", groupId: "g1", positionZ: 1 }),
      obj({ id: "c2", assetName: "Chiavari Wedding Chair", assetCategory: "chair" }),
    ]);
    expect(rows.map((row) => [row.name, row.notes, dressingWords([row])])).toEqual([
      ["6ft Round Table with 1 chairs", "Keep the aisle clear", ["Black linen", "Place setting: plates, cutlery and glasses", "Chairs: Chiavari gold"]],
      ["Chiavari Wedding Chair", "", []],
      ["Black Round Table Linen", "Keep the aisle clear", []],
    ].sort((a, b) => String(a[0]).localeCompare(String(b[0]))).sort((a, b) => Number(a[0] === "Black Round Table Linen") - Number(b[0] === "Black Round Table Linen")));
  });

  it("gives the same rows whatever order the pieces come back in", () => {
    const pieces = [table("t1", WHITE, { displayLabel: "Table 1" }), table("t2", { ...BLACK, centerpiece: "Ivy" }, { displayLabel: "Table 2" }), table("t3", { ...WHITE, centerpiece: "Roses" }, { displayLabel: "Table 3" })];
    const dressing = (objects: readonly ManifestObjectV2[]) => rowsOf(objects).map((row) => row.dressing);
    expect(dressing([...pieces].reverse())).toEqual(dressing(pieces));
  });
});

describe("generateManifestV2 — two catalogue pieces of one name", () => {
  const cloth = (name: string): AccessoryRule => ({ name, category: "decor", quantityPerParent: 1, phase: "dress", afterDepth: 0 });
  const round = (id: string, assetDefinitionId: string): ManifestObjectV2 =>
    obj({ id, assetDefinitionId, assetName: "6ft Round Table", assetCategory: "table" });
  const rowsOf = (objects: readonly ManifestObjectV2[], accessories: AccessoryMap) =>
    generateManifestV2(objects, ROOM, accessories).phases.flatMap((p) => p.zones.flatMap((z) => z.rows));

  it("dresses two pieces of one name each by its own catalogue entry", () => {
    const rows = rowsOf([round("t1", "old-round"), round("t2", "new-round")], new Map([
      ["old-round", [cloth("Ivory Tablecloth")]],
      ["new-round", [cloth("Black Tablecloth")]],
    ]));
    expect(rows.filter((row) => row.isAccessory).map((row) => [row.name, row.qty])).toEqual([["Black Tablecloth", 1], ["Ivory Tablecloth", 1]]);
    // They still share one row, under the key its ticks are stored by.
    expect(rows.filter((row) => !row.isAccessory).map((row) => [row.key, row.qty])).toEqual([["furniture|Centre|6ft Round Table|0", 2]]);
  });

  it("brings nothing for a piece whose own entry has no dressing, though another of that name has", () => {
    const rows = rowsOf([round("t1", "new-round")], new Map([["6ft Round Table", [cloth("Ivory Tablecloth")]]]));
    expect(rows.map((row) => [row.name, row.isAccessory])).toEqual([["6ft Round Table", false]]);
  });
});
