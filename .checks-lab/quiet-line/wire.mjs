// What does a browser do when the line under an open page goes dead without a word, and what can the page do about it?
//
// Each case is a small page on a port of its own, so it has connections of its own. Between the browser and the server stands a
// relay. Told to "freeze", it keeps every connection it has open and passes nothing on any more, in either direction. New
// connections pass as usual. That is what a page meets when a phone changes masts or a router forgets a connection.
//
//   node wire.mjs <name for the results> <seconds to watch> <first port> <folder with key.pem and cert.pem> <seconds to warm up>
//
// Warm up: a browser that has only just started changes its own settings twice in the first minute or so, and leaves every
// open connection for a new one when it does. A visitor's browser has been open for longer, so the pages can be held back.
//
// Open https://localhost:<first port>/hub in the browser under test. The results are printed when the time is up.
import { createSecureServer } from "node:http2";
import https from "node:https";
import net from "node:net";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [name = "browser", seconds = "150", first = "24000", folder = ".", warm = "0"] = process.argv.slice(2);
const watch = Number(seconds), CTL = Number(first);
const key = readFileSync(join(folder, "key.pem")), cert = readFileSync(join(folder, "cert.pem"));

// first: how the first request is made. then: what the page does after ten silent seconds.
const CASES = {
  "alone": { first: "fetch" },
  "knock": { first: "fetch", then: "knock" },
  "half a file, knock": { first: "half", then: "knock" },
  "script alone": { first: "import" },
  "script, knock": { first: "import", then: "knock" },
  "script, new lines silent for 15 s, knock": { first: "import", then: "knock", tunnel: 15 },
  "ask again without cookies or cache": { first: "fetch", then: "again", stop: true, opt: { credentials: "omit", cache: "no-store" } },
  "reload": { first: "fetch", then: "reload" },
  "full line, alone": { first: "many" },
  "full line, knock": { first: "many", then: "knock" },
  "full line, give up one, knock": { first: "many", then: "knock", drop: true },
  "full line, reload": { first: "many", then: "reload" },
  "full line, stop and reload": { first: "many", then: "reload", halt: true },
  "script cut half way, twice asked": { first: "cut", file: "/cut/a.js" },
  "script whose part is cut, twice asked": { first: "cut", file: "/needs/a.js" },
  "preload cut half way, ask again": { first: "precut" },
  "preload cut half way, ask again past the cache": { first: "precut", opt: { cache: "reload" } },
  "older protocol: script, knock": { first: "import", then: "knock", h1: true },
  "idle for 15 s, then ask": { first: "none", then: "ask" },
};
// "full line": one connection carries at most this many requests at a time; the page asks for more than that at once.
const FULL = 100, MANY = 130;
const lines = [], start = Date.now(), now = () => Math.round((Date.now() - start) / 100) / 10;
const note = (o) => { lines.push({ t: now(), ...o }); };
const kinds = Object.keys(CASES);

