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
import {
  expectedShape,
  explore,
  fateCombinations,
  heldClient,
  processIdOf,
  type BeginFate,
  type ModelDriver,
  type ModelPoolEvents,
  type ModelRun,
  type Scenario,
} from "./helpers/refused-begin-model.js";

// ---------------------------------------------------------------------------
// A BEGIN or a ROLLBACK the database refuses, in a model that tries every
// order of refusal, end of connection, answer and release
// (helpers/refused-begin-model.ts), on
// the pools and drivers as installed: pg's pool with drizzle's node-postgres
// session, and the Neon driver's own copy of that pool with drizzle's
// neon-serverless session, each in both of drizzle's builds (the module build
// `import` loads, which the API runs, and the CommonJS build `require` loads,
// which scripts and tools may). This repository patches all four
// (patches/drizzle-orm-0.45.2.patch); a build without the patch fails here.
//
// A pool of one client with three transactions and a query at once, and a pool
// of two with two transactions and a query that waits, for every combination
// of what their BEGINs meet. A client the caller holds is left to its holder.
// The Neon driver's write
// batching is off in the model: it only joins writes into one WebSocket frame,
// on a timer the model's turns do not wait for. No database, no network.
// ---------------------------------------------------------------------------

const requireBuilt = createRequire(import.meta.url);
const pgRequired = requireBuilt("pg") as typeof pgImported;
const neonRequired = requireBuilt("@neondatabase/serverless") as typeof neonImported;
const sqlRequired = (requireBuilt("drizzle-orm") as typeof DrizzleModule).sql;
const pgDrizzleRequired = (requireBuilt("drizzle-orm/node-postgres") as typeof PgDrizzleModule).drizzle;
const neonDrizzleRequired = (requireBuilt("drizzle-orm/neon-serverless") as typeof NeonDrizzleModule).drizzle;

/** The listeners the API's factory gives a pool (db/client.ts), and the model's view of lending. */
function wire(pool: pgImported.Pool, events: ModelPoolEvents): void {
  pool.on("error", () => undefined);
  pool.on("connect", (client) => { client.on("error", () => undefined); });
  pool.on("acquire", (client) => { events.acquired(processIdOf(client)); });
  pool.on("release", (_error, client) => { events.released(processIdOf(client)); });
}

function countsOf(pool: pgImported.Pool): ReturnType<ModelRun["counts"]> {
  return { total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount };
}

function pgDriver(name: string, pg: typeof pgImported, drizzle: typeof PgDrizzleModule.drizzle, sql: typeof DrizzleModule.sql): ModelDriver {
  return {
    name,
    open: (max, transport, events) => {
      const pool = new pg.Pool({ max, idleTimeoutMillis: 0, host: "model.invalid", user: "model", database: "model", password: "model", stream: transport.socket });
      wire(pool, events);
      const db = drizzle(pool);
      return {
        transaction: () => db.transaction((tx) => tx.execute(sql`select 1`)),
        query: () => db.execute(sql`select 1`),
        counts: () => countsOf(pool),
        end: () => pool.end(),
        held: async () => {
          const client = await pool.connect();
          let error: unknown = null;
          try {
            await drizzle(client).transaction((tx) => tx.execute(sql`select 1`));
          } catch (caught) {
            error = caught;
          }
          let releaseError: unknown = null;
          try {
            client.release();
          } catch (caught) {
            releaseError = caught;
          }
          return { error, releaseError };
        },
      };
    },
  };
}

function neonDriver(name: string, neon: typeof neonImported, drizzle: typeof NeonDrizzleModule.drizzle, sql: typeof DrizzleModule.sql): ModelDriver {
  return {
    name,
    open: (max, transport, events) => {
      neon.neonConfig.webSocketConstructor = transport.WebSocket;
      neon.neonConfig.wsProxy = () => "model.invalid/v2";
      neon.neonConfig.useSecureWebSocket = false;
      neon.neonConfig.pipelineConnect = false;
      neon.neonConfig.coalesceWrites = false;
      const pool = new neon.Pool({ connectionString: "postgresql://model:model@model.invalid/model", max, idleTimeoutMillis: 0 });
      wire(pool, events);
      const db = drizzle(pool);
      return {
        transaction: () => db.transaction((tx) => tx.execute(sql`select 1`)),
        query: () => db.execute(sql`select 1`),
        counts: () => countsOf(pool),
        end: () => pool.end(),
        held: async () => {
          const client = await pool.connect();
          let error: unknown = null;
          try {
            await drizzle(client).transaction((tx) => tx.execute(sql`select 1`));
          } catch (caught) {
            error = caught;
          }
          let releaseError: unknown = null;
          try {
            client.release();
          } catch (caught) {
            releaseError = caught;
          }
          return { error, releaseError };
        },
      };
    },
  };
}

