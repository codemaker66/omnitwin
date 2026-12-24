// Does "Try again" work in this browser after a script broke off half way? The planner asks for its scripts ahead with <link rel=modulepreload>,
// and WebKit's bug 270357 says that a script which failed that way stays failed on the next page too.
//
// Each case is a page of its own. On its first load one of three scripts is cut off half way: by the server, or because the line under it goes
// dead without a word. import() fails, the page does what the case says, and loads itself again, up to four times. From the second time on the
// server gives every script whole. The server writes down who asked for what.
//
//   node module.mjs <name for the results> <seconds at the most> <first port> <folder with key.pem and cert.pem>
//
// Open https://localhost:<first port>/hub in the browser under test.
import { createSecureServer } from "node:http2";
import https from "node:https";
import net from "node:net";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [name = "browser", most = "420", first = "24000", folder = "."] = process.argv.slice(2), CTL = Number(first);
const key = readFileSync(join(folder, "key.pem")), cert = readFileSync(join(folder, "cert.pem"));

// ahead: the scripts are asked for with modulepreload first. how: what breaks the script (cut: the server, dead: the line, stop: window.stop()).
// before: what the page does before it loads itself again. by: how it does that. then: how the next load asks for the scripts.
const CASES = {
  "control: every script comes whole, then a reload": { ahead: true, how: "whole" },
  "a script is cut off, then a plain reload": { ahead: true, how: "cut" },
  "a script is cut off, it was not asked for ahead": { how: "cut" },
  "a script is cut off, a whole fetch of it, then a reload": { ahead: true, how: "cut", before: "whole" },
  "a script is cut off, only its head is asked for, then a reload": { ahead: true, how: "cut", before: "head" },
  "a script is cut off, its head is asked for and called off at once, then a reload": { ahead: true, how: "cut", before: "head, called off" },
  "a script is cut off, then a reload that asks for nothing ahead": { ahead: true, how: "cut", then: "not ahead" },
  "a script is cut off, then a reload under new addresses": { ahead: true, how: "cut", then: "new addresses" },
  "a script is on its way when stop() comes, then a reload": { ahead: true, how: "stop" },
  "a script is cut off, then to another page and from there back by a link": { ahead: true, how: "cut", by: "link" },
  "the line dies under a script, then a plain reload": { ahead: true, how: "dead" },
  "the line dies under a script, only its head is asked for, then a reload": { ahead: true, how: "dead", before: "head" },
};
const kinds = Object.keys(CASES), lines = [], start = Date.now(), now = () => Math.round((Date.now() - start) / 100) / 10, note = (i, who, what) => { lines.push({ t: now(), i, who, what }); console.log(`${String(now()).padStart(6)} ${String(i).padStart(2)} ${who}: ${what}`); };
const LIVE = "public, max-age=0, must-revalidate"; // as the live host says it

const again = (i, n) => CASES[kinds[i]].then === "new addresses" && n > 1 ? "?" + n : "";
const page = (i, n) => `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width"><title>${kinds[i]}</title><p>${kinds[i]}, load ${n}</p>
${again(i, n) ? `<script type=importmap>${JSON.stringify({ imports: Object.fromEntries(["one", "two", "three"].map((f) => [`/s/${f}.js`, `/s/${f}.js${again(i, n)}`])) })}</script>` : ""}
<script type=module>
const c=${JSON.stringify(CASES[kinds[i]])},n=${n},from=performance.now(),after=()=>Math.round(performance.now()-from)+" ms";
const say=what=>fetch("https://localhost:${CTL}/say?"+new URLSearchParams({i:${i},n,what}),{mode:"no-cors",keepalive:true}).catch(()=>{}),wait=ms=>new Promise(r=>setTimeout(r,ms));
const files=["one","two","three"].map(f=>location.origin+"/s/"+f+".js${again(i, n)}");
if(c.ahead&&!(n>1&&c.then==="not ahead"))for(const href of files){const link=document.createElement("link");link.rel="modulepreload";link.href=href;link.onerror=()=>say("the link for "+href.split("/s/")[1]+" says error, after "+after());document.head.append(link)}
await wait(400);
if(n===1&&c.how==="stop")setTimeout(()=>{say("stop()");stop()},2500);
const next=()=>location.replace("https://localhost:${CTL}/next?i=${i}");
if(n===1&&c.how==="dead")setTimeout(()=>{say("a tiny question goes out");fetch("/tiny",{method:"HEAD",cache:"no-store"}).then(()=>say("the tiny question is answered"),()=>say("the tiny question broke off"))},11000);
setTimeout(()=>{say("GIVEN UP on this load after 45 s");next()},45000);
try{const m=await import(files[0]);say("OPENED after "+after()+", "+m.all);await wait(600);if(c.how==="whole"&&n===1)location.reload();else next()}
catch(e){
 await say("import() failed after "+after()+": "+e.message);
 const seen=performance.getEntriesByType("resource").map(f=>f.name);
 await say("the browser's own list: "+files.map(f=>f.split("/s/")[1]+" "+(seen.includes(f)?"there":"NOT there")).join(", ")+"; it "+("responseStatus" in PerformanceResourceTiming.prototype?"knows":"doesn't know")+" a file's status");
 await wait(700);
 if(n>=4){next()}
 else{
  const lost=files.filter(f=>!seen.includes(f)||f.includes("two.js"));
  if(c.before==="whole")for(const f of lost)fetch(f).catch(()=>{});
  if(c.before==="head")for(const f of lost)fetch(f,{method:"HEAD"}).catch(()=>{});
  if(c.before==="head, called off")for(const f of lost){const off=new AbortController();fetch(f,{method:"HEAD",signal:off.signal}).catch(()=>{});off.abort()}
  if(c.by==="link")location.assign("/other");else location.reload();
 }
}
</script>`;

