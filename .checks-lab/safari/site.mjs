// The built site in a real browser, with one of its files breaking off on the first load. What does a visitor see, and what gets them out of it?
//
// Each case is a site of its own (its own port, so its own cache). The first time the browser asks for the case's file, the server breaks it:
// it stops half way, answers 503, or the line under it goes away or dies without a word. From then on every file comes whole. A small script in
// the page's head writes down what is on the screen and does what a visitor would: waits, presses the button the page offers, or reloads.
// The files carry the live site's own headers. Each case is played twice: with the site as it is, and with the mend in the page's head.
//
//   node site.mjs <built site> <name for the results> <seconds at the most> <first port> <folder with key.pem and cert.pem> [short]
//
// Open https://localhost:<first port>/hub in the browser under test. SHOT is the command that takes a picture; its last word is the file.
import { createSecureServer } from "node:http2";
import https from "node:https";
import net from "node:net";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { createHash } from "node:crypto";

const [site, name = "browser", most = "420", first = "24000", folder = ".", short] = process.argv.slice(2), CTL = Number(first);
const key = readFileSync(join(folder, "key.pem")), cert = readFileSync(join(folder, "cert.pem"));
const mend = readFileSync(new URL("mend.js", import.meta.url), "utf8");
const assets = readdirSync(join(site, "assets"));
const file = (like) => { const all = assets.filter((f) => like.test(f)); if (all.length !== 1) throw new Error(`${like}: ${all.length} files`); return "/assets/" + all[0]; };
const HOME = "#rooms-hero-name", ABOUT = { first: HOME, press: 'a[href="/fresh"]', open: "#fr-headline" };
const frontCss = /^RoomsHomePage-.*\.css$/;

// part: the file that breaks. how: stops (half way), 503, gone (no line for four seconds), dead (the line dies without a word).
// open: what shows that the page is there. press: a link pressed on the first load, once `first` is there. sound: what must be whole beside that.
const PLAYS = {
  "nothing breaks": { path: "/", how: "whole", open: HOME },
  "the first piece of every page (react-vendor) stops half way": { path: "/", part: file(/^react-vendor-.*\.js$/), how: "stops", open: HOME },
  "a piece of the front page stops half way": { path: "/", part: file(/^RoomsHomePage-.*\.js$/), how: "stops", open: HOME },
  "a page opened by a press: its piece stops half way": { path: "/", ...ABOUT, part: file(/^FreshPage-.*\.js$/), how: "stops" },
  "a page opened by a press while there is no line for four seconds": { path: "/", ...ABOUT, part: file(/^FreshPage-.*\.js$/), how: "gone" },
  "the planner: a piece of it stops half way": { path: "/plan?space=grand-hall", part: file(/^EditorPage-.*\.js$/), how: "stops", open: '[data-testid="planner-3d-shell"]' },
  "a piece of the front page is answered with 503 once": { path: "/", part: file(/^RoomsHomePage-.*\.js$/), how: "503", open: HOME },
  "the front page's own style sheet, asked for ahead, stops half way": { path: "/", part: file(frontCss), how: "stops", open: HOME, sound: "sheet" },
  "a style sheet that Vite asks for stops half way": { path: "/privacy", part: file(/^LegalPage-.*\.css$/), how: "stops", open: ".lg-title", sound: "sheet" },
  "the front photograph, asked for ahead, stops half way": { path: "/", part: /^\/images\/venue\/ladder\/grand-hall-room-\d+\.webp$/, how: "stops", open: HOME, sound: "photograph" },
  "the app's first script stops half way": { path: "/", part: readFileSync(join(site, "index.html"), "utf8").match(/<script type="module"[^>]* src="([^"]+)"/)[1], how: "stops", open: HOME },
  "the line dies under a piece of the front page": { path: "/", part: file(/^RoomsHomePage-.*\.js$/), how: "dead", open: HOME },
  "a piece of the front page stops half way, and the visitor waits 70 seconds": { path: "/", part: file(/^RoomsHomePage-.*\.js$/), how: "stops", open: HOME, wait: 70000, asItIsOnly: true },
};
const CASES = [];
for (const mended of [false, true]) for (const [play, c] of Object.entries(PLAYS)) {
  if (mended && c.asItIsOnly) continue;
  if (short && !/^nothing|^the first piece|^a piece of the front page stops half way$|press: its/.test(play)) continue;
  CASES.push({ ...c, mended, kind: `${mended ? "MENDED  " : "AS IT IS"} ${play}` });
}
const lines = [], start = Date.now(), now = () => Math.round((Date.now() - start) / 100) / 10;
const note = (i, who, what) => { lines.push({ t: now(), i, who, what }); console.log(`${String(now()).padStart(6)} ${String(i).padStart(2)} ${who}: ${what}`); };

