import { createRequire } from "node:module";
import * as neonImported from "@neondatabase/serverless";
import { sql as sqlImported } from "drizzle-orm";
import type * as DrizzleModule from "drizzle-orm";
import { drizzle as neonDrizzleImported } from "drizzle-orm/neon-serverless";
import type * as NeonDrizzleModule from "drizzle-orm/neon-serverless";
import { drizzle as pgDrizzleImported } from "drizzle-orm/node-postgres";
import type * as PgDrizzleModule from "drizzle-orm/node-postgres";
import * as pgImported from "pg";
import { describe, expect, it } from "vitest";
import { describeScenario, exploreWaits, type WaitDriver, type WaitScenario } from "./helpers/connection-wait-model.js";

// ---------------------------------------------------------------------------
// Waiting for a connection, in a model that tries every order of a login
// answered or failing, a holder giving its client back, a caller's limit
// passing, an episode's quiet time passing and the pool closing, with callers
// whose request's time has already run out among them
// (helpers/connection-wait-model.ts), on the pools
// and drivers as installed, with the limit put on them as the API's factory
// puts it (db/connection-wait.ts): pg's pool with drizzle's node-postgres
// session, and the Neon driver's copy of that pool with drizzle's
// neon-serverless session, each in both of their builds (`import`, which the
// API runs, and `require`). No database, no network, no real clock. Every
// scenario must run out of orders before its limit of runs: one that stops at
// the limit is named, as every order of it was not tried.
// ---------------------------------------------------------------------------

const requireBuilt = createRequire(import.meta.url);
const pgRequired = requireBuilt("pg") as typeof pgImported;
const neonRequired = requireBuilt("@neondatabase/serverless") as typeof neonImported;
const sqlRequired = (requireBuilt("drizzle-orm") as typeof DrizzleModule).sql;
const pgDrizzleRequired = (requireBuilt("drizzle-orm/node-postgres") as typeof PgDrizzleModule).drizzle;
const neonDrizzleRequired = (requireBuilt("drizzle-orm/neon-serverless") as typeof NeonDrizzleModule).drizzle;

function pgDriver(name: string, pg: typeof pgImported, drizzle: typeof PgDrizzleModule.drizzle, sql: typeof DrizzleModule.sql): WaitDriver {
  return {
    name,
    open: (size, transport) => {
      const pool = new pg.Pool({ max: size, idleTimeoutMillis: 0, host: "model.invalid", user: "model", database: "model", password: "model", stream: transport.socket });
      const db = drizzle(pool);
      return {
        pool,
        query: (text) => db.execute(sql.raw(text)),
        transaction: (text) => db.transaction((tx) => tx.execute(sql.raw(text))),
      };
    },
  };
}

function neonDriver(name: string, neon: typeof neonImported, drizzle: typeof NeonDrizzleModule.drizzle, sql: typeof DrizzleModule.sql): WaitDriver {
  return {
    name,
    open: (size, transport) => {
      neon.neonConfig.webSocketConstructor = transport.WebSocket;
      neon.neonConfig.wsProxy = () => "model.invalid/v2";
      neon.neonConfig.useSecureWebSocket = false;
      neon.neonConfig.pipelineConnect = false;
      neon.neonConfig.coalesceWrites = false;
      const pool = new neon.Pool({ connectionString: "postgresql://model:model@model.invalid/model", max: size, idleTimeoutMillis: 0 });
      const db = drizzle(pool);
      return {
        pool,
        query: (text) => db.execute(sql.raw(text)),
        transaction: (text) => db.transaction((tx) => tx.execute(sql.raw(text))),
      };
    },
  };
}

const DRIVERS: readonly WaitDriver[] = [
  pgDriver("pg, drizzle's module build", pgImported, pgDrizzleImported, sqlImported),
  pgDriver("pg, drizzle's CommonJS build", pgRequired, pgDrizzleRequired, sqlRequired),
  neonDriver("Neon, drizzle's module build", neonImported, neonDrizzleImported, sqlImported),
  neonDriver("Neon, drizzle's CommonJS build", neonRequired, neonDrizzleRequired, sqlRequired),
];

/**
 * A holder on a pool of one with callers behind it; callers meeting connections being made; two holders on a pool
 * of two; the pool closing; and callers whose request's time has run out: behind a full pool, beside a closing
 * one, and with room to make a connection.
 */
const SCENARIOS: readonly WaitScenario[] = [
  { size: 1, callers: ["hold", "query", "transaction"], logins: [], closes: false },
  { size: 1, callers: ["hold", "query", "transaction"], logins: ["fails"], closes: false },
  { size: 1, callers: ["query", "transaction", "hold"], logins: ["answers", "fails"], closes: false },
  { size: 1, callers: ["transaction", "query"], logins: ["fails", "fails"], closes: false },
  { size: 2, callers: ["hold", "hold", "query", "transaction"], logins: [], closes: false },
  { size: 1, callers: ["hold", "query"], logins: [], closes: true },
  { size: 1, callers: ["query", "transaction"], logins: [], closes: true },
  { size: 1, callers: ["hold", "spent", "query"], logins: [], closes: false },
  { size: 1, callers: ["spent", "hold", "spent"], logins: [], closes: true },
  { size: 2, callers: ["spent", "hold", "query"], logins: [], closes: false },
];

describe("waiting for a connection, in every order of a login, a holder letting go, a limit passing and the pool closing", () => {
  it.each(DRIVERS.map((driver) => [driver.name, driver] as const))("%s: every caller is answered once, a caller whose time has run out is refused at once behind a full pool and served with room, a refused caller's statement never reaches the server, no client is lent twice or lost, a closed pool finishes closing, the refusals make whole episodes, and every scenario runs out of orders before its limit", async (_name, driver) => {
    let runs = 0;
    const violations: string[] = [];
    const unfinished: string[] = [];
    for (const scenario of SCENARIOS) {
      const result = await exploreWaits(driver, scenario);
      runs += result.runs;
      violations.push(...result.violations);
      if (!result.complete) unfinished.push(`${describeScenario(driver, scenario)}: stopped at its limit, ${String(result.runs)} runs`);
    }
    expect(violations.slice(0, 12)).toEqual([]);
    expect(unfinished).toEqual([]);
    expect(runs).toBeGreaterThan(400);
  }, 240_000);
});