const page = (kind, i) => `<!doctype html><meta charset=utf-8><title>${kind}</title>${CASES[kind].first === "precut" ? '<link rel=preload as=fetch crossorigin href="/cut/p">' : ""}
<body style="font:9px sans-serif;margin:1px">${kind}<script type=module>
const c=${JSON.stringify(CASES[kind])},i=${i},ctl="https://"+location.hostname+":${CTL}";
const say=o=>fetch(ctl+"/say?"+new URLSearchParams({i,...o})).catch(()=>{});
const wait=s=>new Promise(r=>setTimeout(r,s*1000));
const get=async(what,url,opt={})=>{const t=performance.now();try{const f=await fetch(url,opt),b=await f.arrayBuffer();say({what,end:"arrived, "+b.byteLength+" bytes"})}catch(e){say({what,end:"failed after "+Math.round((performance.now()-t)/1000)+" s: "+e.name+": "+e.message})}};
await fetch("/tiny");await wait(.5);
let back=null;try{back=sessionStorage.getItem("reloaded")}catch{}
if(back){say({what:"the page is back after the reload"})}
else{
const stop=new AbortController(),file=c.first==="half"?"/half/a":"/hold/a";
if(c.first==="import")import("/mod/a.js").then(()=>say({what:"the script",end:"arrived"}),e=>say({what:"the script",end:"failed: "+e.name+": "+e.message}));
else if(c.first==="many"){let come=0,lost=0;const t=performance.now(),tell=()=>{const n=come+lost;if(n===1||n===${MANY})say({what:n===1?"the first of ${MANY}":"all ${MANY}",end:come+" arrived, "+lost+" failed"})};
for(let n=0;n<${MANY};n++)fetch("/hold/"+n,n?{}:{signal:stop.signal}).then(f=>f.arrayBuffer()).then(()=>{come++;tell()},()=>{lost++;tell()})}
else if(c.first==="cut"){const ask=what=>import(c.file).then(()=>say({what,end:"arrived"}),e=>say({what,end:"failed: "+e.name+": "+e.message}));await ask("the script");await wait(1);await ask("the script, second time")}
else if(c.first==="precut"){await get("the first request","/cut/p");await wait(1);await get("the second request","/cut/p",c.opt??{});await wait(1);await get("the third request","/cut/p",c.opt??{})}
else if(c.first!=="none")get("the first request",file,{signal:stop.signal});
if(c.first==="cut"||c.first==="precut")throw Error("done");
await wait(1);
await fetch(ctl+"/freeze?i="+i);
await wait(c.then==="ask"?15:10);
if(c.then==="again"){if(c.stop)stop.abort();get("the second request",(c.other?"https://"+(location.hostname==="localhost"?"127.0.0.1":"localhost")+":"+location.port:"")+file,c.opt??{})}
if(c.then==="ask")get("the request after the pause",file);
if(c.drop)stop.abort();
if(c.then==="knock")for(let n=1;n<13;n++){const t=performance.now();fetch("/tiny?knock",{method:"HEAD",cache:"no-store"}).then(()=>say({what:"knock "+n,end:"answered after "+Math.round((performance.now()-t)/100)/10+" s"}),e=>say({what:"knock "+n,end:"failed after "+Math.round((performance.now()-t)/1000)+" s: "+e.message}));await wait(10)}
if(c.then==="reload"){try{sessionStorage.setItem("reloaded","1")}catch{}say({what:"reload asked"});await wait(.3);if(c.halt)window.stop();location.reload()}
}
</script>`;

const servers = kinds.map((kind, i) => {
  const c = CASES[kind], inner = CTL + 20 + i, outer = CTL + 60 + i, asked = new Map(); let count = 0;
  const answer = (q, r) => {
    const s = q.stream?.session ?? q.socket; s.labNo ??= ++count;
    const path = q.url.split("?")[0], n = (asked.get(path) ?? 0) + 1; asked.set(path, n);
    const many = c.first === "many" && path.startsWith("/hold/");
    if (path !== "/" && !(path === "/tiny" && n === 1) && !(many && !(n === 2 && !c.told && (c.told = true)))) note({ i, server: `${q.url} asked (time ${n}) on line ${s.labNo}`, http: q.httpVersion });
    const body = Buffer.alloc(200000, 97), late = n === 1 ? 4000 : 0, h = { "access-control-allow-origin": "*", "cache-control": "public, max-age=3600" };
    if (path === "/") { r.writeHead(200, { "content-type": "text/html", "cache-control": "no-store" }); r.end(page(kind, i)); return; }
    if (path.startsWith("/hold/")) { setTimeout(() => { r.writeHead(200, { ...h, "content-type": "application/octet-stream" }); r.end(many ? "ok" : body); }, late); return; }
    if (path.startsWith("/cut/")) { const js = path.endsWith(".js"), all = Buffer.from("export const here=1;" + "//".padEnd(60000, "a")); r.writeHead(200, { ...h, "content-type": js ? "text/javascript" : "application/octet-stream", "content-length": String(all.length) }); if (n > 1) r.end(all); else { r.write(all.subarray(0, 30000)); setTimeout(() => (r.stream ? r.stream.close(2) : q.socket.destroy()), 300); } return; }
    if (path === "/needs/a.js") { r.writeHead(200, { ...h, "content-type": "text/javascript" }); r.end('import "/cut/b.js";export const here=1'); return; }
    if (path === "/half/a") { r.writeHead(200, { ...h, "content-type": "application/octet-stream", "content-length": "200000" }); r.write(body.subarray(0, 100000)); setTimeout(() => r.end(body.subarray(100000)), late); return; }
    if (path === "/mod/a.js") { setTimeout(() => { r.writeHead(200, { ...h, "content-type": "text/javascript" }); r.end("export const here=1"); }, late); return; }
    if (path === "/tiny") { r.writeHead(200, { "content-type": "text/plain", "cache-control": "no-store" }); r.end(q.method === "HEAD" ? undefined : "ok"); return; }
    r.writeHead(404); r.end();
  };
  const s = c.h1 ? https.createServer({ key, cert }, answer) : createSecureServer({ key, cert, allowHTTP1: true, settings: { maxConcurrentStreams: FULL } }, answer);
  s.on("sessionError", () => {}); s.on("error", (e) => note({ i, server: String(e) })); s.listen(inner);
  const open = new Set(); let silentUntil = 0, frozen = null;
  net.createServer((a) => {
    const b = net.connect(inner, "localhost"), pair = { a, b, dead: false }, mute = Math.max(0, silentUntil - Date.now()); open.add(pair);
    if (frozen !== null) note({ i, relay: mute ? "a new connection, silent for now" : "a new connection" });
    if (mute) { a.pause(); setTimeout(() => a.resume(), mute); }
    a.on("data", (d) => { if (!pair.dead) b.write(d); }); b.on("data", (d) => { if (!pair.dead) a.write(d); });
    const end = (who) => () => { if (!pair.dead) { a.destroy(); b.destroy(); } else if (who === "browser") note({ i, relay: "the browser dropped a dead connection" }); open.delete(pair); };
    a.on("close", end("browser")); b.on("close", end("server")); a.on("error", () => {}); b.on("error", () => {});
  }).listen(outer);
  return { outer, get frozen() { return frozen; }, freeze() { let n = 0; for (const p of open) if (!p.dead) { p.dead = true; n++; } if (c.tunnel) silentUntil = Date.now() + c.tunnel * 1000; frozen = now(); note({ i, relay: `${n} connection(s) dead from here` }); } };
});

