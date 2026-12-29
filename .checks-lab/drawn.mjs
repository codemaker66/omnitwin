// Is a page DRAWN the same without the rules that a change takes away?   (the second half of check.mjs: that one reads values, this one looks)
//   node drawn.mjs <folder of kept pages> <sheets before> <sheets after> <file for the results> [--part i/n] [--tabs n] [--self]
// Every kept page is laid out twice, with the sheets of before and of after, at its own size and at the sizes the check uses, on the screen and for print.
// Compared are: the place and size of every element that is drawn (and of every line of text), and the picture, dot by dot.
// A page may need a moment: a picture still being read, a section that keeps a stand-in height until it has been drawn once (content-visibility: auto).
// So where the two drawings differ, both sides are drawn again, in turn, until each looks like its own last drawing; only then are they compared. What never
// stands still is named, all of it, with what moved. Every section is laid out for real (content-visibility: visible), on both sides alike.
// --self: the control. Out of the sheets of before one rule that every page shows is taken; every page must then be called different.
import { createRequire } from "node:module";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { gunzipSync } from "node:zlib";
const need = createRequire(process.env.PLAYWRIGHT_FROM ?? `${process.cwd()}/packages/web/package.json`), { chromium } = need("@playwright/test");
const args = process.argv.slice(2), [corpus, beforeDir, afterDir, out] = args, self = args.includes("--self");
const tabs = args.includes("--tabs") ? Number(args[args.indexOf("--tabs") + 1]) : 1, minutes = args.includes("--minutes") ? Number(args[args.indexOf("--minutes") + 1]) : 600;
const [part, parts] = (args.includes("--part") ? args[args.indexOf("--part") + 1] : "0/1").split("/").map(Number);
const plain = (f) => basename(f).replace(/-[A-Za-z0-9_-]{8}(\.css)$/u, "$1");
const read = (dir) => readdirSync(dir, { recursive: true }).map(String).filter((f) => f.endsWith(".css")).map((f) => ({ file: basename(f), name: plain(f), css: readFileSync(join(dir, f), "utf8") }));
const A = read(beforeDir), B = read(afterDir), text = new Map(A.map((a) => [a.file, a.css])), versions = new Map(), taken = new Set();
const lines = (css) => new Set(css.split(/[;{}]/u).map((s) => s.trim()).filter(Boolean));
for (const a of A) { const mine = lines(a.css); let best = null, most = -1; for (const b of B.filter((x) => x.name === a.name && !taken.has(x.file))) { let n = 0; for (const l of lines(b.css)) if (mine.has(l)) n += 1; if (n > most) { most = n; best = b; } } if (best) { taken.add(best.file); if (best.css !== a.css) versions.set(a.file, best.css); } }
if (self) { versions.clear(); for (const a of A) versions.set(a.file, `${a.css}\nbody{padding-left:3px!important}`); }
const files = readdirSync(corpus).filter((f) => f.endsWith(".json.gz")).sort().filter((_, i) => i % parts === part);
const browser = await chromium.launch();
const still = "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important;content-visibility:visible!important}";
let looked = 0, passes = 0, skipped = 0, elements = 0, unread = 0, next = 0, waited = 0; const bad = [], began = Date.now(), shaky = [];
const worker = async () => {
 const context = await browser.newContext({ deviceScaleFactor: 1, locale: "en-GB", timezoneId: "Europe/London" }), page = await context.newPage();
 await page.route("**/*", (r) => (r.request().url().startsWith("data:") ? r.continue() : r.abort()));
 for (;;) { const f = files[next]; next += 1; if (f === undefined) break; if (Date.now() - began > minutes * 60000) { unread += 1; continue; }
  const p = JSON.parse(gunzipSync(readFileSync(join(corpus, f))).toString("utf8")); p.sheets = p.sheets.filter((s) => !s.off);
  if (!p.sheets.some((s) => versions.has(s.file))) { skipped += 1; continue; } looked += 1;
  const sheets = p.sheets.map((s) => ({ media: s.media, a: s.file ? text.get(s.file) ?? "" : s.css, b: versions.get(s.file) ?? null }));
  await page.setContent("<!doctype html><html><head></head><body></body></html>");
  await page.evaluate(({ html, sheets: all, still: quiet }) => {
    const got = new DOMParser().parseFromString(html, "text/html"), root = document.documentElement; for (const a of root.getAttributeNames()) root.removeAttribute(a); for (const a of got.documentElement.attributes) try { root.setAttribute(a.name, a.value); } catch { /* a name that only the parser takes */ }
    document.head.replaceWith(document.importNode(got.head, true)); document.body.replaceWith(document.importNode(got.body, true));
    for (const s of all) for (const side of ["a", "b"]) { if (s[side] === null) continue; const el = document.createElement("style"); el.dataset.side = side; el.dataset.two = s.b === null ? "" : "two"; if (s.media) el.media = s.media; el.textContent = s[side]; document.head.append(el); }
    const q = document.createElement("style"); q.textContent = quiet; document.head.append(q);
    for (const d of document.querySelectorAll("[data-corpus-modal]")) try { d.removeAttribute("open"); d.showModal(); } catch { /* not a dialog any more */ } for (const d of document.querySelectorAll("[data-corpus-popover]")) try { d.showPopover(); } catch { /* the same */ }
    window.side = (which) => { for (const el of document.querySelectorAll('style[data-two="two"]')) el.sheet.disabled = el.dataset.side !== which; };
    // Where everything stands that is drawn: elements with a box, and each line of each text.
    window.places = () => { const all = []; for (const e of document.querySelectorAll("body, body *")) { const r = e.getClientRects(); if (r.length === 0) continue; all.push(`${e.localName}.${(e.getAttribute("class") ?? "").slice(0, 60)} ${[...r].map((x) => [x.x, x.y, x.width, x.height].map((n) => n.toFixed(2)).join(",")).join(" ")}`); }
      const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) { if (!n.nodeValue.trim()) continue; const g = document.createRange(); g.selectNodeContents(n); const r = [...g.getClientRects()]; if (r.length > 0) all.push(`"${n.nodeValue.trim().slice(0, 30)}" ${r.map((x) => [x.x, x.y, x.width, x.height].map((k) => k.toFixed(2)).join(",")).join(" ")}`); } return all; };
  }, { html: p.html, sheets, still });
  const own = { width: Math.max(320, p.wide), height: Math.max(320, Math.min(p.tall, 2000)) };
  for (const v of [{}, { width: 390, height: 844 }, { width: 768, height: 1024 }, { width: 1280, height: 800 }, { width: 1920, height: 1080 }, { media: "print" }, { media: "print", width: 794, height: 1123 }, { forcedColors: "active" }]) {
    await page.setViewportSize({ width: v.width ?? own.width, height: v.height ?? own.height });
    await page.emulateMedia({ media: v.media ?? (p.print ? "print" : "screen"), reducedMotion: p.less ? "reduce" : "no-preference", colorScheme: p.dark ? "dark" : "light", forcedColors: v.forcedColors ?? "none" });
    const shot = async (which) => { const places = await page.evaluate((w) => { window.side(w); return window.places(); }, which); return { places, png: await page.screenshot({ animations: "disabled", caret: "hide", timeout: 60000 }) }; };
    const alike = (x, y) => x.png.equals(y.png) && x.places.join("\n") === y.places.join("\n");
    let a = await shot("a"), b = await shot("b"); passes += 1; elements += a.places.length;
    if (alike(a, b)) continue;
    // Not the same: does each side look like itself yet? In turn, up to eight rounds, with a little more time each round.
    let still = false; for (let round = 1; round <= 8 && !still; round += 1) { await page.waitForTimeout(40 * round); const a2 = await shot("a"), b2 = await shot("b"); still = alike(a, a2) && alike(b, b2); a = a2; b = b2; }
    waited += 1; if (still && alike(a, b)) continue;
    const moved = a.places.map((x, i) => [x, b.places[i]]).filter(([x, y]) => x !== y), same = a.png.equals(b.png);
    if (!still && moved.length === 0 && a.places.length === b.places.length) { shaky.push(`${f} ${p.where} ${JSON.stringify(v)}`); if (shaky.length <= 6) { writeFileSync(`${out}.moving.${f.slice(0, 5)}.${String(shaky.length)}.a.png`, a.png); writeFileSync(`${out}.moving.${f.slice(0, 5)}.${String(shaky.length)}.b.png`, b.png); } continue; }
    bad.push(`${f} ${p.where} ${JSON.stringify(v)}: ${String(moved.length)} places moved${same ? "" : ", the picture differs"}${moved[0] ? `; first: ${moved[0].join("  ->  ").slice(0, 400)}` : ""}`);
    if (!same && bad.length <= 12) { writeFileSync(`${out}.${f.slice(0, 5)}.${String(bad.length)}.a.png`, a.png); writeFileSync(`${out}.${f.slice(0, 5)}.${String(bad.length)}.b.png`, b.png); }
  }
 }
 await context.close();
};
await Promise.all(Array.from({ length: tabs }, worker)); await browser.close();
const says = [`${String(files.length)} kept pages: ${String(looked)} use a sheet that changes and were drawn both ways, ${String(skipped)} use none; ${String(passes)} drawings, ${String(elements)} places compared, ${String(Math.round((Date.now() - began) / 1000))} s`, `${String(bad.length)} drawings differ; ${String(waited)} needed a moment; ${String(shaky.length)} never held still, with every place the same${unread > 0 ? `; NOT READ for want of time: ${String(unread)}` : ""}`, ...bad.slice(0, 400), ...shaky.map((s) => `never still, places the same: ${s}`)];
writeFileSync(out, `${says.join("\n")}\n`); console.log(says.slice(0, 12).join("\n").slice(0, 3000));
process.exit(self ? (bad.length >= looked ? 0 : 1) : bad.length === 0 && unread === 0 ? 0 : 1);
