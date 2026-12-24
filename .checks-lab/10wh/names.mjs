// Reads a processor profile of the built site by the source's own names, with the maps the build kept.
import { createRequire } from "node:module";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
export function reader(tree, dist) {
  const store = join(tree, "node_modules/.pnpm");
  const home = readdirSync(store).find((n) => n.startsWith("@jridgewell+trace-mapping@"));
  const { TraceMap, originalPositionFor } = createRequire(join(store, home, "node_modules/@jridgewell/trace-mapping/package.json"))("@jridgewell/trace-mapping");
  const maps = new Map(); const lines = new Map();
  const mapOf = (file) => { if (!maps.has(file)) { const path = join(dist, "assets", `${file}.map`); maps.set(file, existsSync(path) ? new TraceMap(JSON.parse(readFileSync(path, "utf8"))) : null); } return maps.get(file); };
  const short = (source) => source.replace(/^.*node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?/u, "~").replace(/^(?:\.\.\/)+/u, "").replace(/^(?:packages\/web\/)?src\//u, "");
  const wordAt = (map, source, line, column) => {
    const at = map.sources.indexOf(source); const text = map.sourcesContent?.[at]; if (!text) return null;
    if (!lines.has(source)) lines.set(source, text.split("\n"));
    const all = lines.get(source); const row = all[line - 1] ?? "";
    // A function's place is its opening bracket: its name stands before it, on this line or the one above.
    const before = row.slice(0, column); const whole = `${all[line - 2] ?? ""} ${before}`;
    return /([\w$]+)\s*(?:<[^>]*>)?\s*[=:]?\s*(?:async\s*)?(?:function\s*)?$/u.exec(before)?.[1] ?? /([\w$]+)\s*(?:=|:)\s*(?:useCallback|useMemo|useEffect|memo|forwardRef)?\(?\s*(?:async\s*)?$/u.exec(whole)?.[1] ?? row.trim().slice(0, 60);
  };
  return (frame) => {
    const file = frame.url.split("/").pop();
    if (frame.url === "" || !file.endsWith(".js")) return { where: frame.functionName || "(engine)", what: "", own: false, kind: "engine" };
    const map = mapOf(file); if (!map) return { where: `${file} ${frame.functionName}`, what: "", own: false, kind: "unknown" };
    const at = originalPositionFor(map, { line: frame.lineNumber + 1, column: frame.columnNumber });
    if (at.source === null) return { where: `${file} ${frame.functionName}`, what: "", own: false, kind: "unknown" };
    const source = short(at.source); const lib = source.startsWith("~");
    const name = at.name ?? wordAt(map, at.source, at.line, at.column) ?? frame.functionName;
    return { where: `${source}:${at.line}`, what: name, own: !lib, kind: lib ? (/^~react-dom|^~scheduler/u.test(source) ? "react" : /^~three/u.test(source) ? "three" : /^~@react-three/u.test(source) ? "react-three" : /^~zustand/u.test(source) ? "zustand" : "library") : "ours" };
  };
}
/** Own time and time with everything it called, by function; milliseconds. */
export function weighProfile(profile, read) {
  const byId = new Map(profile.nodes.map((n) => [n.id, n])); const parent = new Map();
  for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  const self = new Map(); profile.samples.forEach((id, i) => { self.set(id, (self.get(id) ?? 0) + (profile.timeDeltas[i] ?? 0) / 1000); });
  const named = new Map(); const nameOf = (id) => { if (!named.has(id)) named.set(id, read(byId.get(id).callFrame)); return named.get(id); };
  const own = new Map(), whole = new Map(), kinds = {}; const add = (m, k, v) => m.set(k, (m.get(k) ?? 0) + v); let busy = 0;
  for (const [id, ms] of self) {
    const me = nameOf(id); const label = `${me.what} ${me.where}`.trim();
    if (["(idle)", "(program)", "(root)"].includes(me.where)) continue;
    busy += ms; kinds[me.kind] = (kinds[me.kind] ?? 0) + ms; add(own, label, ms);
    const seen = new Set(); for (let at = id; at !== undefined; at = parent.get(at)) { const it = nameOf(at); if (it.kind === "engine") continue; const l = `${it.what} ${it.where}`.trim(); if (!seen.has(l)) { seen.add(l); if (it.own) add(whole, l, ms); } }
  }
  const top = (m, n) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => [k, Math.round(v * 10) / 10]);
  return { busy: Math.round(busy), kinds: Object.fromEntries(Object.entries(kinds).map(([k, v]) => [k, Math.round(v)])), own: top(own, 45), whole: top(whole, 70) };
}
