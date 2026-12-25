// The planner's own quietLine.js in a real browser, on a small page with the same opening screen, while the line under it goes dead without a word.
//
// Each case is a page on a port of its own, so it has connections of its own. Between the browser and the server stands a relay. Told to
// "freeze", it keeps every connection it has open and passes nothing on any more, in either direction. New connections pass as usual, or are
// refused for a while, or taken and never answered (silent). That is what a page meets when a phone changes masts or a router forgets a connection.
//
//   [SET=1/2] [ROUNDS=4] [LIMIT=150] [ON_STILL=still.sh] node real.mjs <name for the results> <seconds to watch> <first port> <folder with key.pem and cert.pem> <seconds to warm up>
//
// SET: only the first half of the cases, 0/1 for none of them. ROUNDS: how often the pages about the browser's own Back are played, one after the other, always the three stories in turn: the opening, a planner being loaded again, and the same thing done by the page itself, without the planner's file.
// LIMIT: the pages about Back stop after so many seconds. ON_STILL: a script that is called while one of them stands still, to look at the browser from outside.
//
// Open https://localhost:<first port>/hub in the browser under test. The results are printed when the time is up.
import { spawn } from "node:child_process";
import { createSecureServer } from "node:http2";
import https from "node:https";
import net from "node:net";
import { createHash } from "node:crypto";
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
  "good line, Back to planning, and then the planner opens after all": { press: "link", at: 1, slow: true, opens: 3, good: true },
  "full line, Try again, once more after 13 s, and then the planner opens after all": { many: 104, press: "button", again: 13, opens: 13.3, silent: true },
  "good line, a script on its way, somebody leaves from the address bar": { late: true, out: 2, good: true },
  "good line, two files by XMLHttpRequest: one is cut off half way, one is on its way when stop() comes": { files: true, good: true },
  "good line, files asked for ahead with a preload link, then by fetch or by XMLHttpRequest": { ahead: true, good: true },
  "a device at work for 40 s on a good line, then the planner opens": { work: 40, good: true },
  "a device at work for 40 s, 20 files of the next room are on their way, and the line dies": { work: 40, many: 20 },
  "a device at work for 40 s, but nobody says so (the version before)": { work: 40, silently: true, good: true },
  "a device at work that never comes to an end": { work: 1000, good: true },
  // reopen: a planner that has been open is loaded again by the page round it, which puts the waiting screen up and calls leave().
  "an open planner is loaded again on a dead line, Try again as soon as it is there": { reopen: true, press: "leave", at: 1, then: "button" },
  // link2: "Back to planning" on that very screen, so many seconds after the restart. silentFor: new connections are taken and never answered for so long.
  "restart: nothing answers for 34 s, Back to planning after 4 s, Try again as soon as it is there": { many: 20, reopen: true, press: "leave", at: 1, link2: 4, then: "button", silentFor: 34 },
  "restart: every new connection is refused for 34 s, Back to planning after 4 s, Try again as soon as it is there": { many: 20, reopen: true, press: "leave", at: 1, link2: 4, then: "button", refuse: 34 },
  "restart: the line dies once, Back to planning after 4 s, nobody presses again": { many: 20, reopen: true, press: "leave", at: 1, link2: 4 },
  "restart: a good line, Back to planning after 0.3 s, the tiny question takes 2 s": { reopen: true, press: "leave", at: 1, link2: 0.3, tiny: 2, good: true },
  "an open planner is loaded again on a good line": { reopen: true, press: "leave", at: 1, good: true },
  // held: the page behind the link keeps silent for so many seconds, though the tiny question was answered at once. sign: a file arrives, so many seconds after the press.
  "late: Back to planning, its page keeps silent for 34 s, a file comes after 10, and the planner opens after 14": { press: "link", at: 4, held: 34, sign: 10, opens: 14, good: true },
  "late: Back to planning, its page keeps silent for 9 s, and the planner opens after 5": { press: "link", at: 4, held: 9, opens: 5, good: true },
  "late: Back to planning, its page keeps silent for 34 s, and the planner opens after 5": { press: "link", at: 4, held: 34, opens: 5, good: true },
  "late: Back to planning, its page keeps silent for 5 s, and the planner opens after 4": { press: "link", at: 4, held: 4.7, opens: 4, good: true },
  // tiny: the tiny question is answered after so many seconds. own: so many seconds after the opening somebody presses the open planner's own link, whose page takes `takes` seconds.
  "late: Back to planning, the answer takes 2 s, and the planner opens after 1": { press: "link", at: 4, tiny: 2, opens: 1, good: true },
  "late: Back to planning, the answer takes 2 s and its page 34 s, and the planner opens after 1": { press: "link", at: 4, tiny: 2, held: 34, opens: 1, good: true },
  "late: Back to planning, its page keeps silent for 34 s, the planner opens after 3, and its own link is pressed a second later with a finger": { press: "link", at: 4, held: 34, opens: 3, own: 1, takes: 4, finger: true, good: true },
  "late: Back to planning, its page keeps silent for 34 s, the planner opens after 3, and its own link is pressed a second later without one": { press: "link", at: 4, held: 34, opens: 3, own: 1, takes: 4, good: true },
  // fetches: the planner has opened and asks for a file of its own, which takes 9 s. tiny: only a question of ours was on its way, so nothing may break it off.
  "late: Back to planning, the answer takes 5 s, the planner opens after 1 and fetches a file of its own": { press: "link", at: 4, tiny: 5, opens: 1, fetches: true, good: true },
  "late: Back to planning, its page keeps silent for 34 s, the planner opens after 3 and fetches a file of its own": { press: "link", at: 4, held: 34, opens: 3, fetches: true, good: true },
};
// And two pages on their own, without a frame, because only those are kept by a browser: somebody leaves, and comes back with the browser's
// own Back. The first was still opening and must start afresh; the second was open and must stay as it is.
const ALONE = { opening: "left while it opened, and back", open: "left when it was open, and back", again: "left while the open planner was being loaded again, and back", plain: "the same without the planner's file: the page loads itself afresh" };
const [part, parts] = (process.env.SET ?? "1/1").split("/").map(Number), ROUNDS = Number(process.env.ROUNDS ?? 1);
// Every round but the first leaves out the page that was open and stays: it has nothing to load.
const ORDER = Array.from({ length: ROUNDS }, (_, n) => Object.keys(ALONE).filter((k) => n === 0 || k !== "open").map((k) => `${k}-${n + 1}`)).flat();
const FULL = 100, lines = [], start = Date.now(), now = () => Math.round((Date.now() - start) / 100) / 10;
const note = (o) => { lines.push({ t: now(), ...o }); }, kinds = Object.keys(CASES).filter((k) => k.includes(process.env.ONLY ?? "") || process.env.ONLY === "restart:" && /after 3 s|loaded again on a dead line/.test(k)).filter((_, n) => n % parts === part - 1);

