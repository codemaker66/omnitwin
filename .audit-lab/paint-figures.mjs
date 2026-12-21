// What the Reception Room case printed, per try, from one browser step's log: the page's first paint beside the
// runner's wait, how fast the page's own requests were answered, when the 50 Mbps limit began, and when the room
// resolved. One line per figure, in the order the tries ran. Reads the log only.
import { readFileSync } from "node:fs";

const [logPath] = process.argv.slice(2);
if (logPath === undefined) { console.log("no log named"); process.exit(0); }
let text;
try { text = readFileSync(logPath, "utf8"); } catch (error) { console.log(`no log: ${error.message}`); process.exit(0); }
const lines = text.replace(/\u001b\[[0-9;]*[A-Za-z]/g, "").split("\n");
const take = (pattern) => lines.map((line) => pattern.exec(line)).filter((match) => match !== null);

const paints = take(/\[CARD-[A-Z][0-9]\] first paint .*? (?:at (\d+)ms|(not [a-z]+)) in the page; the runner waited (\d+)ms/);
const own = take(/\[CARD-[A-Z][0-9]\] the page's own requests by its first paint: (\d+) crossed the network, answered in ([\d.NaN]+)ms at the quickest, ([\d.NaN]+)ms for the quickest tenth, ([\d.NaN]+)ms at the median/);
const limits = take(/\[CARD-[A-Z][0-9]\] the 50 Mbps limit began (?:(\d+)ms after the navigation|\(not [a-z]+\))/);
const resolved = take(/\[CARD-[A-Z][0-9]\] resolved (\d+) chunks (?:at (\d+)ms|\(not [a-z]+\)) in the page \(runner (\d+)ms\)/);
const timelines = take(/\[CARD-[A-Z][0-9] card-[a-z0-9-]*first-paint\] page \{[^}]*"firstPaint":(\d+|null)/);
const worker = take(/\[CARD-[A-Z][0-9] worker\] linework first.*\(attempt (\d+), (\w+)\)/);

const list = (rows, pick) => rows.length === 0 ? "none" : rows.map(pick).join(" ");
console.log(`tries of the case: ${worker.length}: ${list(worker, (m) => `attempt ${m[1]} ${m[2]}`)}`);
console.log(`first paint in the page, ms: ${list(paints, (m) => m[1] ?? "none")}`);
console.log(`first paint on the page timeline, ms: ${list(timelines, (m) => m[1])}`);
console.log(`runner waited, ms: ${list(paints, (m) => m[3])}`);
console.log(`own requests answered at the quickest, ms: ${list(own, (m) => m[2])}`);
console.log(`own requests, the quickest tenth, ms: ${list(own, (m) => m[3])}`);
console.log(`own requests, the median, ms: ${list(own, (m) => m[4])}`);
console.log(`own requests that crossed the network: ${list(own, (m) => m[1])}`);
console.log(`limit began after the navigation, ms: ${list(limits, (m) => m[1] ?? "none")}`);
console.log(`room resolved in the page, ms: ${list(resolved, (m) => m[2] ?? "none")}`);
const times = paints.map((m) => (m[1] === undefined ? null : Number(m[1]))).filter((value) => value !== null).sort((a, b) => a - b);
if (times.length > 0) console.log(`first paint, ${times.length} tries: fastest ${times[0]} ms, median ${times[Math.floor((times.length - 1) / 2)]} ms, slowest ${times[times.length - 1]} ms; the case's own limit is 15000 ms`);