const DRIVERS: readonly ModelDriver[] = [
  pgDriver("pg, drizzle's module build", pgImported, pgDrizzleImported, sqlImported),
  pgDriver("pg, drizzle's CommonJS build", pgRequired, pgDrizzleRequired, sqlRequired),
  neonDriver("Neon, drizzle's module build", neonImported, neonDrizzleImported, sqlImported),
  neonDriver("Neon, drizzle's CommonJS build", neonRequired, neonDrizzleRequired, sqlRequired),
];

const CALLERS = ["transaction", "query", "transaction", "transaction"] as const;

/** Every combination of fates, on a pool of one with three transactions and on a pool of two with two. */
const SCENARIOS: readonly Scenario[] = [
  ...fateCombinations(3).map((fates) => ({ max: 1, fates, callers: CALLERS })),
  ...fateCombinations(2).map((fates) => ({ max: 2, fates, callers: ["transaction", "transaction", "query"] as const })),
];

/** The fates of a BEGIN that fails, for a client the caller holds. */
const HELD_FATES: readonly BeginFate[] = ["refused", "refused-then-ended", "cut", "begun-but-refused"];

describe("a BEGIN or a ROLLBACK the database refuses, in every order of refusal, end, answer and release", () => {
  it.each(DRIVERS.map((driver) => [driver.name, driver] as const))("%s: every caller is answered with the error it is given today, no refused client is lent again, none is lent inside a transaction, and the pool lends every client once the database is back", async (_name, driver) => {
    let runs = 0;
    const violations: string[] = [];
    for (const scenario of SCENARIOS) {
      const result = await explore(driver, scenario);
      runs += result.runs;
      violations.push(...result.violations);
    }
    expect(violations.slice(0, 12)).toEqual([]);
    // 392 combinations, many of them in several orders.
    expect(runs).toBeGreaterThan(1_500);
  }, 180_000);

  it.each(DRIVERS.map((driver) => [driver.name, driver] as const))("%s: a client the caller holds is left to it: the caller gets its BEGIN's error and its own release works", async (_name, driver) => {
    const seen: unknown[] = [];
    for (const fate of HELD_FATES) seen.push({ fate, ...await heldClient(driver, fate) });
    expect(seen).toEqual(HELD_FATES.map((fate) => ({ fate, error: expectedShape(fate), releaseError: null, violations: [] })));
  }, 60_000);

  it("notices a transaction that keeps its client when BEGIN fails, as drizzle's own did", async () => {
    const leaky: ModelDriver = {
      name: "a transaction written as drizzle 0.45.2 wrote it",
      open: (max, transport, events) => {
        const pool = new pgImported.Pool({ max, idleTimeoutMillis: 0, host: "model.invalid", user: "model", database: "model", password: "model", stream: transport.socket });
        wire(pool, events);
        return {
          transaction: async () => {
            const client = await pool.connect();
            await client.query("begin");
            try {
              await client.query("select 1");
              await client.query("commit");
            } catch (error) {
              await client.query("rollback");
              throw error;
            } finally {
              client.release();
            }
          },
          query: () => pool.query("select 1"),
          counts: () => countsOf(pool),
          end: () => pool.end(),
        };
      },
    };
    const result = await explore(leaky, { max: 1, fates: ["refused"], callers: CALLERS });
    expect(result.violations.some((violation) => violation.includes("callers were never answered"))).toBe(true);
    expect(result.violations.some((violation) => violation.includes("still open"))).toBe(true);
  }, 60_000);
});
