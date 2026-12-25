// Prints SQL that gives a throwaway database the rooms and plans this part measures. Made up, but for the hall's own recorded outline.
import { pathToFileURL } from "node:url";
const TREE = process.env.TENX_TREE.replaceAll("\\", "/");
const { TRADES_HALL_ROOMS } = await import(pathToFileURL(`${TREE}/packages/types/dist/trades-hall-room-floors.js`).href);
const hall = TRADES_HALL_ROOMS[0];
const xs = hall.floorPlanOutline.map((p) => p.x), ys = hall.floorPlanOutline.map((p) => p.y);
const V = "7a000000-0000-4000-8000-000000000001";
const ROUND = "aec69e97-d577-5931-ba13-8258dbdd9050", CHAIR = "7f1fb7a2-5210-57b1-9108-11255c059520";
const HALL = "7a000000-0000-4000-8000-0000000000a1", BIG = "7a000000-0000-4000-8000-0000000000a2";
const q = (v) => `'${String(v).replaceAll("'", "''")}'`;
const size = (list) => (Math.max(...list) - Math.min(...list)).toFixed(2);
const big = [{ x: -22, y: -12 }, { x: 22, y: -12 }, { x: 22, y: 12 }, { x: -22, y: 12 }];
console.log(`UPDATE venues SET slug='trades-hall-glasgow', name='Trades Hall' WHERE id='${V}';`);
const room = (id, name, slug, w, l, h, outline, n) => console.log(`INSERT INTO spaces (id, venue_id, name, slug, width_m, length_m, height_m, floor_plan_outline, sort_order) VALUES ('${id}','${V}',${q(name)},${q(slug)},${w},${l},${h},${q(JSON.stringify(outline))}::json,${n});`);
room(HALL, hall.name, "grand-hall", size(xs), size(ys), 7, hall.floorPlanOutline, 10);
room(BIG, "Very Large Room", "very-large-room", 44, 24, 7, big, 11);
// Rounds of ten from the middle of the floor outwards. The first (middle) table and its chairs stand alone, so that one piece can be moved by itself.
function plan(id, space, rounds, cols, dx, rows, dz) {
  const spots = [];
  for (let c = 0; c < cols; c += 1) for (let r = 0; r < rows; r += 1) spots.push([(c - (cols - 1) / 2) * dx, (r - (rows - 1) / 2) * dz]);
  spots.sort((a, b) => Math.hypot(...a) - Math.hypot(...b) || a[0] - b[0] || a[1] - b[1]);
  if (spots.length < rounds) throw new Error("no room for the rounds");
  console.log(`INSERT INTO configurations (id, space_id, venue_id, user_id, name, layout_style, guest_count, is_public_preview) VALUES ('${id}','${space}','${V}',NULL,'Made-up plan','dinner-rounds',${rounds * 10},true);`);
  const rowsSql = []; let n = 0;
  const piece = (asset, x, z, turn, group) => { n += 1; rowsSql.push(`('${id.slice(0, 24)}${String(rounds * 1100000 + n).padStart(12, "0")}','${id}','${asset}',${x.toFixed(3)},0,${z.toFixed(3)},${turn.toFixed(5)},${n - 1},${q(JSON.stringify({ groupId: group, clothed: false }))}::jsonb,gen_random_uuid())`); };
  spots.slice(0, rounds).forEach(([x, z], i) => {
    const group = i === 0 ? null : `made-up-group-${i}`;
    piece(ROUND, x, z, 0, group);
    for (let s = 0; s < 10; s += 1) { const a = s * Math.PI / 5 - Math.PI / 2; piece(CHAIR, x + Math.cos(a) * 1.21, z + Math.sin(a) * 1.21, Math.PI / 2 - a, group); }
  });
  if (n > 0) console.log(`INSERT INTO placed_objects (id, configuration_id, asset_definition_id, position_x, position_y, position_z, rotation_y, sort_order, metadata, coordinate_write_token) VALUES\n${rowsSql.join(",\n")};`);
}
const id = (room, pieces) => `7b0000${room}-0000-4000-80${room}-${String(pieces).padStart(12, "0")}`;
// The hall's own floor holds 21 rounds of ten; the made-up large room 91.
for (const rounds of [0, 2, 21]) plan(id("a1", rounds * 11), HALL, rounds, 7, 2.95, 3, 3.2);
for (const rounds of [0, 2, 23, 45, 91]) plan(id("a2", rounds * 11), BIG, rounds, 13, 3.2, 7, 3.3);
console.log("ANALYZE placed_objects;");
