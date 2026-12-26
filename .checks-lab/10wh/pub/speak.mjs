// A built site over HTTPS on this machine that speaks in one of two ways, and can hold files back. The same files, the same Brotli, the same cache rules either way.
//   node speak.mjs --dist=<built site> --public=<folder> --config=<vercel.json> --port=<port> --speak=1|2
//     Every answer has the live site's Cross-Origin-Opener-Policy, for which a browser begins the page in a process of its own (--alone=no leaves it out).
//     --speak=1  HTTP/1.1 alone, as a browser hears it behind an office's proxy that opens the line;   --speak=2  HTTP/2 alone, as the live site
// At http://127.0.0.1:<port + 2>:  /hold?a&b  holds every file with one of these in its name;  /go  lets all go;  /reset  begins the list anew;  /log  gives it (when a file was asked for, when its last byte was handed over).
import { existsSync, readFileSync, statSync } from "node:fs";
import http from "node:http";
import http2 from "node:http2";
import https from "node:https";
import { extname, join } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";
import { HOME } from "../bench/home.mjs";
const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.join("=")]; }));
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2", ".mp4": "video/mp4", ".wasm": "application/wasm" };
const TEXT = new Set([".html", ".js", ".css", ".json", ".svg", ".webmanifest"]);
const config = JSON.parse(readFileSync(args.config, "utf8")), port = Number(args.port);
const pattern = (source) => new RegExp(`^${source.replace(/:(\w+)\(([^)]*)\)/gu, "($2)").replace(/:(\w+)\*/gu, "(.*)").replace(/:(\w+)/gu, "([^/]+)")}$`, "u");
const rewrites = (config.rewrites ?? []).filter((r) => r.has === undefined).map((r) => [pattern(r.source), r.destination]);
const cacheRules = (config.headers ?? []).filter((h) => h.has === undefined).flatMap((h) => h.headers.filter((x) => x.key.toLowerCase() === "cache-control").map((x) => [pattern(h.source), x.value]));
const cacheFor = (path) => { let found = "public, max-age=0, must-revalidate"; for (const [rule, value] of cacheRules) if (rule.test(path)) found = value; return found; };
const fileAt = (path) => [args.dist, args.public].map((root) => join(root, decodeURIComponent(path))).find((file) => existsSync(file) && statSync(file).isFile()) ?? null;
const ready = new Map();
const read = (file) => { if (!ready.has(file)) { const bytes = readFileSync(file); ready.set(file, TEXT.has(extname(file)) ? brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 6 } }) : bytes); } return ready.get(file); };
let log = [], parts = [], waiting = []; const began = performance.now(), now = () => Math.round(performance.now() - began);
const handle = (request, answer) => {
  const path = new URL(request.url, "https://site.localhost").pathname, row = { what: "site", wall: Date.now(), at: now(), path, speaks: request.httpVersion, method: request.method, status: 200, done: null }; log.push(row);
  let file = fileAt(path);
  if (file === null) { const rule = rewrites.find(([p]) => p.test(path)); file = rule !== undefined ? fileAt(rule[1]) ?? fileAt("/index.html") : extname(path) === "" ? fileAt("/index.html") : null; }
  if (file === null) { row.status = 404; answer.writeHead(404); answer.end("not here"); return; }
  const send = () => {
    const body = read(file), kind = extname(file);
    answer.on("finish", () => { row.done = now(); });
    answer.writeHead(200, { "content-type": TYPES[kind] ?? "application/octet-stream", "content-length": body.length, "cache-control": cacheFor(path), ...(args.alone === "no" ? {} : { "cross-origin-opener-policy": "same-origin" }), ...(TEXT.has(kind) ? { "content-encoding": "br" } : {}) });
    answer.end(request.method === "HEAD" ? undefined : body);
  };
  if (parts.some((p) => path.includes(p))) waiting.push(send); else send();
};
const lock = { key: readFileSync(`${HOME}/bench/cert/key.pem`), cert: readFileSync(`${HOME}/bench/cert/cert.pem`) };
const server = args.speak === "2" ? http2.createSecureServer({ ...lock, allowHTTP1: false }, handle) : https.createServer({ ...lock, ALPNProtocols: ["http/1.1"], keepAliveTimeout: 60_000 }, handle);
server.listen(port, args.host ?? "127.0.0.1", () => {
  http.createServer((request, answer) => {
    const url = new URL(request.url, "http://x"); let say = "yes";
    if (url.pathname === "/hold") parts = url.search.slice(1).split("&").filter(Boolean);
    if (url.pathname === "/go") { parts = []; const all = waiting; waiting = []; for (const send of all) send(); say = String(now()); }
    if (url.pathname === "/reset") log = [];
    if (url.pathname === "/log") say = JSON.stringify(log);
    answer.writeHead(200, { "content-type": "application/json" }); answer.end(say);
  }).listen(port + 2, "127.0.0.1", () => { console.log('{"ready":true}'); });
});
