// The planner's own quietLine.js in a real browser, on a small page with the same opening screen, while the line under it goes dead without a word.
//
// Each case is a page on a port of its own, so it has connections of its own. Between the browser and the server stands a relay. Told to
// "freeze", it keeps every connection it has open and passes nothing on any more, in either direction. New connections pass as usual, or are
// refused for a while, or taken and never answered (silent). That is what a page meets when a phone changes masts or a router forgets a connection.
//
//   node real.mjs <name for the results> <seconds to watch> <first port> <folder with key.pem and cert.pem> <seconds to warm up>
//
// Open https://localhost:<first port>/hub in the browser under test. The results are printed when the time is up.
import { createSecureServer } from "node:http2";
import https from "node:https";
import net from "node:net";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const [name = "browser", seconds = "90", first = "24000", folder = ".", warm = "0"] = process.argv.slice(2);
const watching = Number(seconds), CTL = Number(first);
const key = readFileSync(join(folder, "key.pem")), cert = readFileSync(join(folder, "cert.pem"));
const file = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "quietLine.js"));

// many: files asked for at once; one connection carries at most 100, and Chrome allows a page and its frames about 1,350 in all. press: what is pressed, `at` seconds after the line died or as soon as the words
// are there. again: pressed once more, so many seconds later: 13 is after "No answer yet", 0.3 is a second quick tap.
// opens: the planner opens after all, so many seconds after the press. slow: the next page takes 4 s to answer. out: somebody leaves in a way that
// the page can't see, as from the address bar.
const CASES = {
  "full line, left alone": { many: 104 },
  "20 files, left alone": { many: 20 },
  "full line, Try again as soon as it is there": { many: 104, press: "button" },
  "full line, Try again, once more after 13 s": { many: 104, press: "button", again: 13 },
  "full line, Try again, two quick taps": { many: 104, press: "button", again: 0.3 },
  "full line, Back to planning after 14 s": { many: 104, press: "link", at: 14 },
  "full line, Back to planning after 14 s, once more after 13 s": { many: 104, press: "link", at: 14, again: 13 },
  "full line, Back to planning after 3 s": { many: 104, press: "link", at: 3 },
  "full line and every new connection refused for 40 s, Try again": { many: 104, press: "button", refuse: 40 },
  "full line, an end screen, Try again after 3 s": { many: 104, end: true, press: "end", at: 3 },
  "full line, an end screen, Try again after 3 s, once more after 13 s": { many: 104, end: true, press: "end", at: 3, again: 13 },
  "full line, an end screen, every new connection refused for 40 s, Try again after 3 s": { many: 104, end: true, press: "end", at: 3, refuse: 40 },
  "good line, a script on its way, Back to planning": { late: true, press: "link", at: 1, good: true },
  "good line, an end screen, Try again": { end: true, press: "end", at: 1, good: true },
  "good line, Back to planning, two quick taps": { press: "link", at: 1, again: 0.3, slow: true, good: true },
  "good line, it opens itself afresh, and then the planner opens after all": { press: "leave", at: 1, slow: true, opens: 2, good: true },
  "good line, Back to planning, and then the planner opens after all": { press: "link", at: 1, slow: true, opens: 2, good: true },
  "full line, Try again, once more after 13 s, and then the planner opens after all": { many: 104, press: "button", again: 13, opens: 13.3, silent: true },
  "good line, a script on its way, somebody leaves from the address bar": { late: true, out: 2, good: true },
};
// And two pages on their own, without a frame, because only those are kept by a browser: somebody leaves, and comes back with the browser's
// own Back. The first was still opening and must start afresh; the second was open and must stay as it is.
const ALONE = { opening: "left while it opened, and back", open: "left when it was open, and back" };
const FULL = 100, lines = [], start = Date.now(), now = () => Math.round((Date.now() - start) / 100) / 10;
const note = (o) => { lines.push({ t: now(), ...o }); }, kinds = Object.keys(CASES);

