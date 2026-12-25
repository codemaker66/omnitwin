// The tour's pictures, served as their public host serves them: another address than the site, HTTP/2, strong ETag, ranges, any origin, no Cache-Control.
// node pictures-host.mjs <folder> <port> <port for orders>     orders: GET /missing?picture=scan_007/equirect_4096   (answers 404 for it; empty = none), /portal?picture=... (answers 200 with a sign-in page in its place)
import fs from "node:fs"; import http from "node:http"; import http2 from "node:http2"; import path from "node:path"; import { createHash } from "node:crypto"; import { brotliCompressSync } from "node:zlib";
const [folder, port, orders] = process.argv.slice(2); const LAB = process.env.TENX_HOME; let missing = "", portal = ""; const kept = new Map();
const read = (name) => { let one = kept.get(name); if (one === undefined) { const file = path.join(folder, name); if (!fs.existsSync(file)) return null; const raw = fs.readFileSync(file); const json = name.endsWith(".json"); one = { body: json ? brotliCompressSync(raw) : raw, json, etag: `"${createHash("md5").update(raw).digest("hex")}"` }; kept.set(name, one); } return one; };
http2.createSecureServer({ key: fs.readFileSync(`${LAB}/bench/cert/key.pem`), cert: fs.readFileSync(`${LAB}/bench/cert/cert.pem`) }).on("session", (s) => s.on("error", () => undefined)).on("stream", (stream, h) => {
  stream.on("error", () => undefined); const name = h[":path"].split("?")[0]; const one = missing !== "" && name.includes(missing) ? null : read(name); const any = { "access-control-allow-origin": "*" };
  if (portal !== "" && name.includes(portal)) { stream.respond({ ":status": 200, ...any, "content-type": "text/html" }); stream.end("<p>Sign in to use this network</p>"); return; }
  if (one === null) { stream.respond({ ":status": 404, ...any, "content-type": "text/plain" }); stream.end("not here"); return; }
  const same = { ...any, etag: one.etag, "last-modified": "Mon, 20 Jul 2026 16:49:13 GMT", "accept-ranges": "bytes", "content-type": one.json ? "application/json" : name.endsWith(".webp") ? "image/webp" : "model/gltf-binary", ...(one.json ? { "content-encoding": "br" } : {}) };
  if (h["if-none-match"] === one.etag) { stream.respond({ ":status": 304, ...same }); stream.end(); return; }
  const range = /^bytes=(\d+)-(\d*)$/u.exec(h.range ?? ""); const size = one.body.length;
  if (range !== null && !one.json && (h["if-range"] === undefined || h["if-range"] === one.etag)) { const a = Number(range[1]), b = range[2] === "" ? size - 1 : Math.min(Number(range[2]), size - 1); stream.respond({ ":status": 206, ...same, "content-range": `bytes ${a}-${b}/${size}`, "content-length": b - a + 1 }); stream.end(one.body.subarray(a, b + 1)); return; }
  stream.respond({ ":status": 200, ...same, "content-length": size }); stream.end(one.body);
}).listen(Number(port), "127.0.0.1", () => { console.log("ready"); });
http.createServer((q, r) => { const u = new URL(q.url, "http://x"); if (u.pathname === "/missing") missing = u.searchParams.get("picture") ?? ""; if (u.pathname === "/portal") portal = u.searchParams.get("picture") ?? ""; r.end("ok"); }).listen(Number(orders), "127.0.0.1");
