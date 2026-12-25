// One narrow line for several addresses: node line.mjs <Mbit/s> <round trip ms> <port>=<host>:<port> ...
import net from "node:net";
import http from "node:http";
const [mbps, rtt, ...ways] = process.argv.slice(2); const perMs = Number(mbps) * 125; const half = Number(rtt) / 2; const AHEAD = 60; let free = 0;
// GET http://127.0.0.1:<first port + 50>/shut?ms=10000 : nothing passes for that long and nothing says so (a dead spot on the way).
let shutUntil = 0; const later = (at) => Math.max(at, shutUntil);
/** Hands things on at their time, in their order, however late the clock ticks. */
function row(give) { const q = []; let set = false; const run = () => { set = false; const now = performance.now(); while (q.length && later(q[0].at) <= now + 0.5) give(q.shift().what); if (q.length) { set = true; setTimeout(run, Math.max(1, later(q[0].at) - performance.now())); } }; return (at, what) => { q.push({ at, what }); if (!set) { set = true; setTimeout(run, Math.max(0, at - performance.now())); } }; }
for (const way of ways) {
  const [port, host, there] = way.split(/[=:]/u);
  net.createServer({ noDelay: true }, (near) => {
    let open = false; const early = [];
    const down = row((piece) => { if (near.destroyed) return; if (piece === null) near.end(); else near.write(piece); });
    const up = row((piece) => { if (far.destroyed) return; if (open) far.write(piece); else early.push(piece); });
    const far = net.connect({ host, port: Number(there), noDelay: true, onread: { buffer: Buffer.alloc(8192), callback(n, buffer) {
      const now = performance.now(); free = Math.max(now, free) + n / perMs; down(free + half, Buffer.from(buffer.subarray(0, n)));
      const ahead = free - now; if (ahead < AHEAD) return true; setTimeout(() => { if (!far.destroyed) far.resume(); }, ahead - AHEAD / 2); return false; } } });
    far.on("connect", () => { open = true; for (const p of early) far.write(p); });
    near.on("data", (d) => up(performance.now() + half, d));
    near.on("error", () => far.destroy()); far.on("error", () => near.destroy()); near.on("close", () => far.destroy()); far.on("end", () => down(Math.max(free, performance.now()) + half, null));
  }).listen(Number(port), "127.0.0.1");
}
http.createServer((q, a) => { shutUntil = performance.now() + Number(new URL(q.url, "http://x").searchParams.get("ms")); free = Math.max(free, shutUntil); a.end("shut"); }).listen(Number(ways[0].split("=")[0]) + 50, "127.0.0.1");
console.log("ready");
