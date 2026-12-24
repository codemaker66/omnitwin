// report.mjs <dist, with its source maps>: a real browser opens the built site, a line of the front page throws, and the report
// that the error reporter then sends to a stand-in here must lead to that line: by its mark to one script, by that script's map to the source.
import { createServer } from "node:http";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { createRequire, SourceMap } from "node:module";
import { extname, join } from "node:path";
import zlib from "node:zlib";
const { chromium } = createRequire(join(process.cwd(), "package.json"))("@playwright/test");
const dist = process.argv[2]; const events = []; let bad = 0;
const say = (t) => console.log(`LAB report ${t}`); const want = (what, ok, saw) => { say(`${ok ? "yes" : "NO "} ${what}${ok ? "" : `: ${JSON.stringify(saw)?.slice(0, 300)}`}`); if (!ok) bad = 1; };
const TYPES = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".json": "application/json", ".svg": "image/svg+xml", ".webp": "image/webp", ".jpg": "image/jpeg", ".png": "image/png", ".woff2": "font/woff2" };
const site = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname); let file = [join(dist, path), join("public", path)].find((f) => existsSync(f) && statSync(f).isFile());
  if (!file) { if (extname(path) !== "") { res.writeHead(404).end(); return; } file = join(dist, "index.html"); }
  res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
}).listen(0, "127.0.0.1"); await new Promise((r) => site.once("listening", r));
const inbox = createServer((req, res) => {
  const parts = []; req.on("data", (d) => parts.push(d)); req.on("end", () => {
    let body = Buffer.concat(parts); if (req.headers["content-encoding"] === "gzip") body = zlib.gunzipSync(body);
    for (const line of body.toString("utf8").split("\n")) { try { const o = JSON.parse(line); if (o.exception || o.debug_meta) events.push(o); } catch { /* a header or an empty line */ } }
    res.writeHead(200, { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json" }).end("{}");
  });
}).listen(4318, "127.0.0.1"); await new Promise((r) => inbox.once("listening", r));
const browser = await chromium.launch(); const tab = await browser.newPage();
await tab.goto(`http://127.0.0.1:${site.address().port}/#lab-throw`); for (let t = 0; t < 30 && !events.some((e) => JSON.stringify(e.exception ?? "").includes("thrown by the lab")); t += 1) await tab.waitForTimeout(1000);
await browser.close(); site.close(); inbox.close();
const event = events.find((e) => JSON.stringify(e.exception ?? "").includes("thrown by the lab")); want("the report arrived", event !== undefined, events.length);
if (event !== undefined) {
  const named = readFileSync(join(dist, "index.html"), "utf8").match(/venviewer-release" content="([^"]+)"/)?.[1]; want(`it carries the page's release (${event.release})`, named !== undefined && event.release === named, [named, event.release]);
  const frames = event.exception.values[0].stacktrace?.frames ?? []; const top = frames.at(-1); const file = top?.filename?.split("/").pop() ?? ""; say(`its last frame: ${file}:${top?.lineno}:${top?.colno}, ${frames.length} frames, ${event.debug_meta?.images?.length ?? 0} marks`);
  const image = (event.debug_meta?.images ?? []).find((i) => i.code_file === top?.filename); want("it carries that script's mark", image?.debug_id !== undefined, event.debug_meta);
  // The upload gives a map the mark it reads in the script beside it.
  const UPLOAD = /sentry-dbid-([0-9a-fA-F]{8}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{4}\b-[0-9a-fA-F]{12})/;
  const owners = readdirSync(join(dist, "assets")).filter((f) => f.endsWith(".js") && UPLOAD.exec(readFileSync(join(dist, "assets", f), "utf8"))?.[1] === image?.debug_id); want(`the mark leads to one script, and to that one (${owners.join(", ")})`, owners.length === 1 && owners[0] === file, owners);
  if (owners.length > 0 && existsSync(join(dist, "assets", `${owners[0]}.map`))) {
    const map = JSON.parse(readFileSync(join(dist, "assets", `${owners[0]}.map`), "utf8")); const at = new SourceMap(map).findEntry(top.lineno - 1, top.colno - 1);
    const text = map.sourcesContent?.[map.sources.indexOf(at.originalSource)]?.split("\n") ?? []; say(`its map says: ${at.originalSource}:${at.originalLine + 1} (the file has ${text.length} lines)`);
    want("its map leads to the front page's source, at the line that threw", /src\/pages\/RoomsHomePage\.tsx$/.test(at.originalSource ?? ""), at);
  } else want("the script has a map", false, owners);
}
process.exit(bad);
