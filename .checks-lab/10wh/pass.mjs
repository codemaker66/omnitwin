// One night (or one rehearsal) of the 24-month pass, by the service file it is given, on a throwaway database of this machine.
//   cd packages/api && node --import tsx <this> --service=src/services/people-retention.ts --db=tenx_writes_x --now=<ISO> --mode=night|rehearsal [--people=100 --enquiries=100 --examined=500 --budget=150000] --out=<json>
import { writeFileSync } from "node:fs"; import { resolve } from "node:path"; import { pathToFileURL } from "node:url"; import { createRequire } from "node:module";
process.env.DOTENV_CONFIG_PATH = resolve(process.cwd(), "no-such-file", "none");
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const db = arg("db"); if (!/^tenx_writes_/.test(db ?? "") || (process.env.PGHOST ?? "127.0.0.1") !== "127.0.0.1") throw new Error("only a throwaway copy on this machine");
const need = createRequire(resolve(process.cwd(), "package.json")); const url = (m) => pathToFileURL(need.resolve(m)).href;
const { drizzle } = await import(url("drizzle-orm/node-postgres")); const pg = (await import(url("pg"))).default;
const schema = await import(pathToFileURL(resolve(process.cwd(), "src/db/schema.ts")).href);
const { eraseLapsedPeople } = await import(pathToFileURL(resolve(process.cwd(), arg("service"))).href);
const pool = new pg.Pool({ host: "127.0.0.1", port: Number(process.env.PGPORT), user: "postgres", password: process.env.PGPASSWORD, database: db, max: 4 });
let searched = 0; let from = 0;
pool.on("connect", (client) => { const query = client.query.bind(client); client.query = (...a) => { const text = typeof a[0] === "string" ? a[0] : a[0]?.text ?? ""; const its = text.trimStart().startsWith('select c."id", c."venue_id" as "venueId"'); if (its) from = performance.now(); const r = query(...a); if (its && typeof r?.then === "function") return r.then((x) => { searched = performance.now() - from; return x; }); return r; }; });
const number = (n) => (arg(n) === undefined ? undefined : Number(arg(n)));
const limits = Object.fromEntries(["people", "enquiries", "examined"].flatMap((n) => (number(n) === undefined ? [] : [[n, number(n)]])));
const started = performance.now(); const now = new Date(arg("now"));
const result = await eraseLapsedPeople(drizzle(pool, { schema }), { now, startsOn: new Date("2024-01-01T00:00:00Z"), dryRun: arg("mode") === "rehearsal", limits, ...(number("budget") === undefined ? {} : { budgetMs: number("budget") }) });
const { kept, failedStates, ...counts } = result;
console.log(`${db}, ${arg("mode")}, ${arg("service").includes("before") ? "before" : "after"}: ${JSON.stringify(counts)}, on the kept list ${kept.length}, failures ${JSON.stringify(failedStates)}; the search ${Math.round(searched)} ms of ${Math.round(performance.now() - started)} ms`);
if (arg("out")) writeFileSync(arg("out"), JSON.stringify(result));
await pool.end(); process.exit(0);