const page = (kind, i) => `<!doctype html><meta charset=utf-8><title>${kind}</title><body style="font:9px sans-serif;margin:1px">
<div id=busy data-opening><span role=status aria-live=polite aria-atomic=true><span class=vv-activity-status__label>Preparing the room…</span></span> <a href="/away?${CASES[kind].slow || CASES[kind].late ? "late" : ""}">Back to planning</a></div>
<script type=module>
import {watch,leave,beingLeft} from "/quietLine.js";
const c=${JSON.stringify(CASES[kind])},say=(what,end="")=>parent.postMessage({i:${i},what,end},"*"),wait=s=>new Promise(r=>setTimeout(r,s*1000));
const busy=document.getElementById("busy"),label=busy.querySelector("span span"),link=busy.querySelector("a");
let back=null;try{back=sessionStorage.getItem("back");sessionStorage.setItem("back","1")}catch{}
if(back)say("THE PAGE IS BACK");
else{
watch(busy);
let was=busy.innerText;new MutationObserver(()=>{const is=busy.hidden?"(the planner is open)":busy.innerText.replace(/\\s+/g," ");if(is!==was)say("screen",was=is)}).observe(busy,{subtree:true,childList:true,characterData:true,attributes:true});
for(const k of ["beforeunload","pagehide"])addEventListener(k,()=>say(k,beingLeft()?"marked as being left":"NOT MARKED"));
await wait(.5);
if(c.many){let come=0,lost=0;const tell=()=>{if(come+lost===c.many){say("files",come+" arrived, "+lost+" failed");const of=n=>performance.getEntriesByType("resource").filter(f=>f.name.includes("/hold/")&&f.responseStatus===n).length;say("the browser's own list of them",of(200)+" with status 200, "+of(0)+" with 0, "+of(undefined)+" without a status");if(!lost)busy.hidden=true}};for(let n=0;n<c.many;n++)fetch("/hold/"+n).then(f=>f.arrayBuffer()).then(()=>{come++;tell()},()=>{lost++;tell()})}
if(c.late)import("/mod/late.js").then(()=>say("the script arrived"),e=>{say("the script broke off",e.message);say("beingLeft() says",String(beingLeft()));if(!beingLeft()&&!/Importing a module script failed/.test(e.message)){say("A SECOND TRY WINS OVER WHOEVER IS LEAVING");location.reload()}});
let retry;if(c.end){retry=document.createElement("button");retry.textContent="Try again";retry.addEventListener("click",()=>leave(retry));busy.replaceChildren("The room couldn’t open. ",retry,link)}
await wait(1);parent.postMessage({i:${i},freeze:c.good?"only":"now"},"*");
if(c.out){await wait(c.out);say("somebody leaves from the address bar");parent.postMessage({i:${i},out:1},"*")}
const press=()=>{if(c.press==="leave"){say("it opens itself afresh");leave();return}const what=c.press==="link"?link:retry??label.querySelector("button");if(!what){say("NOTHING TO PRESS");return}say("pressed");what.click()};
if(c.press==="button"){while(!label.querySelector("button"))await wait(.2)}else if(c.press)await wait(c.at);
if(c.press){press();if(c.opens)setTimeout(()=>{busy.hidden=true;let n=0;const tick=setInterval(()=>{if(++n===14){clearInterval(tick);say("STILL HERE 42 s after it opened, beingLeft() "+beingLeft()+", address "+location.pathname+location.search)}},3000)},c.opens*1000);if(c.again){await wait(c.again);press()}}
}
</script>`;

