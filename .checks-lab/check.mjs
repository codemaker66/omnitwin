// Which style rules does a change take away, and does any of them ever win on a real page?
//   node check.mjs <folder of kept pages> <built site before> <built site after> <folder for results> [--control <n>] [--minutes <n>]
// The kept pages come from recorder.js: the markup, the size and the style sheets, in their order, of every different page that the browser cases reach.
// For each page both versions of each style sheet stand in the document at once, one of them switched off. The elements that a rule names are read with the
// one, then with the other, in one breath: nothing else can have changed. That is done as the page was, at four widths, with less motion, in print, with
// forced colours, and with every element hovered, focused, pressed with the mouse, pressed with the keyboard, and all of it together.
// --control <n>: takes n rules that STAY out of a copy, chosen evenly, and says how many of those the check notices. It must notice most.
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { gunzipSync } from "node:zlib";
const web = createRequire(`${process.cwd()}/packages/web/package.json`), postcss = createRequire(createRequire(web.resolve("vite")).resolve("postcss"))("postcss"), { chromium } = web("@playwright/test");
const args = process.argv.slice(2), control = args.includes("--control") ? Number(args[args.indexOf("--control") + 1]) : 0, minutes = args.includes("--minutes") ? Number(args[args.indexOf("--minutes") + 1]) : 600;
const [corpus, beforeDir, afterDir, out] = args; mkdirSync(out, { recursive: true });
const plain = (f) => basename(f).replace(/-[A-Za-z0-9_-]{8}(\.css)$/u, "$1");
const read = (dir) => readdirSync(dir, { recursive: true }).map(String).filter((f) => f.endsWith(".css")).map((f) => ({ file: basename(f), name: plain(f), css: readFileSync(join(dir, f), "utf8") }));
const A = read(beforeDir), B = read(afterDir);
const split = (s) => { const parts = []; let depth = 0, at = ""; for (const c of s) { if (c === "(" || c === "[") depth += 1; if (c === ")" || c === "]") depth -= 1; if (c === "," && depth === 0) { parts.push(at.trim()); at = ""; } else at += c; } parts.push(at.trim()); return parts; };
/** Every declaration of a sheet, once for each selector of its list, with all that decides about it: the conditions round it, the selector, the property, the value. */
const declarations = (css) => { const all = []; postcss.parse(css).walkDecls((d) => { const around = []; let p = d.parent; const rule = p.type === "rule" ? p : null; for (p = p.parent; p && p.type !== "root"; p = p.parent) around.unshift(p.type === "atrule" ? `@${p.name} ${p.params}` : p.selector); for (const sel of rule ? split(rule.selector) : [`(@${d.parent.name} ${d.parent.params})`]) all.push({ d, sel, around, key: JSON.stringify([around, sel, d.prop, d.value, d.important === true]) }); }); return all; };
const counted = (list) => { const m = new Map(); for (const x of list) m.set(x.key, (m.get(x.key) ?? 0) + 1); return m; };
// The twin of each sheet: the same name and, where several share a name, the one with the most rules in common.
const twin = new Map(), taken = new Set();
for (const a of A) { const mine = counted(declarations(a.css)); const same = B.filter((b) => b.name === a.name && !taken.has(b.file)); let best = null, most = -1; for (const b of same) { let n = 0; const theirs = counted(declarations(b.css)); for (const [k, v] of mine) n += Math.min(v, theirs.get(k) ?? 0); if (n > most) { most = n; best = b; } } if (best) taken.add(best.file); twin.set(a.file, best); }
const lonely = [...A.filter((a) => twin.get(a.file) === null).map((a) => `only before: ${a.file} (${String(a.css.length)} signs)`), ...B.filter((b) => !taken.has(b.file)).map((b) => `only after: ${b.file} (${String(b.css.length)} signs)`)];
let gone = [], added = [];
const versions = new Map(); // file before -> the text it is compared with
if (control === 0) {
  for (const a of A) { const b = twin.get(a.file); if (b === null || a.css === b.css) continue; const x = declarations(a.css), y = declarations(b.css), left = counted(y); versions.set(a.file, b.css);
    // The LAST of equal ones is the one that is kept, as the cascade would have it; so the first ones count as gone.
    for (const one of [...x].reverse()) { const n = left.get(one.key) ?? 0; if (n > 0) left.set(one.key, n - 1); else gone.push({ file: a.file, ...one }); }
    const had = counted(x); for (const one of y) { const n = had.get(one.key) ?? 0; if (n > 0) had.set(one.key, n - 1); else added.push({ file: a.file, ...one }); } }
} else {
  const all = A.filter((a) => twin.get(a.file) !== null && twin.get(a.file).css !== a.css).flatMap((a) => { const root = postcss.parse(a.css); const rules = []; root.walkRules((r) => { if (r.parent.type !== "atrule" || !/keyframes/.test(r.parent.name)) rules.push(r); }); return rules.map((r, i) => ({ a, i })); });
  const step = Math.max(1, Math.floor(all.length / control)); const picked = all.filter((_, i) => i % step === Math.floor(step / 2)).slice(0, control);
  for (const a of new Set(picked.map((p) => p.a))) { const root = postcss.parse(a.css), rules = []; root.walkRules((r) => { if (r.parent.type !== "atrule" || !/keyframes/.test(r.parent.name)) rules.push(r); }); const mine = new Set(picked.filter((p) => p.a === a).map((p) => p.i)); 
    rules.forEach((r, i) => { if (!mine.has(i)) return; r.walkDecls((d) => { const around = []; for (let p = r.parent; p && p.type !== "root"; p = p.parent) around.unshift(p.type === "atrule" ? `@${p.name} ${p.params}` : p.selector); for (const sel of split(r.selector)) gone.push({ file: a.file, d: { prop: d.prop, value: d.value, important: d.important }, sel, around, key: "" }); }); r.remove(); }); versions.set(a.file, root.toString()); }
}
gone = gone.reverse();
// One entry for each selector of a rule that goes, with its properties together.
const STATES = /::?[a-zA-Z-]+(?:\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))?/gu, LIVE = /^:(hover|focus|focus-visible|focus-within|active|target|user-invalid|user-valid|autofill|-webkit-autofill)$/u;
const rules = new Map();
for (const g of gone) { const { sel } = g; const id = JSON.stringify([g.file, g.around, sel]); const r = rules.get(id) ?? { file: g.file, around: g.around, sel, props: [], n: rules.size }; r.props.push([g.d.prop, g.d.value, g.d.important === true]); rules.set(id, r); }
for (const r of rules.values()) {
  r.part = /::(?!deep)[a-zA-Z-]+(\([^)]*\))?/u.exec(r.sel)?.[0] ?? (/:(before|after)\b/u.exec(r.sel)?.[0] ?? "");
  // The elements a rule could ever name: its live states taken off, so that a hover rule is looked at on every button and not on the one under a mouse.
  r.base = r.sel.replace(STATES, (p) => (p.startsWith("::") || /^:(before|after)$/u.test(p) || LIVE.test(p) ? "" : p)).replace(/:(not|is|where)\(\s*\)/gu, "").replace(/([>+~\s]|^)(?=[>+~]|\s*$)/gu, (_, c) => (c.trim() === "" ? c : `${c}*`)).trim() || "*";
  r.pages = 0; r.elements = 0; r.passes = 0; r.differs = [];
}
const list = [...rules.values()];
console.log(`${String(A.length)} style sheets before, ${String(B.length)} after; ${String(versions.size)} differ; ${String(gone.length)} declarations in ${String(list.length)} selectors go, ${String(added.length)} are new`);
for (const l of lonely) console.log(l); for (const a of added.slice(0, 20)) console.log(`NEW in ${a.file}: ${a.key}`);
// A state on every element at once, with the weight that the state has: ":hover" becomes ":not(.never)".
const force = (css, which) => { let t = css; for (const [name, names] of [["hover", ["hover"]], ["focus", ["focus-visible", "focus-within", "focus"]], ["active", ["active"]]]) if (which === "all" || which === name || (which === "active" && name === "hover") || (which === "press" && name !== "hover")) for (const s of names) t = t.replace(new RegExp(`:${s}(?![a-zA-Z-])`, "gu"), ":not(.corpus-never)"); return t; };
const text = new Map(A.map((a) => [a.file, a.css])), unknown = new Set();
const browser = await chromium.launch(); const files = readdirSync(corpus).filter((f) => f.endsWith(".json.gz")).sort();
const done = new Set(); let used = 0, compares = 0; const errors = new Set(), began = Date.now();
const context = await browser.newContext({ deviceScaleFactor: 1, locale: "en-GB", timezoneId: "Europe/London", javaScriptEnabled: true }); const page = await context.newPage();
await page.route("**/*", (r) => (r.request().url().startsWith("data:") ? r.continue() : r.abort()));
let left = 0;
for (const f of files) {
  if (Date.now() - began > minutes * 60000) { left += 1; continue; }
  const p = JSON.parse(gunzipSync(readFileSync(join(corpus, f))).toString("utf8")); p.sheets = p.sheets.filter((s) => !s.off);
  const here = new Set(p.sheets.map((s) => s.file).filter(Boolean)); for (const s of here) if (!text.has(s)) unknown.add(s);
  const mine = list.filter((r) => here.has(r.file)); if (mine.length === 0) continue;
  const put = async (which) => { const parts = p.sheets.map((s, i) => { const a = s.file ? text.get(s.file) ?? "" : s.css; const b = s.file ? versions.get(s.file) : undefined; return { i, media: s.media, a: which ? force(a, which) : a, b: b === undefined ? null : which ? force(b, which) : b }; });
    await page.setContent("<!doctype html><html><head></head><body></body></html>"); await page.evaluate(({ html, parts: all }) => {
      const got = new DOMParser().parseFromString(html, "text/html"), root = document.documentElement; for (const a of root.getAttributeNames()) root.removeAttribute(a); for (const a of got.documentElement.attributes) try { root.setAttribute(a.name, a.value); } catch { /* a name that only the parser takes */ }
      document.head.replaceWith(document.importNode(got.head, true)); document.body.replaceWith(document.importNode(got.body, true));
      for (const s of all) for (const side of ["a", "b"]) { if (s[side] === null) continue; const el = document.createElement("style"); el.dataset.side = side; el.dataset.two = s.b === null ? "" : "two"; if (s.media) el.media = s.media; el.textContent = s[side]; document.head.append(el); }
      for (const d of document.querySelectorAll("[data-corpus-modal]")) try { d.removeAttribute("open"); d.showModal(); } catch { /* not a dialog any more */ } for (const d of document.querySelectorAll("[data-corpus-popover]")) try { d.showPopover(); } catch { /* the same */ }
      window.side = (which) => { for (const el of document.querySelectorAll('style[data-two="two"]')) el.sheet.disabled = el.dataset.side !== which; }; window.side("a");
    }, { html: p.html, parts }); };
  await page.setViewportSize({ width: Math.max(320, p.wide), height: Math.max(320, Math.min(p.tall, 2000)) }); await page.emulateMedia({ media: p.print ? "print" : "screen", reducedMotion: p.less ? "reduce" : "no-preference", colorScheme: p.dark ? "dark" : "light", forcedColors: "none" });
  await put("");
  // Only elements that no page before had for the same rule: by their own mark and all that stands above and before them.
  const hits = await page.evaluate((rs) => { const own = (el) => { let s = ""; for (let e = el; e; e = e.parentElement) { s += `/${e.localName}`; for (const a of e.getAttributeNames()) if (!/^(style|d|points|x|y|width|height|transform|href|src|value|title|alt|id|aria-label|aria-valuenow|aria-valuetext|datetime)$/.test(a)) s += `[${a}=${(e.getAttribute(a) ?? "").replace(/\d+/g, "#").slice(0, 160)}]`; if (e === el) s += e.previousElementSibling ? `~${e.previousElementSibling.localName}.${e.previousElementSibling.getAttribute("class") ?? ""}` : "^"; } let h = 5381; for (let i = 0; i < s.length; i += 1) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h; };
    return rs.map((r) => { try { return [...document.querySelectorAll(r.base)].map(own); } catch (e) { return String(e).slice(0, 200); } }); }, mine.map((r) => ({ base: r.base })));
  const now = []; mine.forEach((r, k) => { const h = hits[k]; if (typeof h === "string") { errors.add(`${r.sel}: ${h}`); return; } if (h.length === 0) return; r.pages += 1; r.elements = Math.max(r.elements, h.length); const fresh = h.map((x, i) => [x, i]).filter(([x]) => !done.has(`${String(r.n)}:${String(x)}:${String(p.wide)}`)); if (fresh.length === 0) return; for (const [x] of fresh) done.add(`${String(r.n)}:${String(x)}:${String(p.wide)}`); now.push({ r, at: [...new Set(fresh.map(([, i]) => i))].slice(0, 60) }); });
  if (now.length === 0) continue; used += 1;
  for (const which of ["", "hover", "focus", "active", "press", "all"]) {
    if (which !== "") await put(which);
    const passes = which === "" ? [{}, { width: 390, height: 844 }, { width: 768, height: 1024 }, { width: 1280, height: 800 }, { width: 1920, height: 1080 }, { reducedMotion: "reduce" }, { width: 390, height: 844, reducedMotion: "reduce" }, { media: "print" }, { media: "print", width: 390, height: 844 }, { forcedColors: "active" }, { colorScheme: "dark" }] : [{}, { width: 390, height: 844 }, { reducedMotion: "reduce" }];
    for (const v of passes) {
      await page.setViewportSize({ width: v.width ?? Math.max(320, p.wide), height: v.height ?? Math.max(320, Math.min(p.tall, 2000)) });
      await page.emulateMedia({ media: v.media ?? (p.print ? "print" : "screen"), reducedMotion: v.reducedMotion ?? (p.less ? "reduce" : "no-preference"), colorScheme: v.colorScheme ?? (p.dark ? "dark" : "light"), forcedColors: v.forcedColors ?? "none" });
      const found = await page.evaluate((todo) => {
        const probe = document.createElement("i"), cache = new Map();
        const longhands = (prop, value) => { const k = `${prop}:${value}`; let l = cache.get(k); if (l === undefined) { probe.removeAttribute("style"); probe.style.setProperty(prop, value); l = [...probe.style]; if (l.length === 0) l = [prop]; cache.set(k, l); } return l; };
        const rows = []; for (const t of todo) { const els = document.querySelectorAll(t.base); const names = [...new Set(t.props.flatMap(([a, b]) => longhands(a, b)))]; for (const i of t.at) if (els[i]) rows.push({ n: t.n, el: els[i], part: t.part, names }); }
        const take = () => rows.map((r) => { const s = getComputedStyle(r.el, r.part || null); return r.names.map((x) => s.getPropertyValue(x)); });
        window.side("a"); const a = take(); const old = new Set(document.getAnimations()); window.side("b"); take(); for (const x of document.getAnimations()) if (!old.has(x) && x instanceof CSSTransition) x.cancel(); const b = take(); window.side("a"); take(); for (const x of document.getAnimations()) if (!old.has(x) && x instanceof CSSTransition) x.cancel();
        const says = []; rows.forEach((r, i) => { r.names.forEach((x, k) => { if (a[i][k] !== b[i][k] && says.length < 400) { let where = ""; for (let e = r.el, d = 0; e && d < 4; e = e.parentElement, d += 1) where = `${e.localName}${e.getAttribute("class") ? `.${e.getAttribute("class").trim().split(/\s+/).join(".")}` : ""} ${where}`; says.push([r.n, x, a[i][k], b[i][k], where.trim(), r.el.getClientRects().length > 0]); } }); }); return { says, rows: rows.length };
      }, now.map(({ r, at }) => ({ n: r.n, base: r.base, part: r.part, props: r.props, at })));
      compares += found.rows; for (const { r } of now) r.passes += 1;
      for (const [k, prop, a, b, where, drawn] of found.says) { const r = list[k]; r.many = (r.many ?? 0) + 1; const says = `${drawn ? "DRAWN" : "not drawn"}  ${prop}: ${a} -> ${b}`; let kind = r.differs.find((d) => d.says === says); if (kind === undefined) { kind = { says, n: 0, drawn, modes: new Set(), first: `${f} ${p.where} on ${where}` }; r.differs.push(kind); } kind.n += 1; kind.modes.add(`${which || "itself"}${v.media ? " print" : ""}${v.forcedColors ? " forced colours" : ""}${v.width ? ` ${String(v.width)}` : ""}`); }
    }
  }
}
await browser.close();
const met = list.filter((r) => r.pages > 0), bad = list.filter((r) => r.differs.length > 0), never = list.filter((r) => r.pages === 0);
const lines = [`${String(files.length)} pages kept, ${String(used)} of them compared (${String(Math.round((Date.now() - began) / 1000))} s), ${String(compares)} readings of an element with and without`, `${String(list.length)} selectors go: ${String(met.length)} name an element on some page, ${String(never.length)} on none; ${String(bad.length)} give an element another value somewhere, ${String(bad.filter((r) => r.differs.some((d) => d.drawn)).length)} of them an element that is drawn`];
if (left > 0) lines.push(`NOT READ for want of time: ${String(left)} of the kept pages`);
if (unknown.size > 0) lines.push(`style sheets on the pages that the build does not hold: ${[...unknown].slice(0, 12).join(", ")}`);
for (const r of bad) { lines.push(`DIFFERENT ${r.file} ${r.around.join(" ")} ${r.sel} { ${r.props.map(([a, b, c]) => `${a}: ${b}${c ? " !important" : ""}`).join("; ")} } (${String(r.many)} readings)`); for (const d of r.differs.sort((x, y) => Number(y.drawn) - Number(x.drawn))) lines.push(`    ${d.says}  (${String(d.n)} times; ${[...d.modes].join(", ")}; first ${d.first})`); }
lines.push("", "on no page:"); for (const r of never) lines.push(`  ${plain(r.file)} ${r.around.join(" ")} ${r.sel}`);
lines.push("", "met, and no difference:"); for (const r of met.filter((x) => x.differs.length === 0)) lines.push(`  ${plain(r.file)} ${r.around.join(" ")} ${r.sel} (${String(r.pages)} pages, up to ${String(r.elements)} elements, ${String(r.passes)} passes)`);
for (const e of errors) lines.push(`could not be asked: ${e}`);
writeFileSync(join(out, control > 0 ? "control.txt" : "styles.txt"), `${lines.join("\n")}\n`); console.log(lines.slice(0, control > 0 ? 3 : 160).join("\n"));
if (control > 0) { const noticed = bad.length, all = met.length; console.log(`control: of ${String(all)} selectors of rules that stay and that some page uses, taken out on purpose, ${String(noticed)} are noticed`); process.exit(all > 0 && noticed / all >= 0.5 ? 0 : 1); }
// With --list the values are only told: whether anybody could SEE one of them is for drawn.mjs to say.
process.exit((bad.length === 0 || args.includes("--list")) && added.length === 0 && errors.size === 0 ? 0 : 1);
