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
const HOME = "#rooms-hero-name", ABOUT = { first: HOME, press: 'a[href="/fresh"]', open: "#fr-headline" }, LEGAL = ".lg-title", LOGIN = { first: HOME, press: 'a[href="/login"]' };

// part: the file that breaks. how: stops (half way), 503, gone (no line for four seconds), dead (the line dies without a word), held (it does
// not come at all, for `hold` milliseconds). open: what shows that the page is there. press: a link pressed on the first load, once `first` is there.
// leave: on the first load the visitor goes to another address, or Back to the page before, which takes `slowly` milliseconds to come; or Stop.
// lost: the page they left must not take them back. sound: what must be whole beside `open`.
const plays = (site) => {
  const assets = readdirSync(join(site, "assets"));
  const file = (like) => { const all = assets.filter((f) => like.test(f)); if (all.length !== 1) throw new Error(`${site} ${like}: ${all.length} files`); return "/assets/" + all[0]; };
  const start = readFileSync(join(site, "index.html"), "utf8").match(/<script type="module"[^>]* src="([^"]+)"/)[1], vendor = file(/^react-vendor-.*\.js$/);
  const about = file(/^FreshPage-.*\.js$/), sheet = file(/^AuthPage-.*\.css$/);
  const never = { how: "held", hold: 90000 };
  return {
    "nothing breaks": { path: "/", how: "whole", open: HOME },
    // A file breaks off, or does not come.
    "the first piece of every page (react-vendor) stops half way": { path: "/", part: vendor, how: "stops", open: HOME },
    "the app's first script stops half way": { path: "/", part: start, how: "stops", open: HOME },
    "the first piece stops half way twice within the minute": { path: "/", part: vendor, how: "stops", times: 2, open: HOME },
    "the first piece of the planner's page stops half way": { path: "/plan?space=grand-hall", part: vendor, how: "stops", open: PLANNER },
    "the app's first script never comes, the line lives": { path: "/", part: start, ...never, open: HOME },
    "the line dies under the first piece, without a word": { path: "/", part: vendor, how: "dead", open: HOME },
    "a page opened by a press, its piece stops half way": { path: "/", ...ABOUT, part: about, how: "stops" },
    "a page opened by a press while there is no line for four seconds": { path: "/", ...ABOUT, part: about, how: "gone" },
    // The visitor leaves in the middle: they must arrive where they went, and must not be taken back.
    "leaves by the address for a page that takes 1.5 s, the first script on its way": { path: "/", part: start, ...never, leave: "/privacy", at: 1000, slowly: 1500, open: LEGAL, lost: true },
    "leaves by the address for a page that takes 6 s, the first script on its way": { path: "/", part: start, ...never, leave: "/privacy", at: 1000, slowly: 6000, open: LEGAL, lost: true },
    "presses Back to a page that takes 1.5 s, the first script on its way": { path: "/", part: start, ...never, leave: "back", at: 1000, slowly: 1500, open: HOME },
    "presses Back to a page that takes 6 s, the first script on its way": { path: "/", part: start, ...never, leave: "back", at: 1000, slowly: 6000, open: HOME },
    "leaves for a page that takes 1.5 s, a page's own style sheet on its way": { path: "/", ...LOGIN, part: sheet, ...never, leave: "/privacy", at: 700, slowly: 1500, open: LEGAL, lost: true },
    "leaves for a page that takes 6 s, a page's own style sheet on its way": { path: "/", ...LOGIN, part: sheet, ...never, leave: "/privacy", at: 700, slowly: 6000, open: LEGAL, lost: true },
    "leaves for a page that takes 1.5 s, a page's own piece on its way": { path: "/", ...ABOUT, part: about, ...never, leave: "/privacy", at: 700, slowly: 1500, open: LEGAL, lost: true },
    "leaves for a page that takes 6 s, a page's own piece on its way": { path: "/", ...ABOUT, part: about, ...never, leave: "/privacy", at: 700, slowly: 6000, open: LEGAL, lost: true },
    "presses Stop while the first script is on its way": { path: "/", part: start, ...never, leave: "stop", at: 1000, open: HOME },
  };
};
const both = [[asItIs, "AS IT IS"], [branch, "BRANCH  "]].map(([site, arm]) => ({ site, arm, plays: plays(site) }));
const CASES = Object.keys(both[0].plays).flatMap((play) => both.map(({ site, arm, plays: p }) => ({ ...p[play], site, kind: `${arm} ${play}` })))
  // The site as it is never opens again after its first file has failed, in any browser (first round): the Mac plays every such case, the others the two plainest.
  .filter((c) => where === "mac" || !c.kind.startsWith("AS IT IS") || /nothing breaks|leaves|presses Back|\(react-vendor\) stops half way|by a press, its piece/.test(c.kind) || (where === "iphone" && /by a press/.test(c.kind)))
  .filter((c) => !(where === "others" && /planner's page/.test(c.kind)));
const lines = [], start = Date.now(), now = () => Math.round((Date.now() - start) / 100) / 10;
const note = (i, who, what) => { lines.push({ t: now(), i, who, what }); console.log(`${String(now()).padStart(6)} ${String(i).padStart(2)} ${who}: ${what}`); };

// As vercel.json says it, read from the live site on 24 December 2026.
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".webp": "image/webp", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".woff2": "font/woff2", ".json": "application/json", ".webmanifest": "application/manifest+json", ".mp4": "video/mp4", ".webm": "video/webm" };
const keep = (path) => path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : /^\/(images|media|rooms|room-plans|demo)\//.test(path) ? "public, max-age=3600, stale-while-revalidate=604800" : "public, max-age=0, must-revalidate";

const watch = (i, n) => { const { open, first: f, press, sound, part, leave, at: when, lost } = CASES[i]; return `(()=>{
const c=${JSON.stringify({ open, first: f, press, sound, leave: leave ?? null, at: when ?? 0, lost: lost ?? false, part: typeof part === "string" ? part : null })},n=${n},from=performance.now(),after=()=>Math.round(performance.now()-from)+" ms";
const at=what=>"https://localhost:${CTL}/"+what+"?"+new URLSearchParams({i:${i},n}),say=what=>fetch(at("say")+"&"+new URLSearchParams({what:what+" ["+after()+"]"}),{mode:"no-cors"}).catch(()=>{});
const next=()=>{over=true;location.href="https://localhost:${CTL}/next?i=${i}"},text=e=>e.innerText.replace(/\\s+/g," ").trim().slice(0,170);
const heard=(k,on)=>on&&on.addEventListener(k,e=>navigator.sendBeacon(at("say")+"&"+new URLSearchParams({what:"hears "+k+(k==="pagehide"&&e.persisted?" (kept)":"")+" ["+after()+"]"})));
for(const k of ["beforeunload","pagehide","visibilitychange"])heard(k,k==="visibilitychange"?document:window);heard("navigate",window.navigation);
addEventListener("error",e=>{const t=e.target;if(t&&t.tagName)say("an error event on "+t.tagName.toLowerCase()+(t.rel?" rel="+t.rel:"")+" "+(t.href||t.currentSrc||t.src||"").split("/").pop())},true);
let over=false,left=false,last="",since=0,pressed=!(c.press&&n===1),broke=false;
const go=()=>{if(c.leave==="stop"){say("presses Stop");stop()}else if(c.leave==="back"){left=true;say("presses Back");history.back()}else{left=true;say("goes to "+c.leave);location.href=c.leave}};
if(c.leave&&n===1&&!c.press)setTimeout(go,c.at);
addEventListener("error",e=>{if(e.target instanceof HTMLScriptElement)broke=true},true);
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
 if(button){await say("presses "+text(button));button.click()}else{await say("GIVEN UP: no words and no button after 12 s");next()}};
const beat=setInterval(()=>{
 if(over){clearInterval(beat);return}
 const is=state();if(is!==last){last=is;since=performance.now();if(is)say(is);return}
 if(!is||left)return; // whoever is on their way elsewhere presses nothing here
 const stood=performance.now()-since;
 if(stood>(is==="OPENED"?500:is==="the first page is there"?1200:is.startsWith("STILL")?12000:${CASES[i].how === "gone" ? 5000 : 1800})){last="done";since=Infinity;if(is!=="the first page is there")clearInterval(beat);act(is)}
},100);
setTimeout(async()=>{if(!over){await say("GIVEN UP on this load after 75 s, on the screen: "+text(document.body));next()}},75000);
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
      if (path === c.leave) setTimeout(send, c.slowly); else send(); return;
    }
    const times = asked.get(q.method + path) ?? 0; asked.set(q.method + path, times + 1);
    const mine = c.part !== undefined && (typeof c.part === "string" ? path === c.part : c.part.test(path));
    if (mine || q.method !== "GET") note(i, "server", `${q.method} ${path.split("/").pop()} on load ${loads}`);
    const body = readFileSync(on), etag = `"${createHash("sha1").update(body).digest("hex").slice(0, 20)}"`;
    const h = { "content-type": TYPES[extname(path)] ?? "application/octet-stream", "cache-control": keep(path), etag, "access-control-allow-origin": "*" };
    if (q.method === "HEAD") { r.writeHead(200, h); r.end(); return; }
    if (mine && broken < (c.times ?? 1) && c.how !== "whole") {
      broken++;
      if (c.how === "held") { setTimeout(() => { if (!r.destroyed) { r.writeHead(200, h); r.end(body); } }, c.hold); return; }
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
const home = (i) => `https://localhost:${pages[i].outer}${CASES[i].path}`, been = new Set();
const go = (r, i) => { at = i; r.writeHead(302, { location: i >= pages.length ? "/done" : CASES[i].leave === "back" ? `/before?i=${i}` : home(i), "cache-control": "no-store" }); r.end(); };
https.createServer({ key, cert }, (q, r) => {
  const u = new URL(q.url, "https://x"), i = Number(u.searchParams.get("i"));
  if (u.pathname === "/seen") { r.writeHead(200); r.end(agent === "never came" ? "no" : "yes"); return; } // for run.sh
  if (u.pathname === "/hub") { agent = q.headers["user-agent"]; note(at, "lab", "a tab asks for the cases"); go(r, at); return; }
  if (u.pathname === "/before") { // the page before, for whoever presses Back
    const again = been.has(i); been.add(i); if (again) note(i, "lab", "the page before is asked for again");
    setTimeout(() => {
      r.writeHead(200, { "content-type": "text/html", "cache-control": "no-store" });
      r.end(`<p>The page before</p><script>const arrived=()=>fetch("/say?i=${i}&n=0&what=ARRIVED+on+the+page+before",{method:"POST"}).finally(()=>setTimeout(()=>{location.href="/next?i=${i}"},1500));
addEventListener("pageshow",e=>{if(e.persisted)arrived()});${again ? "arrived()" : `setTimeout(()=>{location.href=${JSON.stringify(home(i))}},400)`}</script>`);
    }, again ? CASES[i].slowly : 0); return;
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
  const arrived = pick(/ARRIVED on the page before/).length > 0, taken = pick(/TAKEN BACK/).length > 0 || (CASES[i].leave === "back" && (pages[i].count[2] ?? 0) > 0), opened = pick(/: OPENED/)[0]?.what.match(/load (\d+)/)?.[1], last = pick(/OPENED|ARRIVED|GIVEN UP/)[0], acts = pick(/: (presses (?!About|Log in|Stop)|reloads)/).length, files = pick(/files so far/)[0]?.what.match(/far (\d+)/)?.[1];
  const words = pick(/ON THE SCREEN/).map((l) => l.what.replace(/^load (\d+): (STILL )?ON THE SCREEN: /, (_, n, still) => `[load ${n}${still ? ", still" : ""}] `).replace(/ \[\d+ ms\]$/, ""));
  const verdict = taken ? "TAKEN BACK to the page they had left" : arrived ? "arrived on the page before" : opened ? `opened at load ${opened}, ${acts} press(es) of the visitor${words.length ? "; read " + words.join(" ") : ""}` : mine.length ? "NEVER OPENED" : "not played";
  const took = last ? Math.round((last.t - (mine.find((l) => /load 1,/.test(l.what))?.t ?? zero)) * 10) / 10 : null, count = pages[i].count, onLast = opened ? count[opened] : null;
  cases[kind] = { verdict, seconds: took, files: files ?? null, requests: count, requestsOnTheLoadThatOpened: onLast, asked: mine.filter((l) => l.who === "server" && /^(GET|HEAD) /.test(l.what)).map((l) => l.what), lines: mine.map((l) => `${String(Math.round((l.t - zero) * 10) / 10).padStart(6)}  ${l.who}: ${l.what}`) };
  console.log(`== ${i} ${kind}: ${verdict}, after ${took} s (requests at the server by load: ${JSON.stringify(count)})`);
});
CASES.forEach(({ kind }, i) => { console.log(`\n== ${i} ${kind}`); for (const l of cases[kind].lines) console.log("  " + l.slice(0, 260)); });
writeFileSync(join(folder, `results-${name}.json`), JSON.stringify({ name, agent, done, when: new Date().toISOString(), cases }, null, 1));
process.exit(0);