// As vercel.json says it, read from the live site on 24 December 2026.
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".webp": "image/webp", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".woff2": "font/woff2", ".json": "application/json", ".webmanifest": "application/manifest+json", ".mp4": "video/mp4", ".webm": "video/webm" };
const keep = (path) => path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : /^\/(images|media|rooms|room-plans|demo)\//.test(path) ? "public, max-age=3600, stale-while-revalidate=604800" : "public, max-age=0, must-revalidate";

const watch = (i, n) => { const { open, first: f, press, sound, wait, part } = CASES[i]; return `(()=>{
const c=${JSON.stringify({ open, first: f, press, sound, wait: wait ?? 0, part: typeof part === "string" ? part : null })},n=${n},from=performance.now(),after=()=>Math.round(performance.now()-from)+" ms";
const at=what=>"https://localhost:${CTL}/"+what+"?"+new URLSearchParams({i:${i},n}),say=what=>fetch(at("say")+"&"+new URLSearchParams({what:what+" ["+after()+"]"}),{mode:"no-cors"}).catch(()=>{});
const next=()=>{over=true;location.replace("https://localhost:${CTL}/next?i=${i}")},text=e=>e.innerText.replace(/\\s+/g," ").trim().slice(0,170);
addEventListener("error",e=>{const t=e.target;if(t&&t.tagName)say("an error event on "+t.tagName.toLowerCase()+(t.rel?" rel="+t.rel:"")+" "+(t.href||t.currentSrc||t.src||"").split("/").pop())},true);
let over=false,last="",since=0,pressed=!(c.press&&n===1);
const whole=()=>{
 if(c.sound==="sheet"){const s=[...document.styleSheets].find(s=>s.href&&s.href.endsWith(c.part));try{return !!s&&s.cssRules.length>0}catch{return false}}
 if(c.sound==="photograph"){const p=[...document.images].find(p=>/grand-hall-room-/.test(p.currentSrc));return !!p&&p.complete&&p.naturalWidth>0}
 return true};
const state=()=>{
 if(!pressed)return document.querySelector(c.first)?"the first page is there":"";
 const alert=document.querySelector('[role=alert][data-testid^="error-boundary"]'),boot=document.getElementById("vv-bootstrap");
 if(alert)return "ON THE SCREEN: "+text(alert);
 if(boot&&/could not start/.test(boot.textContent))return "ON THE SCREEN: "+text(boot);
 if(document.querySelector(c.open))return whole()?"OPENED":"OPEN, but its "+c.sound+" is broken";
 return ""};
const act=async was=>{
 if(was==="the first page is there"){pressed=true;say("presses "+text(document.querySelector(c.press)));document.querySelector(c.press).click();return}
 if(was==="OPENED"){await say("files so far "+performance.getEntriesByType("resource").filter(f=>f.name.startsWith(location.origin)).length);next();return}
 await fetch(at("shot"),{mode:"no-cors"}).catch(()=>{});
 if(n>=5){await say("NEVER OPENED");next();return}
 if(c.wait&&n===2){say("waits "+c.wait/1000+" seconds");await new Promise(r=>setTimeout(r,c.wait))}
 const button=document.querySelector("[role=alert] button");
 if(button){await say("presses "+text(button));button.click()}else{await say("reloads the page by hand");location.reload()}};
const beat=setInterval(()=>{
 if(over){clearInterval(beat);return}
 const is=state();if(is!==last){last=is;since=performance.now();if(is)say(is);return}
 if(!is)return;
 const stood=performance.now()-since;
 if(stood>(is==="OPENED"?500:is==="the first page is there"?1200:${CASES[i].how === "gone" ? 5000 : 1800})){last="done";since=Infinity;if(is!=="the first page is there")clearInterval(beat);act(is)}
},100);
setTimeout(async()=>{if(!over){await say("GIVEN UP on this load after ${wait ? 95 : 45} s, on the screen: "+text(document.body));next()}},${wait ? 95000 : 45000});
})()`; };

