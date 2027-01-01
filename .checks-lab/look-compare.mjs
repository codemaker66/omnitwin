// node look-compare.mjs <folder with after-1 after-2 before-1 before-2> <out folder>: compares the pictures and the lists of what was drawn,
// before against after, and each state against its own second run, so that what changes by itself is known.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { crc32, deflateSync, inflateSync } from "node:zlib";
const [root, out] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
/** An 8-bit RGB or RGBA picture as { w, h, d: RGB bytes }. */
function read(file) {
  const b = readFileSync(file); let at = 8, w = 0, h = 0, kind = 0; const parts = [];
  while (at < b.length) { const n = b.readUInt32BE(at), t = b.toString("latin1", at + 4, at + 8), body = b.subarray(at + 8, at + 8 + n); at += 12 + n;
    if (t === "IHDR") { w = body.readUInt32BE(0); h = body.readUInt32BE(4); if (body[8] !== 8 || body[12] !== 0) throw new Error("another kind of PNG"); kind = body[9]; } else if (t === "IDAT") parts.push(body); }
  const n = kind === 6 ? 4 : kind === 2 ? 3 : 0; if (n === 0) throw new Error(`colour type ${kind}`);
  const raw = inflateSync(Buffer.concat(parts)), row = w * n, px = Buffer.alloc(row * h);
  for (let y = 0; y < h; y += 1) { const f = raw[y * (row + 1)];
    for (let x = 0; x < row; x += 1) { const v = raw[y * (row + 1) + 1 + x], a = x >= n ? px[y * row + x - n] : 0, u = y > 0 ? px[(y - 1) * row + x] : 0, c = x >= n && y > 0 ? px[(y - 1) * row + x - n] : 0;
      let p = 0; if (f === 1) p = a; else if (f === 2) p = u; else if (f === 3) p = (a + u) >> 1; else if (f === 4) { const q = a + u - c, i = Math.abs(q - a), j = Math.abs(q - u), k = Math.abs(q - c); p = i <= j && i <= k ? a : j <= k ? u : c; }
      px[y * row + x] = (v + p) & 255; } }
  if (n === 3) return { w, h, d: px };
  const d = Buffer.alloc(w * h * 3); for (let i = 0; i < w * h; i += 1) { d[i * 3] = px[i * 4]; d[i * 3 + 1] = px[i * 4 + 1]; d[i * 3 + 2] = px[i * 4 + 2]; } return { w, h, d };
}
function write(file, w, h, d) { const raw = Buffer.alloc((w * 3 + 1) * h); for (let y = 0; y < h; y += 1) d.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3);
  const chunk = (t, body) => { const all = Buffer.concat([Buffer.from(t, "latin1"), body]), len = Buffer.alloc(4), sum = Buffer.alloc(4); len.writeUInt32BE(body.length); sum.writeUInt32BE(crc32(all) >>> 0); return Buffer.concat([len, all, sum]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))])); }
/** How far two pictures lie apart. */
function apart(a, b) { if (a === null || b === null) return null; if (a.w !== b.w || a.h !== b.h) return { size: `${a.w}x${a.h} against ${b.w}x${b.h}`, any: Infinity, seen: Infinity, most: 255, mean: 255 };
  let any = 0, seen = 0, most = 0, sum = 0, x0 = a.w, x1 = -1, y0 = a.h, y1 = -1; const pic = Buffer.alloc(a.d.length);
  for (let i = 0; i < a.d.length; i += 3) { const e = Math.max(Math.abs(a.d[i] - b.d[i]), Math.abs(a.d[i + 1] - b.d[i + 1]), Math.abs(a.d[i + 2] - b.d[i + 2])); if (e > 0) { any += 1; const at = i / 3, x = at % a.w, y = (at - x) / a.w; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } if (e > 12) seen += 1; if (e > most) most = e; sum += e; const v = Math.min(255, e * 8); pic[i] = pic[i + 1] = pic[i + 2] = v; }
  return { any, seen, most, mean: sum / (a.d.length / 3), pic, where: any === 0 ? '' : `, all of them in x ${x0} to ${x1}, y ${y0} to ${y1}` }; }
