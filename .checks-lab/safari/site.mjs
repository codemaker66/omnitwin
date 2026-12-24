// The built site in a real browser, with one of its files breaking off on the first load. What does a visitor see, and what gets them out of it?
//
// Each case is a site of its own (its own port, so its own cache). The first time the browser asks for the case's file, the server breaks it:
// it stops half way, answers 503, does not come, or the line under it goes away or dies without a word. From then on every file comes whole. A
// small script in the page's head writes down what is on the screen and does what a visitor would: waits, presses the button the page offers,
// reloads, goes elsewhere or presses Stop. The files carry the live site's own headers. Each case is played on two builds: the site as it is,
// and the site as the branch builds it.
//
//   node site.mjs <site as it is> <site of the branch> <name> <seconds at the most> <first port> <folder with key.pem and cert.pem> [others|iphone]
//
// Open https://localhost:<first port>/hub in the browser under test. SHOT is the command that takes a picture; its last word is the file.
import { createSecureServer } from "node:http2";
import https from "node:https";
import net from "node:net";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { createHash } from "node:crypto";

const [asItIs, branch, name = "browser", most = "420", first = "24000", folder = ".", where] = process.argv.slice(2), CTL = Number(first);
const key = readFileSync(join(folder, "key.pem")), cert = readFileSync(join(folder, "cert.pem"));
// The planner's page is there, or it says itself that its server (which this lab has not) did not answer.
const PLANNER = '[data-testid="planner-3d-shell"], .vv-state-panel h1';
const HOME = "#rooms-hero-name", ABOUT = { first: HOME, press: 'a[href="/fresh"]', open: "#fr-headline" }, LEGAL = ".lg-title";

// part: the file that breaks. how: stops (half way), 503, gone (no line for four seconds), dead (the line dies without a word), held (it does
// not come at all, for 25 seconds). open: what shows that the page is there. press: a link pressed on the first load, once `first` is there.
// leave: on the first load the visitor goes to another address (slow: that page takes 1.5 seconds to come), or presses Stop.
// lost: the page they left must not take them back. sound: what must be whole beside `open`.
const plays = (site) => {
  const assets = readdirSync(join(site, "assets"));
  const file = (like) => { const all = assets.filter((f) => like.test(f)); if (all.length !== 1) throw new Error(`${site} ${like}: ${all.length} files`); return "/assets/" + all[0]; };
  const start = readFileSync(join(site, "index.html"), "utf8").match(/<script type="module"[^>]* src="([^"]+)"/)[1], vendor = file(/^react-vendor-.*\.js$/);
  const home = file(/^RoomsHomePage-.*\.js$/), about = file(/^FreshPage-.*\.js$/), planner = file(/^EditorPage-.*\.js$/);
  return {
    "nothing breaks": { path: "/", how: "whole", open: HOME },
    "a page opened by a press, its piece stops half way": { path: "/", ...ABOUT, part: about, how: "stops" },
    "the first piece of every page (react-vendor) stops half way": { path: "/", part: vendor, how: "stops", open: HOME },
    "the app's first script stops half way": { path: "/", part: start, how: "stops", open: HOME },
    "a page opened by a press while there is no line for four seconds": { path: "/", ...ABOUT, part: about, how: "gone" },
    "the first piece while there is no line for four seconds": { path: "/", part: vendor, how: "gone", open: HOME },
    "the first piece of the planner's page stops half way": { path: "/plan?space=grand-hall", part: vendor, how: "stops", open: PLANNER },
    "the first piece stops half way twice within the minute": { path: "/", part: vendor, how: "stops", times: 2, open: HOME },
    "the visitor goes elsewhere while the first script is on its way": { path: "/", part: start, how: "held", leave: "/privacy", at: 1000, open: LEGAL, lost: true },
    "the visitor goes elsewhere while a page's own style sheet is on its way": { path: "/", first: HOME, press: 'a[href="/login"]', part: file(/^AuthPage-.*\.css$/), how: "held", leave: "/privacy", at: 700, open: LEGAL, lost: true },
    "the visitor presses Stop while the first script is on its way": { path: "/", part: start, how: "held", leave: "stop", at: 1000, open: HOME },
    "a piece of the front page stops half way": { path: "/", part: home, how: "stops", open: HOME },
    "a piece of the front page is answered with 503 once": { path: "/", part: home, how: "503", open: HOME },
    "the planner, a piece of it stops half way": { path: "/plan?space=grand-hall", part: planner, how: "stops", open: PLANNER },
    "the front page's own style sheet, asked for ahead, stops half way": { path: "/", part: file(/^RoomsHomePage-.*\.css$/), how: "stops", open: HOME, sound: "sheet" },
    "a style sheet that Vite asks for stops half way": { path: "/privacy", part: file(/^LegalPage-.*\.css$/), how: "stops", open: LEGAL, sound: "sheet" },
    "the front photograph, asked for ahead, stops half way": { path: "/", part: /^\/images\/venue\/ladder\/grand-hall-room-\d+\.webp$/, how: "stops", open: HOME, sound: "photograph" },
    "the line dies under the first piece": { path: "/", part: vendor, how: "dead", open: HOME, notOn: ["iphone", "others"] },
  };
};
const both = [[asItIs, "AS IT IS"], [branch, "BRANCH  "]].map(([site, arm]) => ({ site, arm, plays: plays(site) }));
const CASES = Object.keys(both[0].plays).flatMap((play) => both.map(({ site, arm, plays: p }) => ({ ...p[play], site, kind: `${arm} ${play}` })))
  .filter((c) => !c.notOn?.includes(where) && !(where === "others" && /503|photograph|style sheet that Vite|style sheet, asked|a piece of it/.test(c.kind)));
