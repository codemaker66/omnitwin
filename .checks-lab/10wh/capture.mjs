// The search for people out of touch, exactly as the code sends it, with its values written in. No database is asked.
//   cd packages/api && node --import tsx <this> --service=src/services/people-retention.ts --cutoff=<ISO time> --out=<file without .sql>
// Writes <out>.sql, the statement for one portion of people (tenx.few, psql variable g; by a list of ids, NOT by a join: a join would be made only after the sets of everybody had been read), <out>-whole.sql, as it is sent, and <out>-sets.sql, with every side set beside the answer.
import { writeFileSync } from "node:fs"; import { resolve } from "node:path"; import { pathToFileURL } from "node:url";
process.env.DOTENV_CONFIG_PATH = resolve(process.cwd(), "no-such-file", "none");
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const { createRequire } = await import("node:module"); const need = createRequire(resolve(process.cwd(), "package.json"));
const { drizzle } = await import(pathToFileURL(need.resolve("drizzle-orm/node-postgres")).href);
const { eraseLapsedPeople } = await import(pathToFileURL(resolve(process.cwd(), arg("service"))).href);
const cutoff = new Date(arg("cutoff")); const sent = [];
const client = { query: async (q, values) => { const text = typeof q === "string" ? q : q.text; sent.push({ text, values: values ?? q.values ?? [] }); return { rows: text.includes("as ms") ? [{ ms: cutoff.getTime() }] : [], rowCount: 0, fields: [] }; } };
await eraseLapsedPeople(drizzle(client), { now: new Date(), dryRun: true });
const found = sent.filter((s) => s.text.trimStart().startsWith('select c."id", c."venue_id" as "venueId"'));
if (found.length !== 1) throw new Error(`the search was sent ${found.length} times`);
const { text, values } = found[0];
const whole = text.replace(/\$(\d+)/g, (_, n) => { const v = values[Number(n) - 1]; if (typeof v !== "string") throw new Error(`value ${n} is no text`); return `'${v.replaceAll("'", "''")}'`; });
const once = (s, from, to) => { if (s.split(from).length !== 2) throw new Error(`not once in the statement: ${from}`); return s.replace(from, () => to); };
const group = (s) => { const at = s.lastIndexOf('where c."erased_at" is null'); if (at < 0) throw new Error("no where"); return `${s.slice(0, at)}where c."id" = any ((select array_agg(id) from tenx.few where g = :g)::uuid[]) and ${s.slice(at + 6)}`; };
const sorted = (set, as) => `(select array_agg(x order by x) from unnest(${set}) as x) as ${as}`;
const sets = [['addr."list"', "addresses"], ['linked."ids"', "enquiries"], ['deals."own"', "deals"], ['deals."near"', "near_deals"], ['accounts."ids"', "accounts"], ['props."own"', "proposals"], ['props."all"', "all_proposals"], ['props."near_layouts"', "near_layouts"], ['layouts."own"', "layouts"], ['links."ids"', "links"], ['deal_events."ids"', "deal_events"], ['near_events."ids"', "near_events"], ['own_events."ids"', "own_events"]];
const withTime = once(whole, ', t."kept", t."spare"', ', t."last_contact", t."kept", t."spare"');
writeFileSync(`${arg("out")}-whole.sql`, whole);
writeFileSync(`${arg("out")}.sql`, group(withTime));
writeFileSync(`${arg("out")}-sets.sql`, group(once(whole, ', t."kept", t."spare"', `, t."last_contact", t."kept", t."spare", ${sets.map(([s, a]) => sorted(s, a)).join(", ")}`)));
console.log(`${arg("service")}: ${text.length} characters, ${values.length} values, ${(text.match(/offset 0/g) ?? []).length} fences`);
process.exit(0);
