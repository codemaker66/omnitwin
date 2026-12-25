// A git server over HTTP that goes silent once: node silent.mjs <port> <kind> <folder with bare repositories>
//   nothing    the first question is taken and never answered
//   halfway    the first pack begins, and stops after 60,000 bytes; the connection stands
//   slow       every pack comes at 3 KB a second and is never silent
//   well       no fault
// Everything else is handed to git's own http-backend.
import { createServer } from "node:http";
import { spawn } from "node:child_process";
const [port, kind, root] = [Number(process.argv[2]), process.argv[3], process.argv[4]];
const started = Date.now(), say = (words) => { console.log(`${((Date.now() - started) / 1000).toFixed(1).padStart(6)} s  ${words}`); };
let asked = 0, packs = 0;
createServer((question, answer) => {
  const url = new URL(question.url, "http://x"), n = ++asked;
  say(`question ${n}: ${question.method} ${url.pathname}`);
  answer.on("close", () => { if (!answer.writableFinished) say(`question ${n}: git hung up without a whole answer`); });
  if (kind === "nothing" && n === 1) return;
  const git = spawn("git", ["http-backend"], { env: { ...process.env, GIT_PROJECT_ROOT: root, GIT_HTTP_EXPORT_ALL: "1", PATH_INFO: url.pathname,
    QUERY_STRING: url.search.slice(1), REQUEST_METHOD: question.method, CONTENT_TYPE: question.headers["content-type"] ?? "",
    GIT_PROTOCOL: question.headers["git-protocol"] ?? "", HTTP_CONTENT_ENCODING: question.headers["content-encoding"] ?? "",
    ...(question.headers["content-length"] === undefined ? {} : { CONTENT_LENGTH: question.headers["content-length"] }) } });
  const body = []; question.on("data", (part) => { body.push(part); git.stdin.write(part); }); question.on("end", () => { git.stdin.end(); });
  const parts = []; git.stdout.on("data", (part) => { parts.push(part); });
  git.stdout.on("end", async () => {
    const all = Buffer.concat(parts), end = all.indexOf("\r\n\r\n"); let status = 200;
    for (const line of all.subarray(0, end).toString().split("\r\n")) { const at = line.indexOf(":"), name = line.slice(0, at), value = line.slice(at + 1).trim(); if (name === "Status") status = parseInt(value, 10); else answer.setHeader(name, value); }
    answer.writeHead(status);
    const pack = all.subarray(end + 4), fetches = Buffer.concat(body).includes("command=fetch");
    if (fetches) packs += 1;
    if (fetches && kind === "halfway" && packs === 1) { answer.write(pack.subarray(0, 60_000)); say(`question ${n}: 60,000 of ${pack.length} bytes sent, then silence`); return; }
    if (fetches && kind === "slow") { say(`question ${n}: ${pack.length} bytes at 3 KB a second`); for (let at = 0; at < pack.length && !answer.destroyed; at += 3_000) { answer.write(pack.subarray(at, at + 3_000)); await new Promise((next) => { setTimeout(next, 1_000); }); } }
    else answer.write(pack);
    answer.end(); say(`question ${n}: answered whole`);
  });
}).listen(port, "127.0.0.1", () => { say(`listening on ${port}, ${kind}`); });