const pages = CASES.map((c, i) => {
  const inner = CTL + 200 + i, outer = CTL + 100 + i, asked = new Map(); let loads = 0, broken = false, dead = false, gone = 0;
  const s = createSecureServer({ key, cert, allowHTTP1: true }, (q, r) => {
    const url = new URL(q.url, "https://x"), path = decodeURIComponent(url.pathname);
    r.on("error", () => {});
    if (path.includes("..")) { r.writeHead(400); r.end(); return; }
    let on = join(site, path);
    if (!extname(path) || !existsSync(on) || !statSync(on).isFile()) {
      if (extname(path)) { r.writeHead(404); r.end(); return; }
      const own = join(site, "route-documents", path.slice(1).replaceAll("/", "-") + ".html");
      on = existsSync(own) ? own : join(site, "index.html");
      if (q.method === "HEAD") { note(i, "server", `HEAD of the page ${path}`); r.writeHead(200, { "content-type": TYPES[".html"], "cache-control": keep("/") }); r.end(); return; }
      if (!/text\/html/.test(q.headers.accept ?? "")) { r.writeHead(404); r.end(); return; }
      loads++; note(i, "server", `load ${loads}, ${path}`); asked.clear();
      r.writeHead(200, { "content-type": TYPES[".html"], "cache-control": keep("/") });
      r.end(readFileSync(on, "utf8").replace("<head>", `<head>${c.mended ? `<script>${mend}</script>` : ""}<script>${watch(i, loads)}</script>`)); return;
    }
    const times = asked.get(q.method + path) ?? 0; asked.set(q.method + path, times + 1);
    const mine = c.part !== undefined && (typeof c.part === "string" ? path === c.part : c.part.test(path));
    if (mine || q.method !== "GET") note(i, "server", `${q.method} ${path.split("/").pop()} on load ${loads}`);
    const body = readFileSync(on), etag = `"${createHash("sha1").update(body).digest("hex").slice(0, 20)}"`;
    const h = { "content-type": TYPES[extname(path)] ?? "application/octet-stream", "cache-control": keep(path), etag, "access-control-allow-origin": "*" };
    if (q.method === "HEAD") { r.writeHead(200, h); r.end(); return; }
    if (mine && !broken && c.how !== "whole") {
      broken = true;
      if (c.how === "503") { r.writeHead(503, { "content-type": "text/plain" }); r.end("busy"); return; }
      if (c.how === "gone") { gone = Date.now() + 4000; note(i, "line", `gone for four seconds, ${open.size} connection(s) dropped`); for (const p of open) { p.a.destroy(); p.b.destroy(); } return; }
      r.writeHead(200, { ...h, "content-length": String(body.length) }); r.write(body.subarray(0, body.length >> 1));
      if (c.how === "stops") setTimeout(() => (r.stream ? r.stream.close(2) : q.socket.destroy()), 500);
      if (c.how === "dead") setTimeout(() => { dead = true; let k = 0; for (const p of open) if (!p.dead) { p.dead = true; k++; } note(i, "line", `${k} connection(s) dead from here`); }, 500);
      return;
    }
    if (q.headers["if-none-match"] === etag) { r.writeHead(304, h); r.end(); return; }
    r.writeHead(200, h); r.end(body);
  });
  s.on("sessionError", () => {}); s.on("error", (e) => note(i, "server", String(e))); s.listen(inner);
  const open = new Set();
  net.createServer((a) => {
    if (Date.now() < gone) { a.on("error", () => {}); a.destroy(); return; }
    const b = net.connect(inner, "localhost"), pair = { a, b, dead: false }; open.add(pair); if (dead) note(i, "line", "a new connection");
    a.on("data", (d) => { if (!pair.dead) b.write(d); }); b.on("data", (d) => { if (!pair.dead) a.write(d); });
    const end = () => { if (!pair.dead) { a.destroy(); b.destroy(); } open.delete(pair); };
    a.on("close", end); b.on("close", end); a.on("error", () => {}); b.on("error", () => {});
  }).listen(outer);
  return { outer };
});

