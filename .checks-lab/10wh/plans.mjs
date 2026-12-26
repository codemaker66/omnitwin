// Plans and times of the sign-in statement, old and new, on temporary tables of one session of the throwaway database.
//   node plans.mjs <database>
import { createRequire } from "node:module";
const need = createRequire(`${process.env.TENX_TREE}/packages/api/package.json`);
const { Client } = need("pg");
const db = new Client({ host: "127.0.0.1", port: 55631, user: "postgres", password: "postgres", database: process.argv[2] ?? "tenx_busy" });
await db.connect();
await db.query("set auto_explain.log_min_duration = -1");
await db.query("create temp table users (like public.users including all)");
await db.query("create temp table user_invitations (like public.user_invitations including all)");
await db.query("insert into users select * from public.users");
await db.query("insert into users(clerk_id, email, name, role) select 'more_'||n, 'more'||n||'@example.test', 'More', 'client' from generate_series(1, 4000) n");
await db.query("insert into user_invitations(email, role, status, accepted_at, accepted_by) select 'more'||n||'@example.test', 'staff', 'accepted', now(), (select id from users limit 1) from generate_series(1, 1600) n");
await db.query("insert into user_invitations(email, role, status, expires_at) select 'waiting'||n||'@example.test', 'staff', 'pending', now() + interval '1 day' from generate_series(1, 300) n");
await db.query("insert into user_invitations(domain, role, status) values ('invited.test', 'staff', 'pending')");
await db.query("analyze users"); await db.query("analyze user_invitations");
const waiting = `select id from user_invitations where status = $3 and accepted_at is null and (expires_at is null or expires_at > $4) and (email = $2 or domain = $5)`;
const fields = "users.id, users.email, users.name, users.role, users.platform_role, users.venue_id";
const forms = {
  old: `select ${fields} from users where (clerk_id = $1 and not exists (${waiting})) limit 1`,
  both: `select exists (${waiting}), clerk_id, ${fields} from (select 1) as asked left join users on (users.clerk_id = $1 or users.email = $2)`,
};
const people = {
  "linked person": ["more_77", "more77@example.test"],
  "linked, another address": ["more_77", "new-address@example.test"],
  "nobody": ["nobody_1", "nobody@elsewhere.test"],
  "invited by e-mail": ["nobody_2", "waiting12@example.test"],
  "invited by domain": ["nobody_3", "somebody@invited.test"],
};
const values = ([clerk, email]) => [clerk, email, "pending", new Date().toISOString(), email.split("@")[1]];
for (const [who, person] of Object.entries(people)) for (const [form, text] of Object.entries(forms)) {
  const { rows } = await db.query(`explain (analyze, buffers) ${text}`, values(person));
  console.log(`\n== ${who}: ${form}`); for (const r of rows) console.log("  " + r["QUERY PLAN"]);
}
const spent = {}; const order = Object.keys(forms);
for (let round = 0; round < 1200; round += 1) for (const who of ["linked person", "nobody"]) for (let k = 0; k < order.length; k += 1) {
  const form = order[(round + k) % order.length]; const began = performance.now(); await db.query(forms[form], values(people[who]));
  (spent[`${who}: ${form}`] ??= []).push(performance.now() - began);
}
for (const [what, all] of Object.entries(spent)) { all.sort((a, b) => a - b); console.log(`${what}: middle ${all[Math.floor(all.length / 2)].toFixed(3)} ms, p10 ${all[Math.floor(all.length * 0.1)].toFixed(3)}, p90 ${all[Math.floor(all.length * 0.9)].toFixed(3)}`); }
await db.end();
