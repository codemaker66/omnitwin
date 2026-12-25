// The distance to the database, in a process of its own: each piece is held back half the distance on its way there and half on its way back; a new connection costs more.
//   node line.mjs --listen=5700 --delay=11 --connect=90
import { createServer, connect } from "node:net";
const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.join("=")]; }));
const half = Number(args.delay ?? 11) / 2;
const late = (from, to) => {
  let last = 0;
  from.on("data", (chunk) => {
    const at = Math.max(last, performance.now() + half); last = at;
    const wait = at - performance.now();
    if (wait <= 0) to.write(chunk); else setTimeout(() => { if (!to.destroyed) to.write(chunk); }, wait);
  });
  from.on("end", () => { setTimeout(() => to.end(), half + 2); });
  from.on("error", () => to.destroy());
  from.on("close", () => { setTimeout(() => to.destroy(), half + 2); });
};
createServer((client) => {
  client.setNoDelay(true); client.pause();
  setTimeout(() => {
    const server = connect(55631, "127.0.0.1"); server.setNoDelay(true);
    server.on("connect", () => { late(client, server); late(server, client); client.resume(); });
    server.on("error", () => client.destroy());
  }, Number(args.connect ?? 0));
}).listen(Number(args.listen), "127.0.0.1", () => console.log("line ready"));