let agent = "never came", done = false, at = 0; const shots = new Set();
const go = (r, i) => { at = i; r.writeHead(302, { location: i < pages.length ? `https://localhost:${pages[i].outer}${CASES[i].path}` : "/done", "cache-control": "no-store" }); r.end(); };
https.createServer({ key, cert }, (q, r) => {
  const u = new URL(q.url, "https://x"), i = Number(u.searchParams.get("i"));
  if (u.pathname === "/hub") { // The simulator sometimes opens an address twice: the second one is told to wait.
    if (agent !== "never came") { r.writeHead(200, { "content-type": "text/html" }); r.end("being played in another tab"); return; }
    agent = q.headers["user-agent"]; go(r, 0); return;
  }
  if (u.pathname === "/next") { go(r, Math.max(at, i + 1)); return; }
  if (u.pathname === "/say") note(i, "page", `load ${u.searchParams.get("n")}: ${u.searchParams.get("what")}`);
  if (u.pathname === "/shot" && !shots.has(i) && process.env.SHOT) {
    shots.add(i); const [cmd, ...rest] = process.env.SHOT.split(" ");
    spawnSync(cmd, [...rest, join(folder, `screen-${name}-${String(i).padStart(2, "0")}.png`)], { timeout: 8000 });
  }
  if (u.pathname === "/done") done = true;
  r.writeHead(200, { "cache-control": "no-store", "access-control-allow-origin": "*", "content-type": "text/html" }); r.end("ok");
}).listen(CTL);

console.log(`open https://localhost:${CTL}/hub, ${CASES.length} cases`);
while (!done && now() < Number(most) && !(agent === "never came" && now() > 150)) await new Promise((r) => setTimeout(r, 300));
console.log(`\nRESULTS ${name}\n${agent}\n${done ? "every case was played" : "STOPPED by the clock in case " + at}`);
const cases = {};
CASES.forEach(({ kind }, i) => {
  const mine = lines.filter((l) => l.i === i), zero = mine[0]?.t ?? 0, pick = (re) => mine.filter((l) => l.who === "page" && re.test(l.what));
  const opened = pick(/: OPENED/)[0]?.what.match(/load (\d+)/)?.[1], acts = pick(/: (presses (?!About)|reloads)/).length, files = pick(/files so far/)[0]?.what.match(/far (\d+)/)?.[1];
  const verdict = opened ? `opened at load ${opened}, ${acts} press(es) of the visitor` : mine.length ? "NEVER OPENED" : "not played";
  cases[kind] = { verdict, files: files ?? null, asked: mine.filter((l) => l.who === "server" && /^(GET|HEAD) /.test(l.what)).map((l) => l.what), lines: mine.map((l) => `${String(Math.round((l.t - zero) * 10) / 10).padStart(6)}  ${l.who}: ${l.what}`) };
  console.log(`== ${i} ${kind}: ${verdict}`);
});
CASES.forEach(({ kind }, i) => { console.log(`\n== ${i} ${kind}`); for (const l of cases[kind].lines) console.log("  " + l.slice(0, 260)); });
writeFileSync(join(folder, `results-${name}.json`), JSON.stringify({ name, agent, done, when: new Date().toISOString(), cases }, null, 1));
process.exit(0);
