// Two made-up servers on this machine, the page's own and one of another origin that answers as the API does, and the browser that OPEN_WITH opens.
// Plain http: a browser counts this machine's own address as safe, and a simulated iPhone never came to trust a certificate made for it (three runs). The page says first whether it does.
// The page plays its cases by itself and says what it saw; the server says what reached it.
//   OPEN_WITH="<command that opens an address>" node serve.mjs <name> <seconds at the most> <a folder for the results>
import { execFile } from "node:child_process";
import http from "node:http";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const [name = "browser", most = "200", folder = "."] = process.argv.slice(2);
const here = dirname(fileURLToPath(import.meta.url));
const [PAGES, API] = ["http://localhost:24000", "http://localhost:24001"];
const half = "", cases = readFileSync(join(here, "cases.js"));
const lines = [], start = Date.now();
const note = (who, what) => { lines.push({ t: Date.now() - start, who, what }); console.log(`${String((Date.now() - start) / 1000).padStart(8)} ${who}: ${what}`); };
const openIt = (address) => new Promise((done) => {
  const [command, ...rest] = (process.env.OPEN_WITH ?? "").split(" ");
  if (command === "") { done(); return; }
  execFile(command, [...rest, address], (error) => { if (error) note("server", `could not open: ${error.message.slice(0, 200)}`); done(); });
});
const bodyOf = (request) => new Promise((done) => { const all = []; request.on("data", (one) => all.push(one)); request.on("end", () => done(Buffer.concat(all).toString("utf8"))); });

const finish = () => {
  writeFileSync(join(folder, `results-${name}.json`), JSON.stringify(lines, null, 1));
  const over = lines.some(({ who, what }) => who === "second" && what.includes("the end"));
  note("server", over ? "played to its end" : "THE PAGE DID NOT REACH ITS END");
  process.exit(over ? 0 : 1);
};
setTimeout(finish, Number(most) * 1000);

http.createServer(async (request, response) => {
  const url = new URL(request.url, PAGES);
  if (url.pathname === "/half.js" || url.pathname === "/cases.js") { response.writeHead(200, { "content-type": "text/javascript", "cache-control": "no-store" }); response.end(url.pathname === "/half.js" ? half : cases); return; }
  if (url.pathname === "/favicon.ico") { response.writeHead(204); response.end(); return; }
  if (url.pathname === "/say") { for (const one of (await bodyOf(request)).split("\n")) note(url.searchParams.get("who"), one); response.end("ok"); return; }
  if (url.pathname === "/open") { response.end("ok"); await openIt(`${PAGES}${await bodyOf(request) || url.searchParams.get("to")}`); return; }
  if (url.pathname === "/arrived") { response.writeHead(200, { "content-type": "application/json" }); response.end(JSON.stringify(arrived)); return; }
  if (url.pathname === "/end") { response.end("ok"); setTimeout(finish, 500); return; }
  response.writeHead(200, { "content-type": "text/html", "set-cookie": "a_cookie=1; Path=/" });
  response.end(`<!doctype html><meta name=viewport content="width=device-width"><title>${url.pathname}</title><p id=now style="font:20px sans-serif">${url.pathname}${url.search}</p><script src="/half.js"></script><script src="/cases.js"></script>`);
}).listen(24000);

const arrived = [];
http.createServer(async (request, response) => {
  const body = await bodyOf(request);
  arrived.push({ method: request.method, url: request.url, body: body.slice(0, 200), cookie: request.headers.cookie ?? null, referer: request.headers.referer ?? null });
  const cors = { "access-control-allow-origin": PAGES, "access-control-allow-credentials": "true", vary: "Origin" };
  if (request.method === "OPTIONS") { response.writeHead(204, { ...cors, "access-control-allow-methods": "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS", "access-control-allow-headers": request.headers["access-control-request-headers"] ?? "", "access-control-max-age": request.url.includes("99999999") ? "0" : "7200" }); response.end(); return; }
  if (request.url.includes("redirected")) { response.writeHead(302, { ...cors, location: "/plans/elsewhere" }); response.end(); return; }
  if (request.url.includes("silent")) return;
  if (request.url.includes("cut")) { response.writeHead(200, { ...cors, "content-type": "application/json", "content-length": "400" }); response.write('{"data":{"a'); setTimeout(() => response.destroy(), 50); return; }
  response.writeHead(200, { ...cors, "content-type": "application/json; charset=utf-8" });
  response.end('{"data":{"ok":true}}');
}).listen(24001, async () => {
  // Opened again until the page has said something: a phone that has just started may drop the first address, or not trust it yet.
  for (let n = 1; n <= 5 && !lines.some(({ who }) => who === "first"); n += 1) { note("server", `opens the first page, try ${n}`); await openIt(`${PAGES}/first`); await new Promise((done) => setTimeout(done, 15_000)); }
  if (!lines.some(({ who }) => who === "first")) { note("server", "THE FIRST PAGE NEVER SAID A WORD"); finish(); }
});