const lines = [], start = Date.now(), now = () => Math.round((Date.now() - start) / 100) / 10;
const note = (i, who, what) => { lines.push({ t: now(), i, who, what }); console.log(`${String(now()).padStart(6)} ${String(i).padStart(2)} ${who}: ${what}`); };

// As vercel.json says it, read from the live site on 24 December 2026.
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".webp": "image/webp", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".woff2": "font/woff2", ".json": "application/json", ".webmanifest": "application/manifest+json", ".mp4": "video/mp4", ".webm": "video/webm" };
const keep = (path) => path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : /^\/(images|media|rooms|room-plans|demo)\//.test(path) ? "public, max-age=3600, stale-while-revalidate=604800" : "public, max-age=0, must-revalidate";

const watch = (i, n) => { const { open, first: f, press, sound, part, leave, at: when, lost } = CASES[i]; return `(()=>{
const c=${JSON.stringify({ open, first: f, press, sound, leave: leave ?? null, at: when ?? 0, lost: lost ?? false, part: typeof part === "string" ? part : null })},n=${n},from=performance.now(),after=()=>Math.round(performance.now()-from)+" ms";
const at=what=>"https://localhost:${CTL}/"+what+"?"+new URLSearchParams({i:${i},n}),say=what=>fetch(at("say")+"&"+new URLSearchParams({what:what+" ["+after()+"]"}),{mode:"no-cors"}).catch(()=>{});
const next=()=>{over=true;location.replace("https://localhost:${CTL}/next?i=${i}")},text=e=>e.innerText.replace(/\\s+/g," ").trim().slice(0,170);
addEventListener("error",e=>{const t=e.target;if(t&&t.tagName)say("an error event on "+t.tagName.toLowerCase()+(t.rel?" rel="+t.rel:"")+" "+(t.href||t.currentSrc||t.src||"").split("/").pop())},true);
let over=false,last="",since=0,pressed=!(c.press&&n===1),broke=false;
const go=()=>{if(c.leave==="stop"){say("presses Stop");stop()}else{say("goes to "+c.leave);location.href=c.leave}};
if(c.leave&&n===1&&!c.press)setTimeout(go,c.at);
addEventListener("error",e=>{if(e.target instanceof HTMLScriptElement)broke=true},true);
if(c.leave==="stop"&&n===1)setTimeout(()=>{broke=true},c.at+1500);
const whole=()=>{
 if(c.sound==="sheet"){const s=[...document.styleSheets].find(s=>s.href&&s.href.endsWith(c.part));try{return !!s&&s.cssRules.length>0}catch{return false}}
 if(c.sound==="photograph"){const p=[...document.images].find(p=>/grand-hall-room-/.test(p.currentSrc));return !!p&&p.complete&&p.naturalWidth>0}
 return true};
const state=()=>{
 if(!pressed)return document.querySelector(c.first)?"the first page is there":"";
 const alert=document.querySelector('[role=alert][data-testid^="error-boundary"]'),boot=document.getElementById("vv-bootstrap");
 if(alert)return "ON THE SCREEN: "+text(alert);
 if(boot&&boot.querySelector("[role=alert]"))return "ON THE SCREEN: "+text(boot);
 if(boot&&broke)return "STILL ON THE SCREEN: "+text(boot);
 if(c.lost&&n>1&&location.pathname!==c.leave)return "TAKEN BACK to the page they had left";
 if(document.querySelector(c.open))return whole()?"OPENED":"OPEN, but its "+c.sound+" is broken";
 return ""};
const act=async was=>{
 if(was==="the first page is there"){pressed=true;say("presses "+text(document.querySelector(c.press)));document.querySelector(c.press).click();if(c.leave)setTimeout(go,c.at);return}
 if(was==="OPENED"||was.startsWith("TAKEN")){await say("files so far "+performance.getEntriesByType("resource").filter(f=>f.name.startsWith(location.origin)).length);next();return}
 await fetch(at("shot"),{mode:"no-cors"}).catch(()=>{});
 if(n>=5){await say("NEVER OPENED");next();return}
 const button=document.querySelector("[role=alert] button");
 if(button){await say("presses "+text(button));button.click()}else{await say("reloads the page by hand");location.reload()}};
const beat=setInterval(()=>{
 if(over){clearInterval(beat);return}
 const is=state();if(is!==last){last=is;since=performance.now();if(is)say(is);return}
 if(!is)return;
 const stood=performance.now()-since;
 if(stood>(is==="OPENED"?500:is==="the first page is there"?1200:is.startsWith("STILL")?6000:${CASES[i].how === "gone" ? 5000 : 1800})){last="done";since=Infinity;if(is!=="the first page is there")clearInterval(beat);act(is)}
},100);
setTimeout(async()=>{if(!over){await say("GIVEN UP on this load after 60 s, on the screen: "+text(document.body));next()}},60000);
})()`; };

