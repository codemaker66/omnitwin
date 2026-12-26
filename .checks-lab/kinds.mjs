// Every way in which a git server can go quiet, and whether git's own limit for silent downloads ends the wait.
//   node kinds.mjs <seconds of git's limit> <seconds until we give up> <folder for the results>
// A real bare repository is served over HTTP/1.1 and over HTTP/2 with TLS, as GitHub does it; one answer in each case is spoiled.
import { createServer } from "node:http";
import { createSecureServer } from "node:http2";
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [limit, giveUp, out] = [process.argv[2] ?? "6", Number(process.argv[3] ?? 40), process.argv[4] ?? "lab-out"];
mkdirSync(out, { recursive: true });
const work = mkdtempSync(join(tmpdir(), "kinds-")), git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
mkdirSync(join(work, "made")); mkdirSync(join(work, "srv"));
git(join(work, "made"), "init", "-q", "-b", "main");
for (let n = 1; n <= 150; n++) writeFileSync(join(work, "made", `file-${n}.txt`), `${n} ${Math.random()}\n`.repeat(40));
git(join(work, "made"), "add", "."); git(join(work, "made"), "-c", "user.name=lab", "-c", "user.email=lab@example.invalid", "commit", "-q", "-m", "files");
git(work, "clone", "-q", "--bare", "made", "srv/repo");
const head = git(join(work, "made"), "rev-parse", "HEAD");
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "key.pem", "-out", "cert.pem", "-days", "2", "-subj", "/CN=localhost"], { cwd: work, stdio: "ignore", env: { ...process.env, MSYS_NO_PATHCONV: "1" } });

