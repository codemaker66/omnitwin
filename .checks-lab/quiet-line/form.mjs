// Safari keeps a script that was asked for ahead and broke off half way, and hands it to every later page. The small script that makes it let go
// has to be a file of its own, because the page rule of the planner's address allows no script inside the page. A plain script holds the page up until
// it has arrived, so it stands after the first sheet and before the links. Does it work like that, and does Safari draw the first sheet while it never
// comes? Safari shows nothing of a page before there is enough on it: more than 200 letters, or a picture or a drawing of a fixed size over 32 by 32.
// So this sheet has a drawing of a fixed size, as the planner's has. The page says when it was first drawn, and SHOT takes a picture of the screen.
// A small page built like the planner's, under that rule: a first sheet with a plain link of its own, a first script with its own few files, then
// later ones whose links a script adds while the page runs, a waiting screen with "Try again" and "Back to planning", and the real quietLine.js.
//
// Each case is a page of its own. On its first load something breaks off half way: by the server, or because the line under it goes dead without a
// word. Then a person's press is played, up to four loads. From the second load on the server gives everything whole. The server writes down who asked.
//
//   [SHOT="screencapture -x"] node form.mjs <name for the results> <seconds at the most> <first port> <folder with key.pem and cert.pem>
//
// Open https://localhost:<first port>/hub in the browser under test.
import { createSecureServer } from "node:http2";
import https from "node:https";
import net from "node:net";
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const [name = "browser", most = "420", first = "24000", folder = "."] = process.argv.slice(2), CTL = Number(first), here = dirname(fileURLToPath(import.meta.url));
const key = readFileSync(join(folder, "key.pem")), cert = readFileSync(join(folder, "cert.pem"));
const FILE = readFileSync(join(here, "brokenFiles.js"), "utf8"), quiet = readFileSync(join(here, "quietLine.js")), font = readFileSync(join(here, "lab.ttf"));

// form: where the small script is: "after" the first sheet, in the "head", or "inside" the page itself; "today" is no script and the links in the head.
// cut: this file is cut off by the server on the
// first load. dead: the line dies while this file is on its way. press: "sheet" is the first sheet's own link, "again" the button on the end screen or
// in the line of words. at: when it is pressed, otherwise as soon as it is there. most: when this load is given up, in seconds.
const CASES = {
  "control, with the file: everything comes whole, then a reload": { form: "after", press: "reload" },
  "without it: a later script is cut off, Try again is pressed": { cut: "l2.js", press: "again" },
  "inside the page, where the page's rule forbids it: a later script is cut off, Try again is pressed": { form: "inside", cut: "l2.js", press: "again" },
  "WITH THE FILE: a later script is cut off, Try again is pressed": { form: "after", cut: "l2.js", press: "again" },
  "WITH THE FILE: a script of the first sheet's is cut off, its own link is pressed": { form: "after", cut: "a.js", press: "sheet" },
  "WITH THE FILE: the line dies under a later script, Try again is pressed": { form: "after", dead: "l2.js", press: "again" },
  "WITH THE FILE: a font is cut off, then a reload": { form: "after", cut: "lab.ttf", press: "reload" },
  "as today, no file and the links in the head, and the line dies right after the page: is the first sheet drawn?": { form: "today", dead: "page", press: "sheet", at: 14 },
  "WITH THE FILE, after the sheet, and it never comes: is the first sheet drawn?": { form: "after", dead: "brokenFiles.js", press: "sheet", at: 14 },
  "the file in the head, and it never comes: is the first sheet drawn?": { form: "head", dead: "brokenFiles.js", press: "sheet", at: 14, most: 17 },
};
// And three pages after those, for the browser's own Back, which on a phone is a swipe: somebody leaves with "Back to planning" and comes back. The
// first was still opening and must start afresh; the second was open and must stay as it is; the third was open and just being loaded again, so it
// must start afresh as well.
const ALONE = { opening: "left while it opened, and back", open: "left when it was open, and back", again: "left while the open planner was being loaded again, and back" }, ORDER = Object.keys(ALONE);
const kinds = Object.keys(CASES), lines = [], start = Date.now(), now = () => Math.round((Date.now() - start) / 100) / 10;
const note = (i, who, what) => { lines.push({ t: now(), i, who, what }); console.log(`${String(now()).padStart(6)} ${String(i).padStart(2)} ${who}: ${what}`); };
const LIVE = "public, max-age=0, must-revalidate"; // as the live host says it
const lates = (c) => Array.from({ length: c.later ?? 3 }, (_, n) => `l${n + 1}.js`);

