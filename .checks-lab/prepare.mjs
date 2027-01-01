// Every database that this lane names is made anew, and the migrations OF THIS COPY are run over the ones that the repository's
// own gates migrate before their suites (platform, event access, integration). Every other suite migrates its database itself.
// Called by plant.mjs before the first group, and again whenever a planted mistake stands in a migration, or has just left one.
import { createRequire } from 'node:module';
import { join } from 'node:path';

if (process.env.LAB_FRESH !== 'yes') throw new Error('prepare.mjs drops databases: it runs only where run.sh (or its trial) says LAB_FRESH=yes');
const api = join(process.env.LAB_COPY, 'packages/api'), need = createRequire(join(api, 'package.json'));
const { Client, Pool } = need('pg'), { drizzle } = need('drizzle-orm/node-postgres'), { migrate } = need('drizzle-orm/node-postgres/migrator');
const named = Object.entries(process.env).filter(([name, url]) => /^VENVIEWER_[A-Z0-9_]*DATABASE_URL$/.test(name) && url), made = new Map();
for (const [name, url] of named) {
  const at = new URL(url), database = at.pathname.slice(1);
  if (at.hostname !== '127.0.0.1' || !/^venviewer_[a-z0-9_]+$/.test(database)) throw new Error(`not a disposable database: ${name}`);
  if (!made.has(database)) {
    at.pathname = '/postgres';
    const server = new Client({ connectionString: at.toString() }); await server.connect();
    await server.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`); await server.query(`CREATE DATABASE ${database}`); await server.end();
    made.set(database, false);
  }
  if (!made.get(database) && /^VENVIEWER_(PLATFORM|EVENT_ACCESS|INTEGRATION)_TEST_DATABASE_URL$/.test(name)) {
    const pool = new Pool({ connectionString: url, max: 1 });
    await migrate(drizzle(pool), { migrationsFolder: join(api, 'drizzle') }); await pool.end(); made.set(database, true);
  }
}
console.log(`databases made anew: ${[...made].map(([database, migrated]) => `${database}${migrated ? ' (migrated)' : ''}`).join(', ')}`);
