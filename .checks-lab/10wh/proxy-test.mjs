// Does the narrow line keep every byte in its place? node proxy-test.mjs <narrow.mjs>
import net from "node:net"; import { spawn } from "node:child_process"; import { createHash, randomBytes } from "node:crypto";
const body = randomBytes(4_000_000); const sum = (b) => createHash("md5").update(b).digest("hex");
const server = net.createServer((s) => { s.on("error", () => {}); s.once("data", () => { s.end(body); }); }).listen(7801, "127.0.0.1"); let bad = 0, n = 0;
for (const [mbps, rtt] of [[50, 20], [25, 40], [9, 60]]) { const line = spawn("node", [process.argv[2], String(mbps), String(rtt), "7802=127.0.0.1:7801"], { stdio: ["ignore", "pipe", "inherit"] }); await new Promise((r) => line.stdout.once("data", r));
  const t = performance.now(); const count = mbps === 9 ? 1 : 4;
  await Promise.all(Array.from({ length: count }, () => new Promise((done) => { const got = []; const c = net.connect(7802, "127.0.0.1", () => c.write("go")); c.on("data", (d) => got.push(d)); c.on("error", () => {}); c.on("close", () => { n += 1; if (sum(Buffer.concat(got)) !== sum(body)) { bad += 1; } done(); }); })));
  console.log(mbps, "Mbit/s:", count * 4, "MB in", Math.round(performance.now() - t), "ms, at that rate", Math.round(count * 32_000 / mbps), "ms"); line.kill(); }
console.log(bad, "of", n, "came out of order or cut"); server.close(); process.exit(0);