const TAG = `<script src="/s/brokenFiles.js"></script>`, RULE = `default-src 'self'; script-src 'self' 'nonce-lab'; style-src 'self' 'unsafe-inline'; connect-src 'self' https://localhost:${CTL}`; // the test's own scripts carry the nonce
const LINKS = `<link rel=modulepreload href="/s/quietLine.js"><link rel=modulepreload href="/s/a.js"><link rel=modulepreload href="/s/b.js"><link rel=preload href="/s/lab.ttf" as=font type="font/ttf" crossorigin>`;
const page = (i, n) => { const c = CASES[kinds[i]]; return `<!doctype html><html lang=en><head><meta charset=utf-8><meta name=viewport content="width=device-width"><title>${kinds[i]}</title>
<script nonce=lab>
const from=performance.now(),after=()=>Math.round(performance.now()-from)+" ms",N=${n},C=${JSON.stringify(c)},LATER=${JSON.stringify([...lates(c), "app.js"])};
const say=what=>fetch("https://localhost:${CTL}/say?"+new URLSearchParams({i:${i},n:N,what}),{mode:"no-cors",keepalive:true}).catch(()=>{}),wait=ms=>new Promise(r=>setTimeout(r,ms));
let broke=0,opened=false,started=false;
addEventListener("error",e=>{if(e.target.rel&&!opened){broke++;if(broke<4)say("the link for "+e.target.href.split("/s/")[1]+" says error, after "+after());if(broke===4)say("and more of them")}},true);
addEventListener("securitypolicyviolation",e=>say("the page's rule stopped something: "+e.effectiveDirective+" "+e.blockedURI));
const next=()=>location.replace("https://localhost:${CTL}/next?i=${i}"),visible=q=>[...document.querySelectorAll(q)].at(-1);
const width=()=>Math.round(document.getElementById("wide").getBoundingClientRect().width);
const sheet=()=>{const p=document.getElementById("paper"),f=performance.getEntriesByName("first-contentful-paint")[0];say("the first sheet is "+(p&&p.getBoundingClientRect().height>0?"THERE":"MISSING")+", its words are "+(p&&getComputedStyle(p.querySelector("p")).visibility==="visible"?"there":"not there")+", first drawn "+(f?"after "+Math.round(f.startTime)+" ms":"not yet")+", at "+after())};
if(N===1&&(C.dead==="brokenFiles.js"||C.dead==="page")){setTimeout(sheet,4000);setTimeout(sheet,12600)}
else setTimeout(sheet,1500);
setTimeout(()=>{say("GIVEN UP on this load after "+after()+", the page says: "+(document.body?.innerText??"nothing at all").replace(/\\s+/g," ").slice(0,120));next()},(N===1&&C.most||60)*1000);
(async()=>{
 const pressed=(what,el)=>{say("pressed: "+what);el.click()};
 for(;;){
  await wait(100);
  if(opened){await wait(700);
   if(C.cut==="lab.ttf"||N===1){await document.fonts.load("20px Lab").catch(()=>{});say("the word in the test font is "+width()+" wide, "+(width()>200?"the font is there":"THE FONT IS MISSING"))}
   if(N===1&&C.press==="reload"){await wait(300);location.reload()}else next();return}
  if(N>=4){if(performance.now()-from>3000){next();return}continue}
  if(C.press==="sheet"&&visible("#paper a")&&(C.at&&N===1?performance.now()-from>C.at*1000:broke&&!started&&performance.now()-from>1800)){pressed("Try again on the first sheet",visible("#paper a"));return}
  if(C.press==="again"&&visible("#busy button")){await wait(400);pressed("Try again, the page says: "+visible("#busy").innerText.replace(/\\s+/g," "),visible("#busy button"));return}
 }
})();
</script>
${c.form === "inside" ? `<script>${FILE}</script>` : c.form === "head" ? TAG : c.form === "today" ? LINKS : ""}
</head>
<body>
<style>html{background:#eef3f0}#paper{position:fixed;inset:0;z-index:9;background:#eef3f0;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;padding-bottom:6vh;font-size:clamp(38px,min(7vh,6vw),76px)}#paper svg{width:4.4em;height:1em;margin-bottom:30px}#paper p{position:absolute;left:0;right:0;bottom:6vh;margin:0;text-align:center;font:500 16px/1.4 Arial,sans-serif;visibility:hidden;animation:paper-waits 0s 12s forwards}@keyframes paper-waits{to{visibility:visible}}@font-face{font-family:Lab;src:url(/s/lab.ttf)}</style>
<div id=paper><svg viewBox="0 0 440 100" fill="#28543f" role=img aria-label="First sheet"><path d="M0 100V0h30l70 60V0h30v100h-30L30 40v60z"/><circle cx="230" cy="50" r="50"/><path d="M310 0h130v30H340v70h-30z"/></svg><p>This is taking longer than it should. <a href="">Try again</a></p></div>
${c.form === "after" ? TAG : ""}
${c.form === "today" ? "" : LINKS}
<link rel=stylesheet href="/s/one.css"><link rel=stylesheet href="/s/two.css">
<div id=busy data-opening><span role=status><span class=vv-activity-status__label>Preparing the room…</span></span> <a href="/other">Back to planning</a></div>
<p><span id=wide style="font:20px Lab,monospace">AAAA</span></p>
<script type=module src="/s/entry.js"></script>
</body></html>`; };

