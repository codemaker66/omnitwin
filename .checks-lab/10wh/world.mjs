// A page's whole surroundings for one try: the built site and the real API, each behind a line that can go silent without an end or a reset. 10x win hunt, part dead-line.
// Every try has its own lines, so many can run side by side in one browser. The browser speaks HTTP/2 through the line, as live; live connections (WebSocket) pass too.
import { existsSync, readFileSync, statSync } from "node:fs";
import http from "node:http";
import http2 from "node:http2";
import net from "node:net";
import { extname, join, normalize, sep } from "node:path";
import { execFileSync } from "node:child_process";
import { HOME } from "./bench/home.mjs";

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json",
  ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".avif": "image/avif", ".ico": "image/x-icon", ".woff2": "font/woff2", ".mp4": "video/mp4", ".mp3": "audio/mpeg", ".glb": "model/gltf-binary", ".wasm": "application/wasm", ".bin": "application/octet-stream" };
const TEXT = new Set([".html", ".js", ".mjs", ".css", ".json", ".svg", ".webmanifest"]);
const BUILT_IN = "https://api.localhost:5612";
const pattern = (source) => new RegExp(`^${source.replace(/:(\w+)\(([^)]*)\)/gu, "($2)").replace(/:(\w+)\*/gu, "(.*)").replace(/:(\w+)/gu, "([^/]+)")}$`, "u");
const secure = { key: readFileSync(`${HOME}/bench/cert/key.pem`), cert: readFileSync(`${HOME}/bench/cert/cert.pem`) };
const listen = (server) => new Promise((done, failed) => { server.once("error", failed); server.listen(0, "127.0.0.1", () => { done(server.address().port); }); });

/** The files of one build, kept once for every try. */
export function files(dist, publicDir, configFile) {
  const config = JSON.parse(readFileSync(configFile, "utf8"));
  const rules = (config.headers ?? []).filter((h) => h.has === undefined).flatMap((h) => h.headers.filter((x) => x.key.toLowerCase() === "cache-control").map((x) => [pattern(h.source), x.value]));
  const rewrites = (config.rewrites ?? []).filter((r) => r.has === undefined).map((r) => [pattern(r.source), r.destination]);
  const roots = [dist, publicDir].map(normalize); const held = new Map();
  const at = (path) => { for (const root of roots) { let file; try { file = normalize(join(root, decodeURIComponent(path))); } catch { return null; } if (file.startsWith(root + sep) && existsSync(file) && statSync(file).isFile()) return file; } return null; };
  return (path, apiAddress) => {
    let file = at(path);
    if (file === null) { const rule = rewrites.find(([p]) => p.test(path)); file = rule !== undefined ? at(rule[1]) ?? at("/index.html") : extname(path) === "" ? at("/index.html") : null; }
    if (file === null) return null;
    let one = held.get(file);
    if (one === undefined) { const bytes = readFileSync(file); one = { type: TYPES[extname(file)] ?? "application/octet-stream", bytes, names: TEXT.has(extname(file)) && bytes.includes(BUILT_IN) }; held.set(file, one); }
    let cache = "public, max-age=0, must-revalidate"; for (const [rule, value] of rules) if (rule.test(path)) cache = value;
    return { type: one.type, cache, body: one.names ? Buffer.from(one.bytes.toString("utf8").replaceAll(BUILT_IN, apiAddress)) : one.bytes };
  };
}

/** After a gap a browser's knock is repeated by its system after 1, 3, 7, 15 and 31 s: a new line begins at the first of these that falls after the gap. */
const KNOCKS = [0, 1000, 3000, 7000, 15_000, 31_000, 63_000];
/** A line to one server. die(gap) = what is open now carries nothing more, either way, and is neither ended nor reset; new lines begin at once, or after a gap of so many ms.
 *  how "silent" = the relay swallows what comes (the browser's system thinks that it arrived); "dropped" = this machine's own firewall drops the packets, so that the system repeats them (Linux with sudo only). */