const words = (x) => x === null ? "no picture" : x.size !== undefined ? x.size : x.any === 0 ? "the same to the pixel" : `${x.any} px differ, ${x.seen} of them by more than 12, most ${x.most}, mean ${x.mean.toFixed(4)}${x.where ?? ''}`;
const load = (state, name) => { const f = join(root, state, `${name}.png`); return existsSync(f) ? read(f) : null; };
const said = (state, name) => { const f = join(root, state, `${name}.json`); return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : null; };
/** What only one of two lists holds, each line as often as it stands there. */
function lists(a, b) { if (!a?.drawn || !b?.drawn) return null; const n = new Map(); for (const l of a.drawn.list) n.set(l, (n.get(l) ?? 0) + 1); for (const l of b.drawn.list) n.set(l, (n.get(l) ?? 0) - 1);
  const onlyA = [], onlyB = []; for (const [l, k] of n) { for (let i = 0; i < k; i += 1) onlyA.push(l); for (let i = 0; i < -k; i += 1) onlyB.push(l); } return { onlyA, onlyB, all: a.drawn.list.length }; }
const says = (x) => x === null ? "no list" : x.onlyA.length + x.onlyB.length === 0 ? `the same ${x.all} things drawn` : `${x.onlyA.length} only before, ${x.onlyB.length} only after, of ${x.all}`;
const names = [...new Set(["after-1", "after-2", "before-1", "before-2"].flatMap((s) => existsSync(join(root, s)) ? readdirSync(join(root, s)).filter((f) => f.endsWith(".png")).map((f) => f.slice(0, -4)) : []))].sort();
const lines = []; let same = 0, sameList = 0, bad = 0, strict = 0;
for (const name of names) {
  const p = { a1: load("after-1", name), a2: load("after-2", name), b1: load("before-1", name), b2: load("before-2", name) }, f = { a1: said("after-1", name), a2: said("after-2", name), b1: said("before-1", name), b2: said("before-2", name) };
  const cross = [["1", apart(p.b1, p.a1)], ["2", apart(p.b2, p.a2)], ["1 against 2", apart(p.b1, p.a2)], ["2 against 1", apart(p.b2, p.a1)]].filter(([, x]) => x !== null).sort((x, y) => x[1].any - y[1].any);
  const best = cross[0]?.[1] ?? null, own = [apart(p.a1, p.a2), apart(p.b1, p.b2)];
  const l1 = lists(f.b1, f.a1), l2 = lists(f.b2, f.a2), ownList = [lists(f.a1, f.a2), lists(f.b1, f.b2)];
  const rest = Object.entries(f).filter(([, x]) => x !== null && x.rest === false).map(([k]) => k);
  const r = (x) => x?.drawn ? `${x.drawn.render.calls} calls ${x.drawn.render.triangles} triangles` : "none";
  const more = (x) => { if (x === null) return "missing"; const { rest: _r, drawn: _d, ...m } = x; return JSON.stringify(m); };
  if (best !== null && best.any === 0) same += 1; if (cross.length > 0 && cross.filter(([k]) => k === '1' || k === '2').every(([, x]) => x.any === 0)) strict += 1; if (l1 !== null && l1.onlyA.length + l1.onlyB.length === 0) sameList += 1; if (best === null) bad += 1;
  lines.push(`${name}\n  before against after: ${words(best)}\n  own noise: after ${words(own[0])}; before ${words(own[1])}\n  drawn, first runs: ${says(l1)}; second runs: ${says(l2)}; own noise: after ${says(ownList[0])}; before ${says(ownList[1])}\n  last frame: before ${r(f.b1)}, after ${r(f.a1)}${rest.length > 0 ? `; never at rest: ${rest.join(" ")}` : ""}${more(f.b1) === more(f.a1) ? "" : `\n  SAID: before ${more(f.b1).slice(0, 300)} | after ${more(f.a1).slice(0, 300)}`}`);
  for (const l of (l1?.onlyA ?? []).slice(0, 4)) lines.push(`    only before: ${l.slice(0, 330)}`); for (const l of (l1?.onlyB ?? []).slice(0, 4)) lines.push(`    only after:  ${l.slice(0, 330)}`);
  if (p.a1 !== null) copyFileSync(join(root, "after-1", `${name}.png`), join(out, `${name}.after.png`));
  if (p.b1 !== null && (best === null || best.any > 0)) copyFileSync(join(root, "before-1", `${name}.png`), join(out, `${name}.before.png`));
  const first = apart(p.b1, p.a1); if (first !== null && first.any > 0 && first.pic !== undefined) write(join(out, `${name}.difference.png`), p.a1.w, p.a1.h, first.pic);
}
const top = `${names.length} pictures: ${same} the same to the pixel before and after (the best of up to four pairs; ${strict} of them in every turn), ${names.length - same - bad} not, ${bad} without a pair; ${sameList} with the very same list of things drawn`;
writeFileSync(join(out, "compare.txt"), `${top}\n\n${lines.join("\n")}\n`); console.log(top); console.log(lines.join("\n").slice(0, 60_000));
process.exit(names.length > 0 && bad === 0 ? 0 : 1);