const pages = CASES.map((c, i) => {
  const inner = CTL + 200 + i, outer = CTL + 100 + i, asked = new Map(); let loads = 0, broken = 0, dead = false, gone = 0; const count = {};
  const s = createSecureServer({ key, cert, allowHTTP1: true }, (q, r) => {
    const url = new URL(q.url, "https://x"), path = decodeURIComponent(url.pathname);
    r.on("error", () => {});
    if (path.includes("..")) { r.writeHead(400); r.end(); return; }
    const site = c.site; count[loads] = (count[loads] ?? 0) + 1;
    let on = join(site, path);
    if (!extname(path) || !existsSync(on) || !statSync(on).isFile()) {
      if (extname(path)) { r.writeHead(404); r.end(); return; }
      const own = join(site, "route-documents", path.slice(1).replaceAll("/", "-") + ".html");
      on = existsSync(own) ? own : join(site, "index.html");
      if (q.method === "HEAD") { note(i, "server", `HEAD of the page ${path}`); r.writeHead(200, { "content-type": TYPES[".html"], "cache-control": keep("/") }); r.end(); return; }
      if (!/text\/html/.test(q.headers.accept ?? "")) { r.writeHead(404); r.end(); return; }
      count[loads]--; loads++; note(i, "server", `load ${loads}, ${path}`); asked.clear(); count[loads] = 1;
      const page = readFileSync(on, "utf8").replace("<head>", `<head><script>${watch(i, loads)}</script>`), send = () => { r.writeHead(200, { "content-type": TYPES[".html"], "cache-control": keep("/") }); r.end(page); };
      if (path === c.leave) setTimeout(send, 1500); else send(); return;
    }
    const times = asked.get(q.method + path) ?? 0; asked.set(q.method + path, times + 1);
    const mine = c.part !== undefined && (typeof c.part === "string" ? path === c.part : c.part.test(path));
    if (mine || q.method !== "GET") note(i, "server", `${q.method} ${path.split("/").pop()} on load ${loads}`);
    const body = readFileSync(on), etag = `"${createHash("sha1").update(body).digest("hex").slice(0, 20)}"`;
    const h = { "content-type": TYPES[extname(path)] ?? "application/octet-stream", "cache-control": keep(path), etag, "access-control-allow-origin": "*" };
    if (q.method === "HEAD") { r.writeHead(200, h); r.end(); return; }
    if (mine && broken < (c.times ?? 1) && c.how !== "whole") {
      broken++;
      if (c.how === "held") { setTimeout(() => { if (!r.destroyed) { r.writeHead(200, h); r.end(body); } }, 25000); return; }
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
  return { outer, count };
});

let agent = "never came", done = false, at = 0; const shots = new Set();
const go = (r, i) => { at = i; r.writeHead(302, { location: i < pages.length ? `https://localhost:${pages[i].outer}${CASES[i].path}` : "/done", "cache-control": "no-store" }); r.end(); };
https.createServer({ key, cert }, (q, r) => {
  const u = new URL(q.url, "https://x"), i = Number(u.searchParams.get("i"));
  if (u.pathname === "/seen") { r.writeHead(200); r.end(agent === "never came" ? "no" : "yes"); return; } // for run.sh
  if (u.pathname === "/hub") { agent = q.headers["user-agent"]; note(at, "lab", "a tab asks for the cases"); go(r, at); return; }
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
  const taken = pick(/TAKEN BACK/).length > 0, opened = pick(/: OPENED/)[0]?.what.match(/load (\d+)/)?.[1], acts = pick(/: (presses (?!About|Log in|Stop)|reloads)/).length, files = pick(/files so far/)[0]?.what.match(/far (\d+)/)?.[1];
  const words = pick(/ON THE SCREEN/).map((l) => l.what.replace(/^load (\d+): (STILL )?ON THE SCREEN: /, (_, n, still) => `[load ${n}${still ? ", still" : ""}] `).replace(/ \[\d+ ms\]$/, ""));
  const verdict = taken ? "TAKEN BACK to the page they had left" : opened ? `opened at load ${opened}, ${acts} press(es) of the visitor${words.length ? "; read " + words.join(" ") : ""}` : mine.length ? "NEVER OPENED" : "not played";
  const count = pages[i].count, onLast = opened ? count[opened] : null;
  cases[kind] = { verdict, files: files ?? null, requests: count, requestsOnTheLoadThatOpened: onLast, asked: mine.filter((l) => l.who === "server" && /^(GET|HEAD) /.test(l.what)).map((l) => l.what), lines: mine.map((l) => `${String(Math.round((l.t - zero) * 10) / 10).padStart(6)}  ${l.who}: ${l.what}`) };
  console.log(`== ${i} ${kind}: ${verdict} (requests at the server by load: ${JSON.stringify(count)})`);
});
CASES.forEach(({ kind }, i) => { console.log(`\n== ${i} ${kind}`); for (const l of cases[kind].lines) console.log("  " + l.slice(0, 260)); });
writeFileSync(join(folder, `results-${name}.json`), JSON.stringify({ name, agent, done, when: new Date().toISOString(), cases }, null, 1));
process.exit(0);
