// One narrow line for several addresses: node narrow.mjs <Mbit/s> <round trip ms> <port>=<host>:<port> ...
// Bytes pass untouched and in their order (TLS stays between browser and server); all connections share the one rate; the far server feels the narrowness, so its own order of sending counts.
// SIGUSR2 = the line goes dead: nothing passes either way and nothing is refused, until SIGUSR2 comes again (then what waited goes on).
import net from "node:net";
const [mbps, rtt, ...ways] = process.argv.slice(2); const perMs = Number(mbps) * 125; const half = Number(rtt) / 2; let free = 0, dead = false; const lanes = new Set();
process.on("SIGUSR2", () => { dead = !dead; if (!dead) { free = performance.now(); for (const go of [...lanes]) go(); } });
/** Hands pieces on at their time, never one before another. (A timer for each piece would let two change places: timers count whole milliseconds.) */
function lane(send) {
  const waiting = []; let timer = null;
  const go = () => { timer = null; if (dead) return; const now = performance.now(); while (waiting.length > 0 && waiting[0][0] <= now) send(waiting.shift()[1]); if (waiting.length > 0) timer = setTimeout(go, Math.max(1, waiting[0][0] - now)); };
  const wake = () => { if (timer !== null) clearTimeout(timer); go(); }; lanes.add(wake);
  return { put: (due, what) => { waiting.push([due, what]); if (timer === null) timer = setTimeout(go, Math.max(0, due - performance.now())); }, end: () => { lanes.delete(wake); } };
}
let up = 0;
for (const way of ways) {
  const [port, host, there] = way.split(/[=:]/u);
  net.createServer({ noDelay: true, allowHalfOpen: true }, (near) => {
    let last = 0;
    const far = net.connect({ host, port: Number(there), noDelay: true, onread: { buffer: Buffer.alloc(8192), callback(n, buffer) {
      const piece = Buffer.from(buffer.subarray(0, n)); const now = performance.now(); free = Math.max(now, free) + n / perMs; last = free + half; down.put(last, () => { if (!near.destroyed) near.write(piece); }); room.put(free - 12, () => { if (!far.destroyed) far.resume(); }); return false; } } });
    const down = lane((act) => { act(); }), up = lane((act) => { act(); }), room = lane((act) => { act(); });
    near.on("data", (d) => { up.put(performance.now() + half, () => { if (!far.destroyed) far.write(d); }); });
    const shut = () => { down.put(Math.max(performance.now() + half, last), () => { near.destroy(); far.destroy(); down.end(); up.end(); room.end(); }); };
    near.on("error", shut); far.on("error", shut); far.on("end", shut); near.on("end", () => { up.put(performance.now() + half, () => { far.end(); }); }); near.on("close", () => { far.destroy(); });
  }).listen(Number(port), "127.0.0.1", () => { up += 1; if (up === ways.length) console.log("ready"); });
}
