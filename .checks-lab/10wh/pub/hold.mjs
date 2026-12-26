// A built site over plain HTTP on this machine, as Vercel's file lays it out, that can hold a file back until it is told to let it go. For any browser.
//   node hold.mjs --dist=<built site> --public=<folder> --config=<vercel.json> --port=<port>
//   GET /__when   what was asked for since the last such question, and when, by this server's own clock.
//   GET /__new?yes   from now on the last style sheet that index.html names is one this browser has never had, as after a release (GET /__new ends it).
//   GET /__hold?RoomsHomePage-&.woff2   holds every file with one of these in its name, and gives such a file no place in the browser's cache if it is a script.   GET /__go   lets all go.   GET /__asked   what was asked for since the last time.
import { existsSync, readFileSync, statSync } from "node:fs";
import http from "node:http";
import { extname, join } from "node:path";
const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.join("=")]; }));
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2", ".mp4": "video/mp4", ".wasm": "application/wasm" };
const config = JSON.parse(readFileSync(args.config, "utf8"));
const pattern = (source) => new RegExp(`^${source.replace(/:(\w+)\(([^)]*)\)/gu, "($2)").replace(/:(\w+)\*/gu, "(.*)").replace(/:(\w+)/gu, "([^/]+)")}$`, "u");
const rewrites = (config.rewrites ?? []).filter((r) => r.has === undefined).map((r) => [pattern(r.source), r.destination]);
const fileAt = (path) => [args.dist, args.public].map((root) => join(root, decodeURIComponent(path))).find((file) => existsSync(file) && statSync(file).isFile()) ?? null;
let times = []; const start = performance.now();
let parts = [], waiting = [], asked = [], broken = [], released = 0, releases = 0;
const SHEET = /(<link rel="stylesheet"[^>]*href="[^"]+)(")/gu;
const lastSheetNew = (html) => { const name = /href="[^"]+/u.exec([...html.matchAll(SHEET)].at(-1)[0])[0]; return html.replaceAll(`${name}"`, `${name}?release=${released}"`); }; // where the page names it ahead, too
http.createServer((request, answer) => {
  const url = new URL(request.url, "http://localhost");
  const plain = (text) => { answer.writeHead(200, { "content-type": "text/plain", "cache-control": "no-store" }); answer.end(text); };
  const words = url.search.slice(1).split("&").filter(Boolean);
  if (url.pathname === "/__hold") { parts = words; plain("held"); return; }
  if (url.pathname === "/__new") { released = words.length > 0 ? (releases += 1) : 0; plain(String(released)); return; }
  if (url.pathname === "/__break") { broken = words; plain("broken"); return; }
  if (url.pathname === "/__go") { const all = words.length === 0; parts = all ? [] : parts.filter((p) => !words.includes(p)); const now = waiting.filter((w) => all || words.some((p) => w.path.includes(p))); waiting = waiting.filter((w) => !now.includes(w)); for (const w of now) w.send(); plain(String(now.length)); return; }
  if (url.pathname === "/__when") { plain(JSON.stringify(times)); times = []; return; }
  if (url.pathname === "/__asked") { plain(JSON.stringify(asked)); asked = []; return; }
  const path = url.pathname;
  asked.push(request.method === "HEAD" ? `HEAD ${path}` : path);
  times.push([path, Math.round((performance.now() - start) * 10) / 10]);
  if (broken.some((p) => path.includes(p))) { request.socket.destroy(); return; }
  let file = fileAt(path);
  if (file === null) { const rule = rewrites.find(([p]) => p.test(path)); file = rule !== undefined ? fileAt(rule[1]) ?? fileAt("/index.html") : extname(path) === "" ? fileAt("/index.html") : null; }
  if (file === null) { answer.writeHead(404); answer.end("not here"); return; }
  const send = () => {
    const kept = args.asks !== undefined && path.includes("/ladder/grand-hall-room") ? "no-cache" : /\/assets\//u.test(path) && !/\/RoomsHomePage-[^/]*\.js$/u.test(path) ? "public, max-age=31536000, immutable" : /\.(webp|jpg|png|svg)$/u.test(path) ? "public, max-age=86400" : "no-store";
    answer.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": kept }); answer.end(request.method === "HEAD" ? undefined : released > 0 && extname(file) === ".html" ? lastSheetNew(readFileSync(file, "utf8")) : readFileSync(file));
  };
  // --asks=250: the browser may keep a photograph but must ask before it uses it again, and from the second time on the answer takes that long (somebody who comes back after more than an hour).
  const again = Number(args.asks ?? 0) > 0 && path.includes("/ladder/grand-hall-room") && asked.filter((a) => a === path).length > 1;
  if (parts.some((p) => path.includes(p))) waiting.push({ path, send }); else if (again) setTimeout(send, Number(args.asks)); else send();
}).listen(Number(args.port), "127.0.0.1", () => { console.log('{"ready":true}'); });
