// cascade.mjs <web folder> <sheet> <other sheet>: could it matter which of two style sheets comes first? Read from their rules:
// of two that say the same of one element, the order decides only when both weigh the same. A sheet is a file, or "index.html#1" for
// the first <style> of the page. Two rules whose classes never stand on one element decide nothing together: a class that the code
// writes only in plain className="…" has no other companions than those written there. Exit 1 when the order could decide anything,
// with each pair that it could decide.
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
const [web, first, second] = process.argv.slice(2);
const postcss = createRequire(realpathSync(join(resolve(web), "node_modules/vite/package.json")))("postcss");
const text = (sheet) => {
  const [file, n] = sheet.split("#"); const t = readFileSync(join(web, file), "utf8"); if (n === undefined) return t;
  const own = [...t.replace(/<script\b[\s\S]*?<\/script>/g, "").matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)][Number(n) - 1]; if (own === undefined) throw new Error(`${sheet} is not there`); return own[1];
};
/** Ids, then classes with attributes and pseudo-classes, then types with pseudo-elements. */
function weight(selector) {
  const sum = [0, 0, 0]; let rest = selector;
  for (let m; (m = /:(not|is|has|where)\(((?:[^()]|\([^()]*\))*)\)/.exec(rest)) !== null;) {
    if (m[1] !== "where") { const most = m[2].split(",").map((s) => weight(s.trim())).sort((a, b) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2])[0]; most.forEach((v, i) => { sum[i] += v; }); }
    rest = rest.slice(0, m.index) + rest.slice(m.index + m[0].length);
  }
  const take = (re, i) => { rest = rest.replace(re, () => { sum[i] += 1; return " "; }); };
  take(/\[[^\]]*\]/g, 1); take(/::[\w-]+(?:\([^)]*\))?/g, 2); take(/#[\w-]+/g, 0); take(/\.[\w-]+/g, 1); take(/:[\w-]+(?:\([^)]*\))?/g, 1); take(/[a-zA-Z][\w-]*/g, 2);
  if (!/^[\s>+~*]*$/.test(rest)) throw new Error(`not understood: ${selector} (${rest})`); return sum;
}
/** What the element itself must be: its type, its id and the part of it that is drawn. */
function subject(selector) {
  const last = selector.replace(/\([^()]*\)/g, "").trim().split(/[\s>+~]+/).at(-1);
  return { type: /^[a-zA-Z][\w-]*/.exec(last)?.[0] ?? null, id: /#([\w-]+)/.exec(last)?.[1] ?? null, part: /::([\w-]+)/.exec(last)?.[1] ?? null, classes: [...last.matchAll(/\.([\w-]+)/g)].map((m) => m[1]) };
}
/** The app's own code, without its tests: where the classes are written. */
const code = (function all(folder) {
  return readdirSync(folder, { withFileTypes: true }).filter((e) => !/^__tests__$|\.test\./.test(e.name)).flatMap((e) => (e.isDirectory() ? all(join(folder, e.name)) : /\.tsx?$/.test(e.name) ? [readFileSync(join(folder, e.name), "utf8")] : []));
})(join(web, "src")).join("\n");
const known = new Map();
/** Every class that can stand beside this one, or null when the code does not say it plainly. */
function beside(cls) {
  if (!known.has(cls)) {
    const word = `(?<![\\w-])${cls}(?![\\w-])`; const plain = [...code.matchAll(new RegExp(`className="([^"]*${word}[^"]*)"`, "g"))];
    known.set(cls, plain.length > 0 && plain.length === [...code.matchAll(new RegExp(word, "g"))].length ? new Set(plain.flatMap((m) => m[1].split(/\s+/))) : null);
  }
  return known.get(cls);
}
const apartBy = (a, b) => a.classes.some((cls) => { const others = beside(cls); return others !== null && b.classes.some((other) => !others.has(other)); });
const never = (a, b) => (a.part !== b.part) || (a.type !== null && b.type !== null && a.type !== b.type) || (a.id !== null && b.id !== null && a.id !== b.id) || apartBy(a, b) || apartBy(b, a);
const SIDES = /^(top|right|bottom|left)$/;
/** Whether one property writes what the other does: the same, or a short form and one of its parts. Rather one too many than one too few. */
const touch = (a, b) => a === b || a === "all" || b === "all" || a.startsWith(`${b}-`) || b.startsWith(`${a}-`) || (a.startsWith("border") && b.startsWith("border"))
  || [a, b].every((p) => /^(font|line-height)/.test(p)) || [a, b].every((p) => /^(white-space|text-wrap)/.test(p)) || (a.startsWith("inset") && SIDES.test(b)) || (b.startsWith("inset") && SIDES.test(a));
function read(sheet) {
  const out = { rules: [], names: new Map(), own: new Set(), at: new Map() }; const name = (kind, value) => { out.names.set(kind, (out.names.get(kind) ?? new Set()).add(value)); };
  postcss.parse(text(sheet)).walk((node) => {
    if (node.type === "atrule") {
      out.at.set(node.name, (out.at.get(node.name) ?? 0) + 1);
      if (node.name === "font-face") node.walkDecls("font-family", (d) => name("font-face", d.value.replace(/["']/g, "")));
      else if (!["media", "supports"].includes(node.name)) name(node.name, node.params);
    }
    if (node.type !== "rule" || /keyframes$/.test(node.parent?.name ?? "")) return;
    const says = node.nodes.filter((d) => d.type === "decl"); for (const d of says) if (d.prop.startsWith("--")) out.own.add(d.prop);
    for (const selector of node.selectors) out.rules.push({ selector, weight: weight(selector), subject: subject(selector), says });
  });
  return out;
}
const a = read(first), b = read(second); const show = (l) => [...l].join(", ") || "none"; const say = (t) => console.log(`LAB order of ${first} and ${second}: ${t}`);
for (const [sheet, s] of [[first, a], [second, b]]) say(`${sheet}: ${s.rules.length} selectors; at-rules ${show([...s.at].map(([k, n]) => `${n} @${k}`))}; own properties ${show(s.own)}`);
let bad = 0;
const names = [...a.names].flatMap(([kind, set]) => [...set].filter((v) => b.names.get(kind)?.has(v)).map((v) => `@${kind} ${v}`)); const own = [...a.own].filter((p) => b.own.has(p));
if (names.length + own.length > 0) { bad = 1; } say(`names that both give: ${show(names)}; own properties that both set: ${show(own)}`);
// Cascade layers would be put in order by who names them first, and an @import or @namespace must stand first.
const placed = [...a.at.keys(), ...b.at.keys()].filter((k) => ["layer", "import", "namespace", "charset"].includes(k)); if (placed.length > 0) bad = 1; say(`at-rules that count their place: ${show(placed)}`);
let pairs = 0, weighed = 0, apart = 0; const open = [];
for (const x of a.rules) for (const y of b.rules) {
  const both = x.says.filter((d) => y.says.some((e) => touch(d.prop, e.prop) && Boolean(d.important) === Boolean(e.important))); if (both.length === 0) continue; pairs += 1;
  if (x.weight.join() !== y.weight.join()) { weighed += 1; continue; } if (never(x.subject, y.subject)) { apart += 1; continue; }
  open.push(`${x.selector} | ${y.selector} (${[...new Set(both.map((d) => d.prop))].join(", ")})`);
}
say(`${pairs} pairs of selectors write the same property: ${weighed} are decided by weight, ${apart} are never one element, ${open.length} would be decided by the order`);
for (const o of open) say(`  by the order: ${o}`); process.exit(bad === 1 || open.length > 0 ? 1 : 0);