async function line(target, note) {
  const open = new Set(); let backAt = 0; let born = 0;
  const server = net.createServer({ pauseOnConnect: true }, (client) => {
    const one = { n: born += 1, client, dead: false }; open.add(one); client.setNoDelay(true); client.on("error", () => undefined);
    const knocked = performance.now(); const wait = KNOCKS.map((k) => knocked + k).find((t) => t >= backAt) ?? backAt;
    const begin = () => {
      if (client.destroyed) { open.delete(one); return; }
      const up = net.connect(target, "127.0.0.1"); one.up = up; up.setNoDelay(true);
      up.on("connect", () => { client.resume(); });
      client.on("data", (d) => { if (!one.dead) up.write(d); }); up.on("data", (d) => { if (!one.dead) client.write(d); });
      up.on("error", () => { if (!one.dead) client.destroy(); }); up.on("end", () => { if (!one.dead) client.end(); }); up.on("close", () => { if (!one.dead) client.destroy(); });
      client.on("end", () => { if (!one.dead) up.end(); }); client.on("close", () => { open.delete(one); note({ line: "closed by the browser", n: one.n, dead: one.dead }); if (!one.dead) up.destroy(); });
    };
    note({ line: "new", n: one.n, held: Math.round(wait - knocked) });
    if (wait - knocked < 5) begin(); else setTimeout(begin, wait - knocked);
  });
  const port = await listen(server);
  return { port, die(gap, how = "silent") {
    backAt = performance.now() + gap; let n = 0;
    for (const one of open) { if (one.dead || one.up === undefined) continue; one.dead = true; n += 1;
      if (how === "dropped") for (const rule of [["--dport", port, "--sport", one.client.remotePort], ["--sport", port, "--dport", one.client.remotePort]]) execFileSync("sudo", ["iptables", "-I", "INPUT", "-i", "lo", "-p", "tcp", ...rule.map(String), "-j", "DROP"]); }
    return n;
  }, hangUp() { for (const one of open) { one.client.destroy(); one.up?.destroy(); } }, close() { server.close(); for (const one of open) { one.client.destroy(); one.up?.destroy(); } } };
}