const SCRIPTS = (c) => ({
  "entry.js": `import {a} from "./a.js";import {b} from "./b.js";import {watch,leave,beingLeft} from "./quietLine.js";
started=true;const busy=document.getElementById("busy");watch(busy);document.getElementById("paper").remove();
for(const f of LATER){const l=document.createElement("link");l.rel="modulepreload";l.href="/s/"+f;document.head.append(l)}
import("./app.js").then(m=>{opened=true;busy.hidden=true;say("OPENED after "+after()+", with "+a+", "+b+" and "+m.all+" later ones")},error=>{
 say("it couldn't open: "+error.message);if(beingLeft())return;
 const retry=document.createElement("button");retry.textContent="Try again";retry.addEventListener("click",()=>leave(retry));
 busy.replaceChildren("The room couldn’t open. ",retry," ",busy.querySelector("a"))});`,
  "a.js": `/*${"x".repeat(60000)}*/export const a="a";`, "b.js": `export const b="b";`, "quietLine.js": quiet, "brokenFiles.js": FILE, "lab.ttf": Buffer.concat([font]),
  "one.css": `#busy{font:20px Arial,sans-serif;margin:40px}/*${"x".repeat(20000)}*/`, "two.css": `#wide{color:#28543f}/*${"x".repeat(20000)}*/`,
  "app.js": lates(c).map((f, n) => `import {n as n${n}} from "./${f}";`).join("") + `export const all=[${lates(c).map((_, n) => "n" + n).join(",")}].length;`,
  ...Object.fromEntries(lates(c).map((f) => [f, `/*${"x".repeat(c.slow ? 3000 : 60000)}*/export const n=1;`])),
});

// A picture of the screen, where the caller says how: with the first sheet there and before its words, then with them.
const shots = (i, c) => { if (!process.env.SHOT || !/^(page|brokenFiles\.js)$/.test(c.dead)) return; for (const s of [4.5, 13]) setTimeout(() => { const [run, ...rest] = process.env.SHOT.split(" "), file = join(folder, `screen-${name}-${i}-${s}s.png`); spawn(run, [...rest, file], { stdio: "ignore" }).on("error", (e) => note(i, "server", "no picture: " + e.message)).on("close", (k) => note(i, "server", `a picture of the screen after ${s} s${k ? ", failed with " + k : ""}`)); }, s * 1000); };

