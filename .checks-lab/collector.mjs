// node collector.mjs <port> <folder>: takes the pages that recorder.js hands over and keeps each that holds an element no page before it held.
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
const [port, dir] = process.argv.slice(2);
const { WebSocketServer } = createRequire(createRequire(`${process.cwd()}/packages/api/package.json`).resolve("@fastify/websocket"))("ws");
mkdirSync(dir, { recursive: true });
const known = new Set(); let kept = 0, asked = 0;
const list = join(dir, "index.txt"); writeFileSync(list, "");
new WebSocketServer({ port: Number(port), host: "127.0.0.1", maxPayload: 1 << 27 }).on("connection", (line) => {
  line.on("error", () => { /* the page went away */ });
  line.on("message", (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.kind === "error") { appendFileSync(list, `ERROR ${m.where} ${m.what}\n`); return; }
    if (m.kind === "paths") { asked += 1; const fresh = m.paths.filter((h) => !known.has(h)); for (const h of fresh) known.add(h); line.send(JSON.stringify({ id: m.id, want: fresh.length > 0 })); return; }
    kept += 1; const name = `${String(kept).padStart(5, "0")}.json.gz`; writeFileSync(join(dir, name), gzipSync(JSON.stringify(m.page)));
    appendFileSync(list, `${name} ${String(m.page.wide)}x${String(m.page.tall)}${m.page.less ? " less-motion" : ""}${m.page.print ? " print" : ""} ${String(m.page.sheets.length)} sheets ${String(m.page.html.length)} signs ${m.page.where}\n`);
  });
}).on("listening", () => { console.log(`collecting on ${port}`); });
setInterval(() => { writeFileSync(join(dir, "count.txt"), `${String(kept)} pages kept of ${String(asked)} offered, ${String(known.size)} different elements\n`); }, 2000);
