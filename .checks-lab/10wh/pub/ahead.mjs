// From one visit's list of files: a few lines that ask for the page's own code and styles at the very start, instead of one after the other. node ahead.mjs <visit json> <file to write>
import { readFileSync, writeFileSync } from "node:fs";
const [from, to] = process.argv.slice(2);
const row = JSON.parse(readFileSync(from, "utf8")).rows[0];
const modules = [], scripts = [], styles = [], hosts = new Set();
for (const f of row.files) {
  if (row.ready !== null && f.from > Math.max(row.ready, row.more ?? 0)) continue;
  const address = f.asked ?? f.url;
  const own = address.startsWith("/");
  if (!own) { const u = new URL(address); hosts.add(u.origin); if (f.type === "Script" && /@\d+\/dist\//u.test(u.pathname)) scripts.push(address); continue; }
  if (f.type === "Script" && !/sentry/u.test(address)) modules.push(address);
  if (f.type === "Stylesheet") styles.push(address);
}
writeFileSync(to, `(() => { if (window.top !== window || !location.protocol.startsWith("http")) return;
const add = (rel, href, as, cross = "") => { const l = document.createElement("link"); l.rel = rel; if (as) l.as = as; l.crossOrigin = cross; l.href = href; (document.head ?? document.documentElement).appendChild(l); };
const go = () => { for (const h of ${JSON.stringify([...hosts])}) add("preconnect", h, "", "anonymous"); for (const m of ${JSON.stringify(modules)}) add("modulepreload", m); for (const s of ${JSON.stringify(styles)}) add("preload", s, "style"); for (const s of ${JSON.stringify(scripts)}) add("preload", s, "script", "anonymous"); };
if (document.documentElement) go(); else new MutationObserver((_, o) => { if (document.documentElement) { o.disconnect(); go(); } }).observe(document, { childList: true }); })();`);
console.log(JSON.stringify({ modules: modules.length, styles: styles.length, scripts, hosts: [...hosts] }));