const pages = kinds.map((kind, i) => {
  const c = CASES[kind], inner = CTL + 20 + i, outer = CTL + 60 + i, files = SCRIPTS(c), got = {}; let loads = 0, frozen = false, heads = 0, late = 0;
  const die = (ms) => setTimeout(() => { frozen = true; let k = 0; for (const p of open) if (!p.dead) { p.dead = true; k++; } note(i, "line", `${k} connection(s) dead from here`); }, ms);
  const s = createSecureServer({ key, cert, allowHTTP1: true, settings: { maxConcurrentStreams: 160 } }, (q, r) => {
    const path = q.url.split("?")[0];
    if (path === "/") { if (q.method === "HEAD") { note(i, "server", "the tiny question"); r.writeHead(200, { "cache-control": LIVE }); r.end(); return; } loads++; note(i, "server", `load ${loads} of the page${heads ? `, after ${heads} HEAD(s)` : ""}`); r.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": LIVE, "content-security-policy": RULE }); r.end(page(i, loads)); if (loads === 1) shots(i, c); return; }
    if (path === "/other") { note(i, "server", `the other page is asked for, after ${heads} HEAD(s)`); r.writeHead(200, { "content-type": "text/html", "cache-control": LIVE }); r.end(`<!doctype html><title>other</title><a href="/">back to the planner</a><script>setTimeout(()=>document.querySelector("a").click(),1500)</script>`); return; }
    if (path.startsWith("/s/")) {
      const f = path.slice(3), text = files[f]; if (text === undefined) { r.writeHead(404); r.end(); return; }
      if (c.dead === "page" && loads === 1) { if (!frozen) die(0); frozen = true; return; } // the page came whole, and nothing after it
      const h = { "content-type": f.endsWith("ttf") ? "font/ttf" : f.endsWith("css") ? "text/css" : "text/javascript", "cache-control": LIVE, etag: `"${f}"`, "access-control-allow-origin": "*" }, body = Buffer.from(text);
      if (q.method === "HEAD") { heads++; if (heads <= 3) note(i, "server", `HEAD ${f}`); r.writeHead(200, h); r.end(); return; }
      const times = got[f] = (got[f] ?? 0) + 1; if (/^(a|l2|brokenFiles)\.js$|ttf/.test(f)) note(i, "server", `GET ${f} (time ${times})`);
      if (loads === 1 && times === 1 && (f === c.cut || f === c.dead)) {
        r.writeHead(200, { ...h, "content-length": String(body.length) }); r.write(body.subarray(0, body.length >> 1));
        if (f === c.cut) setTimeout(() => (r.stream ? r.stream.close(2) : q.socket.destroy()), 900);
        else die(900);
        return;
      }
      if (q.headers["if-none-match"] === h.etag) { r.writeHead(304, h); r.end(); return; }
      if (c.slow && loads === 1 && /^l\d/.test(f)) { late++; r.writeHead(200, { ...h, "content-length": String(body.length) }); r.write(body.subarray(0, 1000)); const t = setTimeout(() => r.end(body.subarray(1000)), 20000); r.on("close", () => clearTimeout(t)); return; }
      r.writeHead(200, h); r.end(body); return;
    }
    r.writeHead(404); r.end();
  });
  s.on("sessionError", () => {}); s.on("error", (e) => note(i, "server", String(e))); s.listen(inner);
  const open = new Set();
  net.createServer((a) => {
    const b = net.connect(inner, "localhost"), pair = { dead: false }; open.add(pair); if (frozen) note(i, "line", "a new connection");
    a.on("data", (d) => { if (!pair.dead) b.write(d); }); b.on("data", (d) => { if (!pair.dead) a.write(d); });
    const end = (who) => () => { if (!pair.dead) { a.destroy(); b.destroy(); } else if (who === "browser") note(i, "line", "the browser dropped a dead connection"); open.delete(pair); };
    a.on("close", end("browser")); b.on("close", end("server")); a.on("error", () => {}); b.on("error", () => {});
  }).listen(outer);
  return { outer };
});

const alone = (kind) => `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width"><title>${ALONE[kind]}</title><body>
<div id=busy data-opening><span role=status><span class=vv-activity-status__label>Preparing the room…</span></span> <a href="/elsewhere">Back to planning</a></div>
<script type=module>
import {watch,beingLeft,leave} from "/quietLine.js";
let been=null;try{been=sessionStorage.getItem("${kind}");sessionStorage.setItem("${kind}","1")}catch{}
const say=what=>fetch("/say?"+new URLSearchParams({i:${kinds.length + ORDER.indexOf(kind)},n:been?2:1,what}),{keepalive:true}).catch(()=>{}),wait=s=>new Promise(r=>setTimeout(r,s*1000));
const busy=document.getElementById("busy"),label=busy.querySelector("span span"),end=async()=>{await wait(1);location.replace(${JSON.stringify(ORDER[ORDER.indexOf(kind) + 1] ? "/alone?kind=" + ORDER[ORDER.indexOf(kind) + 1] : "/done")})};
if(been){say("A FRESH PAGE after coming back");end()}
else{
watch(busy);say("the page starts");
addEventListener("pageshow",async e=>{if(!e.persisted)return;say("KEPT BY THE BROWSER and shown again, it says: "+(busy.hidden?"(the planner is open)":label.textContent)+", beingLeft() "+beingLeft());
 await wait(6);say("STILL HERE 6 s later, it says: "+(busy.hidden?"(the planner is open)":label.textContent)+", beingLeft() "+beingLeft());end()});
fetch("/slow").then(()=>say("the file arrived"),()=>say("the file broke off"));
${kind === "opening" ? "" : "await wait(.3);busy.hidden=true;say('the planner is open');"}
${kind === "again" ? "await wait(.3);label.textContent='Loading the newer version…';busy.hidden=false;say('it is being loaded again');leave();" : ""}
await wait(1);say("the link is pressed");busy.querySelector("a").click();
}
</script>`;
const asked = {};
let agent = "never came", done = false, at = 0;
const go = (r, i) => { at = i; r.writeHead(302, { location: i < pages.length ? `https://localhost:${pages[i].outer}/` : "/alone?kind=opening", "cache-control": "no-store" }); r.end(); };
https.createServer({ key, cert }, (q, r) => {
  const u = new URL(q.url, "https://x");
  if (u.pathname === "/hub") { agent = q.headers["user-agent"]; go(r, 0); return; }
  if (u.pathname === "/next") { go(r, Math.max(at, Number(u.searchParams.get("i")) + 1)); return; }
  if (u.pathname === "/say") note(Number(u.searchParams.get("i")), "page", `load ${u.searchParams.get("n")}: ${u.searchParams.get("what")}`);
  if (u.pathname === "/quietLine.js") { r.writeHead(200, { "cache-control": "no-store", "content-type": "text/javascript" }); r.end(quiet); return; }
  if (u.pathname === "/slow") { setTimeout(() => r.end("ok"), 20000); return; }
  // Kept by the browser only without "no-store". The tiny question comes without the page's query, so the last page asked for is the one that asks. The
  // first question of the page that is being loaded again takes 5 s, so that the link is pressed before its answer.
  if (u.pathname === "/alone") {
    const head = q.method === "HEAD", kind = head ? asked.kind : asked.kind = ALONE[u.searchParams.get("kind")] ? u.searchParams.get("kind") : ORDER[0], n = asked[q.method + kind] = (asked[q.method + kind] ?? 0) + 1;
    note(kinds.length + ORDER.indexOf(kind), "server", head ? `the tiny question (${n})` : `load ${n} of the page`); at = pages.length;
    setTimeout(() => { r.writeHead(200, { "cache-control": "no-cache", "content-type": "text/html" }); r.end(head ? "" : alone(kind)); }, head && n === 1 && kind === "again" ? 5000 : 0); return;
  }
  if (u.pathname === "/elsewhere") { r.writeHead(200, { "cache-control": "no-cache", "content-type": "text/html" }); r.end("<!doctype html><title>elsewhere</title><p>The other page</p><script>setTimeout(()=>history.back(),1500)</script>"); return; }
  if (u.pathname === "/done") done = true;
  r.writeHead(200, { "cache-control": "no-store", "access-control-allow-origin": "*", "content-type": "text/html" }); r.end("ok");
}).listen(CTL);

console.log(`open https://localhost:${CTL}/hub`);
while (!done && now() < Number(most) && !(agent === "never came" && now() > 150)) await new Promise((r) => setTimeout(r, 300));
console.log(`\nRESULTS ${name}\n${agent}\n${done ? "every case was played" : "STOPPED by the clock in case " + at}`);
const cases = {};
kinds.forEach((kind, i) => {
  const mine = lines.filter((l) => l.i === i), zero = mine[0]?.t ?? 0, opened = mine.filter((l) => /OPENED/.test(l.what)).map((l) => l.what.match(/load \d+/)[0]);
  const said = cases[kind] = [opened.length ? "opened at " + opened.join(" and ") : "NEVER OPENED", ...mine.map((l) => `${String(Math.round((l.t - zero) * 10) / 10).padStart(6)}  ${l.who}: ${l.what}`)];
  console.log(`== ${i} ${kind}`); for (const l of said) console.log("  " + l.slice(0, 230));
});
ORDER.forEach((kind, k) => {
  const mine = lines.filter((l) => l.i === kinds.length + k), zero = mine[0]?.t ?? 0, has = (what) => mine.some((l) => l.what.includes(what));
  const said = cases[ALONE[kind]] = [`${has("KEPT BY THE BROWSER") ? "kept by the browser" : "not kept"}, ${has("A FRESH PAGE") ? "loaded afresh" : has("STILL HERE") ? "stayed as it was" : "NOT SEEN TO ITS END"}`, ...mine.map((l) => `${String(Math.round((l.t - zero) * 10) / 10).padStart(6)}  ${l.who}: ${l.what}`)];
  console.log(`== ${kinds.length + k} ${ALONE[kind]}`); for (const l of said) console.log("  " + l.slice(0, 230));
});
writeFileSync(join(folder, `results-${name}.json`), JSON.stringify({ name, agent, done, when: new Date().toISOString(), cases }, null, 1));
process.exit(0);
