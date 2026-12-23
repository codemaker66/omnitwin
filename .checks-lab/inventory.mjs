// Every browser case the project lists, against the reviewed inventory: neither may hold one the other lacks.
import { readFileSync } from "node:fs";
const listed = []; const walk = (s) => { for (const x of s.specs ?? []) listed.push(x.id); for (const c of s.suites ?? []) walk(c); };
for (const s of JSON.parse(readFileSync(process.argv[2], "utf8")).suites) walk(s);
const kept = JSON.parse(readFileSync(".github/gpu/browser-baseline.json", "utf8")).cases.map((c) => c.id);
const a = new Set(listed), b = new Set(kept);
const extra = listed.filter((x) => !b.has(x)), missing = kept.filter((x) => !a.has(x));
console.log(`listed ${listed.length} (${a.size} different), in the inventory ${kept.length} (${b.size} different); listed only ${extra.length}, inventory only ${missing.length}`, extra, missing);
process.exit(extra.length + missing.length === 0 && a.size === listed.length && b.size === kept.length ? 0 : 1);
