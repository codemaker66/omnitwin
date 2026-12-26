// serve.mjs <folder with bare repositories>: git servers that go quiet, each in its own way, one port each, on this machine alone.
import { createServer } from "node:http";
import { execFile, spawn } from "node:child_process";
const root = process.argv[2], started = Date.now(), at = () => `${((Date.now() - started) / 1000).toFixed(1)} s`;
const later = (ms) => new Promise((next) => { setTimeout(next, ms); }), packet = (words) => (words.length + 4).toString(16).padStart(4, "0") + words;
const words = async (a) => { a.write(packet("packfile\n")); for (;;) { await later(500); if (a.destroyed) return; a.write(packet(`\x02${"x".repeat(990)}\r`)); } };
// The first files after 4 seconds, the rest a little at a time, 45 seconds in all.
const slowly = async (a, body) => { await later(4000); const step = Math.ceil(body.length / 90); for (let i = 0; i < body.length; i += step) { a.write(body.subarray(i, i + step)); await later(500); } a.end(); };
const ways = {
  8101: { name: "well", spoil: 0 },
  8102: { name: "no answer to the first question, once", at: "info", spoil: 1 },
  8103: { name: "no answer to the second question, once", at: "refs", spoil: 1 },
  8104: { name: "no answer to the third question, once", at: "fetch", spoil: 1 },
  8105: { name: "slow, and well", at: "fetch", spoil: 99, say: slowly },
  8109: { name: "slow, and well, many files", at: "fetch", spoil: 99, say: slowly },
  8106: { name: "words without an end and no files, once", at: "fetch", spoil: 1, say: words },
  8107: { name: "no answer, always", at: "fetch", spoil: 99 },
  8108: { name: "the program that asks stands still itself, once", at: "fetch", spoil: 1, stop: true },
};
for (const [port, way] of Object.entries(ways)) {
  let spoiled = 0;
  createServer(async (q, a) => {
    const url = new URL(q.url, "http://x"), chunks = []; q.on("error", () => {}); a.on("error", () => {});
    for await (const part of q) chunks.push(part);
    const body = Buffer.concat(chunks), step = url.pathname.endsWith("/info/refs") ? "info" : body.includes("command=fetch") ? "fetch" : "refs";
    const bad = way.at === step && spoiled < way.spoil; if (bad) spoiled += 1;
    console.log(`${at()} ${port} ${step}${bad ? `: ${way.name}` : ""}`); a.on("close", () => { if (bad) console.log(`${at()} ${port} ${a.writableFinished ? "answered to the end" : "the asker has gone"}`); });
    if (bad && way.stop) execFile("pkill", ["-STOP", "git-remote-http"], () => {});
    if (bad && way.say === undefined) return;
    const back = spawn("/usr/bin/git", ["http-backend"], { env: { ...process.env, GIT_TRACE_CURL: "0", GIT_TRACE_PACKET: "0", GIT_PROJECT_ROOT: root, GIT_HTTP_EXPORT_ALL: "1", PATH_INFO: url.pathname, QUERY_STRING: url.search.slice(1), REQUEST_METHOD: q.method,
      CONTENT_TYPE: q.headers["content-type"] ?? "", GIT_PROTOCOL: q.headers["git-protocol"] ?? "", HTTP_CONTENT_ENCODING: q.headers["content-encoding"] ?? "", CONTENT_LENGTH: String(body.length) } });
    back.stdin.on("error", () => {}); back.stdin.end(body);
    const parts = []; for await (const part of back.stdout) parts.push(part);
    const all = Buffer.concat(parts), end = all.indexOf("\r\n\r\n");
    for (const line of all.subarray(0, end).toString().split("\r\n")) { const i = line.indexOf(":"); if (line.slice(0, i) === "Status") a.statusCode = parseInt(line.slice(i + 1), 10); else a.setHeader(line.slice(0, i), line.slice(i + 1).trim()); }
    const answer = all.subarray(end + 4);
    if (bad) await way.say(a, answer); else a.end(answer);
  }).listen(Number(port), "127.0.0.1");
}