let agent = "never came";
const hub = (h) => `<!doctype html><meta name=viewport content="width=device-width"><title>quiet line</title><body style="margin:2px"><p>Warming up</p><script>setTimeout(()=>{document.body.innerHTML=${JSON.stringify(servers.map((s) => `<iframe src="https://${h}:${s.outer}/" style="width:84px;height:52px;border:1px solid #999"></iframe>`).join(""))}},${Number(warm) * 1000})</script>`;
https.createServer({ key, cert }, (q, r) => {
  const u = new URL(q.url, "https://x"); r.setHeader("access-control-allow-origin", "*"); r.setHeader("cache-control", "no-store");
  if (u.pathname === "/hub") { agent = q.headers["user-agent"]; r.setHeader("content-type", "text/html"); r.end(hub(q.headers.host.split(":")[0])); return; }
  if (u.pathname === "/say") { const { i, ...o } = Object.fromEntries(u.searchParams); note({ i: Number(i), page: [o.what, o.end].filter(Boolean).join(": ") }); }
  if (u.pathname === "/freeze") servers[Number(u.searchParams.get("i"))]?.freeze();
  r.end("ok");
}).listen(CTL);

console.log(`open https://localhost:${CTL}/hub`);
// The time to watch begins when the browser under test has really opened the page; a new browser can take a minute to start.
for (let n = 0; n < 1200 && agent === "never came"; n++) await new Promise((r) => setTimeout(r, 100));
await new Promise((r) => setTimeout(r, agent === "never came" ? 0 : (watch + Number(warm)) * 1000));
const out = { name, agent, watch, when: new Date().toISOString(), cases: {} };
console.log(`\nRESULTS ${name}\n${agent}\nTimes are seconds since the line went dead.`);
kinds.forEach((kind, i) => {
  const zero = servers[i].frozen ?? 0;
  const said = lines.filter((l) => l.i === i).map(({ t, i: _, ...l }) => `${String(Math.round((t - zero) * 10) / 10).padStart(6)}  ${l.page ? "page:   " + l.page : l.server ? "server: " + l.server + (l.http ? " (" + l.http + ")" : "") : "line:   " + l.relay}`);
  out.cases[kind] = said; console.log(`== ${kind}`); for (const l of said) console.log("  " + l.slice(0, 200));
});
writeFileSync(join(folder, `results-${name}.json`), JSON.stringify(out, null, 1));
process.exit(0);
