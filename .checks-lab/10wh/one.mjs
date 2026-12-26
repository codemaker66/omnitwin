// One question after another, nobody else about: how long an answer takes and how many statements it costs, for a colleague on record and for
// somebody signed in who has no account here. Made-up people only.   node one.mjs <name> <port> <person> <database>
import { createRequire } from "node:module";
import { join } from "node:path";
// token.mjs writes a token out when it finds words behind the file's name, so these are taken off first.
const [name, portWords, person, database] = process.argv.splice(2); const port = Number(portWords);
const { tokenFor } = await import("./bench/token.mjs");
const { Client } = createRequire(join(process.env.TENX_TREE ?? process.cwd(), "packages/api/package.json"))("pg");
const db = new Client({ host: "127.0.0.1", port: 55631, user: "postgres", password: "postgres", database }); await db.connect();
const statements = async () => Number((await db.query("select coalesce(sum(calls), 0) n from pg_stat_statements s join pg_database d on d.oid = s.dbid where d.datname = $1 and query not like '%pg_stat%'", [database])).rows[0].n);
async function ask(token) {
  const began = performance.now();
  const answer = await fetch(`http://127.0.0.1:${port}/auth/me`, { headers: { "x-forwarded-for": `198.18.7.${person}`, authorization: `Bearer ${token}` } });
  const text = await answer.text(); return { ms: performance.now() - began, said: `${answer.status} ${/"code":"([A-Z_]+)"/u.exec(text)?.[1] ?? ""}`.trim() };
}
let wrong = 0;
for (const [who, token, expected] of [["a colleague on record", tokenFor(port, 1, 60, { seconds: 3000 }), "200"], ["no account here", tokenFor(port, 9, Number(person), { seconds: 3000 }), "403 INVITATION_REQUIRED"]]) {
  await ask(token); const before = await statements(), all = [];
  for (let i = 0; i < 40; i += 1) all.push(await ask(token));
  const each = (await statements() - before) / all.length, ms = all.map((one) => one.ms).sort((a, b) => a - b), said = [...new Set(all.map((one) => one.said))].join(", ");
  if (said !== expected) wrong = 1;
  console.log(`ONE ${name}, ${who}: ${said}; ${each} statements each; middle ${ms[20].toFixed(1)} ms, p90 ${ms[36].toFixed(1)} ms`);
}
await db.end(); process.exit(wrong);