const page = (kind, i) => `<!doctype html><meta charset=utf-8><title>${kind}</title><body style="font:9px sans-serif;margin:1px">
<div id=busy data-opening><span role=status aria-live=polite aria-atomic=true><span class=vv-activity-status__label>Preparing the room…</span></span> <a href="/away?${CASES[kind].held ? "held" : CASES[kind].slow || CASES[kind].late ? "late" : ""}">Back to planning</a></div>
<script type=module>
import {watch,leave,beingLeft,atWork,came} from "/quietLine.js";
const c=${JSON.stringify(CASES[kind])},say=(what,end="")=>parent.postMessage({i:${i},what,end},"*"),wait=s=>new Promise(r=>setTimeout(r,s*1000));
const busy=document.getElementById("busy"),label=busy.querySelector("span span"),link=busy.querySelector("a");
let back=null;try{back=sessionStorage.getItem("back");sessionStorage.setItem("back","1")}catch{}
if(back)say("THE PAGE IS BACK");
else{
watch(busy);
let was=busy.innerText;new MutationObserver(()=>{const is=busy.hidden?"(the planner is open)":busy.innerText.replace(/\\s+/g," ");if(is!==was)say("screen",was=is)}).observe(busy,{subtree:true,childList:true,characterData:true,attributes:true});
for(const k of ["beforeunload","pagehide"])addEventListener(k,()=>say(k,beingLeft()?"marked as being left":"NOT MARKED"));
if(c.reopen){busy.hidden=true;await wait(.5);label.textContent="Loading the newer version…";busy.hidden=false}
await wait(.5);let need=(c.many?1:0)+(c.work?1:0);const part=()=>{if(!--need)busy.hidden=true};
if(c.many){let come=0,lost=0;const tell=()=>{if(come+lost===c.many){say("files",come+" arrived, "+lost+" failed");const of=n=>performance.getEntriesByType("resource").filter(f=>f.name.includes("/hold/")&&f.responseStatus===n).length;say("the browser's own list of them",of(200)+" with status 200, "+of(0)+" with 0, "+of(undefined)+" without a status");if(!lost)part()}};for(let n=0;n<c.many;n++)fetch("/hold/"+n).then(f=>f.arrayBuffer()).then(()=>{come++;tell()},()=>{lost++;tell()})}
if(c.late)import("/mod/late.js").then(()=>say("the script arrived"),e=>{say("the script broke off",e.message);say("beingLeft() says",String(beingLeft()));if(!beingLeft()&&!/Importing a module script failed/.test(e.message)){say("A SECOND TRY WINS OVER WHOEVER IS LEAVING");location.reload()}});
if(c.files)for(const name of ["cut","slow"]){const x=new XMLHttpRequest(),told=[];let pieces=0;x.open("GET","/file/"+name);x.responseType="blob";x.onprogress=()=>{pieces++};for(const k of ["load","error","abort","timeout"])x.addEventListener(k,()=>told.push(k));
x.onloadend=()=>say(name==="cut"?"the file that was cut off":"the file on its way at stop()","ended with "+told.join("+")+", status "+x.status+", "+(x.response?x.response.size+" bytes":"nothing in it")+", "+pieces+" sign(s) of life");x.send();if(name==="slow")setTimeout(()=>{say("stop()");stop()},3000)}
if(c.ahead)await Promise.all(["fetch","blob","arraybuffer"].flatMap(way=>[0,1500].flatMap(late=>["never kept","as the live host"].map(async rule=>{
const url="/ahead/"+way+late+(rule[0]==="n"?"n":"l"),l=document.createElement("link");Object.assign(l,{rel:"preload",as:"fetch",crossOrigin:"anonymous",href:url});document.head.append(l);await wait(late/1000||.1);
const t=performance.now(),size=way==="fetch"?(await(await fetch(url)).blob()).size:await new Promise(done=>{const x=new XMLHttpRequest();x.open("GET",url);x.responseType=way;x.onloadend=()=>done(x.response?.size??x.response?.byteLength);x.send()}),took=Math.round(performance.now()-t);
await wait(.5);say("asked by "+(way==="fetch"?way:"XMLHttpRequest, "+way)+", "+rule+", "+(late?"after it had arrived":"while it was on its way"),took+" ms, "+size+" bytes; the server was asked: "+await(await fetch("/count"+url)).text())}))));
if(c.work){const job=wait(c.work);say("the device is at work");(c.silently?job:atWork(job)).then(()=>{say("the device is ready");part()})}
let retry;if(c.end){retry=document.createElement("button");retry.textContent="Try again";retry.addEventListener("click",()=>leave(retry));busy.replaceChildren("The room couldn’t open. ",retry,link)}
await wait(1);const dead=new Promise(r=>{addEventListener("message",e=>{if(e.data==="frozen")r()});setTimeout(r,15000)});parent.postMessage({i:${i},freeze:c.good?"only":"now"},"*");await dead;
if(c.out){await wait(c.out);say("somebody leaves from the address bar");parent.postMessage({i:${i},out:1},"*")}
const press=()=>{if(c.press==="leave"){say("it opens itself afresh");leave();return}const what=c.press==="link"?link:retry??label.querySelector("button");if(!what){say("NOTHING TO PRESS");return}say("pressed");what.click()};
if(c.press==="button"){while(!label.querySelector("button"))await wait(.2)}else if(c.press)await wait(c.at);
if(c.press){press();if(c.link2)(async()=>{await wait(c.link2);say("Back to planning is pressed");link.click()})();if(c.then)(async()=>{while(!label.querySelector("button"))await wait(.2);say("pressed");label.querySelector("button").click()})();if(c.sign)setTimeout(()=>{came();say("a file arrived")},c.sign*1000);if(c.opens)setTimeout(()=>{busy.hidden=true;if(c.fetches){say("the open planner fetches a file of its own");import("/mod/late.js").then(()=>say("the open planner's own file arrived"),e=>say("THE OPEN PLANNER'S OWN FILE BROKE OFF",e.message))}if(c.own)setTimeout(()=>{const a=document.createElement("a");a.href="/own";a.textContent="Rooms";document.body.append(a);say("the open planner's own link is pressed");if(c.finger)a.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true}));a.click()},c.own*1000);let n=0;const tick=setInterval(()=>{if(++n===14){clearInterval(tick);say("STILL HERE 42 s after it opened, beingLeft() "+beingLeft()+", address "+location.pathname+location.search)}},3000)},c.opens*1000);if(c.again){await wait(c.again);press()}}
}
</script>`;