const later = (ms) => new Promise((next) => { setTimeout(next, ms); });
const packet = (words) => (words.length + 4).toString(16).padStart(4, "0") + words;
// Each kind gets the finished answer (its headers and its body) and sends what it wants of it.
const kinds = {
  "well": async (a, body) => { a.end(body); },
  "info: no answer at all": { at: "info", say: null },
  "info: headers, then nothing": { at: "info", say: async (a) => { a.flushHeaders?.(); a.write(""); } },
  "info: cut before its last packet, ended politely": { at: "info", say: async (a, body) => { a.end(body.subarray(0, body.length - 4)); } },
  "info: cut in the middle, ended politely": { at: "info", say: async (a, body) => { a.end(body.subarray(0, 40)); } },
  "info: empty, ended politely": { at: "info", say: async (a) => { a.end(); } },
  "fetch: no answer at all": { at: "fetch", say: null },
  "fetch: headers, then nothing": { at: "fetch", say: async (a) => { a.flushHeaders?.(); a.write(""); } },
  "fetch: empty, ended politely": { at: "fetch", say: async (a) => { a.end(); } },
  "fetch: 'packfile' and an end": { at: "fetch", say: async (a) => { a.end(packet("packfile\n")); } },
  "fetch: 'packfile', then a sign of life every 5 s": { at: "fetch", say: async (a) => { a.write(packet("packfile\n")); for (;;) { await later(5_000); a.write(packet("\x01")); } } },
  "fetch: 'packfile', then nothing": { at: "fetch", say: async (a) => { a.write(packet("packfile\n")); } },
  "fetch: 2,000 bytes a second of words": { at: "fetch", say: async (a) => { a.write(packet("packfile\n")); for (;;) { await later(500); a.write(packet(`\x02${"x".repeat(990)}\r`)); } } },
  "fetch: the connection is dropped": { at: "fetch", say: async (a) => { (a.stream?.session ?? a.socket).destroy(); } },
};
const handler = (kind) => async (q, a) => {
  const url = new URL(q.url, "http://x"), chunks = [];
  q.on("error", () => {}); a.on("error", () => {});
  for await (const part of q) chunks.push(part);
  const body = Buffer.concat(chunks), step = url.pathname.endsWith("/info/refs") ? "info" : body.includes("command=fetch") ? "fetch" : "refs";
  const fault = kinds[kind];
  if (fault.at === step && fault.say === null) return;
  const back = spawn("git", ["http-backend"], { env: { ...process.env, GIT_PROJECT_ROOT: join(work, "srv"), GIT_HTTP_EXPORT_ALL: "1", PATH_INFO: url.pathname, QUERY_STRING: url.search.slice(1),
    REQUEST_METHOD: q.method, CONTENT_TYPE: q.headers["content-type"] ?? "", GIT_PROTOCOL: q.headers["git-protocol"] ?? "", HTTP_CONTENT_ENCODING: q.headers["content-encoding"] ?? "", CONTENT_LENGTH: String(body.length) } });
  back.stdin.on("error", () => {}); back.stdin.end(body);
  const parts = []; for await (const part of back.stdout) parts.push(part);
  const all = Buffer.concat(parts), end = all.indexOf("\r\n\r\n");
  let status = 200;
  for (const line of all.subarray(0, end).toString().split("\r\n")) { const at = line.indexOf(":"), name = line.slice(0, at), value = line.slice(at + 1).trim(); if (name === "Status") status = parseInt(value, 10); else a.setHeader(name, value); }
  a.statusCode = status;
  const answer = all.subarray(end + 4);
  if (fault.at === step) await fault.say(a, answer); else a.end(answer);
};
const results = [];
async function tryOne(kind, h2, port) {
  const server = h2 ? createSecureServer({ key: readFileSync(join(work, "key.pem")), cert: readFileSync(join(work, "cert.pem")), allowHTTP1: true }, handler(kind)) : createServer(handler(kind));
  server.on("error", () => {}); server.on("sessionError", () => {});
  await new Promise((up) => { server.listen(port, "127.0.0.1", up); });
  const dir = join(work, `copy-${port}`); mkdirSync(dir); git(dir, "init", "-q"); git(dir, "remote", "add", "origin", `http${h2 ? "s" : ""}://localhost:${port}/repo`);
  const started = Date.now(), errors = [];
  const child = spawn("git", ["-c", "protocol.version=2", "fetch", "--no-tags", "--prune", "--no-recurse-submodules", "--depth=1", "origin", `+${head}:refs/remotes/origin/master`],
    { cwd: dir, detached: process.platform !== "win32", stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_SSL_NO_VERIFY: "1", GIT_HTTP_LOW_SPEED_LIMIT: "1000", GIT_HTTP_LOW_SPEED_TIME: limit, GIT_TRACE_CURL: join(work, `trace-${port}.txt`), GIT_TRACE_CURL_NO_DATA: "1" } });
  child.stderr.on("data", (d) => { errors.push(d.toString()); });
  const code = await Promise.race([new Promise((end) => { child.on("exit", (c, s) => { end(c ?? s); }); }), later(giveUp * 1000).then(() => "HANGS")]);
  const took = ((Date.now() - started) / 1000).toFixed(1);
  let what = "";
  if (code === "HANGS") {
    if (process.platform === "linux") { try { what = execFileSync("bash", ["-c", `for p in $(pgrep -g ${child.pid}); do echo "    $p $(tr '\\0' ' ' < /proc/$p/cmdline | cut -c1-60) | $(sudo cat /proc/$p/wchan) | $(sudo cat /proc/$p/syscall | cut -d' ' -f1-3)"; done; ss -tnpi dport = :${port} | tail -n +2 | tr -s ' \\t\\n' ' ' | cut -c1-420`], { encoding: "utf8" }); } catch (error) { what = String(error); } }
    if (process.platform === "win32") { try { execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch { /* it has ended */ } } else { try { process.kill(-child.pid, "SIGKILL"); } catch { /* it has ended */ } }
  }
  let version = ""; try { version = /ALPN: server accepted (\S+)|Received ALPN[^\n]*|< (HTTP\/[\d.]+)/u.exec(readFileSync(join(work, `trace-${port}.txt`), "utf8"))?.[0] ?? ""; } catch { /* no trace */ }
  results.push({ kind, h2, code, took, words: errors.join("").trim().replaceAll("\n", " / ").slice(0, 200), what, version });
  server.closeAllConnections?.(); server.close();
}
let port = 8200;
const names = Object.keys(kinds).filter((k) => k !== "well");
await Promise.all(names.flatMap((kind) => [false, true].map((h2) => tryOne(kind, h2, port++))));
results.sort((a, b) => names.indexOf(a.kind) - names.indexOf(b.kind) || Number(a.h2) - Number(b.h2));
const lines = [`git ${git(work, "--version")}, its limit ${limit} s, given up by us after ${giveUp} s`];
for (const r of results) lines.push(`${String(r.code).padEnd(6)} ${r.took.padStart(6)} s  ${r.h2 ? "HTTP/2  " : "HTTP/1.1"}  ${r.kind}${r.words === "" ? "" : `\n         said: ${r.words}`}${r.what === "" ? "" : `\n${r.what.trimEnd()}`}`);
console.log(lines.map((l) => `LAB ${l}`).join("\n")); writeFileSync(join(out, "kinds.txt"), `${lines.join("\n")}\n`);
rmSync(work, { recursive: true, force: true, maxRetries: 3 });
process.exit(0);