const pages = kinds.map((kind, i) => {
  const c = CASES[kind], inner = CTL + 20 + i, outer = CTL + 60 + i, got = {}; let loads = 0, frozen = false;
  const s = createSecureServer({ key, cert, allowHTTP1: true }, (q, r) => {
    const path = q.url.split("?")[0];
    if (path === "/") { loads++; note(i, "server", `load ${loads} of the page`); r.writeHead(200, { "content-type": "text/html", "cache-control": LIVE }); r.end(page(i, loads)); return; }
    if (path === "/other") { r.writeHead(200, { "content-type": "text/html", "cache-control": LIVE }); r.end(`<!doctype html><title>other</title><a href="/">back to the planner</a><script>setTimeout(()=>document.querySelector("a").click(),1200)</script>`); return; }
    if (path.startsWith("/s/")) {
      const f = path.slice(3), say = `${q.method} ${f}`, times = got[say] = (got[say] ?? 0) + 1, tag = `"${f}"`; note(i, "server", `${say} (time ${times})`);
      const text = f === "one.js" ? `import {two} from "./two.js";import {three} from "./three.js";export const all="with "+two+" and "+three;` : `/*${"x".repeat(60000)}*/export const ${f.slice(0, -3)}="${f.slice(0, -3)}";`;
      const h = { "content-type": "text/javascript", "cache-control": LIVE, etag: tag, "access-control-allow-origin": "*" };
      if (q.method === "HEAD") { r.writeHead(200, h); r.end(); return; }
      if (f === "two.js" && loads === 1 && times === 1 && c.how !== "whole") {
        r.writeHead(200, { ...h, "content-length": String(text.length) }); r.write(text.slice(0, 30000));
        if (c.how === "cut") setTimeout(() => (r.stream ? r.stream.close(2) : q.socket.destroy()), 900);
        if (c.how === "dead") setTimeout(() => { frozen = true; let k = 0; for (const p of open) if (!p.dead) { p.dead = true; k++; } note(i, "line", `${k} connection(s) dead from here`); }, 900);
        return;
      }
      if (q.headers["if-none-match"] === tag) { r.writeHead(304, h); r.end(); return; }
      r.writeHead(200, h); r.end(text); return;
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

let agent = "never came", done = false, at = 0, since = Date.now();
const go = (r, i) => { at = i; since = Date.now(); r.writeHead(302, { location: i < pages.length ? `https://localhost:${pages[i].outer}/` : "/done", "cache-control": "no-store" }); r.end(); };
https.createServer({ key, cert }, (q, r) => {
  const u = new URL(q.url, "https://x");
  if (u.pathname === "/hub") { agent = q.headers["user-agent"]; go(r, 0); return; }
  if (u.pathname === "/next") { go(r, Math.max(at, Number(u.searchParams.get("i")) + 1)); return; }
  if (u.pathname === "/say") note(Number(u.searchParams.get("i")), "page", `load ${u.searchParams.get("n")}: ${u.searchParams.get("what")}`);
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
writeFileSync(join(folder, `results-${name}.json`), JSON.stringify({ name, agent, done, when: new Date().toISOString(), cases }, null, 1));
process.exit(0);
