// Does the browser keep the page for a quick Back, or load it again? The built site in a real browser that nobody drives.
//
// The visitor opens a page, looks at it for three seconds after it has loaded, goes to another site and presses Back after a second and a half. A
// kept page says so itself (pageshow, persisted); one that was not kept is asked for again, and Chrome and Edge then say why (notRestoredReasons).
// Three builds: the site as it was before T-1066, with it, and with it but deaf to "beforeunload", which tells whether listening for it is the cause.
//
//   node kept.mjs <site before> <site with the change> <name> <first port> <folder with key.pem and cert.pem>
// Open https://localhost:<first port>/hub in the browser under test.
import { createSecureServer } from "node:http2";
import https from "node:https";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join } from "node:path";

const [before, change, name, first, folder] = process.argv.slice(2), CTL = Number(first);
const key = readFileSync(join(folder, "key.pem")), cert = readFileSync(join(folder, "cert.pem"));
const ARMS = [["before", before, false], ["with the change", change, false], ["with it, deaf to beforeunload", change, true]];
const CASES = [1, 2].flatMap((round) => ["/", "/privacy", "/fresh"].flatMap((path) => ARMS.map(([arm, site, deaf]) => ({ round, path, arm, site, deaf }))));
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".webp": "image/webp", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".woff2": "font/woff2", ".json": "application/json", ".ico": "image/x-icon", ".avif": "image/avif", ".webmanifest": "application/manifest+json" };
const keep = (path) => path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : /^\/(images|media|rooms|room-plans|demo)\//.test(path) ? "public, max-age=3600, stale-while-revalidate=604800" : "public, max-age=0, must-revalidate";
const got = CASES.map(() => []), start = Date.now();
const note = (i, what) => { got[i]?.push(what); console.log(`${String(Math.round((Date.now() - start) / 100) / 10).padStart(6)} ${String(i).padStart(2)} ${what}`); };

// It adds no listener for leaving of its own: that is the very thing under test.
// It leaves only when its own word has been answered for a while: Firefox keeps no page with a request on its way.
const watch = (i, n) => `(()=>{const to="https://localhost:${CTL}/",say=what=>fetch(to+"say?"+new URLSearchParams({i:${i},what})).then(r=>r.text()).catch(()=>{}).then(()=>new Promise(ok=>setTimeout(ok,2000)));let gone=false;
addEventListener("pageshow",async e=>{
 if(e.persisted){await say("KEPT");location.href=to+"next?i=${i}";return}
 const nav=performance.getEntriesByType("navigation")[0];if(${n}>1||nav?.type==="back_forward"){const why=nav?.notRestoredReasons;await say("LOADED AGAIN"+(why?" because "+JSON.stringify({reasons:why.reasons,children:(why.children||[]).map(c=>c.reasons)}).slice(0,400):""));location.href=to+"next?i=${i}";return}
 setTimeout(async()=>{if(gone)return;gone=true;await say("on the screen: "+(document.querySelector("h1")?.textContent||document.body.innerText).trim().slice(0,60));location.href=to+"elsewhere?i=${i}"},3000)})})()`;

CASES.forEach((c, i) => {
  let loads = 0;
  const s = createSecureServer({ key, cert, allowHTTP1: true }, (q, r) => {
    r.on("error", () => {});
    const path = decodeURIComponent(new URL(q.url, "https://x").pathname);
    if (path.includes("..")) { r.writeHead(400); r.end(); return; }
    let on = join(c.site, path);
    if (!extname(path) || !existsSync(on) || !statSync(on).isFile()) {
      if (extname(path) || q.method !== "GET" || !/text\/html/.test(q.headers.accept ?? "")) { r.writeHead(404); r.end(); return; }
      const own = join(c.site, "route-documents", path.slice(1).replaceAll("/", "-") + ".html"); on = existsSync(own) ? own : join(c.site, "index.html");
      loads += 1; let page = readFileSync(on, "utf8"); if (c.deaf) page = page.replaceAll('"beforeunload"', '"never-sent"');
      r.writeHead(200, { "content-type": TYPES[".html"], "cache-control": keep("/") }); r.end(page.replace("<head>", `<head><script>${watch(i, loads)}</script>`)); return;
    }
    let body = readFileSync(on);
    if (c.deaf && extname(on) === ".js") { const text = body.toString("utf8"); if (/["`]beforeunload["`]/.test(text)) { note(i, `made deaf: ${path.split("/").pop()}`); body = Buffer.from(text.replace(/["`]beforeunload["`]/g, '"never-sent"')); } }
    r.writeHead(200, { "content-type": TYPES[extname(path)] ?? "application/octet-stream", "cache-control": keep(path), "access-control-allow-origin": "*" }); r.end(body);
  });
  s.on("sessionError", () => {}); s.listen(CTL + 100 + i);
});

let agent = "never came", done = false;
const go = (r, i) => { r.writeHead(302, { location: i >= CASES.length ? "/done" : `https://localhost:${CTL + 100 + i}${CASES[i].path}`, "cache-control": "no-store" }); r.end(); };
https.createServer({ key, cert }, (q, r) => {
  const u = new URL(q.url, "https://x"), i = Number(u.searchParams.get("i"));
  if (u.pathname === "/hub") { agent = q.headers["user-agent"]; go(r, 0); return; }
  if (u.pathname === "/next") { go(r, i + 1); return; }
  if (u.pathname === "/say") note(i, u.searchParams.get("what"));
  if (u.pathname === "/done") done = true;
  r.writeHead(200, { "cache-control": "no-store", "access-control-allow-origin": "*", "content-type": "text/html" });
  r.end(u.pathname === "/elsewhere" ? `<p>Another site</p><script>addEventListener("load",()=>setTimeout(()=>history.back(),1500));setTimeout(()=>{location.href="/next?i=${i}"},12000)</script>` : "ok");
}).listen(CTL);
while (!done && Date.now() - start < 480_000 && !(agent === "never came" && Date.now() - start > 120_000)) await new Promise((ok) => setTimeout(ok, 300));
console.log(`\nRESULTS ${name}\n${agent}\n${done ? "every case was played" : "STOPPED by the clock"}`);
CASES.forEach((c, i) => { console.log(`== ${c.path.padEnd(9)} round ${c.round} ${c.arm.padEnd(30)} ${got[i].filter((w) => /^(KEPT|LOADED)/.test(w)).join("; ") || `nothing said (${got[i].join("; ")})`}`); });
process.exit(0);