let born = 0;
/** One try's surroundings. fault = { on(method, path, how often seen) => boolean, act(...) }: what happens when that question has reached the API's door. */
export async function world({ read, api }) {
  born += 1; const address = `10.9.${String((born >> 8) & 255)}.${String(born & 255)}`; const began = performance.now();
  const log = []; const note = (row) => { const kept = { at: Math.round(performance.now() - began), ...row }; log.push(kept); return kept; };
  const w = { log, began, fault: null, faulted: null };
  const site = http2.createSecureServer({ ...secure, allowHTTP1: false }); const door = http2.createSecureServer({ ...secure, allowHTTP1: true });
  const sessions = new Set();
  for (const s of [site, door]) { s.on("sessionError", () => undefined); s.on("session", (one) => { sessions.add(one); one.on("close", () => sessions.delete(one)); one.on("error", () => undefined); }); }
  const siteLine = await line(await listen(site), (row) => note({ to: "site", ...row })); const apiLine = await line(await listen(door), (row) => note({ to: "api", ...row }));
  w.site = `https://site.localhost:${String(siteLine.port)}`; w.api = `https://api.localhost:${String(apiLine.port)}`;
  site.on("stream", async (stream, headers) => {
    stream.on("error", () => undefined); const one = await read(new URL(headers[":path"], "https://site.localhost").pathname, w.api, headers[":path"]); if (stream.destroyed) return;
    if (one === null) { stream.respond({ ":status": 404 }); stream.end("not here"); return; }
    stream.respond({ ":status": 200, "content-type": one.type, "content-length": one.body.length, "cache-control": one.cache }); stream.end(one.body);
  });
  /** Both lines of the device die at the same moment, as they do when its network goes. */
  w.die = (gap = 0, how = "silent") => { if (w.faulted === null) w.faulted = performance.now(); w.lines = { site: siteLine.die(gap, how), api: apiLine.die(gap, how) }; note({ fault: "the lines die", ...w.lines, gap }); };
  const seen = new Map();
  door.on("stream", (stream, headers) => {
    stream.on("error", () => undefined); const path = headers[":path"]; const method = headers[":method"];
    const allowed = { "access-control-allow-origin": headers.origin ?? "*", "access-control-allow-credentials": "true", vary: "Origin" };
    if (method === "OPTIONS") { note({ asks: `OPTIONS ${path}` }); stream.respond({ ...allowed, ":status": 204, "access-control-max-age": "7200", "access-control-allow-methods": "GET, HEAD, POST, PUT, PATCH, DELETE", "access-control-allow-headers": headers["access-control-request-headers"] ?? "*" }); stream.end(); return; }
    const name = `${method} ${path}`; const times = (seen.get(name) ?? 0) + 1; seen.set(name, times);
    const row = note({ asks: name, times, key: headers["idempotency-key"], cookies: headers.cookie !== undefined || undefined }); const from = performance.now();
    const fault = w.fault !== null && w.fault.on(method, path, times, w) ? w.fault : null;
    const on = Object.fromEntries(Object.entries(headers).filter(([k]) => !k.startsWith(":") && !["connection", "host"].includes(k)));
    if (fault?.act === "die on arrival") w.die(fault.gap, fault.how);
    if (fault?.act === "never answered") { if (w.faulted === null) w.faulted = performance.now(); row.status = "never answered"; return; }
    const up = http.request({ host: "127.0.0.1", port: api, method, path, headers: { ...on, host: `127.0.0.1:${String(api)}`, "x-forwarded-for": address } }, (answer) => {
      const parts = []; answer.on("data", (c) => parts.push(c)); answer.on("error", () => undefined);
      answer.on("end", () => {
        const body = Buffer.concat(parts); row.status = answer.statusCode; row.ms = Math.round(performance.now() - from); row.bytes = body.length;
        if (fault?.act === "die after the API took it") w.die(fault.gap, fault.how);
        if (stream.destroyed) return;
        const out = Object.fromEntries(Object.entries(answer.headers).filter(([k]) => !["connection", "keep-alive", "transfer-encoding", "content-length"].includes(k)));
        stream.respond({ ...out, ...allowed, ":status": answer.statusCode, "content-length": body.length });
        if (fault?.act === "half, then the line dies" || fault?.act === "half, then silence") {
          stream.write(body.subarray(0, Math.floor(body.length / 2)));
          setTimeout(() => { if (fault.act === "half, then the line dies") w.die(fault.gap, fault.how); else if (w.faulted === null) w.faulted = performance.now(); }, 100); return;
        }
        stream.end(body);
      });
    });
    // What the host in front of the API says when the API hangs up: its answer carries no permission for the page to read it.
    up.on("error", (e) => { row.status = 502; row.ms = Math.round(performance.now() - from); row.why = e.message; if (!stream.destroyed) { stream.respond({ ":status": 502, "content-type": "application/json" }); stream.end(JSON.stringify({ status: "error", code: 502, message: "Application failed to respond" })); } });
    stream.pipe(up);
  });
  door.on("upgrade", (request, socket, head) => {
    socket.on("error", () => undefined); note({ asks: "live connection" }); const up = net.connect(api, "127.0.0.1"); up.setNoDelay(true);
    up.on("connect", () => {
      up.write(`${request.method} ${request.url} HTTP/1.1\r\n${Object.entries({ ...request.headers, host: `127.0.0.1:${String(api)}`, "x-forwarded-for": address }).map(([k, v]) => `${k}: ${v}`).join("\r\n")}\r\n\r\n`);
      if (head.length > 0) up.write(head); up.pipe(socket); socket.pipe(up);
    });
    const end = () => { socket.destroy(); up.destroy(); }; up.on("error", end); up.on("close", end); socket.on("close", end);
  });
  /** Ends every line as a server does; what was asked so far counts no more. */
  let from = 0; w.hangUp = () => { siteLine.hangUp(); apiLine.hangUp(); seen.clear(); from = log.length; };
  w.asked = () => log.slice(from).filter((r) => typeof r.asks === "string" && !r.asks.startsWith("OPTIONS"));
  w.close = () => { siteLine.close(); apiLine.close(); for (const s of sessions) s.destroy(); site.close(); door.close(); };
  return w;
}
