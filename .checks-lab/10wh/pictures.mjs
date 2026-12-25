// Fetches the public tour's own pictures once, for the views of our walk and their neighbours, so that no measuring go asks the public host for anything.
// node pictures.mjs <folder> <steps>
import fs from "node:fs"; import path from "node:path";
const [folder, steps] = process.argv.slice(2); const FROM = "https://twin.venviewer.com/trades-hall";
const get = async (name) => { for (let go = 0; go < 4; go += 1) { try { const r = await fetch(`${FROM}/${name}`); if (r.ok) { const file = path.join(folder, "trades-hall", name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, Buffer.from(await r.arrayBuffer())); return; } } catch { /* again */ } await new Promise((r) => setTimeout(r, 1000)); } throw new Error(`no ${name}`); };
await get("manifest.json"); const m = JSON.parse(fs.readFileSync(path.join(folder, "trades-hall", "manifest.json"), "utf8"));
const P = new Map(m.nodes.map((n) => [n.id, [n.pose.t[0], n.pose.t[2], -n.pose.t[1]]])); const adj = {}; for (const e of m.edges) { (adj[e.a] ??= []).push(e.b); (adj[e.b] ??= []).push(e.a); }
// The way ArrowUp takes from the opening view, by the tour's own rule (travel.ts).
const wide = Math.cos((85 * Math.PI) / 180); const way = [m.entryNodeId]; let yaw = (m.entryLook.yawDeg * Math.PI) / 180;
for (let k = 0; k < Number(steps); k += 1) { const at = way.at(-1), from = way.at(-2); let best = null, top = -Infinity; for (const id of adj[at]) { if (id === from) continue; const a = P.get(at), b = P.get(id); const v = [b[0] - a[0], (b[1] - a[1]) * 0.35, b[2] - a[2]]; const far = Math.hypot(...v); const al = (-Math.sin(yaw) * v[0] - Math.cos(yaw) * v[2]) / far; if (al < wide) continue; const s = al + 0.15 / Math.max(far, 1); if (s > top) { top = s; best = id; } } if (best === null) break; yaw = Math.atan2(-(P.get(best)[0] - P.get(at)[0]), -(P.get(best)[2] - P.get(at)[2])); way.push(best); }
const need = new Set(way.flatMap((id) => [id, ...adj[id]])); const files = [...need].flatMap((id) => [512, 4096].map((l) => `tiles/${id}/equirect_${l}.webp`)); files.push(m.mesh.path);
await Promise.all(Array.from({ length: 6 }, async () => { for (let f; (f = files.shift());) await get(f); }));
console.log(JSON.stringify({ way, views: need.size }));
