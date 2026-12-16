// The module graph of the default branch against the change's: the files taken out are gone, and nothing else moved.
//   node .audit-lab/graph-compare.mjs <label before> <label after>
// Exit 0 only when the files no longer reached are exactly the panel's two, the files no longer present among the
// unreached are exactly the sixteen retired ones, nothing is newly reached and nothing is newly unreached.
import fs from "node:fs";
import path from "node:path";

const [before, after] = process.argv.slice(2);
const read = (label) => JSON.parse(fs.readFileSync(path.join(process.env.LAB_OUT, "graph", `${label}.json`), "utf8"));
const a = read(before);
const b = read(after);
const minus = (x, y) => { const s = new Set(y); return x.filter((p) => !s.has(p)).sort(); };
const RETIRED = [
  "src/components/BookmarkPanel.tsx",
  "src/components/CatalogueDrawer.tsx",
  "src/components/TimberFrame.tsx",
  "src/components/auth/UserMenu.css",
  "src/components/auth/UserMenu.tsx",
  "src/components/editor/cockpit/CockpitTopBar.css",
  "src/components/editor/cockpit/CockpitTopBar.tsx",
  "src/components/shared/StatusBadge.tsx",
  "src/lib/cockpit-phase-model.ts",
  "src/lib/cockpit-topbar-model.ts",
  "src/lib/egress.ts",
  "src/lib/layout-advisor.ts",
  "src/lib/layout-merge.ts",
  "src/lib/timber-frame.ts",
  "src/lib/wood-texture.ts",
  "src/url/resolve-loader.ts",
].sort();
const PANEL = ["src/components/editor/PlannerSpatialHud.tsx", "src/lib/layout-intelligence.ts"].sort();
const checks = [
  ["no longer reached", minus(a.reached, b.reached), PANEL],
  ["newly reached", minus(b.reached, a.reached), []],
  ["no longer among the unreached", minus(a.unreached, b.unreached), RETIRED],
  ["newly unreached", minus(b.unreached, a.unreached), []],
];
let bad = 0;
console.log(`${before}: ${String(a.sources)} sources, ${String(a.reached.length)} reached, ${String(a.unreached.length)} not reached`);
console.log(`${after}: ${String(b.sources)} sources, ${String(b.reached.length)} reached, ${String(b.unreached.length)} not reached`);
for (const [name, got, want] of checks) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) bad++;
  console.log(`${ok ? "as expected" : "NOT AS EXPECTED"}: ${name}: ${String(got.length)}${got.length ? `\n  ${got.join("\n  ")}` : ""}`);
  if (!ok) console.log(`  expected ${String(want.length)}${want.length ? `:\n  ${want.join("\n  ")}` : ""}`);
}
const kept = ["src/lib/glass-structure.ts", "src/components/rooms/RoomClipBox.tsx", "src/components/AdaptiveResolution.tsx", "src/hooks/use-hallkeeper-sheet.ts"];
for (const k of kept) console.log(`kept, still unreached on both: ${k}: ${String(a.unreached.includes(k) && b.unreached.includes(k))}`);
process.exit(bad === 0 ? 0 : 1);
