// Asks GitHub for this repository's code as its checkout action does, again and again, and stops each time as soon as the first byte of the
// files has come. An answer that has not begun after 40 s is looked at from every side, and is then left alone until git ends it or 290 s
// have passed.   node first.mjs <minutes> <how many at once> <commit> <folder for the results>
import { execFile, execFileSync, spawn } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

const [minutes, atOnce, commit, out] = [Number(process.argv[2]), Number(process.argv[3]), process.argv[4], process.argv[5]];
const end = Date.now() + minutes * 60_000, later = (ms) => new Promise((next) => { setTimeout(next, ms); });
const say = (words) => { console.log(`LAB ${new Date().toISOString().slice(11, 19)} ${words}`); };
const sh = (command, ms = 20_000) => new Promise((done) => { execFile("bash", ["-c", command], { timeout: ms, maxBuffer: 8e6 }, (error, a, b) => { done(`${a}${b}`.trimEnd() + (error?.killed ? "\n(stopped by its limit)" : "")); }); });
const header = `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${process.env.CODE_TOKEN}`).toString("base64")}`;
mkdirSync(out, { recursive: true });
const took = [], stood = [], failed = []; let stop = null, tries = 0;

async function look(pid, trace, file, seconds) {
  const pids = (await sh(`pgrep -g ${pid} | tr '\\n' ' '`)).trim(), one = pids.split(" ").filter(Boolean);
  const parts = [`\n######## after ${seconds} s, processes ${pids}`];
  parts.push(await sh(`ps -o pid,ppid,stat,etimes,wchan:30,args -p ${one.join(",")} | cut -c1-200; for p in ${pids}; do echo "-- $p"; sudo cat /proc/$p/syscall; sudo cat /proc/$p/stack; ls -l /proc/$p/fd | awk '{print $9,$10,$11}'; done`));
  parts.push(`-- its connections\n${await sh(`sudo ss -tnpieoa | grep -A1 -E "git-remote|pid=(${one.join("|")})," | cut -c1-900`)}`);
  parts.push(`-- six seconds of what they do\n${await sh(`sudo timeout 6 strace -f -tt -y -s 160 ${one.map((p) => `-p ${p}`).join(" ")} 2>&1 | head -120 | cut -c1-300`, 15_000)}`);
  if (seconds < 60) parts.push(`-- where they stand\n${await sh(`for p in ${pids}; do echo "-- $p"; sudo env DEBUGINFOD_URLS= timeout 25 gdb -p $p -batch -ex 'thread apply all bt 25' 2>/dev/null | grep -E '^(#|Thread)' | cut -c1-200; done`, 90_000)}`);
  let log = ""; try { log = readFileSync(trace, "utf8"); } catch { /* none was written */ }
  parts.push(`-- the last of ${log.split("\n").length} lines about the connection\n${log.split("\n").filter((l) => !/authorization/iu.test(l)).slice(-60).join("\n").slice(-9_000)}`);
  appendFileSync(file, parts.join("\n"));
}

async function once() {
  const n = ++tries, dir = mkdtempSync("/dev/shm/first-"), trace = `${dir}.trace`, file = join(out, `stood-${n}.txt`);
  for (const args of [["init", "-q", "."], ["config", "--local", "gc.auto", "0"], ["config", "--local", "http.https://github.com/.extraheader", header], ["remote", "add", "origin", `https://github.com/${process.env.GITHUB_REPOSITORY}`]]) execFileSync("git", args, { cwd: dir, stdio: "ignore" });
  const errors = [], started = Date.now(), seconds = () => (Date.now() - started) / 1000;
  const child = spawn("git", ["-c", "protocol.version=2", "fetch", "--no-tags", "--prune", "--no-recurse-submodules", "--depth=1", "origin", `+${commit}:refs/remotes/origin/master`],
    { cwd: dir, detached: true, stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, CODE_TOKEN: "", GIT_TERMINAL_PROMPT: "0", GIT_HTTP_LOW_SPEED_LIMIT: "1000", GIT_HTTP_LOW_SPEED_TIME: "180", GIT_TRACE_CURL: trace, GIT_TRACE_CURL_NO_DATA: "1" } });
  child.stderr.on("data", (d) => { errors.push(d.toString()); });
  let over = null; child.on("exit", (code, signal) => { over = code ?? signal; });
  const looks = [40, 100, 175, 200, 285]; let first = null, looking = null;
  while (first === null && over === null && seconds() < 290) {
    await later(25);
    try { for (const name of readdirSync(join(dir, ".git/objects/pack"))) if (name.startsWith("tmp_pack_") && statSync(join(dir, ".git/objects/pack", name)).size > 0) first = seconds(); } catch { /* it moves under our eyes */ }
    if (first === null && over === null && looking === null && looks.length > 0 && seconds() > looks[0]) { const at = looks.shift(); if (at === 40) say(`try ${n} has had nothing for 40 s`); looking = look(child.pid, trace, file, at).catch((error) => { appendFileSync(file, `\n(looking failed: ${error})`); }).then(() => { looking = null; }); }
  }
  const last = seconds(), words = errors.join("").trim().replaceAll("\n", " / ").slice(0, 300);
  try { process.kill(-child.pid, "SIGKILL"); } catch { /* it has ended */ }
  await looking;
  if (first !== null) took.push(first);
  if (first === null || first > 40) { stood.push({ n, first, over, last }); appendFileSync(file, `\n######## ${first === null ? `never began; ended by ${over === null ? "us" : `itself with ${over}`} after ${last.toFixed(1)} s` : `began after ${first.toFixed(1)} s`}\nsaid: ${words}\n`); say(`try ${n}: ${first === null ? `never began, ${over === null ? "ended by us" : `git ended with ${over}`} after ${last.toFixed(1)} s` : `began only after ${first.toFixed(1)} s`}; said: ${words}`); }
  if (over !== null && first === null && last < 40) { failed.push(`${last.toFixed(1)} s, ${over}: ${words}`); await later(3_000); }
  if (/\b429\b|rate limit|abuse|too many/iu.test(words)) stop = words;
  rmSync(dir, { recursive: true, force: true }); rmSync(trace, { force: true });
}
const at = (q) => { const a = [...took].sort((x, y) => x - y); return a.length === 0 ? "-" : `${a[Math.min(a.length - 1, Math.floor(q * a.length))].toFixed(2)} s`; };
const sum = () => `${tries} tries, ${took.length} began (half within ${at(0.5)}, 90 of 100 ${at(0.9)}, 99 of 100 ${at(0.99)}, longest ${at(1)}), ${stood.length} had nothing for 40 s, ${failed.length} ended with an error`;
let told = Date.now();
await Promise.all(Array.from({ length: atOnce }, async (_, lane) => {
  await later(lane * 700);
  while (Date.now() < end && stop === null) { await once(); if (Date.now() - told > 120_000) { told = Date.now(); say(sum()); } }
}));
say(`THE END. ${sum()}`); for (const line of failed.slice(0, 12)) say(`error: ${line}`); if (stop !== null) say(`stopped early: ${stop}`);
for (const s of stood) say(`stood still: try ${s.n}, ${s.first === null ? `never began, ended by ${s.over === null ? "us" : `git with ${s.over}`} after ${s.last.toFixed(1)} s` : `began after ${s.first.toFixed(1)} s`}`);
