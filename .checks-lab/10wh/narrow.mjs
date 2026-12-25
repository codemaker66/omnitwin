// One narrow line for several addresses: node narrow.mjs <Mbit/s> <round trip ms> <port>=<host>:<port> ...
// Bytes pass untouched (TLS stays between browser and server); all connections share the one rate; the far server feels the narrowness, so its own order of sending counts.
import net from "node:net";
const [mbps, rtt, ...ways] = process.argv.slice(2); const perMs = Number(mbps) * 125; const half = Number(rtt) / 2; let free = 0;
for (const way of ways) {
  const [port, host, there] = way.split(/[=:]/u);
  net.createServer({ noDelay: true }, (near) => {
    const waiting = []; let open = false;
    const far = net.connect({ host, port: Number(there), noDelay: true, onread: { buffer: Buffer.alloc(8192), callback(n, buffer) {
      const piece = Buffer.from(buffer.subarray(0, n)); const now = performance.now(); free = Math.max(now, free) + n / perMs;
      setTimeout(() => { if (!near.destroyed) near.write(piece); }, free - now + half); setTimeout(() => { if (!far.destroyed) far.resume(); }, free - now); return false; } } });
    far.on("connect", () => { open = true; for (const w of waiting) far.write(w); });
    near.on("data", (d) => { setTimeout(() => { if (open) { if (!far.destroyed) far.write(d); } else waiting.push(d); }, half); });
    const shut = () => { setTimeout(() => { near.destroy(); far.destroy(); }, half + Math.max(0, free - performance.now())); };
    near.on("error", shut); far.on("error", shut); near.on("close", () => far.destroy()); far.on("end", shut);
  }).listen(Number(port), "127.0.0.1");
}
console.log("ready");
