// The migration as the migrator runs it (each part a statement, one transaction), several times at each size, while a visitor's enquiry is saved and a client list is read every 20 ms.
// Then behind a long transaction: it must give up after its five seconds and leave nothing.
import { createRequire } from "node:module"; import { readFileSync, writeFileSync } from "node:fs";
const need = createRequire(`${process.env.TENX_TREE}/packages/api/package.json`); const { Client } = need("pg");
const a = Object.fromEntries(process.argv.slice(2).map((x) => { const [k, ...v] = x.replace(/^--/u, "").split("="); return [k, v.join("=")]; }));
const chunks = readFileSync(a.file, "utf8").split("--> statement-breakpoint"); const names = [...chunks.join("").matchAll(/IF NOT EXISTS "([a-z_]+)"/gu)].map((m) => m[1]);
const open = async (database) => { if (!/^tenx_[a-z0-9_]+$/u.test(database)) throw new Error("only tenx_*"); const c = new Client({ connectionString: `postgresql://postgres:postgres@127.0.0.1:55631/${database}` }); await c.connect(); return c; };
const V = "7a000000-0000-4000-8000-000000000001"; const out = []; const wait = (ms) => new Promise((r) => setTimeout(r, ms)); let bad = false;
const made = async (c) => (await c.query("SELECT count(*)::int n FROM pg_indexes WHERE indexname = ANY($1)", [names])).rows[0].n;
const run = async (c) => { const at = performance.now(); const each = {}; let locked = at; await c.query("BEGIN"); try { for (const chunk of chunks) { const b = performance.now(); await c.query(chunk); if (/LOCK TABLE/u.test(chunk)) locked = b; const n = chunk.match(/IF NOT EXISTS "([a-z_]+)"/u)?.[1]; if (n) each[n] = performance.now() - b; } await c.query("COMMIT"); } catch (e) { await c.query("ROLLBACK"); return { error: `${e.code} ${e.message}`, ms: performance.now() - at }; } return { ms: performance.now() - at, held: performance.now() - locked, each }; };
for (const database of a.databases.split(",")) {
  const c = await open(database), saver = await open(database), reader = await open(database); const room = (await c.query("SELECT id FROM spaces WHERE venue_id = $1 LIMIT 1", [V])).rows[0].id;
  const save = async (i) => { const at = performance.now(); const mail = `during.${database}.${i}@example.test`;
    await saver.query("BEGIN"); await saver.query("INSERT INTO enquiries (venue_id, space_id, name, email, guest_name, guest_email, state) VALUES ($1, $2, 'Saved Meanwhile', $3::text, 'Saved Meanwhile', $3::text, 'submitted')", [V, room, mail]);
    await saver.query("INSERT INTO guest_leads (email, name) VALUES ($1, 'Saved Meanwhile')", [mail]); await saver.query("COMMIT"); return performance.now() - at; };
  const read = async () => { const at = performance.now(); await reader.query("SELECT e.id, c.name FROM enquiries e LEFT JOIN contacts c ON c.id = e.contact_id WHERE e.venue_id = $1 ORDER BY e.created_at DESC LIMIT 20", [V]); return performance.now() - at; };
  const rows = (await c.query("SELECT (SELECT count(*) FROM enquiries)::int enquiries, (SELECT count(*) FROM contacts)::int contacts, (SELECT count(*) FROM guest_leads)::int leads")).rows[0]; const goes = []; let saved = 0;
  for (let round = 0; round < Number(a.rounds); round += 1) {
    await c.query(names.map((n) => `DROP INDEX IF EXISTS ${n}`).join(";")); await c.query("CHECKPOINT"); let on = true; const saves = [], reads = [];
    const besides = [(async () => { while (on) { saves.push(await save(saved)); saved += 1; await wait(20); } })(), (async () => { while (on) { reads.push(await read()); await wait(20); } })()];
    await wait(300); const calmSave = Math.max(...saves), calmRead = Math.max(...reads); const r = await run(c); await wait(100); on = false; await Promise.all(besides);
    goes.push({ ...r, calmSave, calmRead, worstSave: Math.max(...saves), worstRead: Math.max(...reads), saves: saves.length }); if (r.error || await made(c) !== names.length) { bad = true; console.log("MIGRATION failed", r.error); } }
  const mid = (l) => [...l].sort((x, y) => x - y)[Math.floor(l.length / 2)]; const f = (l) => `${Math.round(mid(l))} ms (${Math.round(Math.min(...l))} to ${Math.round(Math.max(...l))})`;
  const kept = (await c.query("SELECT (SELECT count(*) FROM enquiries WHERE guest_email LIKE 'during.%')::int e, (SELECT count(*) FROM guest_leads WHERE email LIKE 'during.%')::int l")).rows[0];
  const size = (await c.query("SELECT indexrelid::regclass::text n, pg_relation_size(indexrelid)::int b FROM pg_index WHERE indexrelid::regclass::text = ANY($1)", [names])).rows;
  console.log(`MIGRATION ${database} ${JSON.stringify(rows)}: whole ${f(goes.map((g) => g.ms))}, locks held ${f(goes.map((g) => g.held))}; slowest save meanwhile ${f(goes.map((g) => g.worstSave))}, before it ${f(goes.map((g) => g.calmSave))}; slowest read ${f(goes.map((g) => g.worstRead))}, before it ${f(goes.map((g) => g.calmRead))}`);
  console.log(`  saves sent ${saved}, enquiries kept ${kept.e}, leads kept ${kept.l}`); if (kept.e !== saved || kept.l !== saved) bad = true;
  for (const n of names) console.log(`  ${n.padEnd(36)} ${f(goes.map((g) => g.each[n]))}  ${Math.round(size.find((s) => s.n === n).b / 1024)} kB`); console.log(`  all of them: ${(size.reduce((s, x) => s + x.b, 0) / 1048576).toFixed(1)} MB`);
  // Somebody's long transaction holds the enquiries, and a visitor saves behind the waiting migration.
  await c.query(names.map((n) => `DROP INDEX IF EXISTS ${n}`).join(";")); await reader.query("BEGIN"); await reader.query("UPDATE enquiries SET updated_at = updated_at WHERE id = (SELECT id FROM enquiries LIMIT 1)");
  const going = run(c); await wait(500); const behind = save(saved); const r = await going; const waited = await behind; await reader.query("ROLLBACK"); const left = await made(c);
  console.log(`BEHIND A LONG TRANSACTION ${database}: the migration gave up after ${Math.round(r.ms)} ms (${r.error ?? "it did NOT give up"}); indexes left ${left}; a save behind it waited ${Math.round(waited)} ms and was kept`); if (!r.error?.startsWith("55P03") || left !== 0) bad = true;
  if ((await run(c)).error || await made(c) !== names.length) { bad = true; console.log("run again: failed"); } else console.log("  run again: all of them are there"); out.push({ database, rows, goes }); for (const x of [c, saver, reader]) await x.end(); }
writeFileSync(`${process.env.TENX_HOME}/results/migration.json`, JSON.stringify(out, null, 1)); process.exit(bad ? 1 : 0);
