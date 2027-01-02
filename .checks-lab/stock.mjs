// The script that takes a venue's stock list in, before and after this change, fed the same lists: dry and for real, each time against a database of
// its own that began as a copy of one and the same. What it says (both outputs, its exit code, the plan that it writes) and what then stands in EVERY
// table must be the same letter for letter; the clock stands still for both. At the end two mistakes are planted: the comparison has to notice them.
//   node stock.mjs       from the repository's root, with a PostgreSQL at 127.0.0.1:55476; all names and counts here are made up
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const HERE = import.meta.dirname, API = join(process.cwd(), 'packages', 'api'), OUT = join(process.env.LAB_OUT, 'stock'), W = join(process.env.RUNNER_TEMP ?? '/tmp', 'stock');
mkdirSync(OUT, { recursive: true }); mkdirSync(W, { recursive: true });
const { Client } = createRequire(join(API, 'package.json'))('pg');
const url = (name) => `postgresql://postgres:postgres@127.0.0.1:55476/${name}`;
const HALL = '11111111-1111-4111-8111-111111111111', OTHER = '11111111-1111-4111-8111-222222222222', MANAGER = '22222222-2222-4222-8222-222222222222', HELPER = '22222222-2222-4222-8222-333333333333', STRANGER = '22222222-2222-4222-8222-444444444444';
const scripts = join(API, 'src', 'scripts'), FORMS = { before: 'zz-before-import-venue-stock.ts', after: 'import-venue-stock.ts', planted: 'zz-planted-import-venue-stock.ts' };
const ours = [FORMS.before, FORMS.planted, 'zz-stock-seed.ts'].map((one) => join(scripts, one));