const servers = kinds.map((kind, i) => {
  const c = CASES[kind], inner = CTL + 20 + i, outer = CTL + 60 + i, asked = new Map(); let count = 0;
  const answer = (q, r) => {
    const s = q.stream?.session ?? q.socket; s.labNo ??= ++count;
    const path = q.url.split("?")[0], what = `${q.method} ${path}`, n = (asked.get(what) ?? 0) + 1; asked.set(what, n);
    if (!path.startsWith("/hold/") && !(what === "GET /" && n === 1) && path !== "/favicon.ico" && path !== "/quietLine.js") note({ i, server: `${q.method} ${q.url} (time ${n}) on line ${s.labNo}` });
    const h = { "cache-control": "no-store" };
    if (q.method === "HEAD") { r.writeHead(200, h); r.end(); return; }
    if (path === "/") { setTimeout(() => { r.writeHead(200, { ...h, "content-type": "text/html" }); r.end(page(kind, i)); }, c.slow && n > 1 ? 4000 : 0); return; }
    if (path === "/quietLine.js") { r.writeHead(200, { ...h, "content-type": "text/javascript" }); r.end(file); return; }
    if (path === "/mod/late.js") { setTimeout(() => { r.writeHead(200, { ...h, "content-type": "text/javascript" }); r.end("export const here=1"); }, 9000); return; }
    if (path === "/away") { setTimeout(() => { r.writeHead(200, { ...h, "content-type": "text/html" }); r.end(`<script>parent.postMessage({i:${i},what:"THE OTHER PAGE IS THERE",end:""},"*")</script>`); }, q.url.includes("late") ? 4000 : 0); return; }
    if (path.startsWith("/hold/")) { setTimeout(() => { r.writeHead(200, { ...h, "content-type": "application/octet-stream" }); r.end("ok"); }, n === 1 ? 4000 : 0); return; }
    r.writeHead(404); r.end();
  };
  const s = createSecureServer({ key, cert, allowHTTP1: true, settings: { maxConcurrentStreams: FULL } }, answer);
  s.on("sessionError", () => {}); s.on("error", (e) => note({ i, server: String(e) })); s.listen(inner);
  const open = new Set(); let frozen = null, refuseUntil = 0;
  net.createServer((a) => {
    if (Date.now() < refuseUntil) { a.resetAndDestroy(); return; }
    const b = net.connect(inner, "localhost"), pair = { dead: Boolean(c.silent && frozen !== null) }; open.add(pair);
    if (frozen !== null) note({ i, relay: "a new connection" });
    a.on("data", (d) => { if (!pair.dead) b.write(d); }); b.on("data", (d) => { if (!pair.dead) a.write(d); });
    const end = (who) => () => { if (!pair.dead) { a.destroy(); b.destroy(); } else if (who === "browser") note({ i, relay: "the browser dropped a dead connection" }); open.delete(pair); };
    a.on("close", end("browser")); b.on("close", end("server")); a.on("error", () => {}); b.on("error", () => {});
  }).listen(outer);
  return { outer, get frozen() { return frozen; }, freeze(only) {
    frozen = now(); if (only) return;
    if (c.refuse) refuseUntil = Date.now() + c.refuse * 1000;
    let n = 0; for (const p of open) if (!p.dead) { p.dead = true; n++; } note({ i, relay: `${n} connection(s) dead from here` }); } };
});

