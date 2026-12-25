// The tour's pictures, served as their public host serves them: another address than the site, HTTP/2, strong ETag, ranges, any origin, four hours in the cache for a picture.
// node pictures-host.mjs <folder> <port> <port for orders> [how]     how it sends when several are asked for at once: "pieces" (a piece of each in turn, the default), "whole" (each to its end, first come first served), "heeds" (what the browser calls more urgent goes first, HTTP's own Priority header; among equals first come first served).
// orders: GET /missing?picture=scan_007/equirect_4096   (answers 404 for it; empty = none), /portal?picture=... (answers 200 with a sign-in page in its place)
import fs from "node:fs"; import http from "node:http"; import http2 from "node:http2"; import path from "node:path"; import { createHash } from "node:crypto"; import { brotliCompressSync } from "node:zlib";
const [folder, port, orders, how = "pieces"] = process.argv.slice(2); const LAB = process.env.TENX_HOME; let missing = "", portal = ""; const kept = new Map();
const read = (name) => { let one = kept.get(name); if (one === undefined) { const file = path.join(folder, name); if (!fs.existsSync(file)) return null; const raw = fs.readFileSync(file); const json = name.endsWith(".json"); one = { body: json ? brotliCompressSync(raw) : raw, json, etag: `"${createHash("md5").update(raw).digest("hex")}"` }; kept.set(name, one); } return one; };
// A host sends a file piece by piece, as the line takes it, so a picture that the page stops is stopped. (Handed over whole, it goes to its end, and what the page asks for next waits behind it.)
const lines = new WeakMap();
function send(stream, body, priority = "") {
  if (how === "whole") { stream.end(body); return; }
  if (how === "heeds") { let line = lines.get(stream.session); if (line === undefined) { line = { jobs: [], busy: false }; lines.set(stream.session, line); } line.jobs.push({ stream, body, at: 0, urgency: Number(/u=(\d)/u.exec(priority)?.[1] ?? 3), turns: /(^|[,\s])i($|[,;\s])/u.test(priority) }); stream.once("close", () => { next(line); }); next(line); return; }
  let at = 0; const more = () => { while (!stream.destroyed) { const piece = body.subarray(at, at + 16_384); at += piece.length; if (at >= body.length) { stream.end(piece); return; } if (!stream.write(piece)) { stream.once("drain", more); return; } } }; more(); }
function next(line) {
  line.jobs = line.jobs.filter((j) => !j.stream.destroyed && j.at < j.body.length); if (line.busy !== false && !line.busy.destroyed) return; line.busy = false; if (line.jobs.length === 0) return;
  const urgent = Math.min(...line.jobs.map((j) => j.urgency)); const job = line.jobs.find((j) => j.urgency === urgent); if (job.turns) { line.jobs.splice(line.jobs.indexOf(job), 1); line.jobs.push(job); }
  const piece = job.body.subarray(job.at, job.at + 16_384); job.at += piece.length; line.busy = job.stream; job.stream.write(piece, () => { if (job.at >= job.body.length) job.stream.end(); if (line.busy === job.stream) { line.busy = false; next(line); } }); }
http2.createSecureServer({ key: fs.readFileSync(`${LAB}/bench/cert/key.pem`), cert: fs.readFileSync(`${LAB}/bench/cert/cert.pem`) }).on("session", (s) => s.on("error", () => undefined)).on("stream", (stream, h) => {
  stream.on("error", () => undefined); const name = h[":path"].split("?")[0]; const one = missing !== "" && name.includes(missing) ? null : read(name); const any = { "access-control-allow-origin": "*" };
  if (portal !== "" && name.includes(portal)) { stream.respond({ ":status": 200, ...any, "content-type": "text/html" }); stream.end("<p>Sign in to use this network</p>"); return; }
  if (one === null) { stream.respond({ ":status": 404, ...any, "content-type": "text/plain" }); stream.end("not here"); return; }
  const same = { ...any, etag: one.etag, "last-modified": "Mon, 20 Jul 2026 16:49:13 GMT", "accept-ranges": "bytes", "content-type": one.json ? "application/json" : name.endsWith(".webp") ? "image/webp" : "model/gltf-binary", ...(one.json ? { "content-encoding": "br" } : {}), ...(name.endsWith(".webp") ? { "cache-control": "max-age=14400" } : {}) };
  if (h["if-none-match"] === one.etag) { stream.respond({ ":status": 304, ...same }); stream.end(); return; }
  const range = /^bytes=(\d+)-(\d*)$/u.exec(h.range ?? ""); const size = one.body.length;
  if (range !== null && !one.json && (h["if-range"] === undefined || h["if-range"] === one.etag)) { const a = Number(range[1]), b = range[2] === "" ? size - 1 : Math.min(Number(range[2]), size - 1); stream.respond({ ":status": 206, ...same, "content-range": `bytes ${a}-${b}/${size}`, "content-length": b - a + 1 }); send(stream, one.body.subarray(a, b + 1), h.priority); return; }
  stream.respond({ ":status": 200, ...same, "content-length": size }); send(stream, one.body, h.priority);
}).listen(Number(port), "127.0.0.1", () => { console.log("ready"); });
http.createServer((q, r) => { const u = new URL(q.url, "http://x"); if (u.pathname === "/missing") missing = u.searchParams.get("picture") ?? ""; if (u.pathname === "/portal") portal = u.searchParams.get("picture") ?? ""; r.end("ok"); }).listen(Number(orders), "127.0.0.1");