const servers = kinds.map((kind, i) => {
  const c = CASES[kind], inner = CTL + 20 + i, outer = CTL + 60 + i, asked = new Map(), ahead = {}; let count = 0;
  const answer = (q, r) => {
    const s = q.stream?.session ?? q.socket; s.labNo ??= ++count;
    const path = q.url.split("?")[0], what = `${q.method} ${path}`, n = (asked.get(what) ?? 0) + 1; asked.set(what, n);
    if (path.startsWith("/count/")) { r.writeHead(200, { "cache-control": "no-store" }); r.end((ahead[path.slice(6)] ?? []).join(", then ") || "never"); return; }
    if (path.startsWith("/ahead/")) {
      const same = q.headers["if-none-match"] === '"a"'; (ahead[path] ??= []).push(same ? "whether it had changed" : "for the whole file");
      r.writeHead(same ? 304 : 200, { "content-type": "image/webp", etag: '"a"', "cache-control": path.endsWith("n") ? "no-store" : "public, max-age=0, must-revalidate" });
      if (same) { r.end(); return; } r.write(Buffer.alloc(100000)); setTimeout(() => r.end(Buffer.alloc(200000)), 600); return;
    }
    if (!path.startsWith("/hold/") && !(what === "GET /" && n === 1) && path !== "/favicon.ico" && path !== "/quietLine.js") note({ i, server: `${q.method} ${q.url} (time ${n}) on line ${s.labNo}` });
    const h = { "cache-control": "no-store" };
    if (q.method === "HEAD") { setTimeout(() => { r.writeHead(200, h); r.end(); }, (c.tiny ?? 0) * 1000); return; }
    if (path === "/own") { setTimeout(() => { r.writeHead(200, { ...h, "content-type": "text/html" }); r.end(`<script>parent.postMessage({i:${i},what:"THE OPEN PLANNER'S OWN PAGE IS THERE",end:""},"*")</script>`); }, c.takes * 1000); return; }
    if (path === "/") { setTimeout(() => { r.writeHead(200, { ...h, "content-type": "text/html" }); r.end(page(kind, i)); }, c.slow && n > 1 ? 4000 : 0); return; }
    if (path === "/quietLine.js") { r.writeHead(200, { ...h, "content-type": "text/javascript" }); r.end(file); return; }
    if (path === "/mod/late.js") { setTimeout(() => { r.writeHead(200, { ...h, "content-type": "text/javascript" }); r.end("export const here=1"); }, 9000); return; }
    if (path === "/away") { setTimeout(() => { r.writeHead(200, { ...h, "content-type": "text/html" }); r.end(`<script>parent.postMessage({i:${i},what:"THE OTHER PAGE IS THERE",end:""},"*")</script>`); }, q.url.includes("held") ? c.held * 1000 : q.url.includes("late") ? 4000 : 0); return; }
    if (path.startsWith("/file/")) { r.writeHead(200, { ...h, "content-type": "image/webp", "content-length": "400000" }); r.write(Buffer.alloc(200000)); if (path === "/file/cut") setTimeout(() => (r.stream ? r.stream.close(2) : q.socket.destroy()), 700); return; }
    if (path.startsWith("/hold/")) { setTimeout(() => { r.writeHead(200, { ...h, "content-type": "application/octet-stream" }); r.end("ok"); }, n === 1 ? 4000 : 0); return; }
    r.writeHead(404); r.end();
  };
  const s = createSecureServer({ key, cert, allowHTTP1: true, settings: { maxConcurrentStreams: FULL } }, answer);
  s.on("sessionError", () => {}); s.on("error", (e) => note({ i, server: String(e) })); s.listen(inner);
  const open = new Set(); let frozen = null, refuseUntil = 0;
  net.createServer((a) => {
    if (Date.now() < refuseUntil) { a.resetAndDestroy(); return; }
    const b = net.connect(inner, "localhost"), pair = { dead: Boolean((c.silent || c.silentFor && now() - frozen < c.silentFor) && frozen !== null) }; open.add(pair);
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
// The page writes its own clock down every half second, and whoever comes after it says how long it stood still. What it says carries the time at
// which it was said: a line that comes in late was held up on its way.
const alone = (id) => { const kind = id.split("-")[0]; return `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width"><title>${id}</title><body>
<div id=busy data-opening><span role=status><span class=vv-activity-status__label>Preparing the room…</span></span> <a href="/next">Back to planning</a></div>
<script type=module>
${kind === "plain" ? "const watch=()=>{},beingLeft=()=>'(no file)';" : 'import {watch,beingLeft,leave} from "/quietLine.js";'}
const say=(what)=>fetch("/say?"+new URLSearchParams({i:"${id}",what,at:Date.now()}),{keepalive:true}).catch(()=>{}),wait=s=>new Promise(r=>setTimeout(r,s*1000));
const busy=document.getElementById("busy"),label=busy.querySelector("span span"),words=()=>busy.hidden?"(the planner is open)":label.textContent;
const kept=(k,v)=>{try{if(v===undefined)return sessionStorage.getItem("${id}"+k);sessionStorage.setItem("${id}"+k,v)}catch{return null}};
const been=kept("been");kept("been","1");
const end=async()=>{await wait(1);location.replace(${JSON.stringify(ORDER[ORDER.indexOf(id) + 1] ? "/alone?kind=" + ORDER[ORDER.indexOf(id) + 1] : "/done")})};
if(been){say("A FRESH PAGE after coming back; the one before stood still for "+(kept("still")??0)+" ms at the most and was last awake "+(Date.now()-kept("last"))+" ms ago");end()}
else{
let beat=Date.now(),still=0;setInterval(()=>{const t=Date.now();if(t-beat>still)kept("still",still=t-beat);kept("last",beat=t)},500);
watch(busy);say("the page starts");
addEventListener("pageshow",async e=>{if(!e.persisted)return;beat=Date.now();still=0;kept("still",0);say("KEPT BY THE BROWSER and shown again, it says: "+words()+", beingLeft() "+beingLeft());
 if("${kind}"==="open"){await wait(6);say("STILL HERE 6 s later, it says: "+words()+", beingLeft() "+beingLeft());end();return}
 ${kind === "plain" ? "label.textContent='Trying again…';fetch(location.pathname,{method:'HEAD',cache:'no-store'}).then(()=>{label.textContent='Trying again….';location.reload()},e=>say('THE TINY QUESTION FAILED: '+e.message));" : ""}
 for(let n=0;n<90;n++){await wait(.5);const again=label.querySelector("button");if(again){say("STILL HERE, it says: "+words()+"; pressed; it had stood still for "+still+" ms at the most");again.click();await wait(5)}}
 say("NOTHING CAME, it says: "+words()+"; it had stood still for "+still+" ms at the most");end()});
fetch("/slow").then(()=>say("the file arrived"),()=>say("the file broke off"));
${kind === "open" ? "await wait(.3);busy.hidden=true;say('the planner is open');" : ""}
${kind === "again" ? "await wait(.3);busy.hidden=true;say('the planner is open');await wait(.3);label.textContent='Loading the newer version…';busy.hidden=false;say('it is being loaded again');leave();" : ""}
await wait(1);say("the link is pressed");busy.querySelector("a").click();
}
</script>`; };
const hub = (h) => `<!doctype html><meta name=viewport content="width=device-width"><title>quiet line</title><body style="margin:2px"><p>Warming up</p><script>
addEventListener("message",({data:{i,freeze,what,end,out}})=>out?document.querySelectorAll("iframe")[i].src+="away?late":freeze?fetch("/freeze?i="+i+(freeze==="only"?"&only":"")).then(()=>document.querySelectorAll("iframe")[i].contentWindow.postMessage("frozen","*")):fetch("/say?"+new URLSearchParams({i,what,end})));
setTimeout(()=>{document.body.innerHTML=${JSON.stringify(servers.map((s) => `<iframe src="https://${h}:${s.outer}/" style="width:170px;height:96px;border:1px solid #999"></iframe>`).join(""))}},${Number(warm) * 1000});
setInterval(()=>fetch("/over").then(r=>r.text()).then(t=>{if(t==="yes")location.replace("/alone?kind=opening-1")}),1000)</script>`;
let over = false, done = false, asked = { id: "", heads: 0 }, tick = Date.now(), socketNo = 0, heard = Date.now(), waiting = null;
const wire = [], clock = () => new Date().toISOString().slice(11, 23), seen = (what) => wire.push(`${clock()} ${asked.id} ${what}`);
// A story of the browser's own Back is standing still: the fresh page was asked for, and since then nothing at all has come from the browser. Then the browser is looked at from outside, once in each story.
setInterval(() => { if (!waiting || waiting.told || Date.now() - heard < 5000) return; waiting.told = true; seen("NOTHING HAS COME FROM THE BROWSER FOR 5 s"); note({ i: asked.id, page: `(nothing has come from the browser for 5 s, ${clock()})` });
  if (process.env.ON_STILL) spawn("bash", [process.env.ON_STILL, asked.id, String(CTL)], { stdio: ["ignore", "inherit", "inherit"] }).on("error", () => {}); }, 250);
setInterval(() => { const t = Date.now(); if (t - tick > 2000) note({ i: asked.id, page: `(THIS PROGRAM ITSELF STOOD STILL for ${t - tick} ms)` }); tick = t; }, 500);
const controls = https.createServer({ key, cert }, (q, r) => {
  const no = q.socket.no ??= ++socketNo; if (over && !q.url.startsWith("/over")) { heard = Date.now(); seen(`${q.method} ${q.url.slice(0, 60)} on connection ${no}`); r.on("finish", () => seen(`answered ${q.method} ${q.url.slice(0, 40)} on connection ${no}`)); r.on("close", () => { if (!r.writableFinished) seen(`BROKEN OFF ${q.method} ${q.url.slice(0, 40)} on connection ${no}`); }); }
  const u = new URL(q.url, "https://x"); r.setHeader("cache-control", "no-store");
  if (u.pathname === "/hub") { agent = q.headers["user-agent"]; r.setHeader("content-type", "text/html"); r.end(hub(q.headers.host.split(":")[0])); return; }
  if (u.pathname === "/say") { const { i, what, end, at } = Object.fromEntries(u.searchParams), held = at ? Date.now() - at : 0; if (/^A FRESH PAGE/.test(what)) waiting = null; note({ i: ORDER.includes(i) ? i : Number(i), page: [what, end].filter(Boolean).join(": ") + (held > 1000 ? ` (SAID ${held} ms BEFORE IT CAME IN)` : "") }); }
  if (u.pathname === "/over") { r.end(over ? "yes" : "no"); return; }
  if (u.pathname === "/quietLine.js") { r.setHeader("content-type", "text/javascript"); r.end(file); return; }
  // Kept by the browser only without "no-store".
  // The first tiny question of the page that is being loaded again takes 5 s, so that the link is pressed before its answer.
  // The tiny question comes without the page's own query, so it belongs to the page that was asked for last.
  if (u.pathname === "/alone" && q.method === "HEAD") { asked.heads++; note({ i: asked.id, page: `(the tiny question, ${asked.heads})` }); setTimeout(() => r.end(), asked.id.startsWith("again") && asked.heads === 1 ? 5000 : 0); return; }
  if (u.pathname === "/alone") { const id = ORDER.includes(u.searchParams.get("kind")) ? u.searchParams.get("kind") : ORDER[0]; if (id !== asked.id) { asked = { id, heads: 0 }; waiting = null; } else { waiting = { told: false }; note({ i: id, page: "(the page is asked for once more)" }); } r.setHeader("cache-control", "no-cache"); r.setHeader("content-type", "text/html"); r.end(alone(id)); return; }
  if (u.pathname === "/next") { r.setHeader("cache-control", "no-cache"); r.setHeader("content-type", "text/html"); r.end("<!doctype html><title>next</title><p>The next page</p><script>setTimeout(()=>history.back(),1500)</script>"); return; }
  if (u.pathname === "/slow") { setTimeout(() => r.end("ok"), 20000); return; }
  if (u.pathname === "/done") done = true;
  if (u.pathname === "/freeze") servers[Number(u.searchParams.get("i"))]?.freeze(u.searchParams.has("only"));
  r.end("ok");
}).listen(CTL);
controls.on("connection", (c) => { const from = Date.now(), port = c.remotePort; if (over) seen(`a connection from port ${port}`); c.on("close", () => { if (over) seen(`the connection from port ${port} is closed after ${Date.now() - from} ms, ${c.bytesRead} bytes in, ${c.bytesWritten} out`); }); });
controls.on("secureConnection", (c) => { c.no = ++socketNo; if (over) seen(`port ${c.remotePort} is connection ${c.no}`); });
controls.on("tlsClientError", (e, c) => { if (over) seen(`port ${c.remotePort}: ${e.code ?? e.message}`); });

console.log(`open https://localhost:${CTL}/hub`);
for (let n = 0; n < 1200 && agent === "never came"; n++) await new Promise((r) => setTimeout(r, 100));
// Whoever is cut off by a time limit leaves the lines so far.
const saveNow = () => writeFileSync(join(folder, `results-${name}.json`), JSON.stringify({ name, agent, unfinished: true, lines, wire }, null, 1)), saving = setInterval(saveNow, 5000);
// Watched for so long after the last page was ready, and two minutes after the start at the most.
const last = () => (servers.every((s) => s.frozen !== null) ? Math.max(...servers.map((s) => s.frozen)) : Infinity);
if (agent !== "never came") while (now() < Math.min(last() + watching, 120 + watching)) await new Promise((r) => setTimeout(r, 500));
over = true; const until = Date.now() + Math.min(Number(process.env.LIMIT ?? 1e6), 45 + ROUNDS * 22) * 1000; while (Date.now() < until && !done && agent !== "never came") await new Promise((r) => setTimeout(r, 100));
clearInterval(saving); if (ROUNDS && !done) console.log(`THE PAGES ABOUT BACK WERE NOT THROUGH: the last was ${asked.id}`);
const out = { name, agent, watch: watching, when: new Date().toISOString(), cases: { "the file under test": [createHash("sha256").update(file).digest("hex").slice(0, 12)] } };
console.log(`\nRESULTS ${name}\n${agent}\nTimes are seconds since the line went dead, or since the page was ready where the line is good.`);
kinds.forEach((kind, i) => {
  const zero = servers[i].frozen ?? 0;
  const said = lines.filter((l) => l.i === i).map(({ t, i: _, ...l }) => `${String(Math.round((t - zero) * 10) / 10).padStart(6)}  ${l.page ? "page:   " + l.page : l.server ? "server: " + l.server : "line:   " + l.relay}`);
  out.cases[kind] = said; console.log(`== ${kind}`); for (const l of said) console.log("  " + l.slice(0, 200));
});
for (const id of ORDER) {
  const mine = lines.filter((l) => l.i === id); if (!mine.length) continue; const kind = `${ALONE[id.split("-")[0]]} (${id.split("-")[1]})`, said = mine.map((l) => `${String(Math.round((l.t - mine[0].t) * 10) / 10).padStart(6)}  page:   ${l.page}`);
  out.cases[kind] = said; console.log(`== ${kind}`); for (const l of said) console.log("  " + l);
}
out.wire = wire; writeFileSync(join(folder, `results-${name}.json`), JSON.stringify(out, null, 1));
process.exit(0);