let agent = "never came";
const alone = (kind) => `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width"><title>${kind}</title><body>
<div id=busy data-opening><span role=status><span class=vv-activity-status__label>Preparing the room…</span></span> <a href="/next">Back to planning</a></div>
<script type=module>
import {watch,beingLeft} from "/quietLine.js";
const say=(what)=>fetch("/say?"+new URLSearchParams({i:"${kind}",what}),{keepalive:true}).catch(()=>{}),wait=s=>new Promise(r=>setTimeout(r,s*1000));
const busy=document.getElementById("busy"),label=busy.querySelector("span span");
let been=null;try{been=sessionStorage.getItem("${kind}");sessionStorage.setItem("${kind}","1")}catch{}
const end=async()=>{await wait(1);location.replace(${JSON.stringify(kind === "opening" ? "/alone?kind=open" : "/done")})};
if(been){say("A FRESH PAGE after coming back");end()}
else{
watch(busy);say("the page starts");
addEventListener("pageshow",async e=>{if(!e.persisted)return;say("KEPT BY THE BROWSER and shown again, it says: "+(busy.hidden?"(the planner is open)":label.textContent)+", beingLeft() "+beingLeft());
 await wait(6);say("STILL HERE 6 s later, it says: "+(busy.hidden?"(the planner is open)":label.textContent)+", beingLeft() "+beingLeft());end()});
fetch("/slow").then(()=>say("the file arrived"),()=>say("the file broke off"));
${kind === "open" ? "await wait(.3);busy.hidden=true;say('the planner is open');" : ""}
await wait(1);say("the link is pressed");busy.querySelector("a").click();
}
</script>`;
const hub = (h) => `<!doctype html><meta name=viewport content="width=device-width"><title>quiet line</title><body style="margin:2px"><p>Warming up</p><script>
addEventListener("message",({data:{i,freeze,what,end,out}})=>out?document.querySelectorAll("iframe")[i].src+="away?late":freeze?fetch("/freeze?i="+i+(freeze==="only"?"&only":"")):fetch("/say?"+new URLSearchParams({i,what,end})));
setTimeout(()=>{document.body.innerHTML=${JSON.stringify(servers.map((s) => `<iframe src="https://${h}:${s.outer}/" style="width:170px;height:96px;border:1px solid #999"></iframe>`).join(""))}},${Number(warm) * 1000});
setInterval(()=>fetch("/over").then(r=>r.text()).then(t=>{if(t==="yes")location.replace("/alone?kind=opening")}),1000)</script>`;
let over = false, done = false;
https.createServer({ key, cert }, (q, r) => {
  const u = new URL(q.url, "https://x"); r.setHeader("cache-control", "no-store");
  if (u.pathname === "/hub") { agent = q.headers["user-agent"]; r.setHeader("content-type", "text/html"); r.end(hub(q.headers.host.split(":")[0])); return; }
  if (u.pathname === "/say") { const { i, what, end } = Object.fromEntries(u.searchParams); note({ i: ALONE[i] ? i : Number(i), page: [what, end].filter(Boolean).join(": ") }); }
  if (u.pathname === "/over") { r.end(over ? "yes" : "no"); return; }
  if (u.pathname === "/quietLine.js") { r.setHeader("content-type", "text/javascript"); r.end(file); return; }
  // Kept by the browser only without "no-store".
  if (u.pathname === "/alone") { r.setHeader("cache-control", "no-cache"); r.setHeader("content-type", "text/html"); r.end(alone(u.searchParams.get("kind") === "open" ? "open" : "opening")); return; }
  if (u.pathname === "/next") { r.setHeader("cache-control", "no-cache"); r.setHeader("content-type", "text/html"); r.end("<!doctype html><title>next</title><p>The next page</p><script>setTimeout(()=>history.back(),1500)</script>"); return; }
  if (u.pathname === "/slow") { setTimeout(() => r.end("ok"), 20000); return; }
  if (u.pathname === "/done") done = true;
  if (u.pathname === "/freeze") servers[Number(u.searchParams.get("i"))]?.freeze(u.searchParams.has("only"));
  r.end("ok");
}).listen(CTL);

console.log(`open https://localhost:${CTL}/hub`);
for (let n = 0; n < 1200 && agent === "never came"; n++) await new Promise((r) => setTimeout(r, 100));
// Watched for so long after the last page was ready, and two minutes after the start at the most.
const last = () => (servers.every((s) => s.frozen !== null) ? Math.max(...servers.map((s) => s.frozen)) : Infinity);
if (agent !== "never came") while (now() < Math.min(last() + watching, 120 + watching)) await new Promise((r) => setTimeout(r, 500));
over = true; for (let n = 0; n < 450 && !done && agent !== "never came"; n++) await new Promise((r) => setTimeout(r, 100));
const out = { name, agent, watch: watching, when: new Date().toISOString(), cases: {} };
console.log(`\nRESULTS ${name}\n${agent}\nTimes are seconds since the line went dead, or since the page was ready where the line is good.`);
kinds.forEach((kind, i) => {
  const zero = servers[i].frozen ?? 0;
  const said = lines.filter((l) => l.i === i).map(({ t, i: _, ...l }) => `${String(Math.round((t - zero) * 10) / 10).padStart(6)}  ${l.page ? "page:   " + l.page : l.server ? "server: " + l.server : "line:   " + l.relay}`);
  out.cases[kind] = said; console.log(`== ${kind}`); for (const l of said) console.log("  " + l.slice(0, 200));
});
for (const [i, kind] of Object.entries(ALONE)) {
  const mine = lines.filter((l) => l.i === i), said = mine.map((l) => `${String(Math.round((l.t - mine[0].t) * 10) / 10).padStart(6)}  page:   ${l.page}`);
  out.cases[kind] = said; console.log(`== ${kind}`); for (const l of said) console.log("  " + l);
}
writeFileSync(join(folder, `results-${name}.json`), JSON.stringify(out, null, 1));
process.exit(0);
