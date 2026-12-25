// Made-up plans in the new planner's own format, made with its own modules (read, not changed).
//   dinner = round tables with their chairs; theatre = loose chairs, each a piece of its own.
//   dinner:22, dinner:195 and theatre:229 stand on the floor. dinner:195 and theatre:229 are the largest that the planner's own "Lay out" makes.
//   Larger ones cannot stand in this hall (21.1 x 10.6 m): the same places are used again in layers above each other, so that no two pieces touch and a move
//   meets the same checks as on the floor. They only show how the cost grows.
import { pathToFileURL } from "node:url";
export async function planner(studio) {
  const store = new Map(); globalThis.localStorage ??= { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => { store.set(k, String(v)); }, removeItem: (k) => { store.delete(k); } };
  const from = (f) => import(pathToFileURL(`${studio}/${f}`).href);
  const link = await from("plan-link.js"), rooms = await from("roomPlans.js"), rules = await from("placement.js"), group = await from("groupPlacement.js"), kinds = await from("tableService.js");
  const RADIUS = 1.83 / 2 + .05 + .41 / 2;
  const dinner = (tables, seats, candles) => {
    const base = rooms.generateRoom("banquet", 180).filter((p) => p.slug.startsWith("round-table")); const specs = [];
    for (let n = 0; n < tables; n += 1) {
      const spot = base[n % base.length]; const y = Math.floor(n / base.length) * 1.1;
      specs.push({ slug: "round-table-6ft-white", x: spot.x, y, z: spot.z, angle: 0, groupId: n + 1, clothed: true, clothStyle: "white", tableSetting: candles ? kinds.settingFor({ plates: true, cutlery: true, glasses: true, napkins: true, flowers: true, candles: true }) : null });
      for (let i = 0; i < seats; i += 1) { const a = Math.PI - 2 * Math.PI * i / seats; specs.push({ slug: "chiavari-chair", x: spot.x + Math.sin(a) * RADIUS, y, z: spot.z + Math.cos(a) * RADIUS, angle: a, groupId: n + 1 }); }
    }
    return specs;
  };
  const theatre = (pieces) => { const base = rooms.generateRoom("theatre", 224); const chairs = base.filter((p) => p.slug.includes("turini")); const specs = base.slice(0, pieces); let layer = 1; while (specs.length < pieces) { specs.push(...chairs.slice(0, pieces - specs.length).map((p) => ({ ...p, y: layer * 1.1 }))); layer += 1; } return specs; };
  const make = (name) => {
    const [kind, count, extra] = name.split(":"); const n = Number(count);
    const specs = kind === "theatre" ? theatre(n) : n === 195 ? rooms.generateRoom("banquet", 180, extra === "candles" ? "dinner" : null) : dinner(n / 11, 10, extra === "candles");
    if (n === 195 && extra === "candles") for (const p of specs) if (p.slug.startsWith("round-table")) p.tableSetting = "dinner";
    if (specs.length !== n) throw new Error(`${name}: ${specs.length} pieces`);
    const snapshot = link.snapshotFrom(specs); return { snapshot, layout: link.decode(snapshot) };
  };
  return { make, key: link.hallKey, link, rules, group };
}
if (process.argv[2] === "--try") {
  const p = await planner(process.argv[3]);
  for (const name of ["dinner:22", "dinner:195", "theatre:229", "dinner:253", "dinner:495", "theatre:495", "dinner:1001", "theatre:1001", "dinner:195:candles"]) {
    const { snapshot, layout } = p.make(name); let clash = 0; layout.forEach((item, i) => { if (p.rules.obstruction(layout, i, item)) clash += 1; });
    const free = []; layout.forEach((item, i) => { for (const [dx, dz] of [[.16, 0], [-.16, 0], [0, .16], [0, -.16]]) if (!p.rules.obstruction(layout, i, { ...item, x: item.x + dx, z: item.z + dz })) { free.push(i); break; } });
    const halves = {}; for (const [how, test] of Object.entries({ left: (q) => q.x < 0, right: (q) => q.x > 0, back: (q) => q.z < 0, front: (q) => q.z > 0 })) { const ids = layout.flatMap((q, i) => (test(q) ? [i] : [])); for (const [dx, dz] of [[.16, 0], [-.16, 0], [0, .16], [0, -.16]]) if (ids.length > 1 && !p.group.groupTransform(layout, ids, dx, dz).issue) (halves[how] ??= [ids.length]).push(`${dx},${dz}`); }
    const t0 = performance.now(); for (let k = 0; k < 5; k += 1) p.link.decode(snapshot); const t = (performance.now() - t0) / 5;
    console.log(name, "items", layout.length, "clashes", clash, "movable", free.length, "halves", JSON.stringify(halves), "stored", JSON.stringify(snapshot).length, "read once", t.toFixed(1), "ms (this PC, rough)");
  }
}
