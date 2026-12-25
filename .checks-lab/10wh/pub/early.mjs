// What would the wait be if nothing waited in a chain? Writes a script for the very start of the page: its own code and styles are asked for at once, and so is its question to the API, whose answer the page is given when it asks.
//   node early.mjs <visit json> <file to write> [code]      (code = the code only, not the question)
import { readFileSync, writeFileSync } from "node:fs";
const [from, to, only] = process.argv.slice(2);
const row = JSON.parse(readFileSync(from, "utf8")).rows[0];
const modules = [], styles = []; let question = null;
for (const f of row.files) {
  if (f.from > Math.max(row.ready ?? 0, row.more ?? 0)) continue;
  if (/\/\/api\./u.test(f.url)) { if (f.method === undefined && f.status === 200) question ??= f.url; continue; }
  if (!f.url.startsWith("/") || /sentry/u.test(f.url)) continue;
  if (f.type === "Script") modules.push(f.url);
  if (f.type === "Stylesheet") styles.push(f.url);
}
if (only !== undefined) question = null;
writeFileSync(to, `(() => { if (window.top !== window || !location.protocol.startsWith("http")) return;
const add = (rel, href, as) => { const l = document.createElement("link"); l.rel = rel; if (as) l.as = as; l.crossOrigin = ""; l.href = href; (document.head ?? document.documentElement).appendChild(l); };
const question = ${JSON.stringify(question)};
if (question !== null) { const real = window.fetch, early = real(question, { method: "GET", headers: {} }); early.catch(() => {}); let given = false;
  window.fetch = (what, how) => (!given && String(what) === question && (how?.method ?? "GET") === "GET") ? (given = true, early) : real(what, how); }
const go = () => { for (const m of ${JSON.stringify(modules)}) add("modulepreload", m); for (const s of ${JSON.stringify(styles)}) add("preload", s, "style"); };
if (document.documentElement) go(); else new MutationObserver((_, o) => { if (document.documentElement) { o.disconnect(); go(); } }).observe(document, { childList: true }); })();`);
console.log(JSON.stringify({ modules: modules.length, styles: styles.length, question: question !== null }));