async function sql(name, text, values) { const c = new Client({ connectionString: url(name) }); await c.connect(); try { return await c.query(text, values); } finally { await c.end(); } }
async function fresh(name) {
  await sql('postgres', `DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  for (let go = 1; ; go += 1) try { await sql('postgres', `CREATE DATABASE ${name} TEMPLATE stock_start`); return; } catch (error) { if (go === 20) throw error; await new Promise((done) => { setTimeout(done, 250); }); } // a connection to the first one may still be closing
}
/** Every row of every table, as text. */
async function everything(name) {
  const tables = (await sql(name, "SELECT table_schema AS s, table_name AS t FROM information_schema.tables WHERE table_type = 'BASE TABLE' AND table_schema NOT IN ('pg_catalog', 'information_schema') ORDER BY 1, 2")).rows;
  const c = new Client({ connectionString: url(name) }); await c.connect();
  const lines = [];
  for (const { s, t } of tables) for (const { line } of (await c.query(`SELECT row_to_json(x)::text AS line FROM "${s}"."${t}" x ORDER BY 1`)).rows) lines.push(`${s}.${t} ${line}`);
  await c.end();
  return { tables: tables.length, lines };
}

const line = (source_record_id, name, reported_quantity, more = {}) => ({ source_record_id, name, category: 'made-up', reported_quantity, quantity_status: 'reported', ...more });
const CLEAN = [
  line('chiavari-wedding-chair', 'Chiavari wedding chair', 61, { storage_location: 'Made-up store' }), line('chair-red-gold-gallery', 'Red and gold chair', 62), line('chair-pink', 'Pink chair', 63, { quantity_status: 'founder_confirmed' }),
  line('chair-checked', 'Checked chair', 64), line('highchair-white', 'White highchair', 1), line('highchair-green', 'Green highchair', 0), line('highchair-blue', 'Blue highchair', 2), line('highchair-wooden', 'Wooden highchair', 3),
  line('round-6ft', 'Round table', 21), line('trestle-6ft', 'Long trestle', 22), line('trestle-4ft', 'Short trestle', 23), line('poseur-table', 'Poseur table', 24), line('projector', 'Projector', 2), line('projection-screen', 'Screen', 2),
  line('laptop', 'Laptop', 1), line('handheld-mic', 'Handheld microphone', 5), line('lapel-mic', 'Lapel microphone', 4), line('hisense-tv', 'Television', 1), line('stage-panel-6x4', 'Stage panel, large', 11), line('stage-panel-6x3', 'Stage panel, small', 12),
  line('easel', 'Easel', 7), line('booster-seat', 'Booster seat', null, { quantity_status: 'unresolved' }),
];
const list = (records) => ({ record_kind: 'made_up_list', received_on: '2031-03-01', equipment_records: records });
const but = (at, change) => CLEAN.map((one, k) => (k === at ? { ...one, ...change } : one));
const SAME = 'made-up intake', STOCK = 'venue_inventory_stock', RECEIPTS = 'venue_inventory_receipts';
/** After so many receipts of one import something happens in the database. */
const after = (count, what) => `CREATE FUNCTION at_receipt() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN IF (SELECT count(*) FROM ${RECEIPTS}) ${what} RETURN NULL; END $f$; CREATE TRIGGER at_receipt AFTER INSERT ON ${RECEIPTS} FOR EACH ROW EXECUTE FUNCTION at_receipt();`.replace('COUNT', String(count));
const CASES = [
  { name: 'a clean list', records: CLEAN },
  { name: 'a line whose count is no whole number', records: but(4, { reported_quantity: 1.5 }) },
  { name: 'a line that names an item a second time', records: [...CLEAN, line('chair-pink', 'Pink chair', 8)] },
  { name: 'a line whose place has far too many letters', records: but(6, { storage_location: 'x'.repeat(400) }) },
  { name: 'two lines at fault', records: [...but(6, { storage_location: 'x'.repeat(400) }), line('laptop', 'Laptop', 8)] },
  { name: 'the same list a second time, for the same reason', records: CLEAN, times: 2 },
  { name: 'the same list a second time, for another reason', records: CLEAN, times: 2, reasons: [SAME, 'another reason'] },
  { name: 'an item further down was counted by hand before', records: CLEAN, first: { records: [CLEAN[9]], reason: 'counted by hand' } },
  { name: 'somebody who may not change the stock', records: CLEAN, actor: HELPER },
  { name: 'somebody of another venue', records: CLEAN, actor: STRANGER },
  { name: 'nobody with that account', records: CLEAN, actor: HALL },
  { name: 'the person is taken off the team after the fifth item', records: CLEAN, sql: after(5, `= COUNT THEN UPDATE users SET role = 'staff' WHERE id = '${MANAGER}'; END IF;`) },
  { name: 'the database fails at the seventh item', records: CLEAN, sql: after(7, "= COUNT THEN RAISE EXCEPTION 'made-up fault of the database'; END IF;") },
  { name: 'the database fails at the first item', records: CLEAN, sql: after(1, "= COUNT THEN RAISE EXCEPTION 'made-up fault of the database'; END IF;") },
  { name: 'a list with nothing that can be recorded', records: CLEAN.slice(20) },
];
function play(form, source, { reason, actor, database }) {
  const planOut = join(W, 'plan.json'); rmSync(planOut, { force: true });
  const args = ['--import', 'tsx', '--import', join(HERE, 'stock-clock.mjs'), join('src', 'scripts', FORMS[form]), '--source', source, '--venue', HALL, '--actor', actor, '--reason', reason, '--plan-out', planOut, ...(database === null ? [] : ['--database-url', url(database), '--apply', '--backup-branch', 'made-up-backup'])];
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, TZ: 'UTC', DOTENV_CONFIG_PATH: '/nowhere/no-settings.txt' };
  const r = spawnSync(process.execPath, args, { cwd: API, encoding: 'utf8', env, maxBuffer: 1 << 28, timeout: 120_000 });
  return { exit: r.status, says: r.stdout, error: r.stderr.replaceAll(FORMS[form], 'SCRIPT'), plan: existsSync(planOut) ? readFileSync(planOut, 'utf8') : null };
}
async function whole(form, one) {
  const source = join(W, 'list.json'), actor = one.actor ?? MANAGER, name = `stock_${form}`;
  writeFileSync(source, JSON.stringify(list(one.records)));
  const dry = play(form, source, { reason: SAME, actor, database: null });
  await fresh(name);
  if (one.first !== undefined) { const other = join(W, 'first.json'); writeFileSync(other, JSON.stringify(list(one.first.records))); const r = play(form, other, { reason: one.first.reason, actor: MANAGER, database: name }); if (r.exit !== 0) throw new Error(`the count by hand: ${r.says}${r.error}`); }
  if (one.sql !== undefined) await sql(name, one.sql);
  const real = []; for (let k = 0; k < (one.times ?? 1); k += 1) real.push(play(form, source, { reason: one.reasons?.[k] ?? SAME, actor, database: name }));
  const db = await everything(name), rows = (table) => db.lines.filter((text) => text.startsWith(`public.${table} `)).length;
  return { dry, real, db, stock: rows(STOCK), receipts: rows(RECEIPTS) };
}
function differences(a, b) {
  const found = [], look = (what, x, y) => { if (x === y) return; const left = String(x).split('\n'), right = String(y).split('\n'), at = left.findIndex((text, k) => text !== right[k]); found.push(`${what}: "${(left[at] ?? '').slice(0, 160)}" / "${(right[at] ?? '').slice(0, 160)}"`); };
  for (const [what, x, y] of [['dry', a.dry, b.dry], ...a.real.map((one, k) => [`for real ${k + 1}`, one, b.real[k]])]) for (const key of ['exit', 'says', 'error', 'plan']) look(`${what}, ${key}`, x[key], y[key]);
  look('what stands in the database', a.db.lines.join('\n'), b.db.lines.join('\n'));
  return found;
}
let bad = 0;
try {
  const commit = JSON.parse(readFileSync(join(HERE, 'pages.json'), 'utf8')).before; spawnSync('git', ['fetch', '--quiet', '--depth=1', 'origin', commit]);
  const old = spawnSync('git', ['show', `${commit}:packages/api/src/scripts/import-venue-stock.ts`], { encoding: 'utf8', maxBuffer: 1 << 28 }); if (old.status !== 0) throw new Error(old.stderr);
  const today = readFileSync(join(scripts, FORMS.after), 'utf8'); if (old.stdout === today) throw new Error('the two forms are one and the same');
  writeFileSync(ours[0], old.stdout); writeFileSync(ours[2], readFileSync(join(HERE, 'stock-seed.txt'), 'utf8'));
  await sql('postgres', 'DROP DATABASE IF EXISTS stock_start WITH (FORCE)'); await sql('postgres', 'CREATE DATABASE stock_start');
  const seed = spawnSync(process.execPath, ['--import', 'tsx', join('src', 'scripts', 'zz-stock-seed.ts'), url('stock_start'), HALL, OTHER, MANAGER, HELPER, STRANGER], { cwd: API, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME, TZ: 'UTC', DOTENV_CONFIG_PATH: '/nowhere/no-settings.txt' } });
  console.log(`the database to begin with: exit ${seed.status}, ${seed.stdout.trim()}${seed.status === 0 ? '' : seed.stderr.slice(-1500)}`); if (seed.status !== 0) throw new Error('no database to begin with');
  const begin = await everything('stock_start'); console.log(`   ${begin.tables} tables, ${begin.lines.length} rows`);
  for (const [k, one] of CASES.entries()) {
    const before = await whole('before', one), now = await whole('after', one), found = differences(before, now);
    if (found.length > 0) bad += 1;
    writeFileSync(join(OUT, `${k + 1}.json`), JSON.stringify({ name: one.name, before: { ...before, db: before.db.lines.length }, after: { ...now, db: now.db.lines.length }, found }, null, 1));
    console.log(`${found.length === 0 ? 'THE SAME' : 'DIFFERENT'} | ${one.name} | dry: exit ${now.dry.exit}; for real: exit ${now.real.map((r) => r.exit).join(', then ')} | ${now.stock} items and ${now.receipts} receipts stand, ${now.db.lines.length} rows in all`);
    for (const text of found.slice(0, 5)) console.log(`   ${text}`);
    const last = now.real.at(-1); for (const text of `${last.says}${last.error}`.trim().split('\n').slice(-3)) console.log(`   says: ${text.slice(0, 260)}`);
  }
  for (const [name, from, to] of [
    ['a sentence counts one item too many', '      recorded += 1;\n', '      recorded += recorded === 3 ? 2 : 1;\n'],
    ['one more of each item is recorded than the list says', '    ownedQuantity: adjustment.ownedQuantity,\n    damagedQuantity: adjustment.damagedQuantity,\n', '    ownedQuantity: adjustment.ownedQuantity + 1,\n    damagedQuantity: adjustment.damagedQuantity,\n'],
  ]) {
    if (today.split(from).length !== 2) { bad += 1; console.log(`NOT PLANTED | ${name}`); continue; }
    writeFileSync(ours[1], today.replace(from, () => to));
    const found = differences(await whole('before', CASES[0]), await whole('planted', CASES[0])); if (found.length === 0) bad += 1;
    console.log(`${found.length > 0 ? 'NOTICED' : 'NOT NOTICED'} | planted: ${name}`); for (const text of found.slice(0, 3)) console.log(`   ${text}`);
  }
} finally { for (const file of ours) rmSync(file, { force: true }); }
console.log(`${CASES.length} lists, ${bad} to look at; changed in the tree: ${spawnSync('git', ['status', '--porcelain', '--', 'packages'], { encoding: 'utf8' }).stdout.trim() || 'nothing'}`); process.exit(bad > 0 ? 1 : 0);
